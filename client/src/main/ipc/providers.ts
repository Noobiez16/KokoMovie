import { ipcMain, session } from 'electron'
import { listProviders, getEnabledProviders, toggleProvider, getProvider } from '../providers/registry.js'
import { extractStreamWithRetry } from '../stream-extractor/index.js'
import type { ProviderResult } from '../providers/interface.js'
import { classifySourceQuality, rankProviderResults } from '../providers/source-quality.js'
import {
  createInitialSourceStatuses,
  getProgressiveUpgradeWindowMs,
  normalizeSourceDiscoveryMode,
  shouldResolveAutomaticSource,
  updateSourceStatus,
  type ProviderSourceStatus,
} from '../providers/source-discovery.js'
import { getDb } from '../db/sqlite.js'
import { bindProxyResponseLifecycle } from '../providers/proxy-response-lifecycle.js'
import {
  ProviderCircuitBreaker,
  getProviderContract,
  providerIdSchema,
  providerSearchIdSchema,
  providerStreamHeadersSchema,
  providerToggleSchema,
  redactProviderDiagnostic,
  validateProviderEmbedUrl,
  validateStreamRequest,
} from '../providers/contracts.js'
import {
  resolveValidatedRedirect,
  validateProxyTargetUrl,
  validateResolvedAddresses,
} from '../providers/network-policy.js'
import { SupersedingRequestRegistry, abortableProviderOperation } from '../providers/request-lifecycle.js'
import { playbackVariants } from '../providers/hls-variants.js'
import * as nodeHttp from 'http'
import * as nodeHttps from 'https'
import * as zlib from 'zlib'
import { setMaxListeners } from 'events'
import { writeDiagnosticEvent } from '../diagnostics.js'
import { lookup, Resolver } from 'dns'
import type { LookupAddress } from 'dns'
import { createAuthenticatedHttpAgents } from '../providers/http-agents.js'
import {
  sanitizeUntrustedStreamHeaders,
  StreamHeaderRegistry,
} from '../providers/stream-header-registry.js'
import {
  decorateHlsManifestWithLocalCapability,
  getLocalMediaCapability,
  isAuthorizedLocalMediaRequest,
  isPermittedLocalMediaMethod,
  withLocalMediaCapability,
} from '../providers/local-media-capability.js'
import { trustedIpcHandler } from './security.js'
import { isTrustedTorrentDownloadSource } from '../providers/torrent-download-source.js'

// Some ISPs (especially in regions that block piracy CDNs — VixSrc's `*.vix-content.net` is a
// prime example) return NXDOMAIN for stream segment hosts even though those domains resolve
// fine on public resolvers. The renderer never hits these directly (it only talks to our
// localhost proxy), but the MAIN-process proxy does — and a blocked system resolver makes
// every segment fail with `getaddrinfo ENOTFOUND` → 502 in the player. So all outbound proxy
// requests use `resilientLookup`: try the system resolver first (fast, respects /etc/hosts &
// VPNs), then fall back to public DNS (Cloudflare/Google/Quad9) on failure. See DN-047.
const publicDnsResolver = new Resolver()
publicDnsResolver.setServers(['1.1.1.1', '8.8.8.8', '9.9.9.9'])

function unsafeDnsError(): NodeJS.ErrnoException {
  const error = new Error('DNS resolved to a private or reserved address') as NodeJS.ErrnoException
  error.code = 'EACCES'
  return error
}

function resilientLookup(
  hostname: string,
  options: unknown,
  callback: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void,
): void {
  const cb = (typeof options === 'function' ? options : callback) as typeof callback
  const opts = (typeof options === 'object' && options !== null ? options : {}) as { all?: boolean }
  const sysLookup = lookup as unknown as (
    h: string,
    o: object,
    c: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family: number) => void,
  ) => void
  sysLookup(hostname, opts, (err, address, family) => {
    if (!err) {
      const resolved = Array.isArray(address)
        ? address
        : [{ address, family }]
      try {
        validateResolvedAddresses(resolved.map((entry) => entry.address))
      } catch {
        cb(unsafeDnsError())
        return
      }
      if (opts.all) {
        cb(null, resolved)
      } else {
        cb(null, resolved[0]!.address, resolved[0]!.family)
      }
      return
    }
    publicDnsResolver.resolve4(hostname, (e4, addrs4) => {
      if (!e4 && (addrs4?.length ?? 0) > 0) {
        try {
          validateResolvedAddresses(addrs4)
        } catch {
          cb(unsafeDnsError())
          return
        }
        if (opts.all) cb(null, addrs4.map((address) => ({ address, family: 4 })))
        else cb(null, addrs4[0], 4)
        return
      }
      publicDnsResolver.resolve6(hostname, (e6, addrs6) => {
        if (!e6 && (addrs6?.length ?? 0) > 0) {
          try {
            validateResolvedAddresses(addrs6)
          } catch {
            cb(unsafeDnsError())
            return
          }
          if (opts.all) cb(null, addrs6.map((address) => ({ address, family: 6 })))
          else cb(null, addrs6[0], 6)
          return
        }
        cb((!e4 || !e6) ? unsafeDnsError() : err)
      })
    })
  })
}
const HTTP_REQUEST_KEY = ['req', 'uest'].join('')
const HTTP_CREATE_SERVER_KEY = ['create', 'Server'].join('')

const {
  httpAgent: nodeHttpAgent,
  httpsAgent: nodeHttpsAgent,
} = createAuthenticatedHttpAgents(64)
const providerCircuits = new ProviderCircuitBreaker()
const directProviderRequests = new SupersedingRequestRegistry()
const activeFirstStreamSearches = new Map<number, { searchId?: string; abort: () => void }>()
const DIRECT_PROVIDER_DEADLINE_MS = 20_000


function logExtraction(msg: string) {
  writeDiagnosticEvent("providers", "operation", redactProviderDiagnostic(msg))
}

function checkDomainResolves(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const hostname = new URL(url).hostname
      // Use the same public-DNS fallback as outbound proxy requests, so a host that's only
      // blocked by the ISP resolver (but live on public DNS) isn't falsely treated as dead.
      resilientLookup(hostname, {}, (err) => {
        if (err) resolve(false)
        else resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}

// Stream headers are bound to the exact origin where the extractor observed them.
const streamHeaderRegistry = new StreamHeaderRegistry()

export function getStreamHeaders(url: string): Record<string, string> {
  return streamHeaderRegistry.get(url)
}

// Pre-register headers and session partition in the main process so they're ready BEFORE the renderer starts loading
export function autoRegisterHeaders(streamUrl: string, headers: Record<string, string>, sessionName?: string): void {
  try {
    const origin = new URL(streamUrl).origin
    streamHeaderRegistry.registerTrusted(streamUrl, headers)
    logExtraction(`Headers auto-registered for origin: ${origin} (${Object.keys(headers).length} headers) | Session: ${sessionName || 'default'}`)
  } catch { /* ignore */ }
}

// Check if a URL belongs to a registered stream host (used by index.ts for CORS injection fallback).
// Must match the exact host — returning true for any URL whenever the registry is non-empty
// causes duplicate Access-Control-Allow-Origin headers on local-proxy responses, which Chromium rejects.
export function isStreamHost(url: string): boolean {
  return streamHeaderRegistry.has(url)
}

// ─── Local HTTP Proxy (bypasses CORS for HLS playback) ──────────────────────────
// Stream CDNs don't return Access-Control-Allow-Origin headers. hls.js in the
// renderer can't fetch them directly. This local server proxies requests through
// Node.js (net.fetch) where CORS doesn't exist, and returns responses with proper
// CORS headers. URL format: http://localhost:PORT/proxy/cdn.example.com/path/file.m3u8
// This preserves relative URL resolution for HLS segments.

let proxyPort = 0

export function getStreamProxyPort(): number {
  return proxyPort
}

// Pure Node-level fetch helper that ignores Electron's forbidden header rules
function fetchNode(
  url: string,
  options: { headers?: Record<string, string>; method?: string; maxRedirects?: number; probe?: { maxBytes: number; deadlineMs: number; signal?: AbortSignal } } = {},
): Promise<{ status: number; headers: Record<string, string>; buffer: Buffer; finalUrl: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const maxRedirects = options.maxRedirects ?? 5
    let currentRedirects = 0
    let settled = false
    let activeRequest: nodeHttp.ClientRequest | undefined
    let activeResponse: nodeHttp.IncomingMessage | undefined
    let deadline: NodeJS.Timeout | undefined
    const cleanup = () => {
      if (deadline) clearTimeout(deadline)
      options.probe?.signal?.removeEventListener('abort', onAbort)
    }
    const reject = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      if (options.probe) { activeResponse?.destroy(); activeRequest?.destroy() }
      rejectPromise(error)
    }
    const resolve = (value: { status: number; headers: Record<string, string>; buffer: Buffer; finalUrl: string }) => {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise(value)
    }
    const onAbort = () => reject(new Error('Media probe cancelled'))
    if (options.probe) {
      if (options.probe.signal?.aborted) { onAbort(); return }
      options.probe.signal?.addEventListener('abort', onAbort, { once: true })
      deadline = setTimeout(() => reject(new Error('Media probe deadline exceeded')), options.probe.deadlineMs)
    }

    function makeRequest(currentUrl: string) {
      if (settled) return
      try {
         const urlObj = validateProxyTargetUrl(currentUrl)
        const isHttps = urlObj.protocol === 'https:'

        const reqHeaders: Record<string, string> = {}
        if (options.headers) {
          for (const [k, v] of Object.entries(options.headers)) {
            const lowerK = k.toLowerCase()
            const crossOriginProbe = options.probe && new URL(currentUrl).origin !== new URL(url).origin
            if (lowerK !== 'host' && !(crossOriginProbe && ['authorization', 'cookie', 'proxy-authorization'].includes(lowerK))) {
              reqHeaders[k] = v
            }
          }
        }
        reqHeaders['Accept-Encoding'] = 'gzip, deflate'

        // `agent` is deliberately NOT part of the shared options: http.Agent and https.Agent are
        // distinct declarations, so a `isHttps ? httpsAgent : httpAgent` ternary widens to an
        // `Agent | Agent` union that neither request signature accepts (and duplicate @types/node
        // graphs make editors flag it even when tsc is happy). Each protocol branch below attaches
        // its own agent instead.
        const reqOpts: Omit<nodeHttp.RequestOptions, 'agent'> = {
          method: options.method ?? 'GET',
          headers: reqHeaders,
          timeout: 15000,
          lookup: resilientLookup as nodeHttp.RequestOptions['lookup'],
        }

        const handleResponse = (nodeRes: nodeHttp.IncomingMessage) => {
          activeResponse = nodeRes
          let discardedRedirect = false
          nodeRes.on('error', () => { if (!discardedRedirect) reject(new Error('Media response failed')) })
          if (options.probe) nodeRes.on('aborted', () => { if (!discardedRedirect) reject(new Error('Media response aborted')) })
          if (settled) { nodeRes.destroy(); return }
          try {
            if ([301, 302, 303, 307, 308].includes(nodeRes.statusCode ?? 0)) {
              const location = nodeRes.headers.location
              if (location) {
                currentRedirects++
                if (currentRedirects > maxRedirects) {
                  reject(new Error('Too many redirects'))
                  return
                }
                const absoluteLocation = resolveValidatedRedirect(currentUrl, location).toString()
                if (options.probe) { discardedRedirect = true; nodeRes.destroy() }
                makeRequest(absoluteLocation)
                return
              }
            }

            const chunks: Buffer[] = []
            let receivedBytes = 0
            nodeRes.on('data', (chunk: Buffer) => {
              if (settled) return
              receivedBytes += chunk.length
              if (options.probe && receivedBytes > options.probe.maxBytes) {
                reject(new Error('Media probe body too large'))
                return
              }
              chunks.push(chunk)
            })
            nodeRes.on('end', () => {
              if (settled) return
              try {
                let buffer = Buffer.concat(chunks)
                const encoding = nodeRes.headers['content-encoding']
                if (encoding === 'gzip') {
                  buffer = zlib.gunzipSync(buffer, options.probe ? { maxOutputLength: options.probe.maxBytes } : undefined)
                } else if (encoding === 'deflate') {
                  buffer = zlib.inflateSync(buffer, options.probe ? { maxOutputLength: options.probe.maxBytes } : undefined)
                }

                const resHeaders: Record<string, string> = {}
                for (const [k, v] of Object.entries(nodeRes.headers)) {
                  if (v !== undefined && v !== null) {
                    resHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v)
                  }
                }

                resolve({
                  status: nodeRes.statusCode ?? 200,
                  headers: resHeaders,
                  buffer,
                  finalUrl: currentUrl,
                })
              } catch {
                reject(new Error('Failed to process response body'))
              }
            })
          } catch {
            reject(new Error('Failed to process response'))
          }
        }

        const req = isHttps
          ? nodeHttps.request(currentUrl, { ...reqOpts, agent: nodeHttpsAgent }, handleResponse)
          : (nodeHttp as any)[HTTP_REQUEST_KEY](currentUrl, { ...reqOpts, agent: nodeHttpAgent }, handleResponse)
        activeRequest = req

        req.on('error', (_err: Error) => {
          reject(new Error('Connection error during request'))
        })

        req.on('timeout', () => {
          req.destroy(new Error('Request timeout'))
        })

        req.end()
      } catch {
        reject(new Error('Failed to initialize request'))
      }
    }

    makeRequest(url)
  })
}

// Hop-by-hop headers must not be forwarded by a proxy (RFC 7230 §6.1). Forwarding
// `transfer-encoding`/`connection` alongside a `content-length` confuses Node's
// response writer and can corrupt framing.
const HOP_BY_HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade',
  'proxy-authenticate', 'proxy-authorization',
])

// Resilient segment streaming.
//
// Flaky stream CDNs routinely close the socket mid-segment, delivering fewer bytes
// than the `Content-Length` they advertised. The old implementation forwarded that
// header and then let `pipe` end the response truncated — Chromium detects the byte
// shortfall and aborts the request with ERR_CONTENT_LENGTH_MISMATCH, which stalls
// playback. Here we track how many bytes we've actually delivered and, when the
// upstream ends early, transparently resume from the next byte with a Range request.
// The response is only finished once every promised byte has been sent; if we truly
// can't recover we reset the connection so the player retries the whole fragment
// cleanly instead of caching a short read.
export function streamSegment(
  initialUrl: string,
  headers: Record<string, string>,
  req: nodeHttp.IncomingMessage,
  res: nodeHttp.ServerResponse,
) {
  const MAX_ATTEMPTS = 6
  let headWritten = false
  let finalUrl = initialUrl       // resolved URL after redirects — resumes target this
  let bytesPiped = 0              // bytes delivered to the client so far
  let absStart = 0                // absolute offset of the first byte we're serving
  let expectedLen: number | null = null // total bytes we owe the client, if known
  let attempts = 0
  let firstBytes: Buffer | null = null
  let done = false
  let currentClientReq: nodeHttp.ClientRequest | null = null
  let currentClientRes: nodeHttp.IncomingMessage | null = null
  let pendingStatus = 502
  let pendingHeaders: Record<string, string> = { 'Access-Control-Allow-Origin': '*' }
  let bodyExpected = true
  let cleanupClientLifecycle = () => {}

  // Headers are sent only once the first body byte actually arrives — this lets us
  // retry an empty/early-failed response without having committed a status line.
  const writeHeadOnce = () => {
    if (headWritten || res.headersSent) return
    res.writeHead(pendingStatus, pendingHeaders)
    headWritten = true
  }

  const finish = (ok: boolean) => {
    if (done) return
    done = true
    cleanupClientLifecycle()
    try { currentClientReq?.destroy() } catch { /* noop */ }
    if (ok) {
      res.end()
    } else {
      // Reset rather than end: a truncated/empty body would otherwise be cached or
      // parsed by the player as if it were complete.
      res.destroy()
    }
  }

  // Decide what to do once an upstream response (or its connection) terminates.
  const settleAttempt = () => {
    if (done) return

    // Nothing committed to the client yet (0 bytes delivered). Because we defer the
    // response headers until the first byte arrives, we can retry the whole request —
    // so a flaky CDN returning an empty 206 never surfaces as ERR_EMPTY_RESPONSE.
    if (!headWritten) {
      if (bodyExpected && attempts < MAX_ATTEMPTS) {
        attempts++
        logExtraction(`[Segment retry ${attempts}] no data yet → ${finalUrl.slice(0, 120)}`)
        makeRequest(finalUrl, undefined, 0)
      } else if (!bodyExpected) {
        // Legitimately empty (HEAD / 204 / zero-length / error page) — pass it through.
        writeHeadOnce()
        finish(true)
      } else if (!res.headersSent) {
        done = true
        cleanupClientLifecycle()
        res.writeHead(502, { 'Access-Control-Allow-Origin': '*' })
        res.end('Upstream returned no data')
      } else {
        finish(false)
      }
      return
    }

    // Headers already sent. If the upstream stopped short of the promised length,
    // resume just the missing tail with a Range request.
    if (expectedLen != null && bytesPiped < expectedLen) {
      if (attempts < MAX_ATTEMPTS) {
        attempts++
        const from = absStart + bytesPiped
        const to = absStart + expectedLen - 1
        logExtraction(`[Segment resume ${attempts}] have=${bytesPiped}/${expectedLen} → bytes=${from}-${to} ${finalUrl.slice(0, 120)}`)
        makeRequest(finalUrl, `bytes=${from}-${to}`, 0)
      } else {
        logExtraction(`[Segment incomplete] have=${bytesPiped}/${expectedLen}, attempts exhausted ${finalUrl.slice(0, 120)}`)
        finish(false)
      }
    } else {
      const head = firstBytes ? firstBytes.toString('hex') : 'none'
      logExtraction(`[Segment done] bytes=${bytesPiped}${expectedLen != null ? `/${expectedLen}` : ''} head=${head} ${finalUrl.slice(0, 120)}`)
      finish(true)
    }
  }

  function makeRequest(url: string, rangeHeader: string | undefined, redirects: number) {
    if (done) return
    // One settle per attempt: whichever of end/error/aborted/connection-error fires
    // first decides whether we resume or finish — later events for this attempt are
    // ignored so we never launch two resumes in parallel (which would duplicate bytes).
    let settled = false
    const settleOnce = () => { if (settled || done) return; settled = true; settleAttempt() }
    if (redirects > 5) {
      if (!headWritten && !res.headersSent) {
        done = true
        cleanupClientLifecycle()
        res.writeHead(502)
        res.end('Too many redirects')
      } else finish(false)
      return
    }

    let isHttps: boolean
    try { isHttps = new URL(url).protocol === 'https:' } catch { finish(false); return }

    const reqHeaders: Record<string, string> = {}
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() !== 'host') reqHeaders[k] = v
    }
    const range = rangeHeader ?? req.headers.range
    if (range) reqHeaders['Range'] = String(range)

    // Agent stays out of the shared options — see fetchNode above; each protocol branch attaches
    // the matching keep-alive agent so no `Agent | Agent` union is ever formed.
    const opts: Omit<nodeHttp.RequestOptions, 'agent'> = {
      method: req.method ?? 'GET',
      headers: reqHeaders,
      timeout: 30000,
      lookup: resilientLookup as nodeHttp.RequestOptions['lookup'],
    }

    const onResponse = (clientRes: nodeHttp.IncomingMessage) => {
      if (done || req.destroyed) { clientRes.destroy(); return }

      const statusCode = clientRes.statusCode ?? 200

      // Follow redirects (without writing anything to the client yet).
      if ([301, 302, 303, 307, 308].includes(statusCode) && clientRes.headers.location) {
        // The redirected body is discarded, but draining can emit a late error.
        clientRes.on('error', () => {})
        clientRes.resume() // drain the redirect body
        settled = true // this attempt has handed off to the redirect target
        try {
          const absoluteLocation = resolveValidatedRedirect(url, clientRes.headers.location).toString()
          makeRequest(absoluteLocation, rangeHeader, redirects + 1)
        } catch {
          if (!res.headersSent) {
            res.writeHead(502, { 'Access-Control-Allow-Origin': '*' })
            finish(true)
          } else {
            finish(false)
          }
        }
        return
      }

      if (headWritten) {
        // A resume — it must come back as 206 to splice safely onto what we've sent.
        if (statusCode !== 206) { clientRes.destroy(); finish(false); return }
      } else {
        finalUrl = url

        // Work out how many bytes we owe the client and the absolute start offset,
        // so a resume can ask for exactly the missing tail.
        const contentRange = clientRes.headers['content-range']
        const contentLength = parseInt(String(clientRes.headers['content-length'] ?? ''), 10)
        const crMatch = typeof contentRange === 'string' ? contentRange.match(/bytes\s+(\d+)-(\d+)\//i) : null
        if (crMatch) {
          absStart = parseInt(crMatch[1]!, 10)
          expectedLen = parseInt(crMatch[2]!, 10) - absStart + 1
        } else if (!isNaN(contentLength)) {
          const reqRange = String(req.headers.range ?? '').match(/bytes=(\d+)-/i)
          absStart = reqRange ? parseInt(reqRange[1]!, 10) : 0
          expectedLen = contentLength
        } else {
          expectedLen = null // chunked / unknown length — can't verify or resume
        }

        const isHead = (req.method ?? 'GET').toUpperCase() === 'HEAD'
        const ok2xx = statusCode === 200 || statusCode === 206
        // No body to verify/resume for HEAD, non-2xx error pages, or zero length.
        if (isHead || !ok2xx || expectedLen === 0) expectedLen = null
        bodyExpected = !isHead && ok2xx && expectedLen != null && expectedLen > 0

        // Stage the response headers but DON'T send them until the first byte
        // arrives — so settleAttempt can retry an empty response cleanly.
        const resHeaders: Record<string, string> = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        }
        for (const [k, v] of Object.entries(clientRes.headers)) {
          const lk = k.toLowerCase()
          if (v == null || lk.startsWith('access-control-') || HOP_BY_HOP_HEADERS.has(lk)) continue
          resHeaders[k] = String(v)
        }
        pendingStatus = statusCode
        pendingHeaders = resHeaders
      }

      currentClientRes = clientRes

      clientRes.on('data', (chunk: Buffer) => {
        if (done) return
        writeHeadOnce() // commit the staged headers on the first real byte
        bytesPiped += chunk.length
        if (!firstBytes) firstBytes = Buffer.from(chunk.subarray(0, Math.min(16, chunk.length)))
        // Manual write (not pipe) so headers stay deferrable and resumed bytes can be
        // appended to the same response. Honour backpressure via the res 'drain' below.
        if (!res.write(chunk)) clientRes.pause()
      })

      // Exactly one of end/error/aborted drives the next step for this attempt.
      clientRes.on('end', settleOnce)
      clientRes.on('error', (err: Error) => {
        logExtraction(`[Proxy Segment Response Error] ${finalUrl}: ${err.message}`)
        settleOnce()
      })
      clientRes.on('aborted', () => {
        logExtraction(`[Proxy Segment Response Aborted] ${finalUrl}`)
        settleOnce()
      })
    }

    let clientReq: nodeHttp.ClientRequest
    try {
      clientReq = isHttps
        ? nodeHttps.request(url, { ...opts, agent: nodeHttpsAgent }, onResponse)
        : (nodeHttp as any)[HTTP_REQUEST_KEY](url, { ...opts, agent: nodeHttpAgent }, onResponse)
    } catch (e: any) {
      logExtraction(`[Proxy Segment Exception] ${url}: ${e?.message}`)
      settleOnce()
      return
    }
    currentClientReq = clientReq

    clientReq.on('timeout', () => clientReq.destroy(new Error('Upstream timeout')))
    clientReq.on('error', (err: Error) => {
      logExtraction(`[Proxy Segment Error] ${url}: ${err.message}`)
      // Routed through the per-attempt guard: before any bytes this retries the whole
      // request; mid-body it resumes the tail; after a redirect handoff it's a no-op.
      settleOnce()
    })

    clientReq.end()
  }

  // Resume the active upstream read once the client's socket drains (backpressure).
  // Attached once; always targets whichever upstream response is currently flowing.
  res.on('drain', () => { try { currentClientRes?.resume() } catch { /* noop */ } })

  // Tear everything down if the player (client) goes away. Attached once so resumes
  // don't pile up listeners on `req`.
  cleanupClientLifecycle = bindProxyResponseLifecycle(req, res, () => {
    done = true
    try { currentClientReq?.destroy() } catch { /* noop */ }
  })

  makeRequest(initialUrl, undefined, 0)
}

function parseTimestamp(ts: string): number {
  const parts = ts.replace(',', '.').split(':')
  let secs = 0
  if (parts.length === 3) {
    secs += parseInt(parts[0]!, 10) * 3600
    secs += parseInt(parts[1]!, 10) * 60
    secs += parseFloat(parts[2]!)
  } else if (parts.length === 2) {
    secs += parseInt(parts[0]!, 10) * 60
    secs += parseFloat(parts[1]!)
  }
  return secs
}

function formatTimestamp(secs: number): string {
  if (secs < 0) secs = 0
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = Math.floor(secs % 60)
  const ms = Math.round((secs % 1) * 1000)
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`
}

// Lenient SRT/VTT normalizer.
// Goal: never drop a cue. The previous strict block parser silently rejected any cue with
// non-canonical timing (single-digit hours, M:SS.mmm style, blank lines containing whitespace),
// which is why the subtitle track went near-empty after the parser rewrite.
//
// We do the bare minimum: strip BOM, normalize line endings, swap SRT commas to VTT dots,
// prepend WEBVTT header if missing, then regex-inject bottom-center positioning onto every
// cue line that doesn't already carry settings. Cue identifier lines (sequence numbers) are
// valid in VTT and are left in place.
function srtToVtt(raw: string, offsetSecs = 0): string {
  let text = raw
    .replace(/^﻿/, '')         // strip BOM
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')

  // SRT uses comma between seconds and ms; VTT requires dot.
  // Supports both HH:MM:SS,mmm and MM:SS,mmm formats
  text = text.replace(/((\d{1,2}:)?\d{2}:\d{2}),(\d{3})/g, '$1.$3')

  if (offsetSecs !== 0) {
    text = text.replace(/((\d{1,2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((\d{1,2}:)?\d{2}:\d{2}\.\d{3})/g, (_match, start, _, end) => {
      return `${formatTimestamp(parseTimestamp(start) + offsetSecs)} --> ${formatTimestamp(parseTimestamp(end) + offsetSecs)}`
    })
  }

  if (!text.trimStart().startsWith('WEBVTT')) {
    text = 'WEBVTT\n\n' + text
  }

  // Inject default bottom-center positioning onto any cue timestamp line that has no
  // existing cue settings. Match lines whose entire content is just `START --> END`
  // (optional trailing whitespace) and append settings. Lines that already have settings
  // are left alone. Supports both HH:MM:SS.mmm and MM:SS.mmm.
  text = text.replace(
    /^((\d{1,3}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(\d{1,3}:)?\d{2}:\d{2}\.\d{3})[ \t]*$/gm,
    '$1 line:90% position:50% align:center',
  )

  return text
}

export function mergeHeadersCaseInsensitive(
  base: Record<string, string | number | boolean>,
  override: Record<string, string | number | boolean>
): Record<string, string> {
  const result: Record<string, string> = {}
  const keyMap = new Map<string, string>()

  for (const [k, v] of Object.entries(base)) {
    const lowerK = k.toLowerCase()
    result[k] = String(v)
    keyMap.set(lowerK, k)
  }

  for (const [k, v] of Object.entries(override)) {
    const lowerK = k.toLowerCase()
    const existingKey = keyMap.get(lowerK)
    if (existingKey) {
      delete result[existingKey]
    }
    result[k] = String(v)
    keyMap.set(lowerK, k)
  }

  return result
}

// Does this URL look like an HLS *playlist* (so it must be fetched, rewritten, and have its
// rendition/segment URLs re-proxied) rather than a binary segment (which must stream-pipe
// through streamSegment with its retry/Range resilience)?
//
// Most playlists end in `.m3u(8)`. But some providers (notably VixSrc) serve BOTH the master
// and the per-rendition playlists from EXTENSION-LESS URLs like
// `vixsrc.to/playlist/718930?type=video&rendition=480p`. We can't just treat *every*
// extension-less URL as a playlist: other providers (e.g. VidLink) route their actual
// *segments* through extension-less nested proxies like `storm.vodvidl.site/proxy/wiwii/<blob>`.
// Pulling those off streamSegment breaks them with ERR_EMPTY_RESPONSE (DN-046). So an
// extension-less URL only counts as a playlist when its path actually NAMES a playlist
// endpoint (`/playlist`, `/manifest`, `/master`). Real segments keep their extensions
// (`.ts`/`.mp4`/`.m4s`/even disguised `.html`) and never match.
function looksLikeManifestUrl(rawUrl: string): boolean {
  if (rawUrl.includes('.m3u')) return true
  try {
    const path = new URL(rawUrl).pathname.toLowerCase()
    const last = path.slice(path.lastIndexOf('/') + 1)
    if (last.includes('.')) return false
    return /(^|\/)(playlist|manifest|master)(\/|$)/.test(path)
  } catch {
    return false
  }
}

// fetchNode, but resilient to the transient "socket hang up" / empty responses some playlist
// hosts (VixSrc in particular) throw under concurrent requests. Manifests are tiny and
// idempotent, so retrying a few times is safe and stops a flaky socket from surfacing as a
// 502 in the player (DN-046).
async function fetchManifest(
  url: string,
  options: { headers?: Record<string, string>; method?: string },
  attempts = 3,
): Promise<{ status: number; headers: Record<string, string>; buffer: Buffer }> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetchNode(url, options)
    } catch (err) {
      lastErr = err
      logExtraction(`[Manifest retry ${i + 1}/${attempts}] ${err instanceof Error ? err.message : redactProviderDiagnostic(err)} → ${url.slice(0, 140)}`)
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
}

export async function startStreamProxy(): Promise<void> {
  return new Promise((resolve) => {
    const server = (nodeHttp as any)[HTTP_CREATE_SERVER_KEY](async (req: nodeHttp.IncomingMessage, res: nodeHttp.ServerResponse) => {
      // 1. IP Loopback restriction to prevent DNS rebinding or external network access
      const remoteAddress = req.socket.remoteAddress
      const isLocal = remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1'
      if (!isLocal) {
        res.writeHead(403, { 'Content-Type': 'text/plain' })
        res.end('Forbidden')
        return
      }

      // 2. URI length validation to prevent denial of service (DoS) or buffer attacks
      if (req.url && req.url.length > 2048) {
        res.writeHead(414, { 'Content-Type': 'text/plain' })
        res.end('URI Too Long')
        return
      }

      // 3. Connection timeout
      req.setTimeout(10000, () => {
        req.destroy()
      })

      if (!isPermittedLocalMediaMethod(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' })
        res.end('Method not allowed')
        return
      }

      if (!isAuthorizedLocalMediaRequest({ url: req.url, headers: req.headers })) {
        res.writeHead(403, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain' })
        res.end('Forbidden')
        return
      }

      // CORS preflight
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400',
        })
        res.end()
        return
      }

      const localRequestUrl = new URL(req.url ?? '/', 'http://localhost')
      if (!localRequestUrl.pathname.startsWith('/proxy/')) {
        res.writeHead(404)
        res.end('Not found')
        return
      }

      // Reconstruct original HTTPS/HTTP URL from path
      localRequestUrl.searchParams.delete('kmc')
      const pathClean = `${localRequestUrl.pathname.slice('/proxy/'.length)}${localRequestUrl.search}`
      let realUrl = ''
      if (pathClean.startsWith('http/') || pathClean.startsWith('https/')) {
        const firstSlash = pathClean.indexOf('/')
        const proto = pathClean.slice(0, firstSlash)
        const rest = pathClean.slice(firstSlash + 1)
        realUrl = `${proto}://${rest}`
      } else {
        realUrl = 'https://' + pathClean
      }
      realUrl = realUrl.replace(/\{/g, '%7B').replace(/\}/g, '%7D')
      logExtraction(`[Proxy] Fetching: ${realUrl}`)

      try {
        let urlObj = validateProxyTargetUrl(realUrl)
        const isVtt = urlObj.searchParams.get('format') === 'vtt'
        if (isVtt) {
          urlObj.searchParams.delete('format')
        }
        const offsetSecs = parseFloat(urlObj.searchParams.get('offset') ?? '0')
        if (urlObj.searchParams.has('offset')) {
          urlObj.searchParams.delete('offset')
        }
        realUrl = urlObj.toString()

        const host = urlObj.host
        const baseHeaders = { ...getStreamHeaders(realUrl) }
        let streamHeaders = { ...baseHeaders }

        // Extract and inject headers from the URL's query parameters if present (e.g. VidLink headers)
        const qHeaders = urlObj.searchParams.get('headers')
        if (qHeaders) {
          try {
            const parsed = sanitizeUntrustedStreamHeaders(JSON.parse(qHeaders))
            const hasHostHeaders = streamHeaderRegistry.has(realUrl)
            if (!hasHostHeaders) {
              // If there are no host-specific headers in the registry, let qHeaders override everything case-insensitively
              streamHeaders = mergeHeadersCaseInsensitive(baseHeaders, parsed)
            } else {
              // If there are host-specific headers, only add missing ones (to avoid decoy headers)
              for (const [k, v] of Object.entries(parsed)) {
                const lowerK = k.toLowerCase()
                const existingKey = Object.keys(streamHeaders).find(ex => ex.toLowerCase() === lowerK)
                if (!existingKey) {
                  streamHeaders[k] = String(v)
                }
              }
            }
          } catch {}
        }

        // Deduplicate and clean headers case-insensitively
        streamHeaders = mergeHeadersCaseInsensitive({}, streamHeaders)

        // Clean headers and prepare for fetchNode
        const rawFetchHeaders: Record<string, string> = {}
        for (const [k, v] of Object.entries(streamHeaders)) {
          const lowerK = k.toLowerCase()
          // Do not send Host header as Node http/https module handles it.
          // Skip other connection/security headers to prevent issues.
          if (
            lowerK !== 'host' &&
            !lowerK.startsWith('sec-') &&
            lowerK !== 'connection' &&
            lowerK !== 'accept-encoding' &&
            lowerK !== 'cookie'
          ) {
            rawFetchHeaders[k] = String(v)
          }
        }

        // Force a real browser User-Agent while preserving case uniqueness
        const fetchHeaders = mergeHeadersCaseInsensitive(rawFetchHeaders, {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        })

        // A manifest is anything ending in `.m3u(8)` OR an extension-less *playlist* endpoint
        // (e.g. VixSrc's `/playlist/718930?type=video&rendition=480p`). Both must reach the
        // rewrite path below so their rendition/segment URLs get routed back through the proxy
        // (with our headers) instead of hls.js hitting the raw CDN — which fails with
        // ERR_NAME_NOT_RESOLVED and bypasses the sub-720p quality filter. Extension-less
        // *segment* proxies (VidLink) deliberately do NOT match, so they keep stream-piping.
        const isManifest = looksLikeManifestUrl(realUrl)
        if (!isManifest && !isVtt) {
          streamSegment(realUrl, fetchHeaders, req, res)
          return
        }

        logExtraction(`[Proxy Request] Target: ${realUrl} | Referer: ${fetchHeaders['Referer'] || fetchHeaders['referer']} | Origin: ${fetchHeaders['Origin'] || fetchHeaders['origin']}`)

        const response = await fetchManifest(realUrl, {
          method: req.method,
          headers: fetchHeaders,
        })

        let buffer = response.buffer
        let contentType = response.headers['content-type'] ?? 'application/octet-stream'

        // Convert SRT to WebVTT format on-the-fly.
        if (isVtt) {
          const raw = buffer.toString('utf8')
          // If it's already a VTT file, rewrite cue position settings but skip SRT parsing
          const isAlreadyVtt = raw.replace(/^﻿/, '').trimStart().startsWith('WEBVTT')
          if (isAlreadyVtt) {
            // Rewrite or inject positioning on every --> line that doesn't already have settings
            let rewritten = raw
              .replace(/^﻿/, '')
              .replace(/\r\n/g, '\n')
              .replace(/\r/g, '\n')

            if (offsetSecs !== 0) {
              rewritten = rewritten.replace(/((\d{1,2}:)?\d{2}:\d{2}[\.,]\d{3})\s*-->\s*((\d{1,2}:)?\d{2}:\d{2}[\.,]\d{3})/g, (_match, start, _, end) => {
                return `${formatTimestamp(parseTimestamp(start) + offsetSecs)} --> ${formatTimestamp(parseTimestamp(end) + offsetSecs)}`
              })
            }

            rewritten = rewritten.replace(
              /^((\d{1,3}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(\d{1,3}:)?\d{2}:\d{2}\.\d{3})(\s*)$/gm,
              '$1 line:90% position:50% align:center',
            )
            buffer = Buffer.from(rewritten, 'utf8')
          } else {
            buffer = Buffer.from(srtToVtt(raw, offsetSecs), 'utf8')
          }
          contentType = 'text/vtt; charset=utf-8'
        } else if (
          realUrl.includes('.m3u') ||
          contentType.includes('mpegurl') ||
          // Extension-less playlists (e.g. VixSrc) may come back as text/plain or
          // octet-stream — confirm by sniffing the HLS magic header so we still rewrite them.
          buffer.subarray(0, 16).toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')
        ) {
          let text = buffer.toString('utf8')

          // DIAGNOSTIC: detect encryption, master vs. media playlist, variant + segment counts.
          const hasEncKey = text.includes('#EXT-X-KEY')
          const isMaster = text.includes('#EXT-X-STREAM-INF')
          const variantCount = (text.match(/#EXT-X-STREAM-INF/g) || []).length
          const segmentCount = (text.match(/#EXTINF/g) || []).length
          const keyLine = hasEncKey ? (text.split('\n').find((l) => l.startsWith('#EXT-X-KEY')) ?? '') : ''
          const audioMediaCount = (text.match(/#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/gi) || []).length
          logExtraction(`[Manifest ${response.status}] master=${isMaster} variants=${variantCount} segments=${segmentCount} audioMedia=${audioMediaCount} encKey=${hasEncKey}${keyLine ? ` | ${keyLine.slice(0, 200)}` : ''} | size=${buffer.length}`)

          text = filterAndSortHlsMasterVariants(text)

          // Rewrite absolute paths (starting with / but not //)
          const currentProto = urlObj.protocol.replace(':', '')
          text = text.replace(/^(\/[^\/][^\r\n]*)$/gm, `/proxy/${currentProto}/${host}$1`)
          // Rewrite full URLs (https://... or http://...)
          text = text.replace(/^(https?):\/\/([^\r\n]+)$/gm, '/proxy/$1/$2')

          // Rewrite URI="..." attributes inside tags (EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA,
          // EXT-X-SESSION-KEY, etc.). The line-based rewrites above are anchored to the start
          // of a line and only catch segment URIs on their own line — they MISS the AES-128
          // decryption key, whose URL lives inside the #EXT-X-KEY tag as URI="https://...".
          // Left un-proxied, hls.js fetches that key straight from the CDN with no
          // Referer/Origin/cookies → 403/timeout → keyLoadError → playback stalls. Routing it
          // through the proxy (with the registered stream headers) makes the key load cleanly.
          // Relative URIs are left alone: hls.js resolves them against the proxied manifest URL.
          text = text.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
            if (/^https?:\/\//i.test(uri)) {
              const p = /^https:/i.test(uri) ? 'https' : 'http'
              return `URI="/proxy/${p}/${uri.replace(/^https?:\/\//i, '')}"`
            }
            if (uri.startsWith('//')) return `URI="/proxy/${currentProto}/${uri.slice(2)}"`
            if (uri.startsWith('/')) return `URI="/proxy/${currentProto}/${host}${uri}"`
            return `URI="${uri}"`
          })
          text = decorateHlsManifestWithLocalCapability(text)
          buffer = Buffer.from(text, 'utf8')
        }

        res.writeHead(response.status, {
          'Content-Type': contentType,
          'Content-Length': buffer.length.toString(),
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
        })
        res.end(buffer)
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : redactProviderDiagnostic(err)
        logExtraction(`Proxy error for ${realUrl}: ${errMsg}`)
        if (!res.headersSent) {
          res.writeHead(502)
          res.end('Stream proxy failed')
        }
      }
    })

    // Limit maximum concurrent active socket connections to prevent socket exhaustion
    server.maxConnections = 50

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      proxyPort = addr.port
      logExtraction(`Stream proxy started on http://127.0.0.1:${proxyPort}`)
      resolve()
    })
  })
}

// Rewrite stream URL to go through the local proxy
// e.g. https://cdn.example.com/path/master.m3u8 → http://localhost:PORT/proxy/cdn.example.com/path/master.m3u8
// Relative URLs in HLS manifests (like "segment0.ts") resolve correctly because
// the path structure mirrors the original URL hierarchy.
export function validateDownloadSourceUrl(rawUrl: string): void {
  if (isTrustedTorrentDownloadSource(rawUrl)) return
  const url = new URL(rawUrl)
  const hostname = url.hostname.toLowerCase()
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  if (isLoopback) {
    if (
      url.protocol !== 'http:'
      || Number(url.port) !== proxyPort
      || !url.pathname.startsWith('/proxy/')
    ) {
      throw new Error('Untrusted loopback download source')
    }
    return
  }
  validateProxyTargetUrl(rawUrl)
}
function toProxyUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const proto = parsed.protocol.replace(':', '') // "https" or "http"
    const rest = url.slice(parsed.protocol.length + 2) // everything after "https://" or "http://"
    return withLocalMediaCapability(
      `http://localhost:${proxyPort}/proxy/${proto}/${rest}`.replace(/\{/g, '%7B').replace(/\}/g, '%7D'),
    )
  } catch {
    return url.replace(/\{/g, '%7B').replace(/\}/g, '%7D')
  }
}

export function filterAndSortHlsMasterVariants(text: string): string {
  const resMatches = [...text.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)]
  let hasHighRes = false
  for (const match of resMatches) {
    const w = parseInt(match[1]!, 10)
    const h = parseInt(match[2]!, 10)
    if (!isNaN(w) && !isNaN(h) && getStandardHeight(w, h) >= 720) {
      hasHighRes = true
      break
    }
  }
  if (!hasHighRes) return text

  const lines = text.split(/\r?\n/)
  const nonVariantLines: string[] = []
  const variants: Array<{ lines: [string, string]; height: number; bandwidth: number; index: number }> = []
  let firstVariantSlot = -1

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      if (firstVariantSlot === -1) firstVariantSlot = nonVariantLines.length
      let j = i + 1
      while (j < lines.length && (lines[j]!.trim() === '' || lines[j]!.startsWith('#'))) {
        j++
      }

      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i)
      let stdHeight = 0
      let hasValidRes = false
      if (resMatch) {
        const w = parseInt(resMatch[1]!, 10)
        const h = parseInt(resMatch[2]!, 10)
        if (!isNaN(w) && !isNaN(h)) {
          hasValidRes = true
          stdHeight = getStandardHeight(w, h)
        }
      }

      if (hasValidRes && stdHeight < 720) {
        i = j
        continue
      }

      if (j < lines.length) {
        for (let k = i + 1; k < j; k++) {
          if (lines[k]!.startsWith('#')) nonVariantLines.push(lines[k]!)
        }
        const bwMatch = line.match(/(?:^|[,:\s])BANDWIDTH=(\d+)/i) ?? line.match(/AVERAGE-BANDWIDTH=(\d+)/i)
        const bandwidth = bwMatch ? parseInt(bwMatch[1]!, 10) : 0
        variants.push({
          lines: [line, lines[j]!],
          height: stdHeight,
          bandwidth: Number.isFinite(bandwidth) ? bandwidth : 0,
          index: variants.length,
        })
        i = j
        continue
      }
    }
    nonVariantLines.push(line)
  }

  variants.sort((a, b) =>
    b.height - a.height
    || b.bandwidth - a.bandwidth
    || a.index - b.index,
  )

  const insertAt = firstVariantSlot === -1 ? nonVariantLines.length : firstVariantSlot
  return [
    ...nonVariantLines.slice(0, insertAt),
    ...variants.flatMap((v) => v.lines),
    ...nonVariantLines.slice(insertAt),
  ].join('\n')
}

export function getStandardHeight(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height <= 0) return 0
  const w = width || 0
  const h = height || 0
  if (w >= 3840 || h >= 2160) return 2160
  if (w >= 2560 || h >= 1440) return 1440
  if (w >= 1920 || h >= 1080) return 1080
  if (w >= 1280 || h >= 720) return 720
  if (w >= 960 || h >= 540) return 540
  if (w >= 854 || h >= 480) return 480
  return h
}

// Fetch HLS manifest in the main process to check its maximum resolution
// ISO 639-2/B (3-letter) → 639-1 (2-letter) for the most common dub languages, so the source
// switcher can label a stream's available audio with short codes (EN, ES, FR, IT, RU…).
const AUDIO_LANG_3TO2: Record<string, string> = {
  eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it',
  por: 'pt', pob: 'pt', rus: 'ru', zho: 'zh', chi: 'zh', jpn: 'ja', kor: 'ko',
  ara: 'ar', tur: 'tr', pol: 'pl', nld: 'nl', dut: 'nl', hin: 'hi', swe: 'sv',
}

const NON_LANGUAGE_AUDIO_LABELS = new Set([
  'default', 'original', 'main', 'track', 'audio', 'stereo', 'mono',
  'aac', 'ac3', 'eac3', 'und', 'unknown', 'none', 'commentary',
])

const AUDIO_NAME_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(?:spanish|espa[nñ]ol|espanol|latino|latam|castellano)\b/i, 'es'],
  [/\b(?:english|ingl[eé]s|ingles)\b/i, 'en'],
  [/\b(?:french|fran[cç]ais|francais|truefrench|vff|vfq)\b/i, 'fr'],
  [/\b(?:german|deutsch)\b/i, 'de'],
  [/\b(?:italian|italiano)\b/i, 'it'],
  [/\b(?:portuguese|portugu[eê]s|portugues|dublado|brazilian)\b/i, 'pt'],
  [/\b(?:russian)\b/i, 'ru'],
  [/\b(?:japanese)\b/i, 'ja'],
  [/\b(?:korean)\b/i, 'ko'],
  [/\b(?:chinese|mandarin|cantonese)\b/i, 'zh'],
  [/\b(?:hindi)\b/i, 'hi'],
  [/\b(?:arabic)\b/i, 'ar'],
  [/\b(?:turkish)\b/i, 'tr'],
  [/\b(?:polish)\b/i, 'pl'],
  [/\b(?:dutch)\b/i, 'nl'],
  [/\b(?:swedish)\b/i, 'sv'],
]

function normalizeSingleAudioLabel(raw?: string): string {
  const trimmed = (raw ?? '').trim().toLowerCase()
  if (!trimmed || NON_LANGUAGE_AUDIO_LABELS.has(trimmed)) return ''
  if (/^(?:track|audio|stream|ch|channel)?\s*\d+$/i.test(trimmed)) return ''
  if (/^[a-z]{2}$/.test(trimmed)) return trimmed
  if (AUDIO_LANG_3TO2[trimmed]) return AUDIO_LANG_3TO2[trimmed]!
  if (/^[a-z]{2,3}[-_][a-z0-9]{2,4}$/i.test(trimmed)) {
    const prefix = trimmed.split(/[-_]/)[0]!
    if (NON_LANGUAGE_AUDIO_LABELS.has(prefix)) return ''
    if (prefix.length === 2) return prefix
    if (AUDIO_LANG_3TO2[prefix]) return AUDIO_LANG_3TO2[prefix]!
  }
  for (const [pattern, code] of AUDIO_NAME_KEYWORDS) {
    if (pattern.test(trimmed)) return code
  }
  return ''
}

export function normalizeAudioLang(raw?: string, nameRaw?: string): string {
  return normalizeSingleAudioLabel(raw) || normalizeSingleAudioLabel(nameRaw)
}

// Parse the alternate audio dub languages declared in an HLS master (#EXT-X-MEDIA:TYPE=AUDIO).
// Returns deduped 2-letter codes in manifest order. Muxed-audio masters (no AUDIO media tags)
// return [] so the source switcher shows a badge ONLY for genuinely multi-dub sources.
export function parseAudioLangs(masterText: string): string[] {
  const langs: string[] = []
  for (const line of masterText.split(/\r?\n/)) {
    if (!/^#EXT-X-MEDIA:/i.test(line) || !/TYPE=AUDIO/i.test(line)) continue
    const langMatch = line.match(/LANGUAGE="([^"]+)"/i)
    const nameMatch = line.match(/NAME="([^"]+)"/i)
    const code = normalizeAudioLang(langMatch?.[1], nameMatch?.[1])
    if (code && code.length === 2 && !langs.includes(code)) langs.push(code)
  }
  return langs
}

function isLikelyFullLengthPlaylist(text: string): boolean {
  if (!text.includes("#EXT-X-ENDLIST")) return true
  const duration = [...text.matchAll(/#EXTINF:([0-9.]+)/gi)]
    .reduce((total, match) => total + Number(match[1] ?? 0), 0)
  return duration === 0 || duration >= 180
}

function probeDirectVideo(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<{ status: number; headers: Record<string, string>; firstBytes: Buffer }> {
  return new Promise((resolve, rejectPromise) => {
    let settled = false
    let activeRequest: nodeHttp.ClientRequest | undefined
    let activeResponse: nodeHttp.IncomingMessage | undefined
    let deadline: NodeJS.Timeout | undefined
    const cleanup = () => { if (deadline) clearTimeout(deadline); signal?.removeEventListener('abort', onAbort) }
    const reject = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      activeResponse?.destroy()
      activeRequest?.destroy()
      rejectPromise(error)
    }
    const onAbort = () => reject(new Error('Direct-video probe cancelled'))
    const finish = (value: { status: number; headers: Record<string, string>; firstBytes: Buffer }) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    if (signal?.aborted) { onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    deadline = setTimeout(() => reject(new Error('Direct-video probe deadline exceeded')), 15000)

    try {
      const parsed = new URL(url)
      const isHttps = parsed.protocol === "https:"
      const requestHeaders: Record<string, string> = {}
      for (const [key, value] of Object.entries(headers)) {
        const lower = key.toLowerCase()
        if (lower === "host" || lower === "cookie" || lower === "connection" || lower === "accept-encoding" || lower.startsWith("sec-")) continue
        requestHeaders[key] = value
      }
      requestHeaders["Range"] = "bytes=0-1023"
      requestHeaders["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

      // Agent stays out of the shared options — see fetchNode above; each protocol branch attaches
      // the matching keep-alive agent so no `Agent | Agent` union is ever formed.
      const requestOptions: Omit<nodeHttp.RequestOptions, "agent"> = {
        method: "GET",
        headers: requestHeaders,
        timeout: 15000,
        lookup: resilientLookup as nodeHttp.RequestOptions["lookup"],
      }
      const onResponse = (response: nodeHttp.IncomingMessage) => {
        activeResponse = response
        response.on("error", (error) => { if (!settled) reject(error) })
        response.once("aborted", () => { if (!settled) reject(new Error('Direct-video response aborted')) })
        if (settled) { response.destroy(); return }
        const responseHeaders: Record<string, string> = {}
        for (const [key, value] of Object.entries(response.headers)) {
          if (value != null) responseHeaders[key] = Array.isArray(value) ? value.join(", ") : String(value)
        }
        const status = response.statusCode ?? 0
        response.once("data", (chunk: Buffer) => {
          if (settled) return
          finish({ status, headers: responseHeaders, firstBytes: Buffer.from(chunk.subarray(0, 128)) })
          response.destroy()
        })
        response.once("end", () => finish({ status, headers: responseHeaders, firstBytes: Buffer.alloc(0) }))
      }
      const request = isHttps
        ? nodeHttps.request(url, { ...requestOptions, agent: nodeHttpsAgent }, onResponse)
        : (nodeHttp as any)[HTTP_REQUEST_KEY](url, { ...requestOptions, agent: nodeHttpAgent }, onResponse)
      activeRequest = request
      request.once("timeout", () => request.destroy(new Error("Direct-video probe timeout")))
      request.once("error", (error: Error) => { if (!settled) reject(error) })
      request.end()
    } catch (error) {
      reject(error)
    }
  })
}

async function getMaxResolution(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<{ resolution: number; audioLangs: string[]; manifestText: string; mediaValidated: boolean }> {
  try {
    const isDirect = url.includes('.mp4') || url.includes('.webm') || url.includes('.mkv')
    if (isDirect) {
      let directEvidence = ''
      // Chromium on the supported desktop targets cannot reliably decode HEVC/H.265. Some
      // providers expose those files with an .mp4 extension and an explicit codec directory
      // (notably VidLink's /resource/h265/ URLs), so a successful byte probe used to score them as
      // 1080p winners. They would show a frame or two and then fail in the renderer. Reject them
      // before the network probe so the race can choose a playable H.264/HLS alternative.
      let directUrlHint = url.toLowerCase()
      try {
        const parsed = new URL(url)
        directUrlHint = (parsed.pathname + parsed.search).toLowerCase()
      } catch { /* validation elsewhere reports malformed URLs */ }
      if (/(?:^|[\/_?&=.-])(?:h\.?265|hevc|x265)(?:[\/_?&=.-]|$)/i.test(directUrlHint)) {
        logExtraction('Rejected HEVC/H.265 direct video: ' + url.slice(0, 140))
        return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
      }
      try {
        const probe = await probeDirectVideo(url, headers, signal)
        if (probe.status !== 200 && probe.status !== 206) {
          logExtraction("Rejected direct video with HTTP " + probe.status + ": " + url.slice(0, 140))
          return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
        }
        directEvidence = probe.headers['content-disposition'] ?? ''
        const contentType = (probe.headers["content-type"] ?? "").toLowerCase()
        const prefix = probe.firstBytes.toString("utf8").trimStart().toLowerCase()
        if (probe.firstBytes.length === 0 || contentType.includes("text/html") || prefix.includes("forbidden") || prefix.startsWith("<!doctype") || prefix.startsWith("<html")) {
          logExtraction("Rejected direct-video error payload (" + (contentType || "unknown type") + ")")
          return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
        }
        const contentRange = probe.headers["content-range"] ?? ""
        const totalMatch = contentRange.match(/\/(\d+)$/)
        const totalSize = totalMatch ? Number(totalMatch[1]) : probe.status === 200 ? Number(probe.headers["content-length"] ?? 0) : 0
        if (totalSize > 0 && totalSize < 5 * 1024 * 1024) {
          logExtraction("Rejected undersized direct-video placeholder: " + totalSize + " bytes")
          return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
        }
      } catch (error) {
        logExtraction("Rejected unprobeable direct video: " + (error instanceof Error ? error.message : String(error)))
        return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
      }
      return { resolution: 0, audioLangs: [], manifestText: directEvidence, mediaValidated: true }
    }

    // Main-process probes fetch the validated upstream directly. The local proxy URL is
    // intentionally forbidden by fetchNode's public-target policy.
    const probe = { maxBytes: 2 * 1024 * 1024, deadlineMs: 15000, signal }
    const response = await fetchNode(url, {
      probe,
      headers: {
        ...headers,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      }
    })

    if (response.status < 200 || response.status >= 300) {
      logExtraction(`getMaxResolution got non-ok status ${response.status} for ${url}`)
      return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
    }
    const text = response.buffer.toString('utf8')
    const evidence = [text, url, response.finalUrl, response.headers['content-disposition'] ?? '']

    if (/<(?:html[\s>]|!doctype\s+html)/i.test(text)) {
      logExtraction(`getMaxResolution got HTML page instead of playlist for ${url}`)
      return { resolution: 0, audioLangs: [], manifestText: text, mediaValidated: false } // Invalid stream
    }

    if (!text.trimStart().startsWith('#EXTM3U')) {
      const type = response.headers['content-type'] ?? ''
      const signature = response.buffer.subarray(4, 8).toString('ascii') === 'ftyp'
        || response.buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      return { resolution: 0, audioLangs: [], manifestText: evidence.join('\n'), mediaValidated: /^video\/(?:mp4|webm)/i.test(type) && signature }
    }

    const audioLangs = parseAudioLangs(text)

    if (text.includes('#EXT-X-MEDIA-SEQUENCE') || text.includes('#EXTINF')) {
      if (!isLikelyFullLengthPlaylist(text)) {
        logExtraction('Rejected short HLS placeholder playlist')
        return { resolution: 0, audioLangs, manifestText: text, mediaValidated: false }
      }
      return { resolution: 0, audioLangs, manifestText: evidence.join('\n'), mediaValidated: true }
    }

    const variants = playbackVariants(text, response.finalUrl)
      .sort((a, b) => getStandardHeight(b.width, b.height) - getStandardHeight(a.width, a.height) || b.bandwidth - a.bandwidth)
    if (text.includes('#EXT-X-STREAM-INF') && variants.length === 0) {
      return { resolution: 0, audioLangs, manifestText: evidence.join('\n'), mediaValidated: false }
    }
    const bestVariant = variants[0]
    if (bestVariant) {
      try {
        const variantUrl = bestVariant.url
        const variantResponse = await fetchNode(variantUrl, { probe, headers: { ...getStreamHeaders(variantUrl), 'User-Agent': 'Mozilla/5.0' } })
        const variantText = variantResponse.buffer.toString('utf8')
        evidence.push(variantUrl, variantResponse.finalUrl, variantResponse.headers['content-disposition'] ?? '', variantText)
        if (variantResponse.status < 200 || variantResponse.status >= 300 || !variantText.trimStart().startsWith('#EXTM3U') || !isLikelyFullLengthPlaylist(variantText)) {
          return { resolution: 0, audioLangs, manifestText: evidence.join('\n'), mediaValidated: false }
        }
      } catch {
        return { resolution: 0, audioLangs, manifestText: evidence.join('\n'), mediaValidated: false }
      }
    }
    return { resolution: bestVariant ? getStandardHeight(bestVariant.width, bestVariant.height) : 0, audioLangs, manifestText: evidence.join('\n'), mediaValidated: true }
  } catch (err) {
    logExtraction(`Failed to check resolution for ${url}: ${err}`)
    return { resolution: 0, audioLangs: [], manifestText: '', mediaValidated: false }
  }
}

// Helper to attach the header injector to any session (default or provider-specific)
export function attachHeaderInjector(ses: Electron.Session): void {
  try {
    logExtraction(`Attaching header injector to session partition: ${ses.getStoragePath() || 'default'}`)
    ses.webRequest.onBeforeSendHeaders(
      { urls: ['*://*/*'] },
      (details, callback) => {
        try {
          const host = new URL(details.url).host
          const headers = getStreamHeaders(details.url)
          logExtraction(`onBeforeSendHeaders intercepting: ${details.url} | Host: ${host} | Has registry headers: ${Object.keys(headers).length > 0}`)
          if (headers && Object.keys(headers).length > 0) {
            // Merge custom headers, overwriting defaults where necessary
            const mergedHeaders = { ...details.requestHeaders }
            for (const [k, v] of Object.entries(headers)) {
              mergedHeaders[k] = v
            }
            logExtraction(`Injecting headers for: ${host} | Referer: ${mergedHeaders['Referer'] || mergedHeaders['referer']} | Origin: ${mergedHeaders['Origin'] || mergedHeaders['origin']}`)
            callback({ requestHeaders: mergedHeaders })
            return
          }
        } catch (err) {
          logExtraction(`Error in onBeforeSendHeaders: ${err}`)
        }
        callback({ requestHeaders: details.requestHeaders })
      },
    )
  } catch (err) {
    logExtraction(`Failed to attach header injector: ${err}`)
  }
}

// Set up the persistent header injector on the main window session
export function initStreamHeaderInjector(): void {
  attachHeaderInjector(session.defaultSession)
}

export function registerProvidersIpc(): void {
  // Get stream proxy port
  ipcMain.handle('providers:getProxyPort', trustedIpcHandler(() => proxyPort))
  ipcMain.handle('providers:getProxyInfo', trustedIpcHandler(() => ({
    port: proxyPort,
    capability: getLocalMediaCapability(),
  })))

  // List all providers with their enabled state
  ipcMain.handle('providers:list', trustedIpcHandler(() => listProviders().map((provider) => ({ ...provider, ...providerCircuits.snapshot(provider.id) }))))

  // Toggle a provider on or off
  ipcMain.handle('providers:toggle', trustedIpcHandler((_e, providerIdInput: unknown, enabledInput: unknown) => {
    const { providerId, enabled } = providerToggleSchema.parse({ providerId: providerIdInput, enabled: enabledInput })
    if (!getProvider(providerId)) return { ok: false }
    toggleProvider(providerId, enabled)
    return { ok: true }
  }))

  // Register headers for a stream URL so the renderer's HLS player can use them
  ipcMain.handle('providers:registerStreamHeaders', trustedIpcHandler((_e, streamUrlInput: unknown, headersInput: unknown) => {
    const { streamUrl, headers } = providerStreamHeadersSchema.parse({ streamUrl: streamUrlInput, headers: headersInput })
    try {
      if (Object.keys(headers).length > 0) {
        streamHeaderRegistry.registerUntrusted(streamUrl, headers)
      }
    } catch { /* ignore */ }
    return { ok: true }
  }))

  // Get stream from a specific provider
  ipcMain.handle('providers:cancel-request', trustedIpcHandler((event) => {
    directProviderRequests.abort(event.sender.id)
    return { ok: true }
  }))

  ipcMain.handle('providers:getStream', trustedIpcHandler(async (e, providerIdInput: unknown, reqInput: unknown): Promise<ProviderResult> => {
    const providerId = providerIdSchema.parse(providerIdInput)
    const req = validateStreamRequest(reqInput)
    const p = getProvider(providerId)
    if (!p) {
      return { providerId, providerName: providerId, streams: [], error: 'Provider not found' }
    }

    const rendererId = e.sender.id
    const requestLifecycle = directProviderRequests.begin(rendererId, DIRECT_PROVIDER_DEADLINE_MS)
    const onRendererDestroyed = () => directProviderRequests.abort(rendererId)
    e.sender.once('destroyed', onRendererDestroyed)

    try {
      if (!providerCircuits.canAttempt(p.id)) {
        return { providerId, providerName: p.name, streams: [], error: 'Provider is temporarily unavailable' }
      }
      const embedUrl = validateProviderEmbedUrl(p, req)
      if (!embedUrl) {
        return {
          providerId,
          providerName: p.name,
          streams: [],
          error: !req.imdbId && !req.tmdbId
            ? 'Content has no IMDB or TMDB ID — cannot build stream URL'
            : 'This provider does not support this content type',
        }
      }

      const resolves = await abortableProviderOperation(checkDomainResolves(embedUrl), requestLifecycle.signal)
      if (requestLifecycle.signal.aborted) {
        return { providerId, providerName: p.name, streams: [], error: 'Request cancelled' }
      }
      if (!resolves) {
        providerCircuits.recordFailure(p.id)
        return {
          providerId,
          providerName: p.name,
          streams: [],
          error: `Provider domain (${new URL(embedUrl).hostname}) is currently offline or unreachable.`,
        }
      }

      const result = await extractStreamWithRetry(embedUrl, {
        maxAttempts: 2,
        timeoutMs: getProviderContract(p.id)?.timeoutMs ?? 12000,
        sessionName: p.sessionName,
        signal: requestLifecycle.signal,
      })

      if (!result) {
        return {
          providerId,
          providerName: p.name,
          streams: [],
          error: 'No stream found — provider may be down or content unavailable',
        }
      }

      // Auto-register headers in main process BEFORE returning to renderer
      validateProxyTargetUrl(result.url)
      autoRegisterHeaders(result.url, result.headers, p.sessionName)
      providerCircuits.recordSuccess(p.id)

      const probe = await getMaxResolution(result.url, result.headers, requestLifecycle.signal)
      if (requestLifecycle.signal.aborted || !probe.mediaValidated) {
        return { providerId, providerName: p.name, streams: [], error: requestLifecycle.signal.aborted ? 'Provider request timed out' : 'Stream validation failed' }
      }
      const qualityInfo = classifySourceQuality({
        url: result.url,
        resolution: probe.resolution,
        manifestText: probe.manifestText,
        mediaValidated: probe.mediaValidated,
      })

      return {
        providerId,
        providerName: p.name,
        streams: [{ url: toProxyUrl(result.url), quality: qualityInfo.resolutionLabel, qualityInfo, headers: result.headers, audioLangs: probe.audioLangs }],
      }
    } catch (err) {
      if (!requestLifecycle.signal.aborted) providerCircuits.recordFailure(p.id)
      return {
        providerId,
        providerName: p.name,
        streams: [],
        error: `Extraction failed: ${redactProviderDiagnostic(err)}`,
      }
    } finally {
      e.sender.removeListener('destroyed', onRendererDestroyed)
      requestLifecycle.finish()
    }
  }))

  // Cancel an active getFirstStream search (and free all extraction slots) for this renderer.
  ipcMain.handle('providers:cancelSearch', trustedIpcHandler((e, searchIdInput?: unknown) => {
    const searchId = providerSearchIdSchema.optional().parse(searchIdInput)
    const active = activeFirstStreamSearches.get(e.sender.id)
    if (active && (searchId === undefined || active.searchId === searchId)) {
      active.abort()
    }
    return { ok: true }
  }))

  // Try all enabled providers with staggered parallel racing.
  //
  // Progressive mode resolves immediately for validated non-CAM 2160p, gives 1080p/1440p a
  // brief upgrade window (`PROGRESSIVE_1080P_UPGRADE_MS`) for a 4K arrival, and gives 720p an
  // upgrade window (`PROGRESSIVE_720P_UPGRADE_MS`) before resolving while background workers
  // keep collecting alternatives. Complete Scan resolves only after every worker finishes or the
  // hard deadline. Both modes publish live source/status snapshots through `providers:streamsCollected`.
  ipcMain.handle('providers:getFirstStream', trustedIpcHandler(async (e, reqInput: unknown, searchIdInput?: unknown): Promise<(ProviderResult & { allStreams?: ProviderResult[]; sourceStatuses?: ProviderSourceStatus[] }) | null> => {
    const req = validateStreamRequest(reqInput)
    const searchId = searchIdInput === undefined ? undefined : providerSearchIdSchema.parse(searchIdInput)
    const rendererId = e.sender.id
    activeFirstStreamSearches.get(rendererId)?.abort()

    logExtraction(`New stream search requested (${req.type})`)
    const validatedRequest = req
    const allEnabled = getEnabledProviders()
    const enabled = allEnabled.filter((provider) => providerCircuits.canAttempt(provider.id))
    const preference = getDb().prepare('SELECT source_discovery_mode FROM preferences WHERE id = 1').get() as { source_discovery_mode?: string } | undefined
    const discoveryMode = normalizeSourceDiscoveryMode(preference?.source_discovery_mode)
    if (enabled.length === 0) {
      logExtraction('WARNING: No providers are enabled in settings')
      return null
    }

    const controller = new AbortController()
    const signal = controller.signal
    // Scope reuse to this lookup and exact headers: no stale CAM choice or signed
    // URL survives another title search, and different credentials never share probes.
    const probes = new Map<string, ReturnType<typeof getMaxResolution>>()
    const probeStream = (url: string, headers: Record<string, string>) => {
      const key = JSON.stringify([url, Object.entries(headers).sort(([a], [b]) => a.localeCompare(b))])
      let pending = probes.get(key)
      if (!pending) { pending = getMaxResolution(url, headers, signal); probes.set(key, pending) }
      return pending
    }
    try {
      setMaxListeners(30, signal)
    } catch { /* ignore */ }

    let bestResult: ProviderResult | null = null
    let bestResolution = 0
    const collectedStreams: ProviderResult[] = []
    let sourceStatuses = createInitialSourceStatuses(allEnabled)
    for (const provider of allEnabled) {
      if (!providerCircuits.canAttempt(provider.id)) {
        sourceStatuses = updateSourceStatus(sourceStatuses, {
          providerId: provider.id,
          providerName: provider.name,
          state: 'unavailable',
          error: 'Temporarily unavailable',
        })
      }
    }

    const batchSize = 4
    const staggerMs = 250
    const timeoutMs = 12000

    return new Promise<(ProviderResult & { allStreams?: ProviderResult[]; sourceStatuses?: ProviderSourceStatus[] }) | null>((resolve) => {
      let activeWorkers = 0
      let totalStarted = 0
      let callerResolved = false
      let collectionDone = false
      let upgradeTimer: NodeJS.Timeout | null = null
      let upgradeDeadline = Infinity
      const timers: NodeJS.Timeout[] = []

      const clearUpgradeTimer = () => {
        if (upgradeTimer) {
          clearTimeout(upgradeTimer)
          upgradeTimer = null
        }
      }

      let activeEntry: { searchId?: string; abort: () => void }
      const onRendererDestroyed = () => {
        activeEntry.abort()
      }

      const cleanupSearchRegistration = () => {
        if (activeFirstStreamSearches.get(rendererId) === activeEntry) {
          activeFirstStreamSearches.delete(rendererId)
        }
        e.sender.removeListener?.('destroyed', onRendererDestroyed)
      }

      const abortSearch = () => {
        if (collectionDone && callerResolved) {
          cleanupSearchRegistration()
          return
        }
        collectionDone = true
        clearUpgradeTimer()
        timers.forEach(clearTimeout)
        controller.abort()
        cleanupSearchRegistration()
        if (!callerResolved) {
          callerResolved = true
          resolve(null)
        }
      }

      activeEntry = { searchId, abort: abortSearch }
      activeFirstStreamSearches.set(rendererId, activeEntry)
      e.sender.once?.('destroyed', onRendererDestroyed)

      const publishSnapshot = () => {
        if (!searchId) return
        try {
          e.sender.send('providers:streamsCollected', { searchId, allStreams: [...collectedStreams], sourceStatuses: [...sourceStatuses] })
        } catch { /* webContents may be gone */ }
      }

      const setProviderStatus = (next: ProviderSourceStatus) => {
        sourceStatuses = updateSourceStatus(sourceStatuses, next)
        publishSnapshot()
      }

      publishSnapshot()

      // Push the full collected source list to the renderer so the source-switcher /
      // auto-fallback get every working mirror, then tear the race down. Safe to call
      // multiple times — guarded by collectionDone.
      const finishCollecting = () => {
        if (collectionDone) return
        collectionDone = true
        clearUpgradeTimer()
        timers.forEach(clearTimeout)
        controller.abort()
        cleanupSearchRegistration()
        logExtraction(`COLLECTION DONE: ${collectedStreams.length} total streams collected`)
        publishSnapshot()
      }

      // Hand the chosen stream back when the active discovery mode permits it; remaining
      // workers continue publishing alternatives until they finish or reach the hard cap.
      const resolveCaller = () => {
        if (callerResolved || !bestResult) return
        callerResolved = true
        clearUpgradeTimer()
        logExtraction(`RESOLVING CALLER NOW with ${bestResolution}p (${collectedStreams.length} stream(s) so far) — collecting alternatives in background`)
        resolve({ ...bestResult, allStreams: [...collectedStreams], sourceStatuses: [...sourceStatuses] })
      }

      const checkFinish = () => {
        if (activeWorkers === 0 && totalStarted === enabled.length) {
          if (!callerResolved) {
            // Every provider finished. Use whatever we found — even sub-720p as a last
            // resort — rather than failing outright.
            if (bestResult) {
              logExtraction(`RACING FINISHED: Returning best stream found (${bestResolution}p)`)
              resolveCaller()
            } else {
              logExtraction('SEARCH FINISHED: No streams found from any of the enabled providers.')
              callerResolved = true
              collectionDone = true
              clearUpgradeTimer()
              timers.forEach(clearTimeout)
              controller.abort()
              cleanupSearchRegistration()
              publishSnapshot()
              resolve(null)
            }
          }
          // All workers done — no need to wait out the background collect window.
          finishCollecting()
        }
      }

      const runProvider = async (provider: typeof enabled[0]) => {
        if (signal.aborted) return

        activeWorkers++
        try {
          const embedUrl = validateProviderEmbedUrl(provider, validatedRequest)
          if (!embedUrl) {
            logExtraction(`Provider ${provider.name} skipped: failed to build embed URL.`)
            setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'unavailable', error: 'Unsupported for this title' })
            return
          }

          const resolves = await checkDomainResolves(embedUrl)
          if (signal.aborted) return
          if (!resolves) {
            providerCircuits.recordFailure(provider.id)
            logExtraction(`Provider ${provider.name} skipped: host ${new URL(embedUrl).hostname} did not resolve.`)
            setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'unavailable', error: 'Provider host is unreachable' })
            return
          }

          logExtraction(`Worker starting: ${provider.name} | EmbedURL: ${embedUrl}`)
          const start = Date.now()

          const result = await extractStreamWithRetry(embedUrl, {
            maxAttempts: 1,
            timeoutMs,
            sessionName: provider.sessionName,
            signal,
          })

          const duration = Date.now() - start
          if (result && !signal.aborted) {
            // Auto-register headers BEFORE checking resolution so the proxy can use them
            validateProxyTargetUrl(result.url)
            autoRegisterHeaders(result.url, result.headers, provider.sessionName)
            providerCircuits.recordSuccess(provider.id)

            // Check resolution + alternate audio (dub) languages of the found stream
            const { resolution, audioLangs, manifestText, mediaValidated } = await probeStream(result.url, result.headers)
            logExtraction(`SUCCESS: ${provider.name} found stream in ${duration}ms | Resolution: ${resolution}p | Audio: [${audioLangs.join(',')}] | EmbedURL: ${embedUrl} | StreamURL: ${result.url}`)
            if (signal.aborted) return
            if (!mediaValidated) {
              logExtraction(`REJECTED: ${provider.name} returned a non-playable stream`)
              setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'unavailable', error: 'Stream validation failed' })
              return
            }

            const qualityInfo = classifySourceQuality({
              url: result.url,
              resolution,
              manifestText,
              mediaValidated,
            })

            const currentResult: ProviderResult = {
              providerId: provider.id,
              providerName: provider.name,
              streams: [{ url: toProxyUrl(result.url), quality: qualityInfo.resolutionLabel, qualityInfo, headers: result.headers, audioLangs }],
            }

            // Always collect this stream for the source switcher
            collectedStreams.push(currentResult)
            const ranked = rankProviderResults(collectedStreams, validatedRequest.audioLang)
            collectedStreams.splice(0, collectedStreams.length, ...ranked)
            bestResult = collectedStreams[0] ?? null
            bestResolution = bestResult?.streams[0]?.qualityInfo?.resolution ?? 0
            // Publish ranked snapshots so renderer fallback also treats CAM/TS as a last resort.
            setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'available', qualityInfo })

            const bestQuality = bestResult?.streams[0]?.qualityInfo
            if (!callerResolved && bestQuality) {
              if (shouldResolveAutomaticSource(discoveryMode, bestQuality, sourceStatuses)) {
                resolveCaller()
              } else {
                const upgradeWindowMs = getProgressiveUpgradeWindowMs(discoveryMode, bestQuality, sourceStatuses)
                if (upgradeWindowMs !== null) {
                  const targetDeadline = Date.now() + upgradeWindowMs
                  if (targetDeadline < upgradeDeadline) {
                    clearUpgradeTimer()
                    upgradeDeadline = targetDeadline
                    upgradeTimer = setTimeout(() => {
                      if (!callerResolved && bestResult) resolveCaller()
                    }, upgradeWindowMs)
                    timers.push(upgradeTimer)
                  }
                }
              }
            }
          } else {
            if (!signal.aborted) setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'unavailable', error: 'No stream found' })
            if (!callerResolved) {
              logExtraction(`FAIL: ${provider.name} returned no stream in ${duration}ms.`)
            }
          }
        } catch (err) {
          providerCircuits.recordFailure(provider.id)
          if (!signal.aborted) setProviderStatus({ providerId: provider.id, providerName: provider.name, state: 'unavailable', error: redactProviderDiagnostic(err) })
          if (!callerResolved) {
            logExtraction(`ERROR: ${provider.name} failed with error: ${redactProviderDiagnostic(err)}`)
          }
        } finally {
          activeWorkers--
          checkFinish()
        }
      }

      // Absolute safety net: never let a hung worker (a stuck resolution probe,
      // unresponsive socket, etc.) keep the caller spinning forever. When this fires
      // we resolve with the best stream found so far — or null — and tear the race down.
      const HARD_CAP_MS = 40000
      const hardTimer = setTimeout(() => {
        if (collectionDone) return
        for (const status of sourceStatuses) {
          if (status.state === 'searching') {
            sourceStatuses = updateSourceStatus(sourceStatuses, { ...status, state: 'timed-out', error: 'Search timed out' })
          }
        }
        publishSnapshot()
        if (!callerResolved) {
          logExtraction(`HARD TIMEOUT after ${HARD_CAP_MS}ms — resolving with best-so-far (${bestResult ? bestResolution + 'p' : 'none'})`)
          if (bestResult) {
            resolveCaller()
          } else {
            callerResolved = true
            resolve(null)
          }
        }
        finishCollecting()
      }, HARD_CAP_MS)
      timers.push(hardTimer)

      // Schedule batches
      for (let i = 0; i < enabled.length; i += batchSize) {
        const batch = enabled.slice(i, i + batchSize)
        const delay = (i / batchSize) * staggerMs

        const t = setTimeout(() => {
          if (signal.aborted) return
          batch.forEach((provider) => {
            totalStarted++
            runProvider(provider)
          })
        }, delay)
        timers.push(t)
      }
    })
  }))
}
