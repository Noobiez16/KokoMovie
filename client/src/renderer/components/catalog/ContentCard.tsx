import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ContentSummary } from '../../api/catalog'
import { useTranslation } from 'react-i18next'

interface Props {
  content: ContentSummary
  size?: 'sm' | 'md' | 'lg'
  variant?: 'poster' | 'landscape'
  /** When provided, shows a hover "remove" (×) button — used by the resume row. */
  onRemove?: (id: string) => void
}

export function ContentCard({ content, size = 'md', variant = 'poster', onRemove }: Props) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [imgError, setImgError] = useState(false)

  const widths = { sm: 'w-32 max-w-full', md: 'w-40 max-w-full', lg: 'w-48 max-w-full' }
  // Literal classes keep every public variant in Tailwind's production output.
  const variants = { poster: 'km-content-card--poster', landscape: 'km-content-card--landscape' }
  const sizes = { sm: 'km-content-card--sm', md: 'km-content-card--md', lg: 'km-content-card--lg' }
  const artwork = variant === 'landscape' ? content.backdropUrl || content.s3Thumbnail : content.s3Thumbnail
  const cw = content as ContentSummary & { positionSeconds?: number; durationSeconds?: number; episodeId?: string | null }
  const hasProgress = cw.positionSeconds !== undefined && cw.durationSeconds !== undefined && cw.durationSeconds > 0
  const progressPercent = hasProgress ? (cw.positionSeconds! / cw.durationSeconds!) * 100 : 0
  const minutesRemaining = hasProgress ? Math.ceil((cw.durationSeconds! - cw.positionSeconds!) / 60) : 0
  const type = content.type === 'movie' ? t('common.movie') : t('common.series')
  const metadata = minutesRemaining > 0
    ? [type, t('catalog.resumeRemaining', { count: minutesRemaining })]
    : [content.releaseYear, type, content.imdbScore ? `★ ${content.imdbScore}` : null]

  const go = () => {
    const navState: any = {}
    if (content.tmdbId) {
      navState.tmdbId = content.tmdbId
      navState.tmdbType = content.type === 'series' ? 'tv' : 'movie'
    }
    if (cw.positionSeconds !== undefined) {
      navState.resumePosition = cw.positionSeconds
    }
    if (cw.episodeId !== undefined) {
      navState.resumeEpisodeId = cw.episodeId
    }

    navigate(`/content/${content.id}`, {
      state: Object.keys(navState).length > 0 ? navState : undefined,
    })
  }

  return (
    <div
      className={`km-content-card ${variants[variant]} ${sizes[size]} ${variant === 'poster' ? widths[size] : ''} flex-shrink-0 group relative`}
    >
      <button
        type="button"
        aria-label={content.title}
        title={t('catalog.moreInfo')}
        onClick={go}
        className="km-card-open block w-full text-left cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-km-bg"
      >
      {/* Poster */}
      <div className="km-card-artwork relative mb-2 aspect-[2/3] w-full overflow-hidden rounded-xl bg-km-surface-2">
        {artwork && !imgError ? (
          <img
            src={artwork}
            alt=""
            className="km-card-image w-full h-full object-cover"
            loading="lazy"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3">
            <svg className="w-8 h-8 text-purple-300/20" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
              <path d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
            </svg>
            <p className="line-clamp-3 text-center text-xs leading-tight text-white/75">{content.title}</p>
          </div>
        )}

        {/* Hover overlay */}
        <div className="km-card-overlay absolute inset-0 bg-km-bg/60 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 motion-reduce:transition-none flex items-center justify-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-km-surface/90 text-white scale-95 opacity-0 transition-[opacity,transform] duration-200 group-hover:scale-100 group-hover:opacity-100 group-focus-within:scale-100 group-focus-within:opacity-100 motion-reduce:transition-none motion-reduce:transform-none">
            <svg aria-hidden="true" className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M11 10h2v7h-2zm0-3h2v2h-2z" /><path fillRule="evenodd" d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 2a8 8 0 100 16 8 8 0 000-16z" />
            </svg>
          </div>
        </div>

        {/* Resume progress bar */}
        {hasProgress && (
          <div className="km-card-progress absolute bottom-0 left-0 right-0 h-1 bg-white/15 backdrop-blur-sm" role="progressbar" aria-label={content.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, progressPercent))}>
            <div
              className="h-full bg-km-accent"
              style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
            />
          </div>
        )}
      </div>

      <div className="km-card-copy">
        <p className="km-card-title text-[var(--km-text)] text-sm font-semibold line-clamp-2 min-h-10 group-hover:text-violet-300 transition-colors duration-200 motion-reduce:transition-none leading-tight">
          {content.title}
        </p>
        <p className="mt-1 text-xs font-medium text-[var(--km-text-muted)]">{metadata.filter(Boolean).join(' · ')}</p>
      </div>
      </button>

      {/* Separate sibling action prevents nested interactive controls. */}
      {onRemove && (
        <button
          type="button"
          aria-label={t('catalog.removeContinue')}
          title={t('catalog.removeContinue')}
          onClick={() => onRemove(content.id)}
          className="absolute top-1.5 right-1.5 z-20 w-6 h-6 flex items-center justify-center rounded-full border-0 bg-black/75 text-white/90 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:bg-red-500/90 hover:shadow-[0_0_12px_rgba(248,113,113,0.45)] hover:scale-110 motion-reduce:transform-none transition-[opacity,transform,background-color] duration-150 motion-reduce:transition-none backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
        >
          <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      )}
    </div>
  )
}
