import { app, BrowserWindow, session } from 'electron'
import { isExtractorRequestAllowed } from './egress-policy.js'
import { promises as fsPromises } from 'fs'
import { join } from 'path'
import { reclaimOversizedLog, rotateLogIfNeeded } from '../diagnostics.js'
import { resilientLookup } from '../providers/resilient-dns.js'
import { ExtractionSlotLimiter } from './slot-limiter.js'
import { teardownExtractionResources } from './resource-lifecycle.js'
import { startFilteringProxy } from './filtering-proxy.js'

// Extraction logging keeps full provider URLs on purpose: it is the only way to diagnose a
// provider that stops resolving, and it never leaves the machine (the Settings diagnostic report
// is built from the separate redacted diagnostics log, not from this file). It is bounded and
// rotated so it cannot grow without limit — earlier builds reached tens of megabytes.
const MAX_EXTRACTION_LOG_BYTES = 2 * 1024 * 1024

const logQueue: string[] = []
let isWritingLog = false
let reclaimedLegacyLog = false

function logExtraction(msg: string) {
  logQueue.push(`[${new Date().toISOString()}] ${msg}\n`)
  if (logQueue.length > 1000) {
    logQueue.shift()
  }
  triggerLogWrite()
}

function triggerLogWrite() {
  if (isWritingLog || logQueue.length === 0) return
  isWritingLog = true

  const chunks: string[] = []
  while (logQueue.length > 0) {
    chunks.push(logQueue.shift()!)
  }
  const content = chunks.join('')
  const logPath = join(app.getPath('userData'), 'extraction.log')

  if (!reclaimedLegacyLog) {
    reclaimedLegacyLog = true
    reclaimOversizedLog(logPath, MAX_EXTRACTION_LOG_BYTES)
  }
  rotateLogIfNeeded(logPath, Buffer.byteLength(content), MAX_EXTRACTION_LOG_BYTES)

  fsPromises.appendFile(logPath, content, 'utf8')
    .catch(() => {})
    .finally(() => {
      isWritingLog = false
      if (logQueue.length > 0) {
        process.nextTick(triggerLogWrite)
      }
    })
}

export interface ExtractedStream {
  url: string
  headers: Record<string, string>
}

// Patterns that identify HLS/MP4 stream URLs
const STREAM_PATTERNS = [
  /\.m3u8(\?[^"'\s]*)?$/i,
  /\.mp4(\?[^"'\s]*)?$/i,
  /\.webm(\?[^"'\s]*)?$/i,
  /\/playlist\.m3u8/i,
  /\/master\.m3u8/i,
  /\/index\.m3u8/i,
  /\/manifest\.m3u8/i,
  /application\/x-mpegurl/i,
]

// Domains to cancel (ads, trackers, and defunct/dead providers).
// NOTE: hd4u.sbs is VidSrc.rip's player domain — do NOT add it here again.
// Blocking it prevents VidSrc.rip from ever loading its player and extracting a stream.
const BLOCKED_HOSTS = [
  'google-analytics.com', 'googletagmanager.com', 'doubleclick.net',
  'googlesyndication.com', 'amazon-adsystem.com', 'facebook.com',
  'analytics.', 'stats.', 'tracking.', 'popads.net', 'popcash.net',
  'bulsis.net', 'crewtv.net',
  'exoclick.com', 'juicyads.com', 'adsterra.com', 'propellerads.com',
  'acscdn.com', 'histats.com', 'mc.yandex.ru', 'hotjar.com',
  'youtube.com', 'googlevideo.com', 'ytimg.com', 'youtube-nocookie.com',
]

// Cache DNS resolution results with a 3-minute TTL.
// Without a TTL, a single transient DNS failure permanently blacklists a CDN host
// for the entire app session, causing legitimate providers to always time out.
const hostResolutionCache = new Map<string, { ok: boolean; expiresAt: number }>()
const HOST_RESOLUTION_TTL_MS = 3 * 60 * 1000
const MAX_HOST_RESOLUTION_CACHE = 512

function cacheHostResolution(host: string, ok: boolean, expiresAt: number): void {
  const now = Date.now()
  if (!hostResolutionCache.has(host) && hostResolutionCache.size >= MAX_HOST_RESOLUTION_CACHE) {
    for (const [key, entry] of hostResolutionCache) {
      if (entry.expiresAt <= now) hostResolutionCache.delete(key)
    }
    while (hostResolutionCache.size >= MAX_HOST_RESOLUTION_CACHE) {
      const oldest = hostResolutionCache.keys().next().value
      if (oldest === undefined) break
      hostResolutionCache.delete(oldest)
    }
  }
  hostResolutionCache.set(host, { ok, expiresAt })
}
const MAX_EXTRACTION_WINDOWS = 8
const activeExtractionWindows = new Set<BrowserWindow>()
const extractionSlots = new ExtractionSlotLimiter(MAX_EXTRACTION_WINDOWS)
const filteringProxyUrl = startFilteringProxy()

function isStreamUrl(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com') || host.includes('googlevideo.com')) {
      return false
    }
    const path = u.pathname + u.search
    return STREAM_PATTERNS.some((p) => p.test(path))
  } catch {
    return false
  }
}

function isStreamContentType(contentType: string): boolean {
  return (
    contentType.includes('application/x-mpegurl') ||
    contentType.includes('application/vnd.apple.mpegurl') ||
    contentType.includes('video/mp4') ||
    contentType.includes('video/webm')
  )
}

const BLOCKED_EXTENSIONS = [
  '.css', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.webp', '.avif',
  '.woff', '.woff2', '.ttf', '.otf', '.eot'
]

function shouldBlock(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname
    if (BLOCKED_HOSTS.some((d) => host.includes(d))) return true
    
    const cached = hostResolutionCache.get(host)
    const now = Date.now()
    if (cached && cached.expiresAt > now) {
      if (!cached.ok) return true
    } else {
      // Assume resolvable until DNS lookup completes; update cache asynchronously.
      cacheHostResolution(host, true, now + HOST_RESOLUTION_TTL_MS)
      resilientLookup(host, {}, (err) => {
        cacheHostResolution(host, !err, Date.now() + HOST_RESOLUTION_TTL_MS)
      })
    }

    const pathname = parsed.pathname.toLowerCase()
    if (BLOCKED_EXTENSIONS.some((ext) => pathname.endsWith(ext))) return true
    
    return false
  } catch {
    return false
  }
}

function cleanHeaders(raw: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    // Skip headers that cause CORS issues when added manually
    const lower = k.toLowerCase()
    if (['origin', 'host', 'content-length', 'transfer-encoding'].includes(lower)) continue
    out[k] = Array.isArray(v) ? v[0]! : v
  }
  return out
}

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
]

export async function extractStream(
  embedUrl: string,
  options: {
    timeoutMs?: number
    sessionName?: string  // persistent session key (e.g. 'provider-vidsrc')
    attempt?: number
    signal?: AbortSignal
  } = {},
): Promise<ExtractedStream | null> {
  const { timeoutMs = 30000, attempt = 0, signal } = options

  const releaseSlot = await extractionSlots.acquire(signal)
  if (!releaseSlot) return null

  return new Promise<ExtractedStream | null>((resolve) => {
    if (signal?.aborted) {
      resolve(null)
      return
    }

    let setupFailed = false
    let cleanupSession: ReturnType<typeof session.fromPartition> | null = null
    let cleanupWindow: BrowserWindow | null = null
    let cleanupClickInterval: ReturnType<typeof setInterval> | null = null
    let cleanupDomReadyTimer: ReturnType<typeof setTimeout> | null = null
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null
    let cleanupAbort: (() => void) | null = null

    try {

    // Always use ephemeral partition for every extraction to avoid cookie/localStorage state pollution
    // (e.g. providers resuming/redirecting to the wrong episode based on previous plays)
    const partition = `providers-${Date.now()}-${Math.random().toString(36).slice(2)}`

    const providerSession = session.fromPartition(partition)
    cleanupSession = providerSession
    providerSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    providerSession.on('will-download', (_event, item) => item.cancel())

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      frame: false,
      transparent: true,
      skipTaskbar: true,
      webPreferences: {
        session: providerSession,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        contextIsolation: true,
        sandbox: true,
        webviewTag: false,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        webSecurity: true,
        javascript: true,
        images: false,
        backgroundThrottling: false,
      },
    })
    cleanupWindow = win
    win.webContents.setAudioMuted(true)

    activeExtractionWindows.add(win)

    const preventOpaqueNavigation = (event: Electron.Event, targetUrl: string) => {
      try {
        const parsed = new URL(targetUrl)
        const allowed = parsed.protocol === 'https:' || parsed.protocol === 'http:' || targetUrl === 'about:blank'
        if (!allowed) event.preventDefault()
      } catch {
        event.preventDefault()
      }
    }
    win.webContents.on('will-navigate', preventOpaqueNavigation)
    const frameNavigationEvents = win.webContents as unknown as { on: (event: 'will-frame-navigate', listener: typeof preventOpaqueNavigation) => void }
    frameNavigationEvents.on('will-frame-navigate', preventOpaqueNavigation)

    win.webContents.setWindowOpenHandler((details) => {
      logExtraction(`[Extractor] Blocked popup window: ${details.url}`)
      return { action: 'deny' }
    })

    let done = false

    const sendCenterClick = () => {
      if (done || win.isDestroyed()) return
      try {
        logExtraction(`[Extractor] Simulating click at center (640, 360) for ${embedUrl}`)
        win.webContents.sendInputEvent({ type: 'mouseDown', x: 640, y: 360, button: 'left', clickCount: 1 })
        win.webContents.sendInputEvent({ type: 'mouseUp', x: 640, y: 360, button: 'left', clickCount: 1 })
      } catch {}
    }

    win.webContents.on('dom-ready', () => {
      if (done) return
      if (cleanupDomReadyTimer) clearTimeout(cleanupDomReadyTimer)
      cleanupDomReadyTimer = setTimeout(() => {
        cleanupDomReadyTimer = null
        sendCenterClick()
      }, 250)
    })
    win.webContents.on('did-finish-load', sendCenterClick)

    const clickInterval = setInterval(sendCenterClick, 1200)
    cleanupClickInterval = clickInterval

    const onAbort = () => {
      finish(null)
    }
    cleanupAbort = onAbort

    if (signal) {
      signal.addEventListener('abort', onAbort)
    }

    const finish = (result: ExtractedStream | null) => {
      if (done || setupFailed) return
      done = true
      clearInterval(clickInterval)
      if (cleanupDomReadyTimer) {
        clearTimeout(cleanupDomReadyTimer)
        cleanupDomReadyTimer = null
      }
      clearTimeout(timer)
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      // Remove listeners before destroy to avoid spurious calls
      try { providerSession.webRequest.onSendHeaders(null as any) } catch { /* ignore */ }
      try { providerSession.webRequest.onHeadersReceived(null as any) } catch { /* ignore */ }
      try { providerSession.webRequest.onBeforeRequest(null as any) } catch { /* ignore */ }
      // Destroy outside Chromium's navigation/webRequest callback stack. Synchronous teardown
      // during a failed frame navigation can trip Chromium's opaque-origin SiteInfo checks.
      setImmediate(() => {
        void teardownExtractionResources(win, activeExtractionWindows, providerSession)
          .finally(() => resolve(result))
      })
    }

    // PRIMARY: onSendHeaders gives us URL + request headers simultaneously
    providerSession.webRequest.onSendHeaders(
      { urls: ['*://*/*'] },
      (details) => {
        if (done) return
        if (isStreamUrl(details.url)) {
          finish({
            url: details.url,
            headers: cleanHeaders(details.requestHeaders),
          })
        }
      },
    )

    // SECONDARY: detect via response Content-Type (catches URLs without .m3u8 extension)
    providerSession.webRequest.onHeadersReceived(
      { urls: ['*://*/*'] },
      (details, callback) => {
        if (!done) {
          const ct = (details.responseHeaders?.['content-type'] ?? details.responseHeaders?.['Content-Type'] ?? []).join('')
          if (isStreamContentType(ct) && details.url.startsWith('http')) {
            try {
              const u = new URL(details.url)
              const host = u.hostname
              if (host.includes('youtube.com') || host.includes('youtube-nocookie.com') || host.includes('googlevideo.com')) {
                callback({ responseHeaders: details.responseHeaders })
                return
              }
            } catch {}
            finish({ url: details.url, headers: {} })
          }
        }
        callback({ responseHeaders: details.responseHeaders })
      },
    )

    // TERTIARY: cancel ad/tracker requests to speed up loading
    providerSession.webRequest.onBeforeRequest(
      { urls: ['*://*/*'] },
      (details, callback) => {
        logExtraction(`[Request] ${details.url}`)
        if (shouldBlock(details.url)) {
          callback({ cancel: true })
          return
        }
        void isExtractorRequestAllowed(details.url)
          .then((allowed) => callback({ cancel: !allowed }))
          .catch(() => callback({ cancel: true }))
      },
    )

    const timer = setTimeout(() => finish(null), timeoutMs)
    cleanupTimer = timer

    win.webContents.setUserAgent(USER_AGENTS[attempt % USER_AGENTS.length]!)

    void filteringProxyUrl
      .then(async (proxyRules) => {
        await providerSession.setProxy({ proxyRules, proxyBypassRules: '<-loopback>' })
        if (done) return
        await win.loadURL(embedUrl, { httpReferrer: new URL(embedUrl).origin })
      })
      .catch((err) => {
        logExtraction(`[Extractor] loadURL failed for ${embedUrl} with error: ${String(err)}`)
        finish(null)
      })

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      logExtraction(`[Extractor] did-fail-load for ${validatedURL} | code: ${errorCode} | desc: ${errorDescription} | isMainFrame: ${isMainFrame}`)
      const isMain = isMainFrame === true || validatedURL === embedUrl || validatedURL === (embedUrl + '/')
      if (isMain) {
        finish(null)
      }
    })

    win.on('closed', () => {
      logExtraction(`[Extractor] Window closed for ${embedUrl}`)
      finish(null)
    })
    } catch {
      setupFailed = true
      if (cleanupClickInterval) clearInterval(cleanupClickInterval)
      if (cleanupDomReadyTimer) {
        clearTimeout(cleanupDomReadyTimer)
        cleanupDomReadyTimer = null
      }
      if (cleanupTimer) clearTimeout(cleanupTimer)
      if (signal && cleanupAbort) signal.removeEventListener('abort', cleanupAbort)
      if (cleanupSession) {
        try { cleanupSession.webRequest.onSendHeaders(null as any) } catch { /* ignore */ }
        try { cleanupSession.webRequest.onHeadersReceived(null as any) } catch { /* ignore */ }
        try { cleanupSession.webRequest.onBeforeRequest(null as any) } catch { /* ignore */ }
      }
      setImmediate(() => {
        if (cleanupWindow && cleanupSession) {
          void teardownExtractionResources(cleanupWindow, activeExtractionWindows, cleanupSession)
            .finally(() => resolve(null))
        } else if (cleanupSession) {
          void cleanupSession.clearStorageData().catch(() => {}).finally(() => resolve(null))
        } else {
          resolve(null)
        }
      })
    }
  }).finally(releaseSlot)
}

// Try extraction with retries and optional session rotation
export async function extractStreamWithRetry(
  embedUrl: string,
  options: {
    maxAttempts?: number
    timeoutMs?: number
    sessionName?: string
    signal?: AbortSignal
  } = {},
): Promise<ExtractedStream | null> {
  const { maxAttempts = 2, timeoutMs = 30000, sessionName, signal } = options

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) return null
    const result = await extractStream(embedUrl, { timeoutMs, sessionName, attempt, signal })
    if (result) return result
    if (attempt < maxAttempts - 1) {
      // Brief pause before retry
      await new Promise((r) => {
        if (signal?.aborted) {
          r(null)
          return
        }
        let timer: ReturnType<typeof setTimeout> | undefined
        const onAbort = () => {
          if (timer) clearTimeout(timer)
          r(null)
        }
        timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort)
          r(null)
        }, 1000)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
  }
  return null
}
