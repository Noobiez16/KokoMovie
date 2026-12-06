import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ContentDetail, ContentSummary } from '../../api/catalog'
import { useTranslation } from 'react-i18next'
import { ResponsiveArtwork } from './ResponsiveArtwork'
import { SpinSwapIcon } from '../ui/SpinSwapIcon'

interface Props {
  content: ContentSummary & Partial<Pick<ContentDetail, 'trailerKey' | 'genres'>>
  action?: ReactNode
  status?: string
}

export function HeroBanner({ content, action, status }: Props) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [muted, setMuted] = useState(true)
  const [showTrailer, setShowTrailer] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: '100%', height: '100%' })

  const bg = content.backdropUrl ?? content.s3Thumbnail

  const go = (autoPlay = false) =>
    navigate(`/content/${content.id}`, {
      state: {
        ...(content.tmdbId ? { tmdbId: content.tmdbId, tmdbType: content.type === 'series' ? 'tv' : 'movie' } : {}),
        ...(autoPlay ? { autoPlay: true } : {}),
      },
    })

  const toggleMute = () => {
    const nextMuted = !muted
    setMuted(nextMuted)
    if (iframeRef.current && iframeRef.current.contentWindow) {
      const command = nextMuted ? 'mute' : 'unMute'
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: command, args: [] }),
        'https://www.youtube.com'
      )
    }
  }

  useEffect(() => {
    setShowTrailer(false)
    setMuted(true)
    if (!content.trailerKey) return

    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let timer: ReturnType<typeof setTimeout> | undefined
    const syncTrailer = () => {
      clearTimeout(timer)
      if (preference?.matches) {
        setShowTrailer(false)
        setMuted(true)
      } else {
        timer = setTimeout(() => setShowTrailer(true), 2000)
      }
    }

    syncTrailer()
    preference?.addEventListener?.('change', syncTrailer)
    return () => {
      clearTimeout(timer)
      preference?.removeEventListener?.('change', syncTrailer)
    }
  }, [content.trailerKey])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const handleResize = () => {
      const { width, height } = container.getBoundingClientRect()
      const videoRatio = 16 / 9
      const fittedWidth = Math.min(width, height * videoRatio)
      setDimensions({ width: `${fittedWidth}px`, height: `${fittedWidth / videoRatio}px` })
    }

    handleResize()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleResize)
    observer?.observe(container)

    return () => observer?.disconnect()
  }, [])

  return (
    <div ref={containerRef} className="km-hero relative w-full overflow-hidden flex-shrink-0">
      <div className="km-hero-media">
        {/* Backdrop */}
        {bg ? (
          <>
            <div
              aria-hidden="true"
              style={{ backgroundImage: `url(${JSON.stringify(bg)})` }}
              className={`km-hero-ambient pointer-events-none transition-opacity duration-500 motion-reduce:transition-none ${
                showTrailer ? 'opacity-0' : ''
              }`}
            />
            <ResponsiveArtwork
              key={bg}
              src={bg}
              className={`absolute inset-0 w-full h-full km-hero-artwork transition-opacity motion-reduce:transition-none z-[1] ${
                showTrailer ? 'opacity-0' : 'opacity-100'
              }`}
            />
          </>
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-km-surface-2 to-km-bg z-0" />
        )}

        {/* Trailer Video */}
        {content.trailerKey && showTrailer && (
          <div className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none z-10">
            <iframe
              ref={iframeRef}
              src={`https://www.youtube.com/embed/${content.trailerKey}?autoplay=1&mute=1&controls=0&loop=1&playlist=${content.trailerKey}&showinfo=0&rel=0&iv_load_policy=3&modestbranding=1&enablejsapi=1&vq=hd1080`}
              style={{
                width: dimensions.width,
                height: dimensions.height,
                right: 0,
              }}
              className="absolute top-1/2 -translate-y-1/2 transition-opacity duration-1000 motion-reduce:transition-none"
              tabIndex={-1}
              allow="autoplay; encrypted-media"
              title={t('catalog.trailer')}
            />
            {/* Transparent click/hover interception shield */}
            <div className="absolute inset-0 bg-transparent pointer-events-auto z-10" />
          </div>
        )}

        <div className="km-hero-shade" aria-hidden="true" />
      </div>

      {/* Content */}
      <div className="km-hero-copy relative km-catalog-gutter z-30">
        <div className="km-hero-eyebrow">
          <span className="km-hero-eyebrow-dot" aria-hidden="true" />
          <span>{t('catalog.featured')}</span>
        </div>

        <h1 className="km-hero-title mb-3 break-words font-bold leading-tight tracking-tight text-white">
          {content.title}
        </h1>

        <div className="km-hero-meta mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm font-semibold">
          <span className="km-hero-type-pill">{content.type === 'movie' ? t('common.movie') : t('common.series')}</span>
          {content.releaseYear && (
            <>
              <span className="text-purple-200/35" aria-hidden="true">·</span>
              <span className="font-medium text-purple-100/90">{content.releaseYear}</span>
            </>
          )}
          {content.imdbScore && (
            <>
              <span className="text-purple-200/35" aria-hidden="true">·</span>
              <span className="text-[var(--km-amber)]">
                ★ {parseFloat(content.imdbScore).toFixed(1)}
              </span>
            </>
          )}
          {content.rating && (
            <>
              <span className="text-purple-200/35" aria-hidden="true">·</span>
              <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-semibold text-white/90 ring-1 ring-white/15 backdrop-blur-sm">
                {content.rating}
              </span>
            </>
          )}
          {content.type === 'movie' && content.durationMins && (
            <>
              <span className="text-purple-200/35" aria-hidden="true">·</span>
              <span className="text-purple-100/80">
                {Math.floor(content.durationMins / 60)}h {content.durationMins % 60}m
              </span>
            </>
          )}
        </div>

        {content.description && (
          <p className="mb-5 line-clamp-3 max-w-lg text-sm leading-relaxed text-white/85">
            {content.description}
          </p>
        )}

        {content.genres && content.genres.length > 0 && (
          <div className="km-hero-genres mb-5 flex flex-wrap items-center gap-2">
            {content.genres.slice(0, 4).map((genre) => (
              <span key={genre.id ?? genre.name} className="km-hero-genre-pill">
                {genre.name}
              </span>
            ))}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => go(content.type === 'movie')}
            className="km-btn-hero inline-flex items-center gap-2 px-6 py-2.5 text-sm"
          >
            <svg className="w-4 h-4 ml-0.5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
            {content.type === 'series' ? t('ui.viewEpisodes') : t('common.play')}
          </button>
          {content.type === 'movie' && <button
            onClick={() => go()}
            className="km-button-secondary px-5 py-2.5 text-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4M12 8h.01" />
            </svg>
            {t('catalog.moreInfo')}
          </button>}
          {action}
          {content.trailerKey && showTrailer && <button
            onClick={toggleMute}
            className="w-10 h-10 rounded-full border-0 bg-white/[0.08] flex items-center justify-center text-purple-100/80 hover:text-white hover:bg-white/[0.16] active:scale-95 motion-reduce:transform-none transition-all duration-150 motion-reduce:transition-none ml-auto backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            aria-label={muted ? t('common.unmute') : t('common.mute')}
            aria-pressed={!muted}
            title={muted ? t('common.unmute') : t('common.mute')}
          >
            <SpinSwapIcon iconKey={muted ? 'muted' : 'unmuted'}>
              {muted ? (
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707A1 1 0 0112 5v14a1 1 0 01-1.707.707L5.586 15z" />
                  <path d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                </svg>
              ) : (
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path d="M15.536 8.464a5 5 0 010 7.072M12 6v12m-6.414-3H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707A1 1 0 0112 5v14a1 1 0 01-1.707.707L5.586 15z" />
                </svg>
              )}
            </SpinSwapIcon>
          </button>}
        </div>
        {status && <p role="alert" className="mt-3 text-sm text-rose-200">{status}</p>}
      </div>
    </div>
  )
}
