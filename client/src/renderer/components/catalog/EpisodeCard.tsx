import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Episode } from '../../api/catalog'
import { sanitizeMediaUrl } from '../../lib/media-url'
import { SpinSwapIcon } from '../ui/SpinSwapIcon'

export function EpisodeCard({ episode, onPlay, onDownload, downloadState, progressPercent }: {
  episode: Episode; onPlay: () => void; onDownload: () => void;
  downloadState: 'idle' | 'pending' | 'queued'; progressPercent?: number
}) {
  const { t } = useTranslation()
  const [failedArtwork, setFailedArtwork] = useState(false)
  const artwork = episode.s3ThumbnailKey ? sanitizeMediaUrl(episode.s3ThumbnailKey) : undefined
  const downloadLabel = downloadState === 'queued' ? t('detail.queued') : downloadState === 'pending' ? t('detail.queuing') : t('common.download')
  const playbackLabel = t(progressPercent === undefined ? 'common.play' : 'common.resume')

  return <article className="km-episode-card" data-episode-id={episode.id} data-resumable={progressPercent !== undefined}>
    <button className="km-episode-visual" type="button" aria-label={episode.title} onClick={onPlay}>
      {artwork && !failedArtwork ? <img src={artwork} width={320} height={180} loading="lazy" decoding="async" alt="" onError={() => setFailedArtwork(true)} /> : <span className="km-episode-placeholder" aria-hidden="true">▶</span>}
      <span className="km-episode-play" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M8 5v14l11-7z" /></svg>
      </span>
      {progressPercent !== undefined && <span className="km-episode-progress" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }} /></span>}
    </button>
    <div className="km-episode-copy">
      <p className="km-episode-kicker">
        {t('detail.episode', { number: episode.episodeNumber })}
        {episode.durationMins != null && <span> · {t('detail.runtimeMinutes', { count: episode.durationMins })}</span>}
      </p>
      <h3>{episode.title}</h3>
      {episode.description && <p className="km-episode-description">{episode.description}</p>}
    </div>
    <div className="km-episode-actions">
      <button className="km-episode-action km-episode-action-play" type="button" aria-label={`${playbackLabel} · ${episode.title}`} title={playbackLabel} onClick={onPlay}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M8 5v14l11-7z" /></svg>
      </button>
      <button className="km-episode-action km-episode-download" type="button" onClick={onDownload} data-state={downloadState} disabled={downloadState !== 'idle'} aria-label={`${downloadLabel} · ${episode.title}`} title={downloadLabel}>
        <SpinSwapIcon iconKey={downloadState}>
          {downloadState === 'idle'
            ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="18" height="18"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4" /></svg>
            : <span aria-hidden="true">{downloadState === 'queued' ? '✓' : '…'}</span>}
        </SpinSwapIcon>
      </button>
    </div>
  </article>
}
