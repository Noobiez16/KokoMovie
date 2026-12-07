import { useState, useCallback, useMemo, useEffect, useId, useLayoutEffect, useRef } from 'react'
import type Hls from 'hls.js'
import type { Episode } from '../../api/catalog'
import { NextEpisodeButton } from './NextEpisodeButton'
import { SpinSwapIcon } from '../ui/SpinSwapIcon'
import { useTranslation } from 'react-i18next'
import { formatVideoQuality } from '../../lib/video-quality'

const settingsCategories = ['audio', 'subtitles', 'quality', 'source'] as const
type SettingsCategory = typeof settingsCategories[number]

// A selectable audio track. The parent (VideoPlayer) maps hls.js `audioTracks` into this
// shape — id = hls audio-track index, lang = BCP-47 / ISO code — and passes them via the
// `audioTracks` prop. The menu renders whatever it's given.
export interface AudioTrackOption {
  id: number
  name: string
  lang: string
}

// Default when a stream has no alternate audio tracks: empty, so the Audio menu shows its
// "no additional audio tracks" state with only the stream's original audio selectable.
const AUDIO_TRACKS_PLACEHOLDER: AudioTrackOption[] = []

interface Props {
  hls: Hls | null
  isPlaying: boolean
  isMuted: boolean
  volume: number
  currentTime: number
  duration: number
  buffered: number
  currentLevel: number
  levels: Array<{ height: number; bitrate: number }>
  /** Measured nominal tier from the video's intrinsic frame dimensions. */
  decodedHeight?: number | null
  subtitleTracks: Array<{ id: number; name: string; lang: string }>
  currentSubtitle: number
  subtitleSize: 'small' | 'medium' | 'large'
  subtitleOffset: number
  onPlayPause: () => void
  onMute: () => void
  onVolumeChange: (v: number) => void
  onSeek: (t: number) => void
  onLevelChange: (l: number) => void
  onSubtitleChange: (id: number) => void
  onSubtitleSizeChange: (size: 'small' | 'medium' | 'large') => void
  onSubtitleOffsetChange: (offset: number) => void
  onAutoSync?: () => void
  autoSyncState?: 'idle' | 'running' | 'done' | 'fail'
  onFullscreen: () => void
  isFullscreen?: boolean
  introEndSecs: number | null
  creditsStartSecs: number | null
  sources?: Array<{ id: string; name: string; enabled: boolean }>
  availableSourceIds?: string[]
  sourceStatuses?: ProviderSourceStatus[]
  /** providerId → available audio dub languages (2-letter codes), for the source switcher. */
  audioLangsBySource?: Record<string, string[]>
  activeSourceId?: string | null
  onSourceChange?: (id: string) => void
  switchingSource?: boolean
  /** Next episode to advance to (null = movie or last episode of the series). */
  nextEpisode?: Episode | null
  /** Transition to the given episode (re-initialises the stream). */
  onNextEpisode?: (ep: Episode) => void
  // ── Audio language tracks (scaffold) ──────────────────────────────────────
  /** Selectable audio tracks. Empty for now — ready for future localization tracks. */
  audioTracks?: AudioTrackOption[]
  /** Currently selected audio track id (-1 = the stream's default/original audio). */
  currentAudioTrack?: number
  /** Switch to the given audio track id. */
  onAudioTrackChange?: (id: number) => void
  /** Dub languages available on OTHER collected sources (current source doesn't carry them). */
  crossSourceAudio?: Array<{ lang: string; label: string; sourceId: string; sourceName: string }>
  /** Switch to the source that carries `lang` and auto-select that dub. */
  onCrossSourceAudio?: (lang: string, sourceId: string) => void
  /** Minimise the player into Picture-in-Picture. Hidden when not provided. */
  onPip?: () => void
  /** Bumped by the parent to open Source during playback recovery. */
  openSettingsSignal?: number
  onSettingsSignalHandled?: () => void
  /** Keep the player chrome visible while its controls or settings are being used. */
  onInteractionStart?: () => void
  /** Resume normal auto-hide after the pointer leaves the controls region. */
  onInteractionEnd?: () => void
}

function formatTime(secs: number): string {
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = Math.floor(secs % 60)
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function PlayerControls({
  hls, isPlaying, isMuted, volume, currentTime, duration, buffered,
  currentLevel, levels, decodedHeight = null, subtitleTracks, currentSubtitle, subtitleSize, subtitleOffset,
  onPlayPause, onMute, onVolumeChange, onSeek, onLevelChange, onSubtitleChange, onSubtitleSizeChange, onSubtitleOffsetChange,
  onAutoSync, autoSyncState = 'idle',
  onFullscreen, isFullscreen = false, introEndSecs, creditsStartSecs,
  sources = [], availableSourceIds, sourceStatuses = [], audioLangsBySource, activeSourceId = null, onSourceChange, switchingSource = false,
  nextEpisode = null, onNextEpisode,
  audioTracks = AUDIO_TRACKS_PLACEHOLDER, currentAudioTrack = -1, onAudioTrackChange,
  crossSourceAudio = [], onCrossSourceAudio,
  onPip, openSettingsSignal = 0, onSettingsSignalHandled,
  onInteractionStart, onInteractionEnd,
}: Props) {
  const { t } = useTranslation()
  const [showSettings, setShowSettings] = useState(false)
  const [menuView, setMenuView] = useState<SettingsCategory | null>(null)
  const settingsId = useId()
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const lastCategoryRef = useRef<SettingsCategory>('audio')
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const isScrubbing = useRef(false)

  const openSettings = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    lastCategoryRef.current = 'audio'
    setMenuView(null)
    setShowSettings((visible) => !visible)
  }, [])
  const closeSettings = useCallback(() => {
    settingsButtonRef.current?.focus()
    setShowSettings(false)
    setMenuView(null)
  }, [])

  useLayoutEffect(() => {
    if (!showSettings) return
    if (menuView) lastCategoryRef.current = menuView
    const previous = panelRef.current?.querySelector<HTMLButtonElement>(
      `[data-settings-view="${lastCategoryRef.current}"]:not(:disabled)`,
    )
    const target = previous ?? panelRef.current?.querySelector<HTMLButtonElement>('[data-settings-close]')
    target?.focus()
  }, [showSettings, menuView])

  useEffect(() => {
    if (!showSettings) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (menuView && menuView !== 'audio') setMenuView(null)
      else closeSettings()
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  }, [showSettings, menuView, closeSettings])

  useEffect(() => {
    if (showSettings) onInteractionStart?.()
    else if (!controlsRef.current?.contains(document.activeElement)) onInteractionEnd?.()
  }, [showSettings, onInteractionStart, onInteractionEnd])


  useEffect(() => {
    if (openSettingsSignal === 0) return
    setShowSettings(true)
    setMenuView('source')
    onSettingsSignalHandled?.()
  }, [openSettingsSignal, onSettingsSignalHandled])

  const sourceEntries = useMemo(() => {
    const avSet = new Set(availableSourceIds)
    const byId = new Map(sourceStatuses.map((status) => [status.providerId, status]))
    const order = new Map(sourceStatuses.map((status, index) => [status.providerId, index]))
    return sources
      .map((source) => ({
        ...source,
        status: byId.get(source.id) ?? {
          providerId: source.id,
          providerName: source.name,
          state: avSet.has(source.id) ? 'available' as const : 'unavailable' as const,
        },
      }))
      .sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER))
  }, [sources, availableSourceIds, sourceStatuses])

  const hasHlsQuality = !!hls && levels.length > 0
  const measuredHeight = decodedHeight && decodedHeight > 0 ? decodedHeight : null
  // Keep original HLS indices even when sorted or when unknown levels are omitted.
  const visibleLevels = useMemo(() => {
    const heights = new Set([2160, 1080, 720])
    if (hasHlsQuality) levels.forEach((level) => { if (level.height > 0) heights.add(level.height) })
    else if (measuredHeight) heights.add(measuredHeight)
    return [...heights].sort((a, b) => b - a).map((height) => ({
      height,
      idx: hasHlsQuality ? levels.reduce((best, level, index) => level.height === height && (best < 0 || level.bitrate > levels[best]!.bitrate) ? index : best, -1) : -1,
      available: hasHlsQuality ? levels.some((level) => level.height === height) : measuredHeight === height,
    }))
  }, [hasHlsQuality, levels, measuredHeight])

  const showSkipIntro = introEndSecs !== null && currentTime < introEndSecs && currentTime > (introEndSecs - 90)
  const showSkipCredits = creditsStartSecs !== null && currentTime >= creditsStartSecs

  const seekable = Number.isFinite(duration) && duration > 0
  const totalTime = seekable ? duration : 0
  const clampSeek = (seconds: number) => Math.max(0, Math.min(totalTime, seconds))
  const timelineTime = clampSeek(scrubTime ?? currentTime)
  const progress = seekable ? (timelineTime / totalTime) * 100 : 0
  const bufferedPct = seekable ? (clampSeek(buffered) / totalTime) * 100 : 0
  const finishScrub = () => {
    isScrubbing.current = false
    setScrubTime(null)
  }
  const fullscreenLabel = t(isFullscreen ? 'player.exitFullscreen' : 'player.fullscreen')
  const controlClass = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-white/85 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-45 disabled:cursor-default sm:size-10'

  const hasQuality = hasHlsQuality || (!hls && measuredHeight !== null)
  const hasSources = sources.length > 0
  const autoQualityName = `${t('player.auto')}${measuredHeight ? ` (${formatVideoQuality(measuredHeight)})` : ''}`
  const activeCategory = menuView ?? 'audio'

  const optionClass = (active: boolean) =>
    `w-full rounded-lg px-3 py-2.5 text-left text-sm flex items-center justify-between gap-2 transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--km-cyan)] ${
      active ? 'bg-km-accent/[.16] text-[var(--km-text)] font-semibold' : 'bg-km-surface-2 text-[var(--km-text-muted)] enabled:hover:bg-[var(--km-control)]'
    }`

  return (
    <>
      {showSkipIntro && (
        <div className="absolute bottom-28 right-3 z-20 sm:right-6">
          <button
            type="button"
            onClick={() => onSeek(introEndSecs!)}
            className="cursor-pointer rounded-lg border border-white/20 bg-black/85 px-4 py-2 text-sm font-semibold text-white backdrop-blur-md hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            {t('player.skipIntro')}
          </button>
        </div>
      )}

      {showSkipCredits && onNextEpisode && !nextEpisode && (
        <div className="absolute bottom-24 right-6 z-20">
          <NextEpisodeButton nextEpisode={nextEpisode} onPlay={onNextEpisode} variant="credits" />
        </div>
      )}

      {/* Bottom controls */}
      <div
        ref={controlsRef}
        className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#100c19] via-[#100c19]/85 to-transparent px-3 pb-4 pt-8 sm:px-6 lg:px-10"
        onMouseEnter={onInteractionStart}
        onMouseLeave={(event) => {
          if (!showSettings && !event.currentTarget.contains(document.activeElement)) onInteractionEnd?.()
        }}
        onFocus={onInteractionStart}
        onBlur={(event) => {
          if (!showSettings && !event.currentTarget.contains(event.relatedTarget)) onInteractionEnd?.()
        }}
      >
        <div className="relative flex h-8 items-center">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 h-1 overflow-hidden rounded-full bg-[#6d647a]/65">
            <div className="absolute h-full rounded-full bg-[#bcb1c9]/55" style={{ width: `${bufferedPct}%` }} />
            <div className="absolute h-full rounded-full bg-[var(--km-cyan)]" style={{ width: `${progress}%` }} />
          </div>
          <input
            type="range"
            aria-label={t('player.seek')}
            aria-valuetext={t('player.seekTime', { current: formatTime(timelineTime), duration: formatTime(totalTime) })}
            min={0}
            max={Math.ceil(totalTime)}
            step={1}
            value={timelineTime}
            disabled={!seekable}
            onPointerDown={() => { isScrubbing.current = true }}
            onPointerUp={(event) => {
              if (!isScrubbing.current) return
              const target = clampSeek(event.currentTarget.valueAsNumber)
              finishScrub()
              onSeek(target)
            }}
            onPointerCancel={finishScrub}
            onBlur={finishScrub}
            onChange={(event) => {
              const target = clampSeek(event.currentTarget.valueAsNumber)
              if (isScrubbing.current) setScrubTime(target)
              else onSeek(target)
            }}
            className="relative m-0 h-full w-full cursor-pointer touch-none appearance-none rounded-md bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-default [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--km-cyan)] [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[var(--km-cyan)]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <div className="flex flex-wrap items-center gap-x-1 sm:gap-x-2">
            {/* Play/Pause */}
            <button type="button" onClick={onPlayPause} aria-label={t(isPlaying ? 'common.pause' : 'common.play')} className={`${controlClass} !size-10 !rounded-full !text-[var(--km-on-accent)] bg-km-accent hover:!bg-km-accent-hover sm:!size-12`}>
              <SpinSwapIcon iconKey={isPlaying ? 'pause' : 'play'}>
                {isPlaying ? (
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
                    <rect x="6" y="4" width="4" height="16" rx="1" />
                    <rect x="14" y="4" width="4" height="16" rx="1" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
                    <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z" />
                  </svg>
                )}
              </SpinSwapIcon>
            </button>

            {([-10, 10] as const).map((offset) => (
              <button
                key={offset}
                type="button"
                aria-label={t(offset < 0 ? 'player.rewindTen' : 'player.forwardTen')}
                onClick={() => onSeek(clampSeek(currentTime + offset))}
                disabled={!seekable}
                className={`${controlClass} hidden sm:grid`}
              >
                <span aria-hidden="true" className="text-xs font-semibold tabular-nums">{offset < 0 ? '−10' : '+10'}</span>
              </button>
            ))}

            {/* Next episode (hidden for movies and the final episode) */}
            {onNextEpisode && (
              <NextEpisodeButton nextEpisode={nextEpisode} onPlay={onNextEpisode} variant="control" className="!size-9 shrink-0 cursor-pointer rounded-lg hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white sm:!size-10" />
            )}

            {/* Volume */}
            <div className="flex items-center gap-1">
              <button type="button" onClick={onMute} aria-label={t(isMuted || volume === 0 ? 'common.unmute' : 'common.mute')} className={controlClass}>
                <SpinSwapIcon iconKey={isMuted || volume === 0 ? 'muted' : volume < 0.5 ? 'low' : 'high'}>
                  {isMuted || volume === 0 ? (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      <line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  ) : volume < 0.5 ? (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                      <path d="M11 5L6 9H2v6h4l5 4V5z" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
                    </svg>
                  )}
                </SpinSwapIcon>
              </button>
              <input
                type="range"
                aria-label={t('player.volume')}
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                className="h-9 w-14 cursor-pointer rounded-md accent-[var(--km-cyan)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white sm:w-20"
              />
            </div>

            {/* Time */}
            <span className="whitespace-nowrap px-1 text-xs tabular-nums text-white/90 sm:text-sm">
              {formatTime(timelineTime)} <span className="text-[#bcb1c9]">/ {formatTime(totalTime)}</span>
            </span>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <div>
              <button
                type="button"
                ref={settingsButtonRef}
                onClick={openSettings}
                aria-label={t('player.playbackSettings')}
                aria-expanded={showSettings}
                aria-controls={showSettings ? settingsId : undefined}
                title={t('common.settings')}
                className={`relative flex h-9 items-center justify-center gap-2 rounded-full px-3 text-km-accent-hover hover:bg-km-accent-hover hover:text-[var(--km-on-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--km-cyan)] sm:h-10 sm:px-4 ${showSettings ? 'z-50 bg-km-accent/[.22]' : 'bg-[var(--km-control)]'}`}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M7 14h4m2 0h4M7 16.5h10" />
                </svg>
                <span aria-hidden="true" className="hidden whitespace-nowrap text-sm font-semibold lg:inline">{t('player.audio')} / {t('player.subtitles')}</span>
              </button>

              {showSettings && (
                <>
                  {/* Click-away backdrop */}
                  <div className="fixed inset-0 z-40" onClick={closeSettings} />

                  <div
                    id={settingsId}
                    ref={panelRef}
                    role="group"
                    aria-label={t('player.playbackSettings')}
                    className="absolute bottom-full right-3 z-50 flex max-h-[min(58vh,23rem)] w-[min(420px,calc(100%_-_1.5rem))] flex-col overflow-hidden rounded-xl border border-km-border/70 bg-km-surface/95 text-[var(--km-text)] shadow-xl backdrop-blur-xl sm:right-6 lg:right-10"
                    onMouseEnter={onInteractionStart}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onWheel={(event) => event.stopPropagation()}
                  >
                    <div className="flex min-h-14 shrink-0 items-center justify-between gap-3 px-4">
                      <h2 className="text-base font-semibold">{t('player.playbackSettings')}</h2>
                      <button type="button" data-settings-close onClick={closeSettings} aria-label={t('common.close')} className={controlClass}>
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-4">
                          <path d="m6 6 12 12M18 6 6 18" />
                        </svg>
                      </button>
                    </div>
                    <div className="grid shrink-0 grid-cols-4 gap-1 border-y border-km-border/70 bg-km-surface-2 px-2 sm:px-3" role="group" aria-label={t('common.settings')}>
                      {settingsCategories.map((category) => (
                        <button
                          type="button"
                          key={category}
                          data-settings-view={category}
                          aria-pressed={activeCategory === category}
                          aria-controls={`${settingsId}-content`}
                          disabled={(category === 'quality' && !hasQuality) || (category === 'source' && !hasSources)}
                          onClick={() => setMenuView(category)}
                          className="min-h-10 truncate border-b-2 border-transparent px-0.5 text-xs font-medium text-[var(--km-text-muted)] enabled:hover:text-white aria-pressed:border-km-accent aria-pressed:text-km-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--km-cyan)] disabled:opacity-45 sm:px-2"
                        >
                          {t(`player.${category}`)}
                        </button>
                      ))}
                    </div>
                    <div id={`${settingsId}-content`} className="min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-4 km-scrollbar-thin">
                      {activeCategory === 'source' && (
                        <div className="space-y-1.5">
                          {sourceEntries.map((s) => {
                            const status = s.status
                            const isSearching = status.state === 'searching'
                            const isCam = status.qualityInfo?.releaseType === 'cam' || status.qualityInfo?.releaseType === 'telesync'
                            const stateLabel = status.state === 'available'
                              ? status.qualityInfo?.displayLabel ?? t('player.sourceAvailable')
                              : status.state === 'searching'
                                ? t('player.sourceSearching')
                                : status.state === 'timed-out'
                                  ? t('player.sourceTimedOut')
                                  : t('player.sourceUnavailable')
                            return (
                              <button
                                type="button"
                                key={s.id}
                                disabled={switchingSource || isSearching}
                                onClick={() => { onSourceChange?.(s.id); closeSettings() }}
                                aria-pressed={activeSourceId === s.id}
                                className={`${optionClass(activeSourceId === s.id)} ${isCam ? '!text-amber-300' : ''} disabled:opacity-55`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${status.state === 'available' ? isCam ? 'bg-amber-400' : 'bg-emerald-400' : status.state === 'searching' ? 'bg-sky-400 animate-pulse motion-reduce:animate-none' : 'bg-white/25'}`} />
                                  <span className="truncate">{s.name}</span>
                                  {(audioLangsBySource?.[s.id]?.length ?? 0) >= 2 && (
                                    <span className="flex items-center gap-0.5 flex-shrink-0" title={t('player.dubLanguages')}>
                                      {audioLangsBySource![s.id]!.slice(0, 5).map((lang) => (
                                        <span key={lang} className="inline-flex items-center justify-center px-1 h-3.5 rounded-sm text-[8px] font-bold uppercase bg-sky-500/15 text-sky-300 border border-sky-500/25">{lang}</span>
                                    ))}
                                  </span>
                                )}
                              </span>
                              <span className={`text-[9px] flex-shrink-0 ${isCam ? 'font-bold text-amber-300' : 'text-white/40'}`}>{stateLabel}</span>
                            </button>
                            )
                          })}
                        </div>
                      )}

                      {activeCategory === 'subtitles' && (
                        <div className="space-y-1.5">
                          <button type="button" onClick={() => onSubtitleChange(-1)} aria-pressed={currentSubtitle < 0} className={optionClass(currentSubtitle < 0)}>
                            <span>{t('common.off')}</span>
                            {currentSubtitle < 0 && <span className="text-[var(--km-cyan)] text-xs font-bold">✓</span>}
                          </button>
                          {subtitleTracks.map((t) => (
                            <button type="button" key={t.id} onClick={() => onSubtitleChange(t.id)} aria-pressed={currentSubtitle === t.id} className={optionClass(currentSubtitle === t.id)}>
                              <span className="truncate pr-2">{t.name}</span>
                              {currentSubtitle === t.id && <span className="text-[var(--km-cyan)] text-xs font-bold flex-shrink-0">✓</span>}
                            </button>
                          ))}
                          {subtitleTracks.length === 0 && (
                            <div className="px-3 py-3 text-[11px] text-white/40 italic text-center">{t('player.noSubtitles')}</div>
                          )}

                          {/* Subtitle size — global preference, remembered across titles */}
                          {subtitleTracks.length > 0 && (
                            <div className="mt-1 px-3 pt-1.5 pb-1 border-t border-white/10">
                              <p className="text-[10px] text-white/40 uppercase tracking-wider mb-1.5 font-semibold">{t('player.size')}</p>
                              <div className="flex items-center gap-1">
                                {(['small', 'medium', 'large'] as const).map((size) => (
                                  <button
                                    type="button"
                                    key={size}
                                    onClick={() => onSubtitleSizeChange(size)}
                                    className={`flex-1 text-[10px] py-1 rounded transition-all duration-150 ${
                                      subtitleSize === size
                                        ? 'bg-violet-600/30 text-violet-300 border border-violet-500/40 font-semibold'
                                        : 'bg-white/5 text-white/50 border border-white/10 hover:bg-white/10 hover:text-white/80'
                                    }`}
                                  >
                                    {size === 'small' ? 'S' : size === 'medium' ? 'M' : 'L'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Auto-sync (VAD) + manual delay — only for external tracks (>= 1000). */}
                          {currentSubtitle >= 1000 && onAutoSync && (
                            <div className="mt-1 px-3 pt-1.5 pb-1 border-t border-white/10">
                              <button
                                type="button"
                                onClick={() => { if (autoSyncState !== 'running') onAutoSync() }}
                                disabled={autoSyncState === 'running'}
                                className={`w-full flex items-center justify-center gap-2 rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                                  autoSyncState === 'running'
                                    ? 'bg-white/5 text-white/50 cursor-wait'
                                    : autoSyncState === 'done'
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : autoSyncState === 'fail'
                                    ? 'bg-red-500/15 text-red-300 border border-red-500/30'
                                    : 'bg-violet-600/20 text-violet-300 border border-violet-500/30 hover:bg-violet-600/30'
                                }`}
                              >
                                {autoSyncState === 'running' && (
                                  <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                )}
                                <span>
                                  {autoSyncState === 'running' ? t('player.syncing')
                                    : autoSyncState === 'done' ? t('player.synced')
                                    : autoSyncState === 'fail' ? t('player.syncFailed')
                                    : t('player.autoSync')}
                                </span>
                              </button>
                            </div>
                          )}

                          {/* Subtitle sync delay — only for external tracks (>= 1000). */}
                          {currentSubtitle >= 1000 && (
                            <div className="mt-1 px-3 pt-1.5 pb-1 border-t border-white/10">
                              <div className="flex items-center justify-between mb-1.5">
                                <p className="text-[10px] text-white/40 uppercase tracking-wider font-semibold">{t('player.manualDelay')}</p>
                                {subtitleOffset !== 0 && (
                                  <button type="button" onClick={() => onSubtitleOffsetChange(0)} className="text-[10px] text-white/40 hover:text-white transition-colors" title={t('player.resetDelay')}>
                                    {t('player.reset')}
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center justify-between bg-white/5 rounded px-2 py-1 border border-white/5">
                                <button
                                  type="button"
                                  onClick={() => onSubtitleOffsetChange(Math.round((subtitleOffset - 0.5) * 10) / 10)}
                                  className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-white text-xs font-bold transition-all active:scale-90"
                                  title={t('player.subtitlesEarlier')}
                                >
                                  −
                                </button>
                                <span className="text-white text-[11px] font-semibold select-none tabular-nums">
                                  {subtitleOffset === 0 ? '0.0s' : `${subtitleOffset > 0 ? '+' : ''}${subtitleOffset.toFixed(1)}s`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onSubtitleOffsetChange(Math.round((subtitleOffset + 0.5) * 10) / 10)}
                                  className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-white text-xs font-bold transition-all active:scale-90"
                                  title={t('player.subtitlesLater')}
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {activeCategory === 'audio' && (
                        <div className="space-y-1.5">
                          {audioTracks.length > 0 ? (
                            audioTracks.map((t) => (
                              <button type="button" key={t.id} onClick={() => onAudioTrackChange?.(t.id)} aria-pressed={currentAudioTrack === t.id} className={optionClass(currentAudioTrack === t.id)}>
                                <span className="truncate pr-2">{t.name}</span>
                                {currentAudioTrack === t.id && <span className="text-[var(--km-cyan)] text-xs font-bold flex-shrink-0">✓</span>}
                              </button>
                            ))
                          ) : (
                            <div className={optionClass(true)}>
                              <span>{t('player.original')}</span>
                              <span aria-hidden="true" className="text-[var(--km-cyan)] text-xs font-bold">✓</span>
                            </div>
                          )}

                          {/* Dubs that live on OTHER providers — picking one switches source and
                              auto-selects that language (we can't merge audio across providers). */}
                          {crossSourceAudio.length > 0 && (
                            <>
                              <div className="border-t border-white/8 my-1" />
                              <p className="px-3 pt-1 pb-1 text-[10px] text-white/40 uppercase tracking-wider font-semibold">{t('player.otherSources')}</p>
                              {crossSourceAudio.map((c) => (
                                <button
                                  type="button"
                                  key={`${c.sourceId}:${c.lang}`}
                                  onClick={() => onCrossSourceAudio?.(c.lang, c.sourceId)}
                                  className={optionClass(false)}
                                >
                                  <span className="truncate pr-2">{c.label}</span>
                                  <span className="text-[9px] text-sky-300/70 flex-shrink-0">
                                    {c.sourceId.startsWith('p2p-') ? `P2P · ${c.sourceName}` : `HLS · ${c.sourceName}`}
                                  </span>
                                </button>
                              ))}
                            </>
                          )}
                        </div>
                      )}

                      {activeCategory === 'quality' && (
                        <div className="space-y-1.5">
                          {hasHlsQuality && <button type="button" aria-pressed={currentLevel === -1} aria-label={`${autoQualityName}${currentLevel === -1 ? ' ✓' : ''}`} onClick={() => onLevelChange(-1)} className={optionClass(currentLevel === -1)}>
                            <span>{autoQualityName}</span>
                            {currentLevel === -1 && <span className="text-[var(--km-cyan)] text-xs font-bold">✓</span>}
                          </button>}
                          {visibleLevels.map(({ height, idx, available }) => {
                            const active = hasHlsQuality ? currentLevel >= 0 && levels[currentLevel]?.height === height : measuredHeight === height
                            return <button type="button" key={height} disabled={!hasHlsQuality || !available} aria-pressed={active}
                              aria-label={`${formatVideoQuality(height)}${!available ? ` ${t('player.qualityUnavailable')}` : active ? ' ✓' : ''}`}
                              onClick={() => onLevelChange(idx)}
                              className={`${optionClass(active)} disabled:cursor-default ${!available ? 'opacity-40' : ''}`}>
                              <span>{formatVideoQuality(height)}</span>
                              {!available && <span className="text-[10px]">{t('player.qualityUnavailable')}</span>}
                              {active && <span className="text-[var(--km-cyan)] text-xs font-bold">✓</span>}
                            </button>
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Picture-in-Picture (minimise) */}
            {onPip && (
              <button type="button" onClick={onPip} className={controlClass} title={t('player.pictureInPicture')} aria-label={t('player.pictureInPicture')}>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                  <rect x="3" y="4" width="18" height="15" rx="2" />
                  <rect x="12.5" y="11" width="7" height="5.5" rx="1" fill="currentColor" stroke="none" />
                </svg>
              </button>
            )}

            {/* Fullscreen */}
            <button type="button" onClick={onFullscreen} className={controlClass} title={fullscreenLabel} aria-label={fullscreenLabel}>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                {isFullscreen
                  ? <path d="M3 9h6V3m6 0v6h6M9 21v-6H3m18 0h-6v6" />
                  : <path d="M9 3H3v6m18 0V3h-6M3 15v6h6m6 0h6v-6" />}
              </svg>
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
