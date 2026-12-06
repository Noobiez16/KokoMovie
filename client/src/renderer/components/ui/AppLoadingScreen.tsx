import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import introVideo from '../../assets/intro.webm'
import kokoLogoMark from '../../assets/koko-logo-mark.png'

export const INTRO_POST_LOADING_MS = 2000

export interface AppLoadingScreenProps {
  /** Applies the smooth exit reveal transition just before the intro unmounts. */
  exiting?: boolean
  /** Invoked when the intro video + post-loader finishes or the user skips via click/keyboard. */
  onComplete?: () => void
}

function getReducedMotionPreference(): boolean {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

/**
 * Fullscreen borderless cinema startup intro playing the pre-rendered KokoMovie
 * animated mark over `#110c1e`, followed by a sleek 2-second loading phase,
 * with instant click/keyboard skip and reduced-motion fallback.
 */
export function AppLoadingScreen({ exiting = false, onComplete }: AppLoadingScreenProps = {}) {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<'intro' | 'loading'>('intro')
  const [videoFailed, setVideoFailed] = useState(false)
  const [videoReady, setVideoReady] = useState(false)
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(getReducedMotionPreference)
  const videoRef = useRef<HTMLVideoElement>(null)
  const loaderTimerRef = useRef<number | null>(null)
  const onCompleteRef = useRef(onComplete)
  const completedRef = useRef(false)

  onCompleteRef.current = onComplete

  useEffect(() => {
    completedRef.current = false
  }, [onComplete])

  const showVideo = phase === 'intro' && !prefersReducedMotion && !videoFailed

  useEffect(() => {
    setVideoReady(false)
  }, [showVideo])

  // Play intro audio when browser/Electron policy allows unmuted autoplay; otherwise seamlessly stay muted.
  useEffect(() => {
    if (!showVideo) return
    const video = videoRef.current
    if (!video || typeof video.play !== 'function') return
    if (typeof navigator !== 'undefined' && (/jsdom/i.test(navigator.userAgent) || navigator.webdriver)) return

    let cancelled = false
    const startPlayback = async () => {
      try {
        video.muted = false
        await video.play()
      } catch {
        if (cancelled) return
        video.muted = true
        await video.play().catch(() => {})
      }
    }
    void startPlayback()
    return () => { cancelled = true }
  }, [showVideo])

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query?.addEventListener) return
    const syncPreference = () => setPrefersReducedMotion(query.matches)
    query.addEventListener('change', syncPreference)
    return () => query.removeEventListener('change', syncPreference)
  }, [])

  const clearLoaderTimer = useCallback(() => {
    if (loaderTimerRef.current !== null) {
      window.clearTimeout(loaderTimerRef.current)
      loaderTimerRef.current = null
    }
  }, [])

  const handleComplete = useCallback(() => {
    clearLoaderTimer()
    if (!onCompleteRef.current || completedRef.current) return
    completedRef.current = true
    onCompleteRef.current()
  }, [clearLoaderTimer])

  const handleVideoEnded = useCallback(() => {
    setPhase('loading')
  }, [])

  const handleVideoError = useCallback(() => {
    setVideoFailed(true)
    setPhase('loading')
  }, [])

  useEffect(() => {
    if (phase !== 'loading') return
    clearLoaderTimer()
    loaderTimerRef.current = window.setTimeout(() => {
      loaderTimerRef.current = null
      handleComplete()
    }, INTRO_POST_LOADING_MS)
    return clearLoaderTimer
  }, [clearLoaderTimer, handleComplete, phase])

  useEffect(() => {
    if (!onComplete) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
        if (event.key === ' ') event.preventDefault()
        handleComplete()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleComplete, onComplete])

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={t('common.loading')}
      data-testid="km-app-loading-screen"
      data-phase={phase}
      data-exiting={exiting ? 'true' : undefined}
      onClick={handleComplete}
      className="km-intro-overlay bg-km-bg"
    >
      <div
        role="img"
        aria-label="KokoMovie"
        data-testid="km-intro-palm"
        className="km-intro-stage"
      >
        <div className="km-intro-aura" aria-hidden="true" />
        {showVideo ? (
          <video
            ref={videoRef}
            src={introVideo}
            poster={kokoLogoMark}
            autoPlay
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            data-ready={videoReady ? 'true' : undefined}
            onLoadedData={() => setVideoReady(true)}
            onPlaying={() => setVideoReady(true)}
            onEnded={handleVideoEnded}
            onError={handleVideoError}
            className="km-intro-video"
          />
        ) : (
          <img
            src={kokoLogoMark}
            alt=""
            aria-hidden="true"
            className={phase === 'loading' ? 'km-intro-loader-emblem' : 'km-intro-fallback-emblem'}
          />
        )}
        {phase === 'loading' && (
          <div
            role="progressbar"
            aria-label={t('common.loading')}
            aria-valuemin={0}
            aria-valuemax={100}
            data-testid="km-intro-loader"
            className="km-intro-loader"
          >
            <span className="km-intro-loader-bar" aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  )
}
