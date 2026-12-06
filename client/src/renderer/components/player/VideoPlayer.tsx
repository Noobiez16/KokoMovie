import { useRef, useState, useEffect, useCallback, useMemo, memo } from 'react'
import Hls from 'hls.js'
import { useTranslation } from 'react-i18next'
import { PlaybackRecoveryDeadline, getPlaybackRecoveryPatch } from './playback-recovery'
import type { ContentDetail, Episode } from '../../api/catalog'
import type { PlaybackSession } from '../../api/playback'
import { playbackApi } from '../../api/playback'
import { providersApi, torrentApi } from '../../api/providers'
import { PlayerControls } from './PlayerControls'
import { NextEpisodeOverlay } from './NextEpisodeOverlay'
import { autoSyncSubtitles, type SubCue } from '../../lib/subtitleAutoSync'
import { resolveSubtitleTrackUrl } from '../../../main/download-offline-policy'
import { usePlayerStore } from '../../store/player'
import { rankSourceStatuses } from '../../../main/providers/source-discovery'
import { selectAutomaticFallback } from '../../../main/providers/source-quality'
import { createMediaListenerScope } from '../../lib/media-listener-scope'
import { getStandardHeight } from '../../lib/video-quality'

interface CachedStream {
  providerId: string
  providerName: string
  streams: Array<{ url: string; quality: string; qualityInfo?: StreamQuality; headers?: Record<string, string>; audioLangs?: string[] }>
}

interface Props {
  content: ContentDetail
  episode: Episode | null
  session: PlaybackSession
  streamHeaders?: Record<string, string>
  initialProviderId?: string
  allStreams?: CachedStream[]
  sourceStatuses?: ProviderSourceStatus[]
  profileId: string
  resumeAtSeconds?: number
  defaultSubtitleLanguage?: string | null
  offlineSubtitles?: Array<{ id: number; name: string; lang: string; url: string }>
  onClose: () => void
  onNextEpisode?: (ep: Episode) => void
  nextEpisode?: Episode | null
  autoplayNextEpisode?: boolean
  /** Rendered inside a Picture-in-Picture box: fill the parent (not the viewport) and hide
   *  the heavy chrome (title, close, controls) — the PiP host supplies its own controls. */
  embedded?: boolean
  /** Minimise the player into Picture-in-Picture (shown as a control in fullscreen mode). */
  onPip?: () => void
}

// Maps ISO 639-2 (3-letter) codes to ISO 639-1 (2-letter) for language deduplication.
// Without this, 'spa'.slice(0,2) = 'sp' never matches the external sub lang 'es',
// causing Spanish to appear twice (internal HLS + external sideload).
const LANG_NORMALIZE: Record<string, string> = {
  spa: 'es', eng: 'en', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de',
  ita: 'it', por: 'pt', pob: 'pt', rus: 'ru', zho: 'zh', chi: 'zh',
  jpn: 'ja', kor: 'ko', ara: 'ar', tur: 'tr', pol: 'pl',
  nld: 'nl', dut: 'nl', swe: 'sv', nor: 'no', dan: 'da',
  fin: 'fi', heb: 'he', ind: 'id', tha: 'th', vie: 'vi',
  hin: 'hi',
}

const GENERIC_AUDIO_LABELS = new Set([
  'default', 'original', 'main', 'track', 'audio', 'stereo', 'mono',
  'aac', 'ac3', 'eac3', 'und', 'unknown', 'none', 'commentary',
])

const LANG_NAME_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:spanish|espa[nñ]ol|espanol|latino|latam|castellano)\b/i, 'es'],
  [/\b(?:english|ingl[eé]s|ingles)\b/i, 'en'],
  [/\b(?:french|fran[cç]ais|francais|truefrench|vff|vfq)\b/i, 'fr'],
  [/\b(?:german|deutsch)\b/i, 'de'],
  [/\b(?:italian|italiano)\b/i, 'it'],
  [/\b(?:portuguese|portugu[eê]s|portugues|dublado)\b/i, 'pt'],
  [/\brussian\b/i, 'ru'],
  [/\bjapanese\b/i, 'ja'],
  [/\bkorean\b/i, 'ko'],
  [/\b(?:chinese|mandarin|cantonese)\b/i, 'zh'],
  [/\bhindi\b/i, 'hi'],
]

function resolveLangCode(value: string): string {
  const raw = (value || '').toLowerCase().trim()
  if (!raw) return ''
  if (GENERIC_AUDIO_LABELS.has(raw) || /^(?:track|audio|stream|ch|channel)[\s._-]*\d+$/.test(raw) || /^\d+(?:\.\d+)?$/.test(raw)) {
    return ''
  }
  for (const [pattern, code] of LANG_NAME_PATTERNS) {
    if (pattern.test(raw)) return code
  }
  const primary = raw.split(/[\s\-_()[\],/]+/)[0] ?? ''
  if (!primary || GENERIC_AUDIO_LABELS.has(primary)) return ''
  if (LANG_NORMALIZE[primary]) return LANG_NORMALIZE[primary]!
  if (/^[a-z]{2}$/.test(primary)) return primary
  return ''
}

function normalizeLang(lang: string, nameFallback = ''): string {
  const fromLang = resolveLangCode(lang)
  if (fromLang) return fromLang
  return nameFallback ? resolveLangCode(nameFallback) : ''
}

const LANGUAGE_MAP: Record<string, string> = {
  en: 'English',
  eng: 'English',
  es: 'Spanish',
  spa: 'Spanish',
  fr: 'French',
  fre: 'French',
  fra: 'French',
  de: 'German',
  ger: 'German',
  deu: 'German',
  it: 'Italian',
  ita: 'Italian',
  pt: 'Portuguese',
  por: 'Portuguese',
  pob: 'Portuguese (Brazil)',
  ru: 'Russian',
  rus: 'Russian',
  zh: 'Chinese',
  chi: 'Chinese',
  zho: 'Chinese',
  ja: 'Japanese',
  jpn: 'Japanese',
  ko: 'Korean',
  kor: 'Korean',
  ar: 'Arabic',
  ara: 'Arabic',
  tr: 'Turkish',
  tur: 'Turkish',
  pl: 'Polish',
  pol: 'Polish',
  nl: 'Dutch',
  dut: 'Dutch',
  nld: 'Dutch',
  sv: 'Swedish',
  swe: 'Swedish',
  no: 'Norwegian',
  nor: 'Norwegian',
  da: 'Danish',
  dan: 'Danish',
  fi: 'Finnish',
  fin: 'Finnish',
  he: 'Hebrew',
  heb: 'Hebrew',
  id: 'Indonesian',
  ind: 'Indonesian',
  th: 'Thai',
  tha: 'Thai',
  vi: 'Vietnamese',
  vie: 'Vietnamese',
}

function getCleanSubtitleName(name: string, lang: string): string {
  const input = (lang || name || 'Unknown').toLowerCase().trim()
  
  // Try matching via LANGUAGE_MAP first
  const code = input.slice(0, 3)
  let mapped = LANGUAGE_MAP[code] || LANGUAGE_MAP[code.slice(0, 2)]
  
  if (!mapped) {
    // Try to find if any language name is a substring of the input
    for (const [, val] of Object.entries(LANGUAGE_MAP)) {
      if (input.includes(val.toLowerCase()) || val.toLowerCase().includes(input)) {
        mapped = val
        break
      }
    }
  }
  
  if (mapped) return `${mapped} Sub`
  
  // Fallback
  const cleanBase = input
    .replace(/\(premium\)/gi, '')
    .replace(/subtitles/gi, '')
    .replace(/subtitle/gi, '')
    .replace(/sub/gi, '')
    .replace(/[\[\]\(\)\-\_]/g, ' ')
    .trim()
  
  const formatted = cleanBase.charAt(0).toUpperCase() + cleanBase.slice(1)
  return `${formatted || 'Unknown'} Sub`
}

// Friendly label for an HLS audio rendition. Reuses LANGUAGE_MAP to turn a lang code
// (e.g. 'spa' / 'es') or a manifest track name into a clean language name, with the raw
// track name as a fallback so descriptive labels (e.g. "English (Commentary)") survive.
function getCleanAudioName(name: string, lang: string): string {
  const rawLang = (lang || '').toLowerCase().trim()
  if (rawLang === 'pob') return LANGUAGE_MAP['pob']!
  const norm = normalizeLang(lang)
  if (norm && LANGUAGE_MAP[norm]) return LANGUAGE_MAP[norm]!
  const trimmed = (name || lang || '').trim()
  if (trimmed) return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  return 'Original'
}

// Preferred audio-dub order when a stream carries multiple language tracks. The first
// available language here is auto-selected on load, and the Audio menu is ordered to match.
// The five priority dubs lead — English, Spanish, French, Italian, Russian — then common extras.
const PREFERRED_AUDIO_LANGS = ['en', 'es', 'fr', 'ru', 'it', 'pt', 'de', 'ja', 'ko', 'hi', 'zh', 'ar']

// Rank a language code by preference (lower = more preferred). Unknown languages sort last
// but keep their relative order, so an unexpected dub still appears — just below the known ones.
function audioLangRank(lang: string, preferred = 'en'): number {
  const normalizedPreferred = normalizeLang(preferred)
  const order = normalizedPreferred
    ? [normalizedPreferred, ...PREFERRED_AUDIO_LANGS.filter((l) => l !== normalizedPreferred)]
    : PREFERRED_AUDIO_LANGS
  const i = order.indexOf(normalizeLang(lang))
  return i === -1 ? order.length : i
}

// hls.js audioTrack index of the most-preferred available language (-1 if the list is empty).
function preferredAudioIndex(tracks: Array<{ lang?: string }>, preferred = 'en'): number {
  let best = -1
  let bestRank = Infinity
  tracks.forEach((t, i) => {
    const r = audioLangRank(t.lang ?? '', preferred)
    if (r < bestRank) { bestRank = r; best = i }
  })
  return best
}

interface SubtitleTracksProps {
  externalSubs: Array<{ id: number; name: string; lang: string; url: string }>
  proxyPort: string
  proxyCapability: string
  currentSubtitle: number
  subtitleOffset: number
  /** For progressive torrent remuxes the video timeline starts at 0 after each seek; external
   *  subs are timed against the full movie, so shift cues back by this many seconds. */
  timelineOffset: number
}

// Lazy-load: render a <track> element ONLY for the currently selected external sub.
// Rendering every external sub eagerly caused the browser to fetch all of them in
// parallel, which triggered HTTP 429 (rate-limit) responses from opensubtitles.
//
// The timing offset is applied IN-MEMORY by shifting each cue's start/end time —
// not by re-fetching the VTT with a new `&offset=`. Re-fetching remounted the
// <track>, which left residual cues on screen (the "bleeding" artifact) and made
// every nudge a network round-trip. Loading once and mutating cue times makes the
// offset instant and lets the browser's native cue lifecycle clear cleanly.
const SubtitleTracks = memo(({ externalSubs, proxyPort, proxyCapability, currentSubtitle, subtitleOffset, timelineOffset }: SubtitleTracksProps) => {
  const trackRef = useRef<HTMLTrackElement>(null)
  // Pristine cue times captured on first load, so repeated offset changes always
  // shift from the original timing (never compound).
  const originalsRef = useRef<Array<{ start: number; end: number }> | null>(null)

  const selected = currentSubtitle >= 1000 ? externalSubs.find((subtitle) => subtitle.id === currentSubtitle) : undefined
  const localUrl = selected?.url.startsWith('offline:') ?? false
  const proxiedUrl = selected ? resolveSubtitleTrackUrl(selected.url, proxyPort, proxyCapability) : ''
  // New subtitle source → forget the previous track's captured timings.
  useEffect(() => { originalsRef.current = null }, [proxiedUrl])

  // Capture originals once the cues parse, then (re)apply the current offset. Runs on
  // offset change too — instantly, with no network request or remount.
  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const applyOffset = () => {
      const cues = el.track?.cues
      if (!cues || cues.length === 0) return
      if (!originalsRef.current || originalsRef.current.length !== cues.length) {
        originalsRef.current = Array.from({ length: cues.length }, (_, i) => {
          const c = cues[i] as TextTrackCue
          return { start: c.startTime, end: c.endTime }
        })
      }
      const orig = originalsRef.current
      for (let i = 0; i < cues.length; i++) {
        const c = cues[i] as TextTrackCue
        const o = orig[i]
        if (!o) continue
        c.startTime = Math.max(0, o.start + subtitleOffset - timelineOffset)
        c.endTime = Math.max(0, o.end + subtitleOffset - timelineOffset)
      }
    }
    applyOffset()
    el.addEventListener('load', applyOffset)
    return () => el.removeEventListener('load', applyOffset)
  }, [subtitleOffset, timelineOffset, proxiedUrl])

  if (!selected || (!localUrl && !proxyPort)) return null

  return (
    <track
      ref={trackRef}
      key={selected.id}
      id={selected.id.toString()}
      kind="subtitles"
      src={proxiedUrl}
      srcLang={selected.lang}
      label={selected.name}
      default
    />
  )
})

SubtitleTracks.displayName = 'SubtitleTracks'


export function VideoPlayer({
  content, episode, session, streamHeaders, initialProviderId, allStreams = [], sourceStatuses = [], profileId, resumeAtSeconds: initialResumeAt,
  defaultSubtitleLanguage, offlineSubtitles = [], onClose, onNextEpisode, nextEpisode, autoplayNextEpisode = true, embedded = false, onPip,
}: Props) {
  const { t, i18n } = useTranslation()
  const uiAudioLang = normalizeLang(i18n?.language ?? 'en')
  const uiAudioLangRef = useRef(uiAudioLang)
  uiAudioLangRef.current = uiAudioLang
  const rawUiLang = (i18n?.language || '').toLowerCase().split(/[-_]/)[0] ?? ''
  const uiStreamAudioLang = /^[a-z]{2,3}$/.test(rawUiLang) ? rawUiLang : undefined
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controlsPinnedRef = useRef(false)
  const audibleVolumeRef = useRef(1)

  const [activeStreamUrl, setActiveStreamUrl] = useState(session.manifestUrl)
  const [activeHeaders, setActiveHeaders] = useState<Record<string, string> | undefined>(streamHeaders)
  const [activeSourceId, setActiveSourceId] = useState<string | null>(initialProviderId || null)
  const [resumeAtSeconds, setResumeAtSeconds] = useState(initialResumeAt ?? 0)

  const [sources, setSources] = useState<Array<{ id: string; name: string; enabled: boolean }>>([])
  const [switchingSource, setSwitchingSource] = useState(false)
  const [switchingStatus, setSwitchingStatus] = useState<string | null>(null)
  const [switchingError, setSwitchingError] = useState<string | null>(null)
  const [awaitingFallback, setAwaitingFallback] = useState(false)
  const playbackRecoveryDeadlineRef = useRef<PlaybackRecoveryDeadline | null>(null)
  if (!playbackRecoveryDeadlineRef.current) {
    playbackRecoveryDeadlineRef.current = new PlaybackRecoveryDeadline()
  }

  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  // For progressive (remuxed) P2P torrent streams the browser can't know the total duration up
  // front — it reports the buffered end, which visibly counts up. When such a source is active we
  // substitute the known TMDB runtime so the total time shows instantly. 0 = no override (use the
  // real video.duration, e.g. HLS / direct-MP4 sources, which report duration correctly).
  const [overrideDuration, setOverrideDuration] = useState(0)
  const overrideDurationRef = useRef(0)
  overrideDurationRef.current = overrideDuration
  const knownRuntimeSecs = ((episode?.durationMins ?? content.durationMins) ?? 0) * 60
  // Progressive torrent remuxes restart ffmpeg from `?start=` on seek; the <video> timeline
  // resets to 0 while the UI shows full-movie time via this offset.
  const [torrentTimelineOffset, setTorrentTimelineOffset] = useState(0)
  const torrentTimelineOffsetRef = useRef(0)
  torrentTimelineOffsetRef.current = torrentTimelineOffset
  const torrentStreamRef = useRef<{ baseUrl: string; transcoded: boolean } | null>(null)
  // A torrent seek is a LEGITIMATE long operation, not a dead source: the stream server downloads a
  // ~66-second forward window (up to 90s of grace on a slow swarm) before ffmpeg emits its first
  // byte. The generic provider watchdogs judge on elapsed time / buffer progress and would call
  // that a failure after 20–25s, racing an in-flight request into fallback and error handling. This
  // flag marks the window between the reload and the first byte (or a real media error).
  const [torrentSeeking, setTorrentSeeking] = useState(false)
  const torrentSeekingRef = useRef(false)
  torrentSeekingRef.current = torrentSeeking
  // HLS proxy port for external subtitle fetches/tracks — NOT the torrent server's port.
  const [hlsProxyPort, setHlsProxyPort] = useState('')
  const [hlsProxyCapability, setHlsProxyCapability] = useState('')
  const [buffered, setBuffered] = useState(0)
  const [currentLevel, setCurrentLevel] = useState(-1)
  const [levels, setLevels] = useState<Array<{ height: number; bitrate: number }>>([])
  const [decodedDimensions, setDecodedDimensions] = useState<{ width: number; height: number } | null>(null)
  // HLS alternate audio renditions. id maps directly to hls.js's audioTrack index.
  // -1 = the stream's default/original audio (also used when a manifest has a single track).
  const [audioTracks, setAudioTracks] = useState<Array<{ id: number; name: string; lang: string }>>([])
  const [currentAudioTrack, setCurrentAudioTrack] = useState(-1)
  const [internalSubs, setInternalSubs] = useState<Array<{ id: number; name: string; lang: string }>>([])
  const [externalSubs, setExternalSubs] = useState<Array<{ id: number; name: string; lang: string; url: string }>>([])
  const externalSubsRef = useRef<Array<{ id: number; name: string; lang: string; url: string }>>([])
  externalSubsRef.current = externalSubs

  // Internal HLS subtitles take priority because they are timed to the active stream.
  // Keep external variants only for languages not present internally, then sort the final list
  // deterministically so every variant of a language stays together. The saved preferred
  // language leads the list; remaining languages are alphabetical, with internal tracks first.
  const subtitleTracks = (() => {
    const preferredLang = normalizeLang(defaultSubtitleLanguage ?? "")
    const internalLangs = new Set(internalSubs.map((track) => normalizeLang(track.lang)))
    const combined = [
      ...internalSubs,
      ...externalSubs
        .filter((track) => !internalLangs.has(normalizeLang(track.lang)))
        .map((track) => ({ id: track.id, name: track.name, lang: track.lang })),
    ]

    return combined.sort((a, b) => {
      const aLang = normalizeLang(a.lang)
      const bLang = normalizeLang(b.lang)
      if (preferredLang) {
        const preferredOrder = Number(bLang === preferredLang) - Number(aLang === preferredLang)
        if (preferredOrder !== 0) return preferredOrder
      }
      const aLabel = LANGUAGE_MAP[aLang] ?? a.name
      const bLabel = LANGUAGE_MAP[bLang] ?? b.name
      const languageOrder = aLabel.localeCompare(bLabel, undefined, { sensitivity: "base" })
      if (languageOrder !== 0) return languageOrder
      const sourceOrder = Number(a.id >= 1000) - Number(b.id >= 1000)
      if (sourceOrder !== 0) return sourceOrder
      const nameOrder = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
      return nameOrder !== 0 ? nameOrder : a.id - b.id
    })
  })()
  const [currentSubtitle, setCurrentSubtitle] = useState(-1)
  const subtitlePreferenceKeyRef = useRef('')

  useEffect(() => {
    const preferredLang = normalizeLang(defaultSubtitleLanguage ?? '')
    const preferenceKey = [content.id, episode?.id ?? '', activeStreamUrl, preferredLang].join(':')
    if (!preferredLang || subtitlePreferenceKeyRef.current === preferenceKey) return
    const preferred = subtitleTracks.find((track) => normalizeLang(track.lang) === preferredLang)
    if (!preferred) return
    subtitlePreferenceKeyRef.current = preferenceKey
    setCurrentSubtitle(preferred.id)
    const hls = hlsRef.current
    if (hls) {
      const internal = preferred.id >= 0 && preferred.id < 1000
      hls.subtitleDisplay = internal
      hls.subtitleTrack = internal ? preferred.id : -1
    }
  }, [defaultSubtitleLanguage, content.id, episode?.id, activeStreamUrl, subtitleTracks])
  // Subtitle size is a global preference — remember the user's S/M/L choice across
  // titles and sessions via localStorage.
  const [subtitleSize, setSubtitleSize] = useState<'small' | 'medium' | 'large'>(() => {
    const saved = (typeof localStorage !== 'undefined' && localStorage.getItem('km_subtitle_size')) || ''
    return saved === 'small' || saved === 'medium' || saved === 'large' ? saved : 'medium'
  })
  const [subtitleOffset, setSubtitleOffset] = useState(0)
  const [autoSyncState, setAutoSyncState] = useState<'idle' | 'running' | 'done' | 'fail'>('idle')
  const autoSyncAbortRef = useRef<AbortController | null>(null)
  const autoSyncResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)
  const [showControls, setShowControls] = useState(true)
  const [dismissedNextEpisodeKey, setDismissedNextEpisodeKey] = useState<string | null>(null)
  const nextEpisodePromptKey = nextEpisode ? `${content.id}:${episode?.id ?? ''}:${nextEpisode.id}` : null
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hlsError, setHlsError] = useState<string | null>(null)
  const hasHlsError = Boolean(hlsError)
  const [openSettingsSignal, setOpenSettingsSignal] = useState(0)
  const clearSettingsSignal = useCallback(() => setOpenSettingsSignal(0), [])
  // True from when a stream starts loading until the first frame actually plays.
  // Drives the "Loading video…" overlay so the user never stares at a black screen.
  const [initialLoading, setInitialLoading] = useState(true)
  const initialLoadingRef = useRef(initialLoading)
  initialLoadingRef.current = initialLoading
  const activeStreamUrlRef = useRef(activeStreamUrl)
  activeStreamUrlRef.current = activeStreamUrl
  const activeHeadersRef = useRef(activeHeaders)
  activeHeadersRef.current = activeHeaders
  const activeSourceIdRef = useRef(activeSourceId)
  activeSourceIdRef.current = activeSourceId
  const [sourceSwitchNonce, setSourceSwitchNonce] = useState(0)
  // True while playback is stalled waiting on the network — most visibly after a
  // seek, where fetching the new position can take a while on slow CDNs. Debounced
  // so quick buffers don't flash the overlay.
  const [isBuffering, setIsBuffering] = useState(false)
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const durationRef = useRef(duration)
  durationRef.current = duration
  const currentTimeRef = useRef(currentTime)
  currentTimeRef.current = currentTime

  // Latest subtitle selection, read inside the (rarely re-created) HLS handlers so a
  // source switch re-applies the user's choice instead of letting hls.js auto-enable
  // an internal track on top of a selected external one (which shows doubled subs).
  const currentSubtitleRef = useRef(currentSubtitle)
  currentSubtitleRef.current = currentSubtitle

  // Normalized language code of the active audio choice, read inside the (rarely re-created)
  // HLS handlers so a source switch re-selects the SAME language by code (track indices differ
  // per manifest). Empty = no explicit pick yet → fall back to the preferred-language auto-select.
  const currentAudioLangRef = useRef<string>('')
  const userSelectedAudioTrackRef = useRef<number>(-1)

  useEffect(() => {
    userSelectedAudioTrackRef.current = -1
  }, [activeStreamUrl, content.id, episode?.id])

  // Automatic source fallback: remember which sources we've already given up on for
  // this title, count consecutive fatal network errors, and hold the latest fallback
  // fn in a ref so the (rarely re-created) HLS error handler always calls the current one.
  const triedSourcesRef = useRef<Set<string>>(new Set())
  const networkErrorCountRef = useRef(0)
  const mediaErrorCountRef = useRef(0)
  const pinnedRetryCountRef = useRef(0)
  const lastWorkingSourceRef = useRef<{ providerId: string | null; url: string; headers?: Record<string, string> } | null>(null)
  const autoFallbackRef = useRef<(reason: string) => void>(() => {})
  // Set once the user explicitly picks a source. While pinned, allow one mid-playback kick,
  // but never strand initial loading forever — restore the last working source or fall back.
  const userPinnedSourceRef = useRef(false)

  useEffect(() => {
    mediaErrorCountRef.current = 0
    pinnedRetryCountRef.current = 0
    networkErrorCountRef.current = 0
  }, [activeStreamUrl, sourceSwitchNonce])

  useEffect(() => {
    lastWorkingSourceRef.current = null
  }, [content.id, episode?.id, session.manifestUrl])

  // Reset local state on external prop changes (e.g. initial load)
  useEffect(() => {
    setActiveStreamUrl(session.manifestUrl)
    setActiveHeaders(streamHeaders)
    setActiveSourceId(initialProviderId || null)
    setResumeAtSeconds(initialResumeAt ?? 0)
    setSwitchingError(null)
    // Fresh title/episode → forget which sources failed last time.
    triedSourcesRef.current = new Set()
    networkErrorCountRef.current = 0
    mediaErrorCountRef.current = 0
    pinnedRetryCountRef.current = 0
    lastWorkingSourceRef.current = null
    // A new title/episode is a fresh decision: clear any source the user pinned on the
    // PREVIOUS title. Without this, a manual source pick stays pinned across every later
    // title, so the auto-fallback refuses to switch off a slow/dead initial source and
    // just retries it — the "fetching takes forever / keeps buffering" symptom.
    userPinnedSourceRef.current = false
  }, [session.manifestUrl, streamHeaders, initialProviderId, initialResumeAt])

  // Register stream headers with main process so HLS.js segment requests get correct headers
  useEffect(() => {
    if (activeHeaders && Object.keys(activeHeaders).length > 0) {
      providersApi.registerStreamHeaders(activeStreamUrl, activeHeaders).catch(() => {})
    }
  }, [activeStreamUrl, activeHeaders])

  // Fetch list of available/enabled providers on mount
  useEffect(() => {
    let cancelled = false
    providersApi.list()
      .then((list) => {
        if (!cancelled) setSources(list.filter((s) => s.enabled))
      })
      .catch((err) => {
        console.error('Failed to list providers:', err)
      })
    return () => { cancelled = true }
  }, [])

  // Auto-dismiss switching error banner after 5s
  useEffect(() => {
    if (switchingError) {
      const timer = setTimeout(() => setSwitchingError(null), 5000)
      return () => clearTimeout(timer)
    }
  }, [switchingError])

  const getStreamRequest = useCallback(() => {
    const imdbId = content.imdbId ?? undefined
    const tmdbId = content.tmdbId ?? undefined
    if (!imdbId && !tmdbId) return null

    const req: any = {
      imdbId,
      tmdbId,
      type: content.type === 'series' ? 'tv' : 'movie',
      title: content.title,
      ...(uiStreamAudioLang ? { audioLang: uiStreamAudioLang } : {}),
    }

    if (content.type === 'series' && episode) {
      const seasonNumber = (() => {
        for (const s of content.seasons || []) {
          if (s.episodes.some((e) => e.id === episode.id)) {
            return s.seasonNumber
          }
        }
        return 1
      })()
      req.season = seasonNumber
      req.episode = episode.episodeNumber
    }

    return req
  }, [content, episode, uiStreamAudioLang])

  // Cancel ref: incremented on each source switch attempt. If the value changes
  // mid-flight, the result is discarded (user pressed Cancel or started another switch).
  const switchGenRef = useRef(0)
  const preSwitchStateRef = useRef<{
    wasPlaying: boolean
    userPinned: boolean
    currentAudioLang: string
    overrideDuration: number
    torrentStream: { baseUrl: string; transcoded: boolean } | null
    torrentTimelineOffset: number
  } | null>(null)

  const snapshotPreSwitchState = useCallback(() => {
    const video = videoRef.current
    preSwitchStateRef.current = {
      wasPlaying: video ? !video.paused : true,
      userPinned: userPinnedSourceRef.current,
      currentAudioLang: currentAudioLangRef.current,
      overrideDuration: overrideDurationRef.current,
      torrentStream: torrentStreamRef.current,
      torrentTimelineOffset: torrentTimelineOffsetRef.current,
    }
  }, [])

  const restorePreSwitchState = useCallback((resumePlayback = true) => {
    const snapshot = preSwitchStateRef.current
    preSwitchStateRef.current = null
    if (!snapshot) return
    userPinnedSourceRef.current = snapshot.userPinned
    currentAudioLangRef.current = snapshot.currentAudioLang
    setOverrideDuration(snapshot.overrideDuration)
    torrentStreamRef.current = snapshot.torrentStream
    setTorrentTimelineOffset(snapshot.torrentTimelineOffset)
    if (resumePlayback) {
      void videoRef.current?.play().catch(() => {})
    }
  }, [])

  const cancelSourceSwitch = useCallback(() => {
    switchGenRef.current += 1
    playbackRecoveryDeadlineRef.current?.cancel()
    void torrentApi.cancelResolve?.()?.catch?.(() => {})
    const wasAwaitingFallback = awaitingFallback
    setSwitchingSource(false)
    setAwaitingFallback(false)
    setSwitchingStatus(null)
    setSwitchingError(null)
    if (wasAwaitingFallback) {
      setHlsError('Automatic source switching was cancelled. Choose a source manually.')
    } else {
      restorePreSwitchState(true)
    }
  }, [awaitingFallback, restorePreSwitchState])

  // A torrent stream is a progressive MP4 (remuxed or direct), not an HLS manifest: it carries the
  // ONE audio stream ffmpeg selected and no rendition metadata, so hls.js never fires
  // AUDIO_TRACKS_UPDATED for it and the Audio menu would keep showing the previous source's tracks.
  // Publish the dub we asked the remux for as the stream's sole track so the menu reads "Spanish"
  // (or French / Portuguese / German …) — and never advertise renditions the MP4 doesn't contain.
  const publishTorrentAudioTrack = (lang: string) => {
    if (!lang) { setAudioTracks([]); setCurrentAudioTrack(-1); return }
    setAudioTracks([{ id: -1, name: getCleanAudioName('', lang), lang }])
    setCurrentAudioTrack(-1)
    currentAudioLangRef.current = lang
  }

  // Drop the outgoing source's audio renditions as a new source is COMMITTED. A torrent has already
  // published its single dub (above), so this only clears for non-torrent sources, whose real list
  // arrives with hls.js's AUDIO_TRACKS_UPDATED. Deliberately not done on entry: a switch that is
  // cancelled or fails must leave the still-playing source's Audio menu intact.
  const resetAudioForNonTorrentSource = () => {
    if (torrentStreamRef.current) return
    setAudioTracks([])
    setCurrentAudioTrack(-1)
  }

  const handleSourceChange = async (providerId: string, isAuto = false) => {
    if (providerId === activeSourceId) return
    const selectedQuality = allStreams.find((source) => source.providerId === providerId)?.streams[0]?.qualityInfo
    if ((selectedQuality?.releaseType === 'cam' || selectedQuality?.releaseType === 'telesync') && !window.confirm(t('player.camWarning'))) return
    playbackRecoveryDeadlineRef.current?.cancel()
    const previouslyPinned = userPinnedSourceRef.current
    snapshotPreSwitchState()

    // An explicit pick (e.g. the user choosing the only black-and-white mirror) pins the
    // source so the auto-fallback never silently switches them back to a different one.
    if (!isAuto) userPinnedSourceRef.current = true

    const currentPos = videoRef.current ? videoRef.current.currentTime : 0
    // Silence the outgoing source NOW. Resolving a replacement can take tens of seconds (a torrent
    // waits on peers), and leaving the old stream running means its audio keeps playing under the
    // "Switching…" overlay — and it keeps consuming bandwidth the new source needs.
    try { videoRef.current?.pause() } catch { /* noop */ }
    const gen = ++switchGenRef.current
    setSwitchingSource(true)
    setSwitchingStatus(null)
    setSwitchingError(null)
    // Reset any runtime override; only a transcoded torrent (resolved below) re-enables it.
    setOverrideDuration(0)
    torrentStreamRef.current = null
    setTorrentSeeking(false)
    setTorrentTimelineOffset(0)

    // Fast path: use a stream already collected during the initial provider race
    const cached = allStreams.find((s) => s.providerId === providerId)
    if (cached && cached.streams.length > 0) {
      const stream = cached.streams[0]!

      // P2P torrent sources carry a magnet URL that must be resolved to a localhost MP4 URL on
      // demand (this starts the BitTorrent download). Only happens when the user actually picks
      // a torrent dub — discovery never downloads anything.
      let playUrl = stream.url
      if (playUrl.startsWith('magnet:')) {
        // Tell the torrent remux which dub to select. A release tagged with exactly ONE language
        // (every Torrentio candidate is: `audioLangs: [lang]`, and its name says so — "Torrent -
        // Spanish-1080P") DECLARES what it ships, so that wins. `currentAudioLangRef` is only a
        // fallback for multi-audio releases: it can still hold the PREVIOUS source's language, and
        // letting a stale 'en' win here is exactly what made a Spanish pick remux English audio and
        // label the menu English. A multi-audio release with no remembered pick → '' (ffmpeg default).
        const declaredLang = (stream.audioLangs?.length ?? 0) === 1 ? normalizeLang(stream.audioLangs![0]!) : ''
        const wantLang = declaredLang || currentAudioLangRef.current
        let magnetTimer: ReturnType<typeof setTimeout> | null = null
        const res = await Promise.race([
          torrentApi.resolve(playUrl, wantLang),
          new Promise<Awaited<ReturnType<typeof torrentApi.resolve>>>((resolve) => {
            magnetTimer = setTimeout(() => resolve({ error: 'Torrent readiness timed out; choose another 1080p source.' }), 22_000)
          }),
        ])
        if (magnetTimer) clearTimeout(magnetTimer)
        if (gen !== switchGenRef.current) return
        if (!res?.url) {
          restorePreSwitchState(true)
          setSwitchingError(res?.error ? `Torrent: ${res.error}` : 'Could not start this torrent. Try another source.')
          setSwitchingStatus(null)
          setSwitchingSource(false)
          setAwaitingFallback(false)
          return
        }
        const baseUrl = res.url.split('?')[0]!
        torrentStreamRef.current = { baseUrl, transcoded: !!res.transcoded }
        playUrl = res.url
        // Label with what is genuinely audible, never with what we asked for. A release advertised
        // as Spanish that only carries Spanish SUBTITLES resolves to its English audio, and saying
        // "Spanish" there is simply false — the exact complaint this fixes.
        const playingLang = res.audioLang || wantLang
        publishTorrentAudioTrack(playingLang)
        if (wantLang && playingLang !== wantLang) {
          setSwitchingError(`This release has no ${getCleanAudioName('', wantLang)} audio — playing ${getCleanAudioName('', playingLang)}. Pick another source for that dub.`)
        }
        // A remuxed (non-MP4) torrent streams progressively with unknown duration — show the
        // TMDB runtime as the total instead of the buffered end ticking up. Direct-MP4 torrents
        // serve with Range and report their real duration, so no override there.
        if (res.transcoded && knownRuntimeSecs > 0) setOverrideDuration(knownRuntimeSecs)
        // NOTE: transcoded torrents always stream from 0 (createReadStream) — we do NOT resume via
        // ?start=. Restarting ffmpeg mid-file needs `-ss` on the on-disk torrent file, but WebTorrent
        // persists pieces to disk lazily (only on completion), so an early ?start= hits a file that
        // doesn't exist yet → "Video failed to load". Streaming from 0 is reliable; the player seeks
        // within the buffered region natively (see handleSeek). Switching to a dub restarts it at 0.
      }

      if (stream.headers && Object.keys(stream.headers).length > 0) {
        await providersApi.registerStreamHeaders(playUrl, stream.headers).catch(() => {})
      }
      if (gen !== switchGenRef.current) return
      preSwitchStateRef.current = null
      resetAudioForNonTorrentSource()
      pinnedRetryCountRef.current = 0
      mediaErrorCountRef.current = 0
      networkErrorCountRef.current = 0
      setResumeAtSeconds(currentPos)
      setActiveStreamUrl(playUrl)
      setActiveHeaders(stream.headers)
      setActiveSourceId(providerId)
      setSourceSwitchNonce((n) => n + 1)
      setSwitchingStatus(null)
      setSwitchingSource(false)
      setAwaitingFallback(false)
      return
    }

    // Slow path: no cached stream — extract fresh from the provider
    const req = getStreamRequest()
    if (!req) {
      restorePreSwitchState(true)
      setSwitchingError('Content is missing metadata IDs to request stream')
      setSwitchingStatus(null)
      setSwitchingSource(false)
      setAwaitingFallback(false)
      return
    }

    let streamTimer: ReturnType<typeof setTimeout> | null = null
    try {
      // Race the IPC call against a 20s timeout so the UI never hangs forever
      const timeout = new Promise<null>((resolve) => {
        streamTimer = setTimeout(() => resolve(null), 20_000)
      })
      const result = await Promise.race([
        providersApi.getStream(providerId, req),
        timeout,
      ])
      if (streamTimer) clearTimeout(streamTimer)

      // If the user cancelled while we were waiting, bail out silently
      if (gen !== switchGenRef.current) return

      if (!result) {
        restorePreSwitchState(true)
        setSwitchingError('Timed out — server took too long to respond. Try another source.')
        setSwitchingStatus(null)
        setSwitchingSource(false)
        setAwaitingFallback(false)
        return
      }

      if (result.streams && result.streams.length > 0) {
        const winningStream = result.streams[0]
        const freshReleaseType = winningStream.qualityInfo?.releaseType
        if ((freshReleaseType === 'cam' || freshReleaseType === 'telesync') && !window.confirm(t('player.camWarning'))) {
          restorePreSwitchState(true)
          userPinnedSourceRef.current = previouslyPinned
          return
        }
        const currentRequest = usePlayerStore.getState().request
        if (currentRequest) {
          const statusBase = currentRequest.sourceStatuses ?? sourceStatuses
          const availableStatus: ProviderSourceStatus = {
            providerId,
            providerName: result.providerName,
            state: 'available',
            qualityInfo: winningStream.qualityInfo,
          }
          const freshSourceStatuses = statusBase.some((status) => status.providerId === providerId)
            ? statusBase.map((status) => status.providerId === providerId ? availableStatus : status)
            : [...statusBase, availableStatus]
          const freshStream: CachedStream = {
            providerId: result.providerId,
            providerName: result.providerName,
            streams: result.streams,
          }
          usePlayerStore.getState().patchRequest({
            allStreams: [...(currentRequest.allStreams ?? []).filter((source) => source.providerId !== providerId), freshStream],
            sourceStatuses: rankSourceStatuses(freshSourceStatuses),
          })
        }
        if (winningStream.headers && Object.keys(winningStream.headers).length > 0) {
          await providersApi.registerStreamHeaders(winningStream.url, winningStream.headers).catch(() => {})
        }
        if (gen !== switchGenRef.current) return
        preSwitchStateRef.current = null
        resetAudioForNonTorrentSource()
        pinnedRetryCountRef.current = 0
        mediaErrorCountRef.current = 0
        networkErrorCountRef.current = 0
        setResumeAtSeconds(currentPos)
        setActiveStreamUrl(winningStream.url)
        setActiveHeaders(winningStream.headers)
        setActiveSourceId(providerId)
        setSourceSwitchNonce((n) => n + 1)
      } else {
        restorePreSwitchState(true)
        setSwitchingError(result?.error || 'Provider returned no working stream.')
      }
    } catch (err) {
      if (streamTimer) clearTimeout(streamTimer)
      if (!mountedRef.current || gen !== switchGenRef.current) return
      restorePreSwitchState(true)
      setSwitchingError(`Failed to switch stream: ${String(err)}`)
    } finally {
      if (streamTimer) clearTimeout(streamTimer)
      if (mountedRef.current && gen === switchGenRef.current) {
        setSwitchingSource(false)
        setAwaitingFallback(false)
        setSwitchingStatus(null)
      }
    }
  }

  // Automatically move to the next collected source when the current one can't play
  // (segments never start, buffering hangs, or fatal network errors). This is what
  // keeps playback reliable on flaky CDNs instead of spinning on "Loading video…".
  const autoFallback = (reason: string) => {
    if (switchingSource) return
    // A torrent seek is still downloading its forward window — never treat that as a dead source.
    if (torrentSeekingRef.current) {
      console.warn(`[auto-fallback] ${reason} — torrent seek in progress, waiting`)
      return
    }
    // A torrent is ALWAYS an explicit user choice (auto-fallback never selects one), and its
    // startup/seek costs are nothing like an embed's. Generic embed fallback must not handle it,
    // independently of the pin below — the pin is cleared on every new title, this is not.
    if (torrentStreamRef.current || activeSourceId?.startsWith('p2p-')) {
      console.warn(`[auto-fallback] ${reason} — active source is an explicitly chosen torrent, not switching`)
      networkErrorCountRef.current = 0
      return
    }
    if (userPinnedSourceRef.current) {
      // Allow at most 1 retry if the pinned source already proved playable mid-playback.
      if (!initialLoadingRef.current && pinnedRetryCountRef.current < 1) {
        console.warn(`[auto-fallback] ${reason} — source is user-pinned mid-playback, retrying once`)
        pinnedRetryCountRef.current += 1
        networkErrorCountRef.current = 0
        try { hlsRef.current?.startLoad() } catch { /* noop */ }
        return
      }
      if (activeSourceId) triedSourcesRef.current.add(activeSourceId)
      const prevWorking = lastWorkingSourceRef.current
      if (prevWorking && prevWorking.url !== activeStreamUrl) {
        console.warn(`[auto-fallback] ${reason} — pinned source failed, restoring previous working source`)
        preSwitchStateRef.current = null
        userPinnedSourceRef.current = false
        pinnedRetryCountRef.current = 0
        mediaErrorCountRef.current = 0
        networkErrorCountRef.current = 0
        resetAudioForNonTorrentSource()
        setAwaitingFallback(false)
        setHlsError(null)
        setInitialLoading(true)
        setActiveStreamUrl(prevWorking.url)
        setActiveHeaders(prevWorking.headers)
        setActiveSourceId(prevWorking.providerId)
        setSourceSwitchNonce((n) => n + 1)
        setSwitchingError(t('player.sourceFailedRestored'))
        return
      }
      console.warn(`[auto-fallback] ${reason} — pinned source failed without prior working source, unpinning`)
      userPinnedSourceRef.current = false
      pinnedRetryCountRef.current = 0
    }
    if (activeSourceId) triedSourcesRef.current.add(activeSourceId)
    // Auto-fallback only ever switches between EMBED sources (fast HLS). NEVER auto-switch into a
    // P2P torrent (`p2p-*`): they take up to ~25s of peer discovery and frequently have no peers,
    // so cycling into them is exactly the "keeps switching server source, loads forever, then
    // 'no peers found'" symptom. Torrent dubs are an explicit user choice only.
    const next = selectAutomaticFallback(allStreams, activeSourceId ?? null, triedSourcesRef.current)
    if (next) {
      playbackRecoveryDeadlineRef.current?.cancel()
      console.warn(`[auto-fallback] ${reason} — switching to ${next.providerName} (${next.providerId})`)
      networkErrorCountRef.current = 0
      mediaErrorCountRef.current = 0
      pinnedRetryCountRef.current = 0
      setSwitchingError(null)
      handleSourceChange(next.providerId, true)
    } else {
      const hasSearchingSources = sourceStatuses.some((status) => status.state === 'searching')
      console.warn(`[auto-fallback] ${reason} — no untried sources left (searching=${hasSearchingSources})`)
      setInitialLoading(false)
      if (hasSearchingSources) {
        setHlsError(null)
        setAwaitingFallback(true)
        playbackRecoveryDeadlineRef.current?.start(() => {
          setAwaitingFallback(false)
          setHlsError('This title wouldn’t play on any available source. Please try again later or choose a source manually.')
        }, 8000)
      } else {
        setAwaitingFallback(false)
        setHlsError('This title wouldn’t play on any available source. Please try again later or choose a source manually.')
      }
    }
  }
  autoFallbackRef.current = autoFallback

  // The initial winner can fail before the background provider race finishes collecting
  // alternatives. When late sources arrive, recover automatically instead of leaving the
  // terminal Stream Error visible and forcing the user to choose the same source manually.
  useEffect(() => {
    if (!awaitingFallback || switchingSource) return
    const hasUntriedEmbed = allStreams.some((source) =>
      source.providerId !== activeSourceId && !source.providerId.startsWith('p2p-')
        && !triedSourcesRef.current.has(source.providerId) && source.streams.length > 0,
    )
    if (hasUntriedEmbed) {
      setAwaitingFallback(false)
      setInitialLoading(true)
      autoFallbackRef.current('late working source collected')
    }
  }, [allStreams, awaitingFallback, switchingSource, activeSourceId])

  useEffect(() => () => playbackRecoveryDeadlineRef.current?.cancel(), [])

  // Watchdog: give up on a source only when it's genuinely dead — never when it's just slow.
  useEffect(() => {
    if (switchingSource) return
    // A torrent seek in flight is not a stalled source. The stream server is downloading the
    // forward window and has not written a byte yet by design; judging it on elapsed time or
    // buffer progress races a healthy request into fallback/error handling.
    if (torrentSeeking) return
    if (!initialLoading && !isBuffering) return

    // Initial load: no frame has played yet, so judge on elapsed time alone.
    if (initialLoading) {
      const t = setTimeout(() => autoFallbackRef.current('initial-load timeout'), 15000)
      return () => clearTimeout(t)
    }

    // Buffering mid-playback: only fall back if the buffer makes NO progress for a sustained
    // window. A slow-but-advancing source is working (just slow) and must be left alone — the
    // user may have chosen it deliberately. We track the buffered end; as long as it keeps
    // growing, we never switch away. Only a genuinely dead source (no progress for 20s) is dropped.
    let lastEnd = (() => {
      const v = videoRef.current
      return v && v.buffered.length > 0 ? v.buffered.end(v.buffered.length - 1) : 0
    })()
    let stalledMs = 0
    const STEP = 1000
    const NO_PROGRESS_LIMIT = 20000
    const iv = setInterval(() => {
      const v = videoRef.current
      if (!v) return
      const end = v.buffered.length > 0 ? v.buffered.end(v.buffered.length - 1) : 0
      if (end > lastEnd + 0.1) {
        lastEnd = end
        stalledMs = 0
      } else {
        stalledMs += STEP
        if (stalledMs >= NO_PROGRESS_LIMIT) {
          clearInterval(iv)
          autoFallbackRef.current('buffering timeout (no buffer progress)')
        }
      }
    }, STEP)
    return () => clearInterval(iv)
  }, [initialLoading, isBuffering, switchingSource, torrentSeeking, activeStreamUrl, sourceSwitchNonce])

  // Resolve the HLS proxy port once per stream URL change. Torrent sources play from a
  // different local server, so never derive subtitle proxy port from activeStreamUrl alone.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const match = activeStreamUrl.match(/^http:\/\/localhost:(\d+)\/proxy\//)
      if (match) {
        if (!cancelled) {
          setHlsProxyPort(match[1]!)
          try {
            setHlsProxyCapability(new URL(activeStreamUrl).searchParams.get('kmc') ?? '')
          } catch {
            setHlsProxyCapability('')
          }
        }
        return
      }
      const proxyInfo = await window.electronAPI?.getProxyInfo?.()
      if (!cancelled && proxyInfo?.port) {
        setHlsProxyPort(String(proxyInfo.port))
        setHlsProxyCapability(proxyInfo.capability)
      }
    })()
    return () => { cancelled = true }
  }, [activeStreamUrl])

  // Fetch external subtitles on content or episode change
  useEffect(() => {
    let active = true
    setExternalSubs([])
    if (offlineSubtitles.length > 0) {
      setExternalSubs(offlineSubtitles)
      return () => { active = false }
    }

    const fetchSubtitles = async () => {
      try {
        const imdbId = content.imdbId
        if (!imdbId) return

        const isSeries = content.type === 'series' && episode
        let typePath = 'movie'
        let subQuery = imdbId

        if (isSeries) {
          typePath = 'series'
          const seasonNumber = (() => {
            for (const s of content.seasons || []) {
              if (s.episodes.some((e) => e.id === episode.id)) {
                return s.seasonNumber
              }
            }
            return 1
          })()
          subQuery = `${imdbId}:${seasonNumber}:${episode.episodeNumber}`
        }

        if (!hlsProxyPort || !hlsProxyCapability) return

        const listUrl = `http://localhost:${hlsProxyPort}/proxy/opensubtitles-v3.strem.io/subtitles/${typePath}/${subQuery}.json?kmc=${encodeURIComponent(hlsProxyCapability)}`
        const res = await fetch(listUrl)
        if (!res.ok) throw new Error('Subtitles response error')
        
        const data = await res.json()
        if (!active) return

        if (data && Array.isArray(data.subtitles)) {
          const parsed = data.subtitles.map((sub: any, idx: number) => {
            const name = getCleanSubtitleName('', sub.lang)
            return {
              id: 1000 + idx, // offset to avoid clash with HLS internal subtitle IDs
              name,
              lang: sub.lang,
              url: sub.url,
            }
          })
          setExternalSubs(parsed)
        }
      } catch (err) {
        console.error('Failed to load external subtitles:', err)
      }
    }

    fetchSubtitles()

    return () => {
      active = false
    }
  }, [content.id, content.imdbId, content.type, content.seasons, episode, activeStreamUrl, hlsProxyPort, hlsProxyCapability, offlineSubtitles])

  // Enable the selected subtitle track programmatically — disable ALL others to prevent duplication.
  // Three cases:
  //   -1: off → disable all text tracks
  //   0–999: internal HLS track → let hls.js manage its track; only disable external <track> elements
  //   >=1000: external sideload → enable the matching <track>, disable everything else including HLS
  useEffect(() => {
    const video = videoRef.current
    if (hasHlsError || !video) return

    const extIdSet = new Set(externalSubs.map((s) => s.id.toString()))

    const updateTracks = () => {
      if (currentSubtitle < 0) {
        // Off: disable every track
        for (let i = 0; i < video.textTracks.length; i++) {
          const t = video.textTracks[i]
          if (t) t.mode = 'disabled'
        }
      } else if (currentSubtitle >= 1000) {
        // External sideload: show the selected track, disable ALL others (including HLS internal)
        const extTrack = externalSubs.find((t) => t.id === currentSubtitle)
        for (let i = 0; i < video.textTracks.length; i++) {
          const track = video.textTracks[i]
          if (!track) continue
          if (extTrack && (track.id === extTrack.id.toString() || track.label === extTrack.name)) {
            track.mode = 'showing'
          } else {
            track.mode = 'disabled'
          }
        }
      } else {
        // Internal HLS track (0–999): hls.js manages its own track via hls.subtitleTrack.
        // Only disable external <track> elements so they can't overlap with the HLS-rendered sub.
        for (let i = 0; i < video.textTracks.length; i++) {
          const track = video.textTracks[i]
          if (!track) continue
          if (extIdSet.has(track.id)) {
            track.mode = 'disabled'
          }
        }
      }
    }

    updateTracks()
    video.textTracks.addEventListener('addtrack', updateTracks)
    return () => {
      video.textTracks.removeEventListener('addtrack', updateTracks)
    }
  }, [currentSubtitle, externalSubs, hasHlsError])

  // Apply subtitle styling via dynamic ::cue CSS.
  // Sizes are calibrated so small/medium/large feel proportionally correct at full-screen.
  useEffect(() => {
    try { localStorage.setItem('km_subtitle_size', subtitleSize) } catch { /* noop */ }
    const sizeMap = { small: '0.85em', medium: '1.15em', large: '1.55em' }
    const styleId = 'km-subtitle-size'
    let style = document.getElementById(styleId) as HTMLStyleElement | null
    if (!style) {
      style = document.createElement('style')
      style.id = styleId
      document.head.appendChild(style)
    }
    style.textContent = [
      `video::cue {`,
      `  font-size: ${sizeMap[subtitleSize]};`,
      `  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;`,
      `}`,
    ].join('\n')
    return () => {
      const el = document.getElementById(styleId)
      if (el) el.remove()
    }
  }, [subtitleSize])

  // A different source must obtain fresh frame geometry from its own metadata.
  useEffect(() => { setDecodedDimensions(null) }, [activeStreamUrl])

  // Init HLS or direct video
  useEffect(() => {
    const video = videoRef.current
    if (hasHlsError || !video) return

    setHlsError(null)
    setInitialLoading(true)
    setLevels([])
    setCurrentLevel(-1)
    const manifestUrl = activeStreamUrl
    const sourceListeners = createMediaListenerScope(video)
    const playWhenReady: EventListener = () => { video.play().catch(() => {}) }
    const handleDirectMetadata: EventListener = () => {
      if (resumeAtSeconds && resumeAtSeconds > 0 && !torrentStreamRef.current?.transcoded) {
        video.currentTime = resumeAtSeconds
      }
      video.play().catch(() => {})
    }
    const handleDirectError: EventListener = () => {
      setInitialLoading(false)
      setHlsError('Video failed to load. Try a different source.')
    }
    const handleFallbackError: EventListener = () => {
      setInitialLoading(false)
      setHlsError('Stream failed to load. Try choosing a different source.')
    }

    // Detect if this is a direct video file (MP4/WebM) vs HLS manifest
    const isDirectVideo = (() => {
      try {
        const path = new URL(manifestUrl).pathname.toLowerCase()
        return path.endsWith('.mp4') || path.endsWith('.webm') || path.endsWith('.mkv')
      } catch {
        return false
      }
    })()

    if (isDirectVideo) {
      // Direct video — use native <video> playback, no hls.js needed
      video.src = manifestUrl
      sourceListeners.listen('loadedmetadata', handleDirectMetadata, { once: true })
      sourceListeners.listen('error', handleDirectError, { once: true })
      if (video.readyState >= 3) {
        playWhenReady(new Event('canplay'))
      }
      return () => {
        sourceListeners.clear()
        video.removeAttribute('src')
        video.load()
      }
    }

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        // Keep a deep forward buffer so a slow patch of a provider CDN doesn't drain
        // playback. hls.js fills up to maxBufferLength seconds, and beyond that up to
        // maxMaxBufferLength when the bitrate is low enough to fit inside maxBufferSize.
        // A 10-minute ceiling lets the player ride out long fetch hiccups silently.
        maxBufferLength: 60,
        maxMaxBufferLength: 600,
        maxBufferSize: 180 * 1024 * 1024,
        maxBufferHole: 0.5,
        // Stall watchdog: when the buffer goes stuck, nudge the playhead past tiny gaps
        // / discontinuities instead of freezing (the "pause to let it load" symptom).
        highBufferWatchdogPeriod: 1,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 15,
        startPosition: resumeAtSeconds && resumeAtSeconds > 0 ? resumeAtSeconds : -1,
        startLevel: -1,
        abrEwmaDefaultEstimate: 8_000_000,
        abrEwmaFastLive: 3.0,
        abrEwmaSlowLive: 9.0,
        abrEwmaFastVoD: 3.0,
        abrEwmaSlowVoD: 9.0,
        // Be patient with slow/flaky provider CDNs: more retries, longer timeouts, and
        // exponential backoff so a single slow segment doesn't escalate to a fatal error.
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 1000,
        levelLoadingMaxRetry: 6,
        levelLoadingTimeOut: 20000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 1000,
        fragLoadingMaxRetryTimeout: 64000,
        fragLoadingTimeOut: 30000,
        // Encryption-key loading: the default policy only retries ONCE on timeout, so a slow
        // AES-128 key fetch (common on the encrypted MovieAPI streams) gives up almost
        // immediately → keyLoadError → permanent stall. Make it as patient as fragment loading:
        // many retries, long timeouts, exponential backoff. Paired with proxying the key URL
        // (see the proxy's URI="..." rewrite), this makes encrypted sources play reliably.
        keyLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 20000,
            maxLoadTimeMs: 60000,
            timeoutRetry: { maxNumRetry: 8, retryDelayMs: 1000, maxRetryDelayMs: 8000, backoff: 'linear' },
            errorRetry: { maxNumRetry: 8, retryDelayMs: 1000, maxRetryDelayMs: 8000, backoff: 'linear' },
          },
        },
      })

      // Don't let hls.js auto-render an internal subtitle unless the user actually has
      // one selected — otherwise it stacks on top of a selected external track.
      hls.subtitleDisplay = currentSubtitleRef.current >= 0 && currentSubtitleRef.current < 1000

      hls.loadSource(manifestUrl)
      hls.attachMedia(video)

      // Play only after the browser signals it has enough data to start — avoids
      // bufferStalledError caused by calling play() before the first segment buffers.
      sourceListeners.listen('canplay', playWhenReady, { once: true })
      if (video.readyState >= 3) {
        playWhenReady(new Event('canplay'))
      }

      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        const mapped = data.levels.map((l) => ({
          height: getStandardHeight(l.width || 0, l.height || 0) ?? 0,
          bitrate: l.bitrate
        }))
        setLevels(mapped)

        // Stay in AUTO and let ABR ramp the quality up from a safe starting level.
        // Forcing the highest resolution up-front (the previous behaviour) guaranteed a
        // buffer stall on slower provider CDNs — the very interruption we're avoiding.
        // ABR climbs to full quality on its own once the connection proves it can keep up.
        setCurrentLevel(-1)
      })

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, data) => {
        setInternalSubs(data.subtitleTracks.map((t) => ({ id: t.id, name: getCleanSubtitleName(t.name, t.lang ?? ''), lang: t.lang ?? '' })))
        // Re-apply the current selection. Without this, switching source lets hls.js
        // auto-enable an internal subtitle on top of a chosen external one → doubled subs.
        const sel = currentSubtitleRef.current
        if (sel >= 0 && sel < 1000) {
          hls.subtitleDisplay = true
          hls.subtitleTrack = sel
        } else {
          hls.subtitleDisplay = false
          hls.subtitleTrack = -1
        }
      })

      // Audio renditions. Only expose a chooser when the manifest actually carries more than
      // one audio track (most provider streams are single-audio → menu shows "no extra tracks").
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_, data) => {
        const tracks = data.audioTracks ?? []
        if (tracks.length <= 1) {
          setAudioTracks([])
          setCurrentAudioTrack(-1)
          return
        }
        const resolvedTracks = tracks.map((t) => ({
          ...t,
          lang: normalizeLang(t.lang ?? '', t.name ?? ''),
        }))
        // id stays the hls.js audioTrack index; the menu is ordered by language preference
        // (active UI language → English → Spanish → French → …) so the most-wanted dubs sit at the top.
        const opts = tracks
          .map((t, i) => ({ id: i, name: getCleanAudioName(t.name, t.lang ?? ''), lang: resolvedTracks[i]!.lang }))
          .sort((a, b) => audioLangRank(a.lang, uiAudioLangRef.current) - audioLangRank(b.lang, uiAudioLangRef.current))
        setAudioTracks(opts)

        // Decide which track plays. Priority: (1) preserve an explicit track selection on this stream,
        // (2) re-select the user's previously chosen LANGUAGE if this manifest has it (survives source switches),
        // (3) auto-select the most-preferred available language, (4) fall back to hls.js's default rendition.
        const pinnedIdx = userSelectedAudioTrackRef.current
        let idx = pinnedIdx >= 0 && pinnedIdx < tracks.length ? pinnedIdx : -1
        const wantLang = currentAudioLangRef.current
        if (idx < 0 && wantLang) idx = resolvedTracks.findIndex((t) => t.lang === wantLang)
        if (idx < 0) idx = preferredAudioIndex(resolvedTracks, uiAudioLangRef.current)
        if (idx < 0) idx = hls.audioTrack >= 0 ? hls.audioTrack : 0
        hls.audioTrack = idx
        setCurrentAudioTrack(idx)
        currentAudioLangRef.current = resolvedTracks[idx]?.lang ?? ''
      })

      // Keep UI state in sync if hls.js switches the audio track on its own. `hls.audioTrack`
      // is the authoritative selected index (data.id is a playlist id, not the list index).
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => {
        if (hls.audioTracks.length > 1) setCurrentAudioTrack(hls.audioTrack)
      })

      // LEVEL_SWITCHED reports the ABR-chosen level. We deliberately do NOT mirror that
      // into `currentLevel` state: when the user selected AUTO, the UI must keep saying
      // "AUTO" even as the ABR picks 720p / 1080p / etc. behind the scenes.
      // `currentLevel` represents user intent (-1 auto, n = locked tier).
      hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
        playbackApi.reportQuality(
          {
            sessionId: session.sessionId,
            contentId: content.id,
            episodeId: episode?.id,
            quality: `${data.level}`,
            positionSeconds: currentTimeRef.current,
            durationSeconds: durationRef.current,
            bandwidth: hls.bandwidthEstimate,
          },
          profileId
        ).catch(() => {})
      })

      // ── Non-fatal stall handling ───────────────────────────────────────────
      // Some provider CDNs deliver fragments at (or below) real-time, draining the buffer
      // mid-playback (bufferStalledError / fragLoadTimeOut). These are NON-FATAL: hls.js
      // recovers on its own and the browser shows the buffering spinner until data arrives.
      // We let it ride — a gentle loader kick in case fetching stopped, and nothing else.
      // (An earlier "auto-rebuffer-to-goal" that PAUSED playback to build an 8–30s cushion
      // made playback feel constantly stuck and was removed — see DN-035/DN-042. ABR already
      // adapts quality to throughput; we never force the bitrate down on a stall.)
      let keyErrorCount = 0

      // Log ALL hls.js errors — non-fatal demux/parse errors are silently swallowed by
      // the recovery handler below and are usually what causes "duration shown, 0:00 stuck".
      hls.on(Hls.Events.ERROR, (_, data) => {
        console.warn('[hls ERROR]', {
          type: data.type,
          details: data.details,
          fatal: data.fatal,
          reason: (data as any).reason,
          response: data.response ? { code: data.response.code, text: data.response.text } : undefined,
          frag: data.frag ? { sn: (data.frag as any).sn, url: data.frag.url?.slice(0, 140) } : undefined,
        })
        if (!data.fatal) {
          if (
            data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
            data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
            data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR
          ) {
            // Kick the loader in case it stopped fetching; let hls.js + the browser handle the
            // stall naturally (no forced pause).
            try { hls.startLoad() } catch { /* noop */ }
          } else if (
            data.details === Hls.ErrorDetails.KEY_LOAD_ERROR ||
            data.details === Hls.ErrorDetails.KEY_LOAD_TIMEOUT
          ) {
            // The HLS decryption key won't load — segments can't be decrypted, so quality
            // capping / nudging can't help (this is the MovieAPI failure mode). The source
            // is effectively dead; after a couple of failures, jump to the next collected
            // source rather than spinning on a permanent stall.
            if (++keyErrorCount >= 2) autoFallbackRef.current('key load error')
          }
          return
        }
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR: {
            const httpCode = data.response?.code
            const isTerminalHttp = httpCode === 403 || httpCode === 404 || httpCode === 410
            const isManifestFailure = Boolean(data.details) && (
              data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR ||
              data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR
            )
            // Fast-fail dead manifests/terminal HTTP errors or persistent segment loops
            // straight to fallback instead of spinning endlessly on "Loading video…".
            networkErrorCountRef.current += 1
            if (isTerminalHttp || (isManifestFailure && networkErrorCountRef.current >= 1) || networkErrorCountRef.current > 2) {
              autoFallbackRef.current('fatal network error')
            } else {
              hls.startLoad()
            }
            break
          }
          case Hls.ErrorTypes.MEDIA_ERROR:
            // Cap media error recovery attempts before escalating so broken codecs/tracks
            // never trap the player in an infinite recoverMediaError() loop.
            mediaErrorCountRef.current += 1
            if (mediaErrorCountRef.current > 2) {
              autoFallbackRef.current('fatal media error')
            } else {
              hls.recoverMediaError()
            }
            break
          default:
            // hls.js can't handle this URL — try native <video> as a last resort
            // (covers cases where the URL is actually a direct video file or non-standard HLS)
            hls.destroy()
            hlsRef.current = null
            video.src = manifestUrl
            video.play().catch(() => {})
            sourceListeners.listen('error', handleFallbackError, { once: true })
            break
        }
      })

      hlsRef.current = hls
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = manifestUrl
      sourceListeners.listen('loadedmetadata', playWhenReady)
      sourceListeners.listen('error', handleDirectError)
      if (video.readyState >= 3) {
        playWhenReady(new Event('canplay'))
      }
    }

    return () => {
      sourceListeners.clear()
      // Disable the internal subtitle before teardown so it can't linger in a
      // 'showing' state and double up with the next source's subtitles.
      try { if (hlsRef.current) hlsRef.current.subtitleTrack = -1 } catch { /* noop */ }
      hlsRef.current?.destroy()
      hlsRef.current = null
    }
  }, [activeStreamUrl, resumeAtSeconds, content.id, episode?.id, profileId, session.sessionId, hasHlsError, sourceSwitchNonce])

  // Bind to the rendered video so recovery from an error panel also observes the new element.
  const updateDecodedDimensions = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget
    if (video.videoWidth <= 0 || video.videoHeight <= 0) return
    setDecodedDimensions({ width: video.videoWidth, height: video.videoHeight })
  }

  // Video event listeners
  useEffect(() => {
    const video = videoRef.current
    if (hasHlsError || !video) return

    // Sync initial states from video element on mount or url change
    setIsPlaying(!video.paused)
    setIsMuted(video.muted)
    setVolume(video.volume)
    setCurrentTime(video.currentTime)
    setDuration(isNaN(video.duration) ? 0 : video.duration)
    if (video.buffered.length > 0) {
      setBuffered(video.buffered.end(video.buffered.length - 1))
    } else {
      setBuffered(0)
    }

    const showBufferingSoon = () => {
      if (bufferingTimerRef.current) return
      bufferingTimerRef.current = setTimeout(() => {
        bufferingTimerRef.current = null
        setIsBuffering(true)
      }, 250)
    }
    const clearBuffering = () => {
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current)
        bufferingTimerRef.current = null
      }
      setIsBuffering(false)
    }

    const markSourceWorking = () => {
      const recovery = getPlaybackRecoveryPatch('playing')
      playbackRecoveryDeadlineRef.current?.markPlaying()
      setInitialLoading(recovery.initialLoading)
      setAwaitingFallback(recovery.awaitingFallback)
      setHlsError(recovery.hlsError)
      clearBuffering()
      setTorrentSeeking(false)
      networkErrorCountRef.current = 0
      mediaErrorCountRef.current = 0
      pinnedRetryCountRef.current = 0
      if (!torrentStreamRef.current) {
        lastWorkingSourceRef.current = {
          providerId: activeSourceIdRef.current,
          url: activeStreamUrlRef.current,
          headers: activeHeadersRef.current,
        }
      }
    }

    const onPlay = () => setIsPlaying(true)
    const onPause = () => { setIsPlaying(false); clearBuffering() }
    // First frame is actually rendering — drop the loading overlays and reset the
    // network/media-error streaks (the source is clearly working now).
    const onPlaying = () => {
      setIsPlaying(true)
      markSourceWorking()
    }
    // A seeked remux has produced decodable data — the watchdogs can resume judging this source.
    const onCanPlay = () => { clearBuffering(); setTorrentSeeking(false) }
    // …and a real media failure ends the grace window too, so a 503 from an unfetchable seek
    // region can't leave the watchdogs disarmed for the rest of the session.
    const onMediaError = () => setTorrentSeeking(false)
    // Buffering is left to hls.js + the browser — we only show the spinner. We do NOT
    // proactively pause playback to build a cushion: that "auto-rebuffer-to-goal" (v1.1.5)
    // made playback feel constantly stuck, so it was removed (see DN-035/DN-042). hls.js
    // keeps a deep forward buffer; the browser stalls only when it's truly empty and resumes
    // when data arrives. The progress-aware watchdog still switches a source that makes no
    // buffer progress at all.
    const onWaiting = () => showBufferingSoon()
    const onSeeking = () => showBufferingSoon()
    const onStalled = () => showBufferingSoon()
    const onTimeUpdate = () => {
      if (initialLoadingRef.current && video.currentTime > 0 && !video.paused) {
        markSourceWorking()
      }
      const offset = torrentStreamRef.current?.transcoded ? torrentTimelineOffsetRef.current : 0
      const displayTime = video.currentTime + offset
      setCurrentTime(displayTime)
      if (video.buffered.length > 0) {
        setBuffered(video.buffered.end(video.buffered.length - 1) + offset)
      }
    }
    const onDurationChange = () => setDuration(isNaN(video.duration) ? 0 : video.duration)
    const onLoadedMetadata = () => {
      const actualDuration = isNaN(video.duration) ? 0 : video.duration
      setDuration(actualDuration)
      const looksLikeRestrictionPlaceholder = !torrentStreamRef.current && knownRuntimeSecs >= 20 * 60
        && actualDuration > 0 && actualDuration < 3 * 60
      if (looksLikeRestrictionPlaceholder) {
        video.pause()
        autoFallbackRef.current('restricted or placeholder video detected')
      }
    }
    const onVolumeChange = () => {
      if (video.volume > 0) audibleVolumeRef.current = video.volume
      setIsMuted(video.muted)
      setVolume(video.volume)
    }

    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('canplay', onCanPlay)
    video.addEventListener('error', onMediaError)
    video.addEventListener('waiting', onWaiting)
    video.addEventListener('seeking', onSeeking)
    video.addEventListener('stalled', onStalled)
    video.addEventListener('timeupdate', onTimeUpdate)
    video.addEventListener('durationchange', onDurationChange)
    video.addEventListener('loadedmetadata', onLoadedMetadata)
    video.addEventListener('volumechange', onVolumeChange)

    return () => {
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('canplay', onCanPlay)
      video.removeEventListener('error', onMediaError)
      video.removeEventListener('waiting', onWaiting)
      video.removeEventListener('seeking', onSeeking)
      video.removeEventListener('stalled', onStalled)
      video.removeEventListener('timeupdate', onTimeUpdate)
      video.removeEventListener('durationchange', onDurationChange)
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      video.removeEventListener('volumechange', onVolumeChange)
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current)
        bufferingTimerRef.current = null
      }
    }
  }, [activeStreamUrl, knownRuntimeSecs, hasHlsError])

  // Heartbeat every 10s
  useEffect(() => {
    heartbeatRef.current = setInterval(() => {
      if (!videoRef.current) return
      // Prefer the runtime override (progressive torrents report a growing, unreliable duration).
      const dur = overrideDurationRef.current > 0
        ? Math.floor(overrideDurationRef.current)
        : Math.floor(videoRef.current.duration || 0)
      if (dur <= 0) return // Skip heartbeat until video duration metadata is loaded and positive
      playbackApi.heartbeat(
        {
          contentId: content.id,
          episodeId: episode?.id,
          sessionId: session.sessionId,
          positionSeconds: Math.floor(currentTimeRef.current),
          durationSeconds: dur,
          quality: currentLevel === -1 ? 'auto' : `${levels[currentLevel]?.height}p`,
        },
        profileId
      ).catch((err) => {
        console.error('[VideoPlayer] Heartbeat failed:', err)
      })
    }, 10000)

    return () => { if (heartbeatRef.current) clearInterval(heartbeatRef.current) }
  }, [content.id, episode?.id, session.sessionId, profileId, currentLevel, levels])

  // Save final position on unmount to prevent progress loss
  useEffect(() => {
    const mountedVideo = videoRef.current
    return () => {
      const video = mountedVideo
      const pos = video ? Math.floor(video.currentTime) : Math.floor(currentTimeRef.current)
      const dur = overrideDurationRef.current > 0
        ? Math.floor(overrideDurationRef.current)
        : (video ? Math.floor(video.duration || 0) : Math.floor(durationRef.current))
      
      if (pos > 0 && dur > 0) {
        playbackApi.heartbeat(
          {
            contentId: content.id,
            episodeId: episode?.id,
            sessionId: session.sessionId,
            positionSeconds: pos,
            durationSeconds: dur,
            quality: 'auto',
          },
          profileId
        ).catch((err) => {
          console.error('[VideoPlayer] Final unmount heartbeat failed:', err)
        })
      }
    }
  }, [content.id, episode?.id, session.sessionId, profileId])

  const resetControlsTimeout = useCallback(() => {
    setShowControls(true)
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)
    if (controlsPinnedRef.current) return
    controlsTimeoutRef.current = setTimeout(() => setShowControls(false), 3000)
  }, [])

  const pinControls = useCallback(() => {
    controlsPinnedRef.current = true
    setShowControls(true)
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)
  }, [])

  const resumeControlsAutoHide = useCallback(() => {
    controlsPinnedRef.current = false
    resetControlsTimeout()
  }, [resetControlsTimeout])

  useEffect(() => {
    resetControlsTimeout()
    return () => { if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current) }
  }, [resetControlsTimeout])

  const handlePlayPause = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (!video.paused) {
      video.pause()
      setIsPlaying(false)
    } else {
      void video.play().then(() => setIsPlaying(true)).catch(() => {
        try { hlsRef.current?.startLoad() } catch { /* noop */ }
      })
    }
  }, [])
  const handleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.volume === 0) {
      video.volume = audibleVolumeRef.current
      video.muted = false
    } else {
      video.muted = !video.muted
    }
  }, [])
  const handleVolumeChange = (v: number) => {
    if (videoRef.current) { videoRef.current.volume = v; videoRef.current.muted = v === 0 }
  }
  const handleSeek = useCallback((t: number) => {
    const video = videoRef.current
    if (!video) return
    const max = overrideDurationRef.current > 0
      ? overrideDurationRef.current
      : (isNaN(video.duration) ? 0 : video.duration)
    const target = Math.max(0, Math.min(t, max > 0 ? max : t))

    const ts = torrentStreamRef.current
    if (ts?.transcoded) {
      // Progressive remux: served HTTP 200 with no Range support, so a native `video.currentTime`
      // seek makes Chromium re-request from byte 0 → ffmpeg restarts → the movie RESETS. Instead we
      // RELOAD at the seek point: `?start=<sec>&dur=<total>`. The server maps the time to a byte
      // offset, DOWNLOADS that region (so you can jump anywhere — including the middle — not just to
      // already-buffered points) and `-ss` there. We track a timeline offset so the clock/scrub bar
      // stay on full-movie time, so the jump never resets to 0. While the server fetches the target
      // region the player shows its buffering spinner; the source is pinned so it won't auto-switch.
      setTorrentTimelineOffset(target)
      setCurrentTime(target)
      const url = new URL(ts.baseUrl)
      url.searchParams.set('start', String(Math.floor(target)))
      if (max > 0) url.searchParams.set('dur', String(Math.floor(max)))
      const wasPlaying = !video.paused
      // Stand the generic watchdogs down until this request produces data or fails: the server may
      // legitimately hold it for up to 90s while it downloads the forward window (see the flag's
      // declaration). Cleared on canplay / playing / media error.
      setTorrentSeeking(true)
      video.src = url.toString()
      video.load()
      if (wasPlaying) video.play().catch(() => {})
      return
    }
    video.currentTime = target
  }, [])

  const handleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) containerRef.current?.requestFullscreen()
    else document.exitFullscreen()
  }, [])

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(containerRef.current && document.fullscreenElement === containerRef.current))
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  useEffect(() => {
    if (embedded) return
    const onKey = (e: KeyboardEvent) => {
      const video = videoRef.current
      if (!video || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      if (e.target instanceof Element && (
        e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]') ||
        (e.key !== 'Escape' && e.target.closest('button, a[href], [role="button"], [role="slider"]'))
      )) return
      const max = overrideDurationRef.current > 0
        ? overrideDurationRef.current
        : (isNaN(video.duration) ? 0 : video.duration)
      switch (e.key) {
        case ' ': case 'k': handlePlayPause(); break
        case 'ArrowLeft': handleSeek(Math.max(0, currentTimeRef.current - 10)); break
        case 'ArrowRight': handleSeek(max > 0 ? Math.min(max, currentTimeRef.current + 10) : currentTimeRef.current + 10); break
        case 'ArrowUp': video.volume = Math.min(1, video.volume + 0.1); break
        case 'ArrowDown': video.volume = Math.max(0, video.volume - 0.1); break
        case 'm': handleMute(); break
        case 'f': handleFullscreen(); break
        case 'Escape':
          if (document.fullscreenElement) break
          onClose()
          return
        default: return
      }
      e.preventDefault()
      resetControlsTimeout()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [embedded, resetControlsTimeout, onClose, handleSeek, handlePlayPause, handleFullscreen, handleMute])

  const handleLevelChange = (l: number) => { if (hlsRef.current) hlsRef.current.currentLevel = l; setCurrentLevel(l) }
  // Switch the active audio language. id is the hls.js audioTrack index (-1 = original/default).
  // If the requested track is somehow gone, fall back to the most-preferred available language,
  // then to the first track. Records the chosen language so source switches can re-select it.
  const handleAudioTrackChange = (id: number) => {
    const hls = hlsRef.current
    if (!hls) { setCurrentAudioTrack(id); return }
    const tracks = hls.audioTracks ?? []
    const resolvedTracks = tracks.map((t) => ({
      ...t,
      lang: normalizeLang(t.lang ?? '', t.name ?? ''),
    }))
    let next = id
    if (next < 0 || next >= tracks.length) {
      next = preferredAudioIndex(resolvedTracks, uiAudioLang)
      if (next < 0) next = tracks.length > 0 ? 0 : -1
    }
    const prevTrack = hls.audioTrack
    if (next >= 0) {
      userSelectedAudioTrackRef.current = next
      hls.audioTrack = next
      if (next !== prevTrack && videoRef.current && videoRef.current.readyState >= 1) {
        try { videoRef.current.currentTime = videoRef.current.currentTime } catch { /* noop */ }
      }
    }
    setCurrentAudioTrack(next)
    currentAudioLangRef.current = next >= 0 ? (resolvedTracks[next]?.lang ?? '') : ''
  }

  // Play a dub in the requested language, trying every collected source that carries it — in
  // priority order — until one actually STARTS. Embed sources (reliable HLS) are tried before
  // torrent releases; among torrents, discovery already ordered them best-seeded first. When a
  // torrent finds no peers (resolve returns an error), we fall straight through to the next
  // release instead of dead-ending — this is what makes Spanish "just work" rather than failing on
  // the first release that happens to have no seeders. The pick is pinned so the auto-fallback
  // never yanks the user off the dub they chose (DN-038). We never fabricate or merge audio across
  // providers — we route to a source that genuinely ships the dub (DN-041).
  const tryPlayDub = async (lang: string, preferredSourceId?: string) => {
    const norm = normalizeLang(lang)
    if (!norm) return
    const candidates = allStreams
      .filter((s) => s.providerId !== activeSourceId
        && (s.streams[0]?.audioLangs ?? []).map((code) => normalizeLang(code)).includes(norm))
      .sort((a, b) => {
        if (preferredSourceId) {
          if (a.providerId === preferredSourceId) return -1
          if (b.providerId === preferredSourceId) return 1
        }
        // Embeds before torrents; keep discovery order within each group.
        return Number(a.providerId.startsWith('p2p-')) - Number(b.providerId.startsWith('p2p-'))
      })
      .slice(0, 4)

    const hasNonP2pCandidate = candidates.some((c) => !c.providerId.startsWith('p2p-'))
    const streamReq = getStreamRequest()
    const canProbeVixsrc = !hasNonP2pCandidate
      && activeSourceId !== 'vixsrc'
      && !allStreams.some((s) => s.providerId === 'vixsrc')
      && !sourceStatuses.some((s) => s.providerId === 'vixsrc' && (s.state === 'available' || s.state === 'unavailable' || s.state === 'timed-out'))
      && typeof providersApi.getStream === 'function'
      && !!streamReq
    if (candidates.length === 0 && !canProbeVixsrc) return

    snapshotPreSwitchState()
    userPinnedSourceRef.current = true
    currentAudioLangRef.current = norm
    const langLabel = getCleanAudioName('', norm)
    const currentPos = videoRef.current ? videoRef.current.currentTime : 0
    // Same as handleSourceChange: stop the outgoing stream before the (possibly slow) resolve.
    try { videoRef.current?.pause() } catch { /* noop */ }
    const gen = ++switchGenRef.current
    setSwitchingSource(true)
    setSwitchingStatus(null)
    setSwitchingError(null)
    setOverrideDuration(0)
    torrentStreamRef.current = null
    setTorrentSeeking(false)
    setTorrentTimelineOffset(0)

    const totalAttempts = candidates.length + (canProbeVixsrc ? 1 : 0)

    if (canProbeVixsrc && streamReq) {
      setSwitchingStatus(t('player.tryingAudioSource', { lang: langLabel, current: 1, total: totalAttempts }))
      let vixTimer: ReturnType<typeof setTimeout> | null = null
      try {
        const vixResult = await Promise.race([
          providersApi.getStream('vixsrc', { ...streamReq, audioLang: norm }),
          new Promise<null>((resolve) => {
            vixTimer = setTimeout(() => resolve(null), 8_000)
          }),
        ])
        if (vixTimer) clearTimeout(vixTimer)
        if (gen !== switchGenRef.current) return
        const vixStream = vixResult?.streams?.[0]
        if (vixResult && vixStream?.url) {
          const declared = (vixStream.audioLangs ?? []).map((code) => normalizeLang(code)).filter(Boolean)
          if (declared.includes(norm)) {
            if (vixStream.headers && Object.keys(vixStream.headers).length > 0) {
              await providersApi.registerStreamHeaders(vixStream.url, vixStream.headers).catch(() => {})
            }
            if (gen !== switchGenRef.current) return
            preSwitchStateRef.current = null
            resetAudioForNonTorrentSource()
            pinnedRetryCountRef.current = 0
            mediaErrorCountRef.current = 0
            networkErrorCountRef.current = 0
            setResumeAtSeconds(currentPos)
            setActiveStreamUrl(vixStream.url)
            setActiveHeaders(vixStream.headers)
            setActiveSourceId(vixResult.providerId || 'vixsrc')
            setSourceSwitchNonce((n) => n + 1)
            setSwitchingError(null)
            setSwitchingStatus(null)
            setSwitchingSource(false)
            setAwaitingFallback(false)
            return
          }
        }
      } catch {
        if (vixTimer) clearTimeout(vixTimer)
        if (gen !== switchGenRef.current) return
      }
    }

    const attemptOffset = canProbeVixsrc ? 1 : 0
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]!
      const stream = cand.streams[0]
      if (!stream) continue
      let playUrl = stream.url
      setSwitchingStatus(t('player.tryingAudioSource', { lang: langLabel, current: i + 1 + attemptOffset, total: totalAttempts }))

      if (playUrl.startsWith('magnet:')) {
        let timer: ReturnType<typeof setTimeout> | null = null
        const res = await Promise.race([
          torrentApi.resolve(playUrl, norm),
          new Promise<Awaited<ReturnType<typeof torrentApi.resolve>>>((resolve) => {
            timer = setTimeout(() => resolve({ error: 'Torrent readiness timed out' }), 15_000)
          }),
        ])
        if (timer) clearTimeout(timer)
        if (gen !== switchGenRef.current) return
        if (!res?.url) {
          // No peers / failed — try the next collected release of the same language.
          continue
        }
        // The release ADVERTISED this dub; the resolver checked whether the file actually carries
        // it. Torrentio's language flags frequently come from SUBTITLE tracks, so a "Spanish"
        // BluRay rip can be English-only audio. This is a language hunt, so move on to the next
        // release that claims the dub rather than playing English under a Spanish label.
        // A resolver that couldn't read the file reports the requested language and is accepted.
        if (res.audioLang && res.audioLang !== norm) {
          continue
        }
        const baseUrl = res.url.split('?')[0]!
        torrentStreamRef.current = { baseUrl, transcoded: !!res.transcoded }
        playUrl = res.url
        publishTorrentAudioTrack(res.audioLang || norm)
        if (res.transcoded && knownRuntimeSecs > 0) setOverrideDuration(knownRuntimeSecs)
        // Transcoded dubs stream from 0 (no ?start= resume — the on-disk file isn't written yet for
        // an early -ss seek). Switching to a dub restarts it at 0; native in-buffer seek thereafter.
      }

      if (stream.headers && Object.keys(stream.headers).length > 0) {
        await providersApi.registerStreamHeaders(playUrl, stream.headers).catch(() => {})
      }
      if (gen !== switchGenRef.current) return
      preSwitchStateRef.current = null
      resetAudioForNonTorrentSource()
      pinnedRetryCountRef.current = 0
      mediaErrorCountRef.current = 0
      networkErrorCountRef.current = 0
      setResumeAtSeconds(currentPos)
      setActiveStreamUrl(playUrl)
      setActiveHeaders(stream.headers)
      setActiveSourceId(cand.providerId)
      setSourceSwitchNonce((n) => n + 1)
      setSwitchingError(null)
      setSwitchingStatus(null)
      setSwitchingSource(false)
      setAwaitingFallback(false)
      return
    }

    if (gen !== switchGenRef.current) return
    restorePreSwitchState(true)
    const matchingSub = subtitleTracks.find((sub) => normalizeLang(sub.lang, sub.name) === norm)
    if (matchingSub) {
      handleSubtitleChange(matchingSub.id)
      setSwitchingError(t('player.dubFallbackWithSubtitles', { lang: langLabel }))
    } else {
      setSwitchingError(t('player.dubUnavailableRestored', { lang: langLabel }))
    }
    setSwitchingSource(false)
    setAwaitingFallback(false)
    setSwitchingStatus(null)
  }

  // Select a dub that lives on a DIFFERENT collected source (cross-provider language switch).
  // Delegates to tryPlayDub, which falls through to the next release of the same language if the
  // chosen one has no peers — so a Spanish pick keeps trying until one actually streams.
  const handleCrossSourceAudio = (lang: string, sourceId: string) => {
    void tryPlayDub(lang, sourceId)
  }

  // Dub languages available on OTHER collected sources that the CURRENT source doesn't carry,
  // so the Audio menu can offer "more languages" sourced from a different provider. Deduped by
  // language and ordered by the same preference list as in-source tracks.
  const crossSourceAudio = useMemo(() => {
    const seen = new Set(audioTracks.map((t) => normalizeLang(t.lang, t.name)).filter(Boolean))
    if (audioTracks.length === 0) {
      if (currentAudioLangRef.current) {
        const currentNorm = normalizeLang(currentAudioLangRef.current)
        if (currentNorm) seen.add(currentNorm)
      }
      const activeStream = allStreams.find((s) => s.providerId === activeSourceId)
      const activeLangs = activeStream?.streams[0]?.audioLangs ?? []
      if (activeLangs.length === 1) {
        const activeNorm = normalizeLang(activeLangs[0]!)
        if (activeNorm) seen.add(activeNorm)
      }
    }
    const orderedStreams = [...allStreams].sort(
      (a, b) => Number(a.providerId.startsWith('p2p-')) - Number(b.providerId.startsWith('p2p-')),
    )
    const out: Array<{ lang: string; label: string; sourceId: string; sourceName: string }> = []
    for (const s of orderedStreams) {
      if (s.providerId === activeSourceId) continue
      for (const code of s.streams[0]?.audioLangs ?? []) {
        const norm = normalizeLang(code)
        if (!norm || seen.has(norm)) continue
        seen.add(norm)
        out.push({
          lang: norm,
          label: getCleanAudioName('', norm),
          sourceId: s.providerId,
          sourceName: sources.find((x) => x.id === s.providerId)?.name ?? s.providerName,
        })
      }
    }
    return out.sort((a, b) => audioLangRank(a.lang, uiAudioLang) - audioLangRank(b.lang, uiAudioLang))
  }, [audioTracks, allStreams, activeSourceId, sources, uiAudioLang])

  // Source switching is for ordinary embed/debrid mirrors. Built-in P2P releases are language
  // implementations, not servers: expose them only through the Audio menu so users choose the dub
  // they want and the verified-language retry path can select a live release on their behalf.
  const mergedSources = useMemo(() => {
    const ids = new Set(sources.map((s) => s.id))
    const seen = new Set<string>()
    const extra = allStreams
      .filter((s) => !s.providerId.startsWith('p2p-')
        && !ids.has(s.providerId) && !seen.has(s.providerId) && seen.add(s.providerId))
      .map((s) => ({ id: s.providerId, name: s.providerName, enabled: true }))
    return [...sources, ...extra]
  }, [sources, allStreams])
  const handleSubtitleChange = (id: number) => {
    setCurrentSubtitle(id)
    if (hlsRef.current) {
      if (id >= 0 && id < 1000) {
        // Internal HLS track: hls.js owns rendering. Setting `subtitleTrack` causes hls.js
        // to flip the corresponding TextTrack to 'showing'. We deliberately do NOT loop
        // through video.textTracks afterward — doing so used to immediately disable the
        // very track hls.js just enabled, leaving the user with no subtitles. The
        // currentSubtitle useEffect below disables external <track> elements as needed.
        hlsRef.current.subtitleDisplay = true
        hlsRef.current.subtitleTrack = id
      } else {
        // External or off: tell hls.js to stop rendering its internal subs. The useEffect
        // will then enable the selected external track (or leave all disabled for 'off').
        hlsRef.current.subtitleDisplay = false
        hlsRef.current.subtitleTrack = -1
      }
    }
  }

  // Estimate and apply the right subtitle offset automatically by correlating speech
  // (audio energy VAD) with the subtitle cue timeline. Opt-in and fail-safe: it only
  // applies an offset when it finds a confident match, otherwise it leaves things be.
  const handleAutoSync = useCallback(async () => {
    const video = videoRef.current
    if (!video || currentSubtitle < 1000) return

    // Find the selected external subtitle track and its cues.
    let track: TextTrack | null = null
    for (let i = 0; i < video.textTracks.length; i++) {
      const t = video.textTracks[i]
      if (t && t.id === currentSubtitle.toString()) { track = t; break }
    }
    if (!track) {
      const sel = externalSubs.find((s) => s.id === currentSubtitle)
      if (sel) {
        for (let i = 0; i < video.textTracks.length; i++) {
          const t = video.textTracks[i]
          if (t && t.label === sel.name) { track = t; break }
        }
      }
    }
    const domCues = track?.cues
    if (!domCues || domCues.length === 0) {
      if (autoSyncResetTimerRef.current) clearTimeout(autoSyncResetTimerRef.current)
      setAutoSyncState('fail')
      autoSyncResetTimerRef.current = setTimeout(() => {
        autoSyncResetTimerRef.current = null
        if (mountedRef.current) setAutoSyncState('idle')
      }, 3500)
      return
    }

    // The DOM cue times already include the applied offset — strip it to get originals.
    const cues: SubCue[] = []
    for (let i = 0; i < domCues.length; i++) {
      const c = domCues[i] as TextTrackCue
      cues.push({ start: c.startTime - subtitleOffset, end: c.endTime - subtitleOffset })
    }

    // VAD needs audio actually playing to read energy.
    if (video.paused) video.play().catch(() => {})

    autoSyncAbortRef.current?.abort()
    if (autoSyncResetTimerRef.current) {
      clearTimeout(autoSyncResetTimerRef.current)
      autoSyncResetTimerRef.current = null
    }
    const controller = new AbortController()
    autoSyncAbortRef.current = controller
    setAutoSyncState('running')
    try {
      const result = await autoSyncSubtitles(video, cues, { signal: controller.signal })
      if (!mountedRef.current || controller.signal.aborted) return
      if (result) {
        setSubtitleOffset(result.offset)
        setAutoSyncState('done')
      } else {
        setAutoSyncState('fail')
      }
    } catch {
      if (mountedRef.current && !controller.signal.aborted) setAutoSyncState('fail')
    } finally {
      if (autoSyncAbortRef.current === controller) autoSyncAbortRef.current = null
      if (mountedRef.current && !controller.signal.aborted) {
        autoSyncResetTimerRef.current = setTimeout(() => {
          autoSyncResetTimerRef.current = null
          if (mountedRef.current) setAutoSyncState((s) => (s === 'running' ? s : 'idle'))
        }, 3500)
      }
    }
  }, [currentSubtitle, subtitleOffset, externalSubs])

  // Abort any in-flight source switches or analysis and clear timers on unmount.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      switchGenRef.current += 1
      autoSyncAbortRef.current?.abort()
      if (autoSyncResetTimerRef.current) {
        clearTimeout(autoSyncResetTimerRef.current)
        autoSyncResetTimerRef.current = null
      }
    }
  }, [])

  const dismissNextEpisodePrompt = () => {
    setDismissedNextEpisodeKey(nextEpisodePromptKey)
  }
  const timelineDuration = overrideDuration > 0 ? overrideDuration : duration
  const creditsStartSecs = episode?.creditsStartSecs ?? content.creditsStartSecs ?? null
  const nearEnd = Number.isFinite(timelineDuration) && timelineDuration > 0 && timelineDuration - currentTime < 30
  const inCredits = creditsStartSecs !== null && currentTime >= creditsStartSecs
  const showNextEpisode = Boolean(onNextEpisode && nextEpisodePromptKey && dismissedNextEpisodeKey !== nextEpisodePromptKey && (nearEnd || inCredits))

  // HLS error state. "Choose another source" must NOT close the player (that dumped the user back
  // to the detail page — see bug report). It clears the error, drops the loading overlay, and asks
  // PlayerControls to open its settings panel (Source / Audio / Subtitles / Quality) so the user
  // can pick another source/dub right where they are.
  if (hlsError) {
    const chooseAnotherSource = () => {
      setHlsError(null)
      setInitialLoading(false)
      setSwitchingError(null)
      setOpenSettingsSignal((n) => n + 1)
    }
    return (
      <div className={`${embedded ? 'absolute' : 'fixed'} inset-0 bg-black z-50 flex items-center justify-center`}>
        <div className="text-center max-w-md px-6">
          <p className="text-white/50 text-4xl mb-4">⚠</p>
          <div role="alert">
            <p className="mb-2 font-semibold text-white">{t('player.streamError')}</p>
            <p className="mb-6 text-sm text-white/75">{hlsError}</p>
          </div>
          <button
            type="button"
            onClick={chooseAnotherSource}
            className="cursor-pointer rounded-lg border border-white/20 bg-white/10 px-6 py-2.5 text-white hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            {t('player.chooseAnotherSource')}
          </button>
        </div>
      </div>
    )
  }

  const episodeSeason = episode
    ? content.seasons.find((season) => season.episodes.some((item) => item.id === episode.id))?.seasonNumber
    : undefined

  return (
    <div
      ref={containerRef}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 bg-black z-50`}
      onMouseMove={resetControlsTimeout}
      onClick={resetControlsTimeout}
    >
      {!embedded && (
        <div className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start gap-3 bg-gradient-to-b from-[#100c19]/90 to-transparent px-3 pb-10 pt-4 focus-within:!opacity-100 motion-safe:transition-opacity sm:gap-4 sm:px-6 lg:px-10 ${showControls ? 'opacity-100' : 'opacity-0'}`}>
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={onClose}
            onFocus={pinControls}
            onBlur={resumeControlsAutoHide}
            className={`grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-km-surface/85 text-[var(--km-text)] hover:bg-[var(--km-control)] focus-visible:pointer-events-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--km-cyan)] ${showControls ? 'pointer-events-auto' : ''}`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <path d="m14 6-6 6 6 6M8 12h12" />
            </svg>
          </button>
          <div className="min-w-0">
            <p className="truncate font-semibold text-[#e8dff3] sm:text-lg">{content.title}</p>
            {episode && (
              <p className="truncate text-xs text-[#c5bad1] sm:text-sm">
                {episodeSeason !== undefined && `S${episodeSeason}`}E{episode.episodeNumber}{episode.title && ` · ${episode.title}`}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Initial buffering overlay — shown until the first frame plays so the
          user sees progress instead of a black screen while the stream loads. */}
      {initialLoading && !switchingSource && !hlsError && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black pointer-events-none">
          <div className="w-10 h-10 border-2 border-white/20 border-t-violet-500 rounded-full animate-spin mb-4" />
          <p className="text-white/80 text-sm font-semibold">{t('player.loadingVideo')}</p>
          <p className="text-white/40 text-xs mt-1">{t('player.fetchingStream')}</p>
        </div>
      )}

      {/* Buffering / seek overlay — shown when playback stalls on the network
          (most visibly after seeking on a slow CDN) so the user knows it's working. */}
      {isBuffering && !initialLoading && !switchingSource && !hlsError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-black/55 px-8 py-6 backdrop-blur-sm">
            <div className="w-9 h-9 border-2 border-white/20 border-t-violet-500 rounded-full animate-spin" />
            <p className="text-white/80 text-xs font-medium">{t('common.loading')}</p>
          </div>
        </div>
      )}

      {/* Switch Source Loading Overlay */}
      {(switchingSource || awaitingFallback) && (
        <div className="absolute inset-0 bg-black/80 backdrop-blur-sm z-40 flex flex-col items-center justify-center pointer-events-auto">
          <div className="w-10 h-10 border-2 border-white/20 border-t-violet-500 rounded-full animate-spin mb-4" />
          <p className="text-white text-sm font-semibold mb-5">
            {switchingStatus || (awaitingFallback ? t('player.findingAnotherSource') : t('player.switchingSource'))}
          </p>
          <button
            type="button"
            onClick={cancelSourceSwitch}
            className="px-5 py-2 text-xs font-semibold text-white/80 bg-white/10 border border-white/20 rounded-lg hover:bg-white/20 hover:text-white transition-all duration-200"
          >
            {t('common.cancel')}
          </button>
        </div>
      )}

      {/* Switch Source Error Banner */}
      {switchingError && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 bg-red-500/90 text-white text-xs px-4 py-2.5 rounded-lg border border-red-400/20 shadow-2xl z-40 flex items-center gap-2 backdrop-blur-md">
          <span>⚠</span>
          <span>{switchingError}</span>
          <button
            onClick={() => setSwitchingError(null)}
            aria-label={t('common.close')}
            title={t('common.close')}
            className="ml-2 hover:opacity-80 font-bold"
          >×</button>
        </div>
      )}

      <video
        ref={videoRef}
        className="w-full h-full object-contain"
        playsInline
        autoPlay
        crossOrigin="anonymous"
        onLoadedMetadata={updateDecodedDimensions}
        onResize={updateDecodedDimensions}
        onEmptied={() => setDecodedDimensions(null)}
        onClick={handlePlayPause}
        disablePictureInPicture
      >
        <SubtitleTracks
          externalSubs={externalSubs}
          proxyPort={hlsProxyPort}
          proxyCapability={hlsProxyCapability}
          currentSubtitle={currentSubtitle}
          subtitleOffset={subtitleOffset}
          timelineOffset={torrentTimelineOffset}
        />
      </video>

      {showNextEpisode && nextEpisode && (
        <NextEpisodeOverlay
          nextEpisode={nextEpisode}
          onPlay={() => { dismissNextEpisodePrompt(); onNextEpisode?.(nextEpisode) }}
          onDismiss={dismissNextEpisodePrompt}
          autoplayEnabled={autoplayNextEpisode && nearEnd}
        />
      )}

      {!embedded && (
      <div className={`motion-safe:transition-opacity duration-300 focus-within:opacity-100 focus-within:pointer-events-auto ${showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        <PlayerControls
          hls={hlsRef.current}
          isPlaying={isPlaying}
          isMuted={isMuted}
          volume={volume}
          currentTime={currentTime}
          duration={timelineDuration}
          buffered={buffered}
          currentLevel={currentLevel}
          levels={levels}
          decodedHeight={decodedDimensions ? getStandardHeight(decodedDimensions.width, decodedDimensions.height) : null}
          subtitleTracks={subtitleTracks}
          currentSubtitle={currentSubtitle}
          subtitleSize={subtitleSize}
          subtitleOffset={subtitleOffset}
          onSubtitleOffsetChange={setSubtitleOffset}
          onAutoSync={handleAutoSync}
          autoSyncState={autoSyncState}
          onPlayPause={handlePlayPause}
          onMute={handleMute}
          onVolumeChange={handleVolumeChange}
          onSeek={handleSeek}
          onLevelChange={handleLevelChange}
          audioTracks={audioTracks}
          currentAudioTrack={currentAudioTrack}
          onAudioTrackChange={handleAudioTrackChange}
          crossSourceAudio={crossSourceAudio}
          onCrossSourceAudio={handleCrossSourceAudio}
          onSubtitleChange={handleSubtitleChange}
          onSubtitleSizeChange={setSubtitleSize}
          onFullscreen={handleFullscreen}
          isFullscreen={isFullscreen}
          introEndSecs={episode?.introEndSecs ?? content.introEndSecs ?? null}
          creditsStartSecs={creditsStartSecs}
          sources={mergedSources}
          availableSourceIds={allStreams.filter((s) => !s.providerId.startsWith('p2p-')).map((s) => s.providerId)}
          sourceStatuses={sourceStatuses}
          audioLangsBySource={Object.fromEntries(
            allStreams
              .filter((s) => !s.providerId.startsWith('p2p-'))
              .map((s) => [s.providerId, s.streams[0]?.audioLangs ?? []] as const)
              .filter(([, langs]) => langs.length >= 1),
          )}
          activeSourceId={activeSourceId}
          onSourceChange={handleSourceChange}
          switchingSource={switchingSource}
          nextEpisode={nextEpisode}
          onNextEpisode={onNextEpisode ? (ep) => { dismissNextEpisodePrompt(); onNextEpisode(ep) } : undefined}
          onPip={onPip}
          openSettingsSignal={openSettingsSignal}
          onSettingsSignalHandled={clearSettingsSignal}
          onInteractionStart={pinControls}
          onInteractionEnd={resumeControlsAutoHide}
        />
      </div>
      )}
    </div>
  )
}
