import { ipcMain } from 'electron'
import http from 'http'
import { createServer } from 'http'
import { spawn, type ChildProcess } from 'child_process'
import { join, isAbsolute } from 'path'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { FFMPEG_BIN } from '../ffmpeg.js'
import type { StreamRequest, ProviderResult } from '../providers/interface.js'
import { classifySourceQuality } from '../providers/source-quality.js'
import {
  audioLanguageSchema,
  magnetUriSchema,
  validateStreamRequest,
} from '../providers/contracts.js'
import {
  isAuthorizedLocalMediaRequest,
  isPermittedLocalMediaMethod,
  withLocalMediaCapability,
} from '../providers/local-media-capability.js'
import { TorrentCacheLifecycle, probeTorrentAudio } from '../providers/torrent-cache-lifecycle.js'
import { trustedIpcHandler } from './security.js'
import { bindTorrentDownloadSource, isLiveTorrentFile } from '../providers/torrent-download-source.js'

// ───────────────────────────────────────────────────────────────────────────
// Free, built-in P2P (BitTorrent) dub pipeline — the way Stremio's own server works.
//
// Embed providers are overwhelmingly English; dubbed audio (Spanish/Latino, French, …) lives
// in torrent RELEASES. Reliable debrid services are all paid, so instead of a subscription we
// stream the torrent directly with an in-process WebTorrent client: discover releases via
// Torrentio (by IMDB id), and when the user picks one, download it SEQUENTIALLY and serve the
// video file to the player over localhost. No key, no third-party resolver.
//
// CONSTRAINTS (see DN entry):
//  - KokoMovie's player is Chromium/HTML5 <video>. MP4/WebM stream directly (seekable); other
//    containers (MKV/AVI/MOV — most dubbed releases) are REMUXED on the fly with bundled ffmpeg
//    (copy H.264 video + transcode audio to AAC) into fragmented MP4. HEVC/x265 stays filtered
//    out at discovery (can't be copied; too heavy to re-encode live).
//  - P2P joins the swarm with the user's IP. This is surfaced in Settings (VPN recommended).
// ───────────────────────────────────────────────────────────────────────────

const TORRENTIO = 'https://torrentio.strem.fun'

// Public trackers appended to magnets to widen peer discovery (Torrentio only gives infoHash, and
// DHT-only bootstrapping is slow). A broad, current set of high-traffic UDP/HTTPS trackers — the
// more we announce to, the faster (and more reliably) peers are found, which is the whole game for
// getting a Spanish/Latino release to actually start. Curated from ngosang/trackerslist (best).
const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.moeking.me:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker1.bt.moack.co.kr:80/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://tracker-udp.gbitt.info:80/announce',
  'udp://uploads.gamecoast.net:6969/announce',
  'https://tracker.tamersunion.org:443/announce',
  'https://tracker.gbitt.info:443/announce',
]

function log(msg: string) { console.log(`[torrent] ${msg}`) }

// ── Language + quality parsing from a Torrentio release title ────────────────
const FLAG_LANG: Record<string, string> = {
  '🇪🇸': 'es', '🇲🇽': 'es', '🇦🇷': 'es', '🇨🇴': 'es', '🇨🇱': 'es', '🇵🇪': 'es', '🇻🇪': 'es',
  '🇫🇷': 'fr', '🇮🇹': 'it', '🇩🇪': 'de', '🇧🇷': 'pt', '🇵🇹': 'pt', '🇷🇺': 'ru',
  '🇯🇵': 'ja', '🇰🇷': 'ko', '🇮🇳': 'hi', '🇨🇳': 'zh', '🇸🇦': 'ar', '🇹🇷': 'tr', '🇵🇱': 'pl',
  '🇳🇱': 'nl', '🇬🇧': 'en', '🇺🇸': 'en',
}
const KEYWORD_LANG: Array<[RegExp, string]> = [
  [/\b(latino|latin|latam|lat|castellano|cast|espa[nñ]ol|spanish|esp)\b/i, 'es'],
  [/\b(english|eng)\b/i, 'en'],
  [/\b(truefrench|french|vff|vf2?|vfi|vfq)\b/i, 'fr'],
  [/\b(italian|ita)\b/i, 'it'],
  [/\b(german|deutsch|ger)\b/i, 'de'],
  [/\b(portugu[eê]s|portuguese|dublado)\b/i, 'pt'],
  [/\b(russian|rus)\b/i, 'ru'],
  [/\b(hindi|hin)\b/i, 'hi'],
  [/\b(japanese|jap|jpn)\b/i, 'ja'],
  [/\b(korean|kor)\b/i, 'ko'],
]
const SUBTITLE_ONLY_PATTERN = /\b(?:multi[\s._-]*subs?|subtitulado(?:[\s._-]+(?:en[\s._-]+)?(?:esp|espa[nñ]ol|lat|latino|ing|eng|fr|french|ita|pt))?|subtitled(?:[\s._-]+(?:in[\s._-]+)?(?:spanish|english|french|italian|portuguese))?|vose|vostfr|sub[\s._-]*(?:esp|espa[nñ]ol|lat|latino|ing|eng|fr|french|ita|pt)|(?:esp|lat|eng|fr)[\s._-]*subs?)\b/gi
const EXPLICIT_DUB_AUDIO_PATTERN = /\b(multi(?:[\s._-]*audio)?|dual(?:[\s._-]*audio)?|dub(?:bed|lado)?|latino|latam|castellano|espa[nñ]ol|truefrench|vff|vfq|vfi|vf2)\b/i

function parseLangs(title: string): string[] {
  const out = new Set<string>()
  const audioText = title.replace(SUBTITLE_ONLY_PATTERN, ' ')
  const matchedFlags = Object.keys(FLAG_LANG).filter((flag) => title.includes(flag))
  const ignoreNonEnglishFlags = matchedFlags.length >= 3 && !EXPLICIT_DUB_AUDIO_PATTERN.test(audioText)
  for (const flag of matchedFlags) {
    const code = FLAG_LANG[flag]!
    if (!ignoreNonEnglishFlags || code === 'en') out.add(code)
  }
  for (const [re, code] of KEYWORD_LANG) if (re.test(audioText)) out.add(code)
  return [...out]
}
function parseQuality(text: string): string {
  if (/2160p|\b4k\b|uhd/i.test(text)) return '2160p'
  if (/1080p/i.test(text)) return '1080p'
  if (/720p/i.test(text)) return '720p'
  if (/480p/i.test(text)) return '480p'
  return 'auto'
}
function parseSeeders(title: string): number {
  const m = title.match(/👤\s*(\d+)/)
  return m ? parseInt(m[1]!, 10) : 0
}
function isLikelyHevc(text: string): boolean { return /\b(x265|h\.?265|hevc)\b/i.test(text) }
function isUnsupportedTorrentVideo(text: string): boolean { return isLikelyHevc(text) || /\b(av1|3d|cam|telesync|hdts)\b/i.test(text) }
const PRIORITY_TORRENT_LANGS = ['en', 'es', 'fr', 'it', 'de', 'pt', 'ru', 'ja', 'ko', 'hi', 'zh', 'ar', 'tr', 'pl', 'nl'] as const
function priorityLangs(langs: string[]): string[] { return PRIORITY_TORRENT_LANGS.filter((lang) => langs.includes(lang)) }
const TORRENT_LANG_NAMES: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', it: 'Italian', de: 'German', pt: 'Portuguese',
  ru: 'Russian', ja: 'Japanese', ko: 'Korean', hi: 'Hindi', zh: 'Chinese', ar: 'Arabic',
  tr: 'Turkish', pl: 'Polish', nl: 'Dutch',
}

// ISO 639-1 (2-letter, how the UI tracks languages) → ISO 639-2 tags (how MKV audio streams are
// labelled). Both 639-2/B (e.g. "fre", "ger") and /T ("fra", "deu") variants are listed because
// releases use either. Used to map ffmpeg to the audio stream the user actually asked for.
const ISO3: Record<string, string[]> = {
  en: ['eng'], es: ['spa'], fr: ['fre', 'fra'], it: ['ita'], de: ['ger', 'deu'],
  pt: ['por'], ru: ['rus'], ja: ['jpn'], ko: ['kor'], hi: ['hin'],
  zh: ['chi', 'zho'], ar: ['ara'], tr: ['tur'], pl: ['pol'], nl: ['dut', 'nld'],
}
// Reverse of ISO3, plus the 2-letter codes themselves, so a tag read off a real audio stream
// ("spa", "es", "fra") normalises to the 2-letter code the UI speaks.
const TAG_TO_LANG: Record<string, string> = (() => {
  const out: Record<string, string> = {}
  for (const [two, threes] of Object.entries(ISO3)) {
    out[two] = two
    for (const three of threes) out[three] = two
  }
  return out
})()
function normalizeStreamTag(tag: string): string {
  const raw = (tag || '').toLowerCase().trim()
  if (!raw) return ''
  const direct = TAG_TO_LANG[raw] ?? TAG_TO_LANG[raw.split(/[-_]/)[0] ?? '']
  if (direct) return direct
  if (raw === 'und' || raw === 'unk') return ''
  const cleaned = raw.replace(SUBTITLE_ONLY_PATTERN, ' ')
  for (const [re, code] of KEYWORD_LANG) {
    if (re.test(cleaned)) return code
  }
  return ''
}

// ffmpeg -map args that put the user's requested dub FIRST in the output (the track Chromium
// plays by default), with a:0 appended as a guaranteed-audio fallback for releases whose audio
// streams carry no language metadata. Returns [] when no language is requested → ffmpeg's default
// stream selection (best single audio) is kept, matching the original behaviour.
function audioMapArgs(audioLang: string, audioStreamIndex: number | null = null): string[] {
  const want = (audioLang || '').toLowerCase().split(/[-_]/)[0] ?? ''
  if (!want) return []
  // Once the resolver has inspected the real container, select that exact stream. This mirrors
  // native players such as mpv selecting an audio track ID and avoids language-tag ambiguity.
  if (audioStreamIndex !== null) return ['-map', '0:v:0?', '-map', `0:${audioStreamIndex}`]
  const tags = [...new Set([...(ISO3[want] ?? []), want])]
  const args = ['-map', '0:v:0?']
  for (const tag of tags) args.push('-map', `0:a:m:language:${tag}:?`)
  args.push('-map', '0:a:0?') // fallback: always have audio even if no language tag matched
  return args
}

// ── What the release ACTUALLY contains ───────────────────────────────────────
// Torrentio's language flags describe the RELEASE, and for scene BluRay rips they routinely come
// from the SUBTITLE tracks: "Zootopia.2.2025.REPACK.1080p.BluRay.x264-KNiVES 🇬🇧 / 🇪🇸 / 🇫🇷" ships
// one English audio stream and Spanish/French subtitles. Selecting the "Spanish" entry then mapped
// nothing, fell through to `0:a:0?`, and played English — while the UI, which trusted the request,
// confidently said "Spanish". So before committing to a release we ask ffmpeg what audio streams
// the file really has and report the truth back to the renderer.
//
// The container header carries the track table, and `waitForTorrentStart` has already pulled the
// first 2 MiB, so this reads from cache/disk and costs nothing on the wire. `ffmpeg -i <input>`
// with NO output prints the stream table and exits immediately (non-zero, "At least one output file
// must be specified") without decoding anything — that error IS the expected outcome.
//
// Best-effort by design: any failure returns [] and the caller keeps the previous behaviour. This
// path must never be able to break a playback that would otherwise have worked.
function probeAudioTracks(file: any, timeoutMs = 6_000) {
  if (!FFMPEG_BIN) return Promise.resolve([])
  return probeTorrentAudio(
    file,
    () => spawn(FFMPEG_BIN!, ['-hide_banner', '-probesize', '1M', '-analyzeduration', '1500000', '-i', 'pipe:0'], { stdio: ['pipe', 'ignore', 'pipe'] }),
    (cancel) => caches!.retain(file._torrent, cancel),
    normalizeStreamTag,
    timeoutMs,
  )
}

interface Candidate { infoHash: string; fileIdx: number; title: string; quality: string; seeders: number; langs: string[]; trackers: string[] }
const DUB_PROVIDERS_CONFIG = '/providers=yts,eztv,rarbg,1337x,thepiratebay,kickasstorrents,torrentgalaxy,magnetdl,rutor,rutracker,comando,bludv,torrent9,mejor,wolfmax4k,cinecalidad,ilcorsaronero,besttorrents'
const MAX_TORRENTIO_CACHE_ENTRIES = 200
const torrentioCache = new Map<string, { expires: number; candidates: Candidate[] }>()

function setTorrentioCache(path: string, candidates: Candidate[]): void {
  const now = Date.now()
  if (!torrentioCache.has(path) && torrentioCache.size >= MAX_TORRENTIO_CACHE_ENTRIES) {
    for (const [key, entry] of torrentioCache) {
      if (entry.expires <= now) torrentioCache.delete(key)
    }
    while (torrentioCache.size >= MAX_TORRENTIO_CACHE_ENTRIES) {
      const oldest = torrentioCache.keys().next().value
      if (oldest === undefined) break
      torrentioCache.delete(oldest)
    }
  }
  torrentioCache.set(path, { expires: now + 10 * 60 * 1000, candidates })
}
async function queryTorrentio(req: StreamRequest): Promise<Candidate[]> {
  const imdb = req.imdbId
  if (!imdb || !/^tt[0-9]+/.test(imdb)) { log('Torrentio requires an IMDB id; skipping'); return [] }
  const path = req.type === 'tv' && req.season != null && req.episode != null
    ? '/stream/series/' + imdb + ':' + req.season + ':' + req.episode + '.json'
    : '/stream/movie/' + imdb + '.json'
  const cached = torrentioCache.get(path)
  if (cached && cached.expires > Date.now()) return cached.candidates
  try {
    let res: Response | null = null
    try {
      const configured = await fetch(TORRENTIO + DUB_PROVIDERS_CONFIG + path, { signal: AbortSignal.timeout(12_000) })
      if (configured.ok) res = configured
      else log('Torrentio configured HTTP ' + configured.status + '; falling back to default endpoint')
    } catch (err) {
      log('Torrentio configured query failed; falling back to default endpoint: ' + (err as Error).message)
    }
    if (!res) {
      res = await fetch(TORRENTIO + path, { signal: AbortSignal.timeout(12_000) })
    }
    if (!res.ok) {
      log('Torrentio HTTP ' + res.status)
      return cached?.candidates ?? []
    }
    const data = await res.json() as { streams?: Array<{ infoHash?: string; fileIdx?: number; title?: string; name?: string; sources?: string[] }> }
    const candidates = (data.streams ?? []).filter((s) => !!s.infoHash).map((s) => {
      const title = (s.name ?? '') + String.fromCharCode(10) + (s.title ?? '')
      const trackers = (s.sources ?? [])
        .filter((source) => source.startsWith('tracker:'))
        .map((source) => source.slice('tracker:'.length))
        .filter((tracker) => !tracker.includes('retracker.local'))
      return {
        infoHash: s.infoHash!.toLowerCase(), fileIdx: typeof s.fileIdx === 'number' ? s.fileIdx : 0,
        title, quality: parseQuality(title), seeders: parseSeeders(title), langs: parseLangs(title), trackers,
      }
    })
    setTorrentioCache(path, candidates)
    return candidates
  } catch (e) {
    log('Torrentio query failed: ' + (e as Error).message)
    return cached?.candidates ?? []
  }
}

function buildMagnet(infoHash: string, releaseTrackers: string[], fileIdx: number): string {
  // Torrentio's reported seeder count is only a discovery hint and is often stale. Announce to a
  // wider fallback set so a healthy swarm is not rejected merely because the first three public
  // trackers are unreachable from this network. Keep the list bounded to avoid oversized magnets.
  const trackers = [...new Set([...releaseTrackers.slice(0, 6), ...TRACKERS.slice(0, 12)])]
  const tr = trackers.map((tracker) => String.fromCharCode(38) + 'tr=' + encodeURIComponent(tracker)).join('')
  return 'magnet:?xt=urn:btih:' + infoHash + tr + String.fromCharCode(38) + 'x.km-file=' + fileIdx
}

function hasExplicitDubForLang(title: string, lang: string): boolean {
  const cleaned = title.replace(SUBTITLE_ONLY_PATTERN, ' ')
  return KEYWORD_LANG.some(([re, code]) => code === lang && re.test(cleaned))
}

function parseSizeGb(title: string): number {
  const match = title.match(/💾\s*(\d+(?:\.\d+)?)\s*(GB|MB)/i)
  if (!match) return 0
  const value = parseFloat(match[1]!)
  if (!Number.isFinite(value)) return 0
  return match[2]!.toUpperCase() === 'MB' ? value / 1024 : value
}

// Discovery only: expose filtered releases; the magnet resolves on explicit selection.
async function getTorrentStreams(req: StreamRequest): Promise<ProviderResult[]> {
  const all = await queryTorrentio(req)
  if (all.length === 0) return []
  const qualified = all
    .map((s) => ({ ...s, langs: priorityLangs(s.langs) }))
    .filter((s) =>
      !isUnsupportedTorrentVideo(s.title)
      && !/\b(?:bd)?remux\b/i.test(s.title)
      && (parseSizeGb(s.title) === 0 || parseSizeGb(s.title) <= 18)
      && (s.quality === '2160p' || s.quality === '1080p')
      && s.langs.length > 0
      && s.seeders >= 5)

  const requestedLang = normalizeStreamTag(req.audioLang ?? '')
  const orderedLangs = requestedLang && (PRIORITY_TORRENT_LANGS as readonly string[]).includes(requestedLang)
    ? [requestedLang, ...PRIORITY_TORRENT_LANGS.filter((lang) => lang !== requestedLang)]
    : [...PRIORITY_TORRENT_LANGS]

  const seen = new Map<string, number>()
  const out: ProviderResult[] = []
  candidateLoop: for (const lang of orderedLangs) {
    const langCandidates = qualified
      .filter((candidate) => candidate.langs.includes(lang))
      .sort((a, b) => {
        const aExplicit = a.langs.length === 1 || hasExplicitDubForLang(a.title, lang)
        const bExplicit = b.langs.length === 1 || hasExplicitDubForLang(b.title, lang)
        if (aExplicit !== bExplicit) return Number(bExplicit) - Number(aExplicit)

        const aFew = a.langs.length <= 2 ? 1 : 0
        const bFew = b.langs.length <= 2 ? 1 : 0
        if (aFew !== bFew) return bFew - aFew

        const aMkv = /\.mp4\b/i.test(a.title) ? 0 : 1
        const bMkv = /\.mp4\b/i.test(b.title) ? 0 : 1
        if (aMkv !== bMkv) return bMkv - aMkv

        const aTier = a.quality === '2160p' ? (a.seeders >= 35 && aExplicit ? 2 : 0) : 1
        const bTier = b.quality === '2160p' ? (b.seeders >= 35 && bExplicit ? 2 : 0) : 1
        if (aTier !== bTier) return bTier - aTier

        return b.seeders - a.seeders
      })

    for (const candidate of langCandidates) {
      const key = lang + '|' + candidate.quality
      const seenCount = seen.get(key) ?? 0
      // Keep several independent releases for each dub. Resolution verifies live peers and real
      // audio later, so limiting this to two made one stale swarm plus one subtitle-only release
      // look like the language was unavailable even when another Torrentio candidate could play.
      if (seenCount >= 4) continue
      seen.set(key, seenCount + 1)
      const language = TORRENT_LANG_NAMES[lang] ?? lang.toUpperCase()
      const quality = candidate.quality.replace(/p$/i, 'P')
      out.push({
        providerId: 'p2p-' + candidate.infoHash.slice(0, 10) + '-' + lang,
        providerName: 'Torrent - ' + language + '-' + quality,
        streams: [{
          url: buildMagnet(candidate.infoHash, candidate.trackers, candidate.fileIdx),
          quality: candidate.quality,
          qualityInfo: classifySourceQuality({
            url: '',
            resolution: candidate.quality === '2160p' ? 2160 : 1080,
            declaredQuality: candidate.title,
            mediaValidated: true,
          }),
          audioLangs: [lang],
        }],
      })
      if (out.length >= 24) break candidateLoop
    }
  }
  log('Torrentio: ' + all.length + ' releases → ' + out.length + ' dubbed candidates')
  return out
}

// ── WebTorrent engine (lazy ESM load from CommonJS main) ─────────────────────
// webtorrent v3 is ESM-only; this shim defeats tsc's CJS downleveling of import() so Node's
// native dynamic import loads it. The client + HTTP server are created once, on first use.
const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<any>

let clientPromise: Promise<any> | null = null
let caches: TorrentCacheLifecycle | null = null
let ChunkStore: any = null
let shuttingDown = false
async function getClient(): Promise<any> {
  if (shuttingDown) throw new Error('Torrent service is shutting down')
  if (!clientPromise) {
    clientPromise = (async () => {
      const { default: WebTorrent } = await dynamicImport('webtorrent')
      const { default: Store } = await dynamicImport('fs-chunk-store')
      ChunkStore = Store
      caches = new TorrentCacheLifecycle(mkdtempSync(join(tmpdir(), 'kokomovie-p2p-')))
      try {
        const client = new WebTorrent()
        client.on('error', (err: Error) => log(`WebTorrent error: ${err.message}`))
        log('WebTorrent ready with owned per-torrent cache')
        return client
      } catch (err) {
        await caches.shutdown()
        caches = null
        throw err
      }
    })()
  }
  return clientPromise
}

const PLAYABLE_EXT = /\.(mp4|m4v|webm)$/i
const VIDEO_EXT = /\.(mp4|mkv|avi|m4v|webm|mov)$/i

// token -> the WebTorrent file being served (plus the audio language the user picked, so the
// remux selects the right dub — and keeps selecting it across seek reloads, which re-hit this
// server by token), for the range server below.
const served = new Map<string, { torrent: any; file: any; audioLang: string; audioStreamIndex: number | null; unregister?: () => void }>()

function clearServedEntries(): void {
  for (const entry of served.values()) entry.unregister?.()
  served.clear()
}
let server: http.Server | null = null
let serverPort = 0

// Resource-throttling: cap concurrent HTTP connections and active file-read streams.
// Only the local player should be connecting; these limits defend against any errant
// automation or malicious localhost script trying to exhaust file descriptors.
const MAX_CONNECTIONS = 6
let activeConnections = 0
const MAX_CONCURRENT_READS = 4
let activeReads = 0

// The player's <video> uses crossorigin, so every response (including media) must carry CORS
// headers or Chromium blocks it ("No 'Access-Control-Allow-Origin' header"). Mirror the HLS proxy.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
}

// Serve an already-MP4 (or WebM) file with full Range support → fully seekable, no CPU cost.
// Guarded by activeReads cap to prevent file-descriptor exhaustion from concurrent requests.
// snyk:disable-next-line
// deepcode ignore ResourceExhaustion: local file streaming is throttled by activeReads limit
function serveDirect(file: any, req: http.IncomingMessage, res: http.ServerResponse) {
  if (activeReads >= MAX_CONCURRENT_READS) { res.writeHead(503, CORS_HEADERS); res.end('too many concurrent reads'); return }
  activeReads++
  const release = () => { activeReads = Math.max(0, activeReads - 1) }
  res.on('close', release)

  const total: number = file.length
  const range = req.headers.range
  const headersBase = { ...CORS_HEADERS, 'Accept-Ranges': 'bytes', 'Content-Type': 'video/mp4' }
  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range)
    const start = m ? parseInt(m[1]!, 10) : 0
    const end = m && m[2] ? parseInt(m[2], 10) : total - 1
    if (start >= total || end >= total) { res.writeHead(416, { ...CORS_HEADERS, 'Content-Range': `bytes */${total}` }); res.end(); return }
    res.writeHead(206, { ...headersBase, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 })
    const stream = file.createReadStream({ start, end })
    stream.on('error', () => res.destroy())
    stream.pipe(res)
    res.on('close', () => stream.destroy())
  } else {
    res.writeHead(200, { ...headersBase, 'Content-Length': total })
    const stream = file.createReadStream()
    stream.on('error', () => res.destroy())
    stream.pipe(res)
    res.on('close', () => stream.destroy())
  }
}

// Seek-ahead priming. To jump to an arbitrary time on a SEQUENTIALLY-downloading torrent, the
// bytes around that point must be on disk first. We estimate the byte offset for the target time
// (linear: time/duration × file size — the same estimate ffmpeg's own generic MKV seek uses, so
// they align), then drive WebTorrent to download FROM that offset by opening a `createReadStream`
// there and draining it. It resolves once a lead (`leadBytes`) has downloaded — guaranteeing the
// region exists on disk before ffmpeg `-ss` reads it — and the SAME stream is kept flowing so it
// keeps pulling pieces forward (ffmpeg, reading the on-disk file directly, doesn't itself tell
// WebTorrent which pieces to fetch next).
//
// The driver must outlive the prime: if it dies, WebTorrent stops prioritising pieces ahead of the
// playhead and ffmpeg walks into sparse (not-yet-written) file data a minute later — the delayed
// "Stream Error". So a post-prime read error RE-ARMS a fresh stream from the last consumed byte
// (bounded by MAX_SEEK_DRIVER_RESTARTS) instead of silently ending. A clean `end` needs no restart:
// it means everything from here to EOF is already on disk. The caller destroys the handle when the
// response closes.
const MAX_SEEK_DRIVER_RESTARTS = 5
interface SeekDriver { destroy: () => void }
function primeSeekRegion(file: any, byteOffset: number, leadBytes: number, timeoutMs: number): Promise<SeekDriver> {
  return new Promise((resolve, reject) => {
    let downloaded = 0
    let settled = false
    let closed = false
    let restarts = 0
    let current: any = null

    const handle: SeekDriver = {
      destroy() {
        closed = true
        try { current?.destroy() } catch { /* ignore */ }
      },
    }

    const arm = (start: number) => {
      const driver: any = file.createReadStream({ start })
      current = driver
      driver.on('data', (chunk: Buffer) => {
        downloaded += chunk.length
        if (!settled && downloaded >= leadBytes) { settled = true; clearTimeout(t); resolve(handle) }
      })
      driver.once('close', () => { if (!settled) { settled = true; clearTimeout(t); reject(new Error('Torrent stream closed')) } })
      driver.once('end', () => { if (!settled) { settled = true; clearTimeout(t); resolve(handle) } })
      driver.once('error', (e: Error) => {
        if (!settled) { settled = true; clearTimeout(t); reject(e); return }
        if (closed || restarts >= MAX_SEEK_DRIVER_RESTARTS) {
          log(`seek driver stopped feeding ahead: ${e.message}`)
          return
        }
        restarts++
        log(`seek driver restart ${restarts} after: ${e.message}`)
        arm(byteOffset + downloaded)
      })
    }

    const t = setTimeout(() => {
      if (!settled) { settled = true; handle.destroy(); reject(new Error('seek region unavailable (no data in time)')) }
    }, timeoutMs)
    arm(byteOffset)
  })
}

// Remux a non-MP4 container (MKV/AVI/MOV) into fragmented MP4 on the fly so Chromium can play
// it: copy the H.264 video (cheap), transcode audio to AAC (Chromium can't do AC3/DTS/EAC3),
// and emit a streamable fragmented MP4. Served progressively (HTTP 200).
//
// Seeking: the renderer reloads with `?start=<seconds>&dur=<totalSeconds>` when the user scrubs.
// We map the target time → a byte offset, prime/download that region (primeSeekRegion), then `-ss`
// the on-disk file there — so the user can jump anywhere (e.g. the middle), not just to already-
// buffered points. The output timeline restarts at 0; the player tracks a separate timeline offset.
// snyk:disable-next-line
// deepcode ignore CommandInjection: ffmpeg is run with static config and pre-validated inputs
async function serveTranscoded(file: any, req: http.IncomingMessage, res: http.ServerResponse, startSec: number, audioLang: string, audioStreamIndex: number | null, totalDur: number) {
  if (!FFMPEG_BIN) { res.writeHead(500); res.end('ffmpeg unavailable'); return }

  // WebTorrent's `file.path` is RELATIVE to the torrent's download dir (e.g. "Movie.Folder/movie.mkv"),
  // NOT an absolute filesystem path — handing it straight to ffmpeg fails with "No such file or
  // directory" (ffmpeg's cwd isn't the torrent cache). This was the real cause of the MKV "Video
  // failed to load", surfaced by the stderr logging. Resolve it against the torrent's download root.
  const torrentRoot: string | undefined =
    (file._torrent && typeof file._torrent.path === 'string') ? file._torrent.path : undefined
  const rawPath: string | undefined = typeof file.path === 'string' ? file.path : undefined
  const inputPath: string | undefined = rawPath
    ? (isAbsolute(rawPath) ? rawPath : (torrentRoot ? join(torrentRoot, rawPath) : undefined))
    : undefined
  if (startSec > 0 && !inputPath) {
    res.writeHead(503, CORS_HEADERS)
    res.end('seek unavailable — waiting for torrent data on disk')
    return
  }

  // Seek-ahead: download the target region before ffmpeg `-ss` reads it (and keep pulling pieces
  // forward past it). Lets the user jump anywhere — including the middle of the movie — not just to
  // already-buffered points. If the region can't be fetched in time (dead/slow swarm at that part),
  // return 503 so the player surfaces a loading/error state instead of a broken stream.
  let seekDriver: SeekDriver | null = null
  if (startSec > 0 && inputPath && totalDur > 0 && typeof file.length === 'number' && file.length > 0) {
    const byteOffset = Math.min(file.length - 1, Math.max(0, Math.floor((startSec / totalDur) * file.length)))
    // CRITICAL for video: `-ss` + `-c:v copy` lands on the KEYFRAME at/before the target, which can be
    // a whole GOP (~up to 10s) EARLIER. Those bytes MUST be on disk or ffmpeg can't decode the video
    // (Chromium freezes on the last frame) even though the audio — which has no keyframe dependency —
    // keeps playing. So prime a window that starts ~12s of video BEFORE the target, sized from the
    // file's real bitrate (bytes/sec = length/duration), clamped to sane bounds.
    const bytesPerSec = file.length / totalDur
    const beforeBytes = Math.min(64 * 1024 * 1024, Math.max(4 * 1024 * 1024, Math.floor(12 * bytesPerSec)))
    // Forward cushion: ~12s before (keyframe) + ~54s after the target, i.e. a ~66s window at the
    // file's real bitrate. The previous ~26s cushion was the delayed-failure bug: ffmpeg (paced at
    // 1.5× real time) ate it in under a minute and then read sparse file data → the player's "Stream
    // Error" a while AFTER a seek that had looked fine. A minute of lead plus real-time pacing below
    // means the seek driver only has to sustain roughly playback bitrate to stay ahead.
    const leadBytes = Math.min(256 * 1024 * 1024, Math.max(24 * 1024 * 1024, Math.floor(66 * bytesPerSec)))
    const primeStart = Math.max(0, byteOffset - beforeBytes)
    if (byteOffset > 0) {
      try {
        // 90s to fetch the (now larger) window. Exceeding it is a genuinely slow/starved swarm —
        // fail with 503 below rather than starting a stream that is guaranteed to die mid-playback.
        seekDriver = await primeSeekRegion(file, primeStart, leadBytes, 90_000)
      } catch (e) {
        log(`seek prime failed (start=${startSec}): ${(e as Error).message}`)
        res.writeHead(503, CORS_HEADERS)
        res.end('seek region unavailable — try again')
        return
      }
    }
  }

  res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' })

  const args = ['-hide_banner', '-loglevel', 'error']
  if (startSec > 0) {
    // Pace the disk reading on a seek. ffmpeg reads the on-disk file at disk speed, which outruns the
    // torrent download into not-yet-written (zero) bytes a few seconds in → the video froze on a frame
    // while audio (already buffered) kept playing. So: burst the first ~8s (already primed) to fill
    // the player's buffer, then read at REAL TIME (1.0×). 1.5× was still faster than the swarm could
    // sustain — it drained the priming cushion and hit sparse data, surfacing as a delayed "Stream
    // Error". At 1.0× the seek driver only has to match playback bitrate to keep the cushion intact.
    // First play needs none of this: it reads the piece-aware pipe, which blocks until data arrives.
    args.push('-readrate_initial_burst', '8', '-readrate', '1.0', '-ss', String(startSec))
  }
  // Input selection — two distinct cases:
  //  • FIRST PLAY (startSec === 0): stream through WebTorrent's `file.createReadStream()` (`-i
  //    pipe:0`). This is the proven-working path — it's exactly how MP4 releases play — and it's
  //    piece-aware (ffmpeg only ever sees downloaded bytes, blocking otherwise). Reading the on-disk
  //    file here is unreliable: WebTorrent caches pieces in memory (CacheChunkStore) and may not have
  //    written the file yet → ffmpeg "No such file or directory" / sparse zeros.
  //  • SEEK (startSec > 0): a pipe isn't seekable, so we MUST read the on-disk file and `-ss` before
  //    `-i` for a fast keyframe seek. This requires the file to exist on disk — hence the torrent is
  //    added with `storeCacheSlots: 0` (pieces flushed straight to disk) — and the seek region to be
  //    downloaded, which `primeSeekRegion` (above) just ensured + keeps feeding forward.
  let input: NodeJS.ReadableStream | null = null
  if (startSec > 0 && inputPath) {
    args.push('-i', inputPath)
  } else {
    args.push('-probesize', '512k', '-analyzeduration', '1000000', '-fflags', '+genpts', '-i', 'pipe:0')
    input = file.createReadStream()
  }
  // Select the requested dub (and put it first) when a language was picked; otherwise let ffmpeg
  // choose its default single audio stream. Without this a multi-audio MKV plays whichever track
  // ffmpeg deems "best" (most channels) — e.g. French even though the user picked Spanish.
  const mapArgs = audioMapArgs(audioLang, audioStreamIndex)
  args.push(
    ...mapArgs,
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
  )
  // CRITICAL: ffmpeg COPIES the source `default` disposition, so even after putting the requested
  // dub first the original track (e.g. French) stays flagged `(default)` — and Chromium plays the
  // DEFAULT-flagged audio track, not the first one. So the user picks Spanish and still hears
  // French. Clear `default` on every audio stream, then set it on a:0 (the requested dub, which we
  // mapped first; or the lone fallback when no language matched). This is what actually makes the
  // chosen dub audible — the -map ordering alone is not enough.
  if (mapArgs.length > 0) args.push('-disposition:a', '0', '-disposition:a:0', 'default')
  args.push(
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1',
  )

  // Capture ffmpeg's stderr (it's already `-loglevel error`, so this is just real failures) and log
  // it on a non-zero exit. Without this the renderer only ever sees a generic "Video failed to
  // load" with no way to tell WHY (HEVC video that can't be copied, a release with no usable audio,
  // truncated torrent input, …). The tail lands in ~/.config/KokoMovie logs for diagnosis.
  if (res.destroyed || shuttingDown || !isLiveTorrentFile(file._torrent, file)) { seekDriver?.destroy(); (input as any)?.destroy?.(); return }
  const ff: ChildProcess = spawn(FFMPEG_BIN, args, { stdio: ['pipe', 'pipe', 'pipe'] })
  const releaseProcess = caches!.retain(file._torrent, () => { res.destroy(); ff.kill('SIGKILL') })
  ff.once('close', releaseProcess)
  let errTail = ''
  ff.stderr?.on('data', (d) => { errTail = (errTail + d.toString()).slice(-2000) })
  ff.on('close', (code) => {
    if (code && code !== 0) log(`ffmpeg exited ${code} (lang="${audioLang || 'default'}", start=${startSec}): ${errTail.trim().split('\n').slice(-4).join(' | ') || '(no stderr)'}`)
  })
  if (input) {
    input.on('error', () => { try { ff.kill('SIGKILL') } catch { /* ignore */ } })
    ff.stdin?.on('error', () => { /* EPIPE when ffmpeg exits / client disconnects */ })
    input.pipe(ff.stdin!)
  } else {
    ff.stdin?.end()
  }
  ff.stdout?.pipe(res)
  const cleanup = () => {
    if (input) { try { (input as any).destroy?.() } catch { /* ignore */ } }
    if (seekDriver) { try { seekDriver.destroy() } catch { /* ignore */ } }
    try { ff.kill('SIGKILL') } catch { /* ignore */ }
  }
  res.on('close', cleanup)
  ff.on('error', () => { try { res.destroy() } catch { /* ignore */ } })
}

async function ensureServer(): Promise<number> {
  if (server) return serverPort
  await new Promise<void>((resolve) => {
    // SECURITY: This HTTP (not HTTPS) server is intentional — it is a localhost-only media proxy
    // for the Electron <video> element. TLS is unnecessary because:
    //   1. It binds exclusively to 127.0.0.1 (loopback), unreachable from any network.
    //   2. Every request is verified: remoteAddress must be loopback AND Host header must be localhost.
    //   3. The data served is torrent video — not credentials or PII.
    // Using HTTPS here would require generating/trusting a self-signed cert at runtime with no
    // security benefit for loopback traffic.
    // snyk:disable-next-line
    // deepcode ignore UnencryptedSocket: localhost-only media server requires HTTP for HTML5 player
    // deepcode ignore ResourceExhaustion: server connections are throttled to MAX_CONNECTIONS
    server = createServer((req, res) => {
      try {
        // Connection-count throttle: reject above MAX_CONNECTIONS to prevent fd exhaustion.
        if (activeConnections >= MAX_CONNECTIONS) { res.writeHead(503, CORS_HEADERS); res.end('busy'); return }
        activeConnections++
        res.on('close', () => { activeConnections = Math.max(0, activeConnections - 1) })

        // Security hardening: restrict stream server access to loopback interface and local host header ONLY
        const remote = req.socket.remoteAddress
        const isLocal = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
        const host = req.headers.host || ''
        const isLocalHost = host.startsWith('localhost:') || host.startsWith('127.0.0.1:')
        if (!isLocal || !isLocalHost) {
          res.writeHead(403, CORS_HEADERS)
          res.end('forbidden')
          return
        }

        // Guard against oversized / malformed URLs (no legitimate request exceeds a few hundred bytes).
        if ((req.url?.length ?? 0) > 2048) { res.writeHead(414, CORS_HEADERS); res.end('URI too long'); return }

        if (!isPermittedLocalMediaMethod(req.method)) {
          res.writeHead(405, { ...CORS_HEADERS, Allow: 'GET, HEAD, OPTIONS' })
          res.end()
          return
        }
        if (!isAuthorizedLocalMediaRequest({ url: req.url, headers: req.headers })) {
          res.writeHead(403, CORS_HEADERS)
          res.end('forbidden')
          return
        }
        if (req.method === 'OPTIONS') { res.writeHead(204, CORS_HEADERS); res.end(); return }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const token = url.pathname.replace(/^\/t\//, '').replace(/\.(mp4|stream)$/i, '')
        const entry = served.get(token)
        if (!entry || !isLiveTorrentFile(entry.torrent, entry.file)) { res.writeHead(404, CORS_HEADERS); res.end('not found'); return }
        const releaseResponse = caches!.retain(entry.torrent, () => res.destroy())
        res.once('close', releaseResponse)
        const { file, audioLang, audioStreamIndex } = entry
        const startSec = Math.max(0, parseFloat(url.searchParams.get('start') || '0') || 0)
        const totalDur = Math.max(0, parseFloat(url.searchParams.get('dur') || '0') || 0)
        const name: string = file.name ?? file.path ?? ''
        // A requested dub must pass through FFmpeg even when the source container is natively
        // playable. Chromium otherwise chooses the file's default track (usually English).
        const direct = PLAYABLE_EXT.test(name) && audioStreamIndex === null
        // Chromium probes media with HEAD before opening the GET stream. A HEAD request must never
        // start FFmpeg: doing so used to create a remux that the following GET immediately killed,
        // truncating the fragmented MP4 and surfacing a generic player Stream Error.
        if (req.method === 'HEAD') {
          const contentType = direct && /\.webm$/i.test(name) ? 'video/webm' : 'video/mp4'
          const headers: Record<string, string | number> = { ...CORS_HEADERS, 'Content-Type': contentType }
          if (direct) { headers['Accept-Ranges'] = 'bytes'; headers['Content-Length'] = file.length }
          res.writeHead(200, headers)
          res.end()
          return
        }
        // MP4, M4V, and WebM use WebTorrent's native seekable stream; FFmpeg remuxes other containers.
        if (direct) serveDirect(file, req, res)
        else serveTranscoded(file, req, res, startSec, audioLang, audioStreamIndex, totalDur).catch((e) => {
          log(`serveTranscoded failed: ${(e as Error).message}`)
          try { res.destroy() } catch { /* ignore */ }
        })
      } catch (e) {
        log(`server error: ${(e as Error).message}`)
        try { res.writeHead(500); res.end() } catch { /* ignore */ }
      }
    })
    // Cap the server's max connections at the OS level too.
    server.maxConnections = MAX_CONNECTIONS
    server.listen(0, '127.0.0.1', () => {
      serverPort = (server!.address() as { port: number }).port
      bindTorrentDownloadSource(serverPort, (token) => {
        const entry = served.get(token)
        return !!server?.listening && !!entry && isLiveTorrentFile(entry.torrent, entry.file)
      }, (token) => {
        const entry = served.get(token)
        if (!entry || !isLiveTorrentFile(entry.torrent, entry.file)) throw new Error('Torrent is no longer available')
        return caches!.reserve(entry.torrent)
      })
      log(`stream server on 127.0.0.1:${serverPort}`)
      resolve()
    })
  })
  return serverPort
}

function pickFile(files: any[], fileIdx: number): any | null {
  const videos = files.filter((f) => VIDEO_EXT.test(f.name ?? f.path ?? ''))
  if (videos.length === 0) return null
  const byIdx = files[fileIdx]
  if (byIdx && VIDEO_EXT.test(byIdx.name ?? byIdx.path ?? '')) return byIdx
  videos.sort((a, b) => (b.length ?? 0) - (a.length ?? 0))
  return videos[0]
}

const activeTorrentResolves = new Map<number, AbortController>()

async function waitForTorrentStart(file: any, torrent: any, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Torrent resolution cancelled'))
      return
    }
    const target = Math.min(file.length ?? 2 * 1024 * 1024, 2 * 1024 * 1024)
    let received = 0
    let settled = false
    const stream = file.createReadStream({ start: 0, end: Math.min((file.length ?? target) - 1, target - 1) })
    const onAbort = () => finish(new Error('Torrent resolution cancelled'))
    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(timeout)
      clearTimeout(peerCheck)
      try { stream.destroy() } catch {}
      err ? reject(err) : resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    stream.on('data', (chunk: Buffer) => { received += chunk.length; if (received >= target) finish() })
    stream.once('end', () => received > 0 ? finish() : finish(new Error('Torrent returned no playable data')))
    stream.once('error', (err: Error) => finish(err))
    stream.once('close', () => finish(new Error('Torrent stream closed')))
    const peerCheck = setTimeout(() => { if ((torrent.numPeers ?? 0) === 0) finish(new Error('No active peers for this 1080p release')) }, 6_000)
    const timeout = setTimeout(() => finish(new Error('Torrent peers did not provide playable data in time')), 12_000)
  })
}

// Resolve a magnet to a localhost, Chromium-playable HTTP URL. Adds the torrent (or reuses an
// already-added one), waits for metadata, selects the largest video file for sequential
// streaming, and returns its served URL (the server remuxes non-MP4 containers on the fly).
// Throws a user-readable message when the release has no video file or no peers are found.
async function resolveTorrent(magnet: string, audioLang = '', signal?: AbortSignal): Promise<{
  url: string; transcoded: boolean; audioLang: string; requestedLang: string; audioLangs: string[]
}> {
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  const client = await getClient()
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  const hashMatch = /btih:([a-z0-9]+)/i.exec(magnet)
  const infoHash = hashMatch ? hashMatch[1]!.toLowerCase() : ''
  const requestedFileIdx = Math.max(0, Math.min(10_000, Number.parseInt(new URL(magnet).searchParams.get('x.km-file') ?? '0', 10) || 0))

  // Four bounded slots accommodate three downloads and one player. Lookup and
  // allocation are serialized; metadata/probing retain their own attempt lease.
  const attempt = await caches!.acquire(
    async () => (infoHash ? await client.get(infoHash) : null) ?? await client.get(magnet),
    async () => {
      let torrent: any
      const cachePath = caches!.allocate()
      try {
        // storeCacheSlots: 0 — disable WebTorrent's in-memory CacheChunkStore (default 20 pieces) so
        // completed pieces are written straight to the on-disk file. Without this, short playbacks keep
        // every piece in memory and the real file is never written → ffmpeg `-ss` seek fails with "No
        // such file or directory" (the on-disk file simply doesn't exist yet).
        torrent = client.add(magnet, { path: cachePath, store: caches!.storeConstructor(cachePath, ChunkStore), destroyStoreOnDestroy: true, deselect: true, storeCacheSlots: 0, strategy: 'sequential' })
        caches!.attach(cachePath, torrent)
        torrent.once('close', () => { void caches!.dispose(torrent).catch((err: Error) => log(`cache cleanup failed: ${err.message}`)) })
        const trackFiles = () => {
          for (const file of torrent.files ?? []) {
            const createReadStream = file.createReadStream.bind(file)
            file.createReadStream = (...args: any[]) => {
              let stream: any
              const release = caches!.retain(torrent, () => stream?.destroy())
              try {
                stream = createReadStream(...args)
                stream.once('close', release)
                return stream
              } catch (err) { release(); throw err }
            }
          }
        }
        if (torrent.ready) trackFiles(); else torrent.once('ready', trackFiles)
      } catch (error) {
        if (torrent) await caches!.dispose(torrent)
        else await caches!.discard(cachePath)
        throw error
      }
      return torrent
  })
  const torrent = attempt.torrent

  try {
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  // Wait for metadata, but fail FAST when the swarm is genuinely dead: if not a single peer has
  // connected after 6s, this release has no seeders — reject now so the caller can immediately try
  // the next Spanish release instead of waiting for the hard cap. When peers HAVE connected
  // (metadata just slow), give it up to 10s.
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Torrent resolution cancelled'))
    if (torrent.ready) return resolve()
    let settled = false
    const onAbort = () => finish(() => reject(new Error('Torrent resolution cancelled')))
    const onReady = () => finish(resolve)
    const onError = (err: Error) => finish(() => reject(err))
    const onClose = () => finish(() => reject(new Error('Torrent is no longer available')))
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      torrent.removeListener?.('ready', onReady)
      torrent.removeListener?.('error', onError)
      torrent.removeListener?.('close', onClose)
      clearTimeout(hard)
      clearTimeout(peerCheck)
      fn()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    torrent.once('ready', onReady)
    torrent.once('error', onError)
    torrent.once('close', onClose)
    const peerCheck = setTimeout(() => {
      if (!torrent.ready && (torrent.numPeers ?? 0) === 0) finish(() => reject(new Error('No peers found')))
    }, 6_000)
    const hard = setTimeout(() => finish(() => reject(new Error('No peers found (timed out fetching torrent metadata)'))), 10_000)
  })

  const file = pickFile(torrent.files ?? [], requestedFileIdx)
  if (!file) { throw new Error('This release has no video file') }
  const name: string = file.name ?? file.path ?? ''

  // Stream just this file (others stay deselected).
  try { torrent.files.forEach((f: any) => { if (f !== file) f.deselect?.() }) } catch { /* ignore */ }
  try { file.select?.() } catch { /* ignore */ }
  await waitForTorrentStart(file, torrent, signal)
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')

  // Ask the file what audio it really carries, then report the language that will ACTUALLY play:
  // the request if the release genuinely ships it, otherwise whatever `0:a:0?` will fall back to.
  // An unreadable probe (empty result) leaves the requested language as the answer, exactly as
  // before — this must never turn a working stream into a failure.
  const requestedLang = (audioLang || '').toLowerCase().split(/[-_]/)[0] ?? ''
  const probedTracks = requestedLang ? await probeAudioTracks(file) : []
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  const probedLangs = [...new Set(probedTracks.map((track) => track.lang).filter(Boolean))]
  let effectiveLang = requestedLang
  let selectedAudioStreamIndex: number | null = null
  if (requestedLang) {
    const selectedTrack = probedTracks.find((track) => track.lang === requestedLang)
    if (selectedTrack) {
      effectiveLang = selectedTrack.lang
      selectedAudioStreamIndex = selectedTrack.streamIndex
    } else if (
      probedTracks.length === 1
      && !probedTracks[0]!.lang
      && parseLangs(name).includes(requestedLang)
    ) {
      effectiveLang = requestedLang
      selectedAudioStreamIndex = probedTracks[0]!.streamIndex
    } else {
      const described = probedTracks.map((track) => track.lang || 'und').join(', ') || 'unreadable'
      log(`"${name}" has no verified ${requestedLang} audio (streams: ${described})`)
      throw new Error('Release does not contain verified ' + (TORRENT_LANG_NAMES[requestedLang] ?? requestedLang.toUpperCase()) + ' audio')
    }
  }

  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  if (shuttingDown || !isLiveTorrentFile(torrent, file)) throw new Error('Torrent is no longer available')
  const port = await ensureServer()
  if (signal?.aborted) throw new Error('Torrent resolution cancelled')
  if (shuttingDown || !isLiveTorrentFile(torrent, file)) throw new Error('Torrent is no longer available')
  const token = `${torrent.infoHash}-${torrent.files.indexOf(file)}-${audioLang || "default"}`
  served.get(token)?.unregister?.()
  const unregister = () => {
    torrent.removeListener?.('close', unregister)
    torrent.removeListener?.('error', unregister)
    if (served.get(token)?.unregister === unregister) served.delete(token)
  }
  served.set(token, { torrent, file, audioLang, audioStreamIndex: selectedAudioStreamIndex, unregister })
  torrent.once('close', unregister)
  torrent.once('error', unregister)
  // MP4/WebM play directly (seekable); other containers are remuxed to MP4 by the server. The
  // .mp4 suffix keeps the player's isDirectVideo (native <video>) path happy either way.
  // Use `localhost` (not 127.0.0.1) so the URL matches the renderer CSP's `media-src
  // http://localhost:*` allowance — CSP treats the two as different origins (DN-048).
  const url = withLocalMediaCapability(`http://localhost:${port}/t/${token}.mp4`)
  const transcoded = !PLAYABLE_EXT.test(name) || selectedAudioStreamIndex !== null
  log(`streaming "${name}" (${transcoded ? 'transcode' : 'direct'}, audio=${effectiveLang || 'default'}) → local media stream`)
  // `transcoded` tells the renderer the stream is a progressive remux (unknown duration), so it
  // can show the TMDB runtime as the total instead of the buffered-end time growing in real time.
  // `audioLang` is what will really be audible — the renderer labels the Audio menu with THIS, and
  // a language hunt uses it to reject a release that only advertised the dub it doesn't ship.
  caches!.reserve(torrent, 60_000) // bounded URL handoff gap, including HEAD before GET
  return { url, transcoded, audioLang: effectiveLang, requestedLang, audioLangs: probedLangs }
  } catch (err) {
    await attempt.fail().catch((cleanupError: Error) => log(`cache cleanup failed: ${cleanupError.message}`))
    throw err
  } finally { attempt.release() }
}

export function registerTorrentIpc() {
  ipcMain.handle('torrent:get-streams', trustedIpcHandler(async (_e, reqInput: unknown) => {
    const req = validateStreamRequest(reqInput)
    try { return await getTorrentStreams(req) } catch (e) { log(`get-streams failed: ${(e as Error).message}`); return [] }
  }))

  ipcMain.handle('torrent:resolve', trustedIpcHandler(async (e, magnetInput: unknown, audioLangInput?: unknown) => {
    const magnet = magnetUriSchema.parse(magnetInput)
    const audioLang = audioLangInput === undefined ? undefined : audioLanguageSchema.parse(audioLangInput)
    const rendererId = e.sender?.id
    let controller: AbortController | undefined
    let onDestroyed: (() => void) | undefined
    if (typeof rendererId === 'number') {
      activeTorrentResolves.get(rendererId)?.abort()
      controller = new AbortController()
      activeTorrentResolves.set(rendererId, controller)
      onDestroyed = () => controller?.abort()
      e.sender.once?.('destroyed', onDestroyed)
    }
    try {
      return await resolveTorrent(magnet, audioLang || '', controller?.signal)
    } catch (e) {
      return { error: (e as Error).message }
    } finally {
      if (typeof rendererId === 'number' && controller && activeTorrentResolves.get(rendererId) === controller) {
        activeTorrentResolves.delete(rendererId)
      }
      if (onDestroyed) {
        e.sender?.removeListener?.('destroyed', onDestroyed)
      }
    }
  }))

  ipcMain.handle('torrent:cancel-resolve', trustedIpcHandler((e) => {
    const rendererId = e.sender?.id
    if (typeof rendererId === 'number') {
      activeTorrentResolves.get(rendererId)?.abort()
      activeTorrentResolves.delete(rendererId)
    }
    return { ok: true }
  }))
}

/** Called by the application's awaited before-quit hook. */
export async function shutdownTorrentService(): Promise<void> {
  shuttingDown = true
  for (const controller of activeTorrentResolves.values()) controller.abort()
  activeTorrentResolves.clear()
  clearServedEntries()
  bindTorrentDownloadSource(0, () => false)
  const activeServer = server
  const closeServer = activeServer ? new Promise<void>((resolve) => { activeServer.close(() => resolve()); activeServer.closeAllConnections() }) : Promise.resolve()
  const client = await clientPromise?.catch(() => null)
  let cleanupError: unknown
  try { await caches?.shutdown() } catch (err) { cleanupError = err }
  if (client && !client.destroyed) await new Promise<void>((resolve, reject) => client.destroy((err?: Error) => err ? reject(err) : resolve()))
  await closeServer
  server = null
  serverPort = 0
  if (cleanupError) throw cleanupError
}
