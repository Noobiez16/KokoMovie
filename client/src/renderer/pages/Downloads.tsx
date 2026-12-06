import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { downloadsApi, type DownloadItem } from '../api/downloads'
import { AppLayout } from '../components/layout/AppLayout'
import { LibraryNav } from '../components/layout/LibraryNav'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRowSkeleton } from '../components/ui/Skeleton'
import { applyDownloadProgress } from '../lib/download-progress'
import { downloadErrorTranslationKey } from '../lib/download-error-policy'

const STATUS_COLOR: Record<string, string> = {
  pending: 'text-[var(--km-amber)]',
  paused: 'text-[var(--km-amber)]',
  downloading: 'text-[var(--km-accent-hover)]',
  completed: 'text-[var(--km-cyan)]',
  cancelled: 'text-[var(--km-text-muted)]',
  error: 'text-rose-400',
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0.00 MB"
  const unit = bytes >= 1024 ** 3 ? "GB" : "MB"
  const divisor = unit === "GB" ? 1024 ** 3 : 1024 ** 2
  return `${(bytes / divisor).toFixed(2)} ${unit}`
}
type DownloadAction = 'pause' | 'resume' | 'cancel' | 'delete' | 'folder'

const ACTION_LABELS = {
  pause: 'common.pause', resume: 'common.resume', cancel: 'common.cancel',
  delete: 'common.delete', folder: 'downloads.openFolder',
} as const

export function DownloadsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [items, setItems] = useState<DownloadItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [pending, setPending] = useState<Partial<Record<string, DownloadAction>>>({})
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({})
  const locks = useRef(new Set<string>())
  const refreshVersion = useRef(0)
  const invalidateRefresh = useCallback(() => { ++refreshVersion.current }, [])

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current
    try {
      const list = await downloadsApi.list()
      if (version !== refreshVersion.current) return
      setItems(list)
      setLoadError(false)
    } catch {
      if (version === refreshVersion.current) setLoadError(true)
    } finally {
      if (version === refreshVersion.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const poll = window.setInterval(refreshWhenVisible, 5000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    const unsub = window.electronAPI?.onDownloadProgress(({ id, percent, status, completedSegments, totalSegments, downloadedBytes, totalBytes }) => {
      // Cancel and delete share an event. The command response and list reconcile the affected row.
      if (status === 'cancelled') {
        if (!locks.current.has(id)) void refresh()
        return
      }
      setItems((previous) => applyDownloadProgress(previous, { id, percent, status, completedSegments, totalSegments, downloadedBytes, totalBytes }))
    })

    return () => {
      invalidateRefresh()
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      unsub?.()
    }
  }, [invalidateRefresh, refresh])

  async function runAction(action: DownloadAction, item?: DownloadItem) {
    const key = item?.id ?? ''
    if (locks.current.has(key)) return
    if (action === 'delete' && item && !window.confirm(t('downloads.confirmDelete', { title: item.title }))) return
    locks.current.add(key)
    setPending((previous) => ({ ...previous, [key]: action }))
    setErrors((previous) => ({ ...previous, [key]: undefined }))
    try {
      const result = action === 'folder'
        ? await downloadsApi.openFolder(item?.id)
        : await downloadsApi[action](key)
      if (typeof result === 'boolean' ? !result : !result.ok) throw new Error(action)
      if (action === 'delete') {
        invalidateRefresh()
        setItems((previous) => previous.filter(({ id }) => id !== key))
      } else if (action !== 'folder') {
        await refresh()
      }
    } catch {
      setErrors((previous) => ({ ...previous, [key]: action === 'folder' ? 'downloads.folderError' : 'downloads.actionFailed' }))
    } finally {
      locks.current.delete(key)
      setPending((previous) => ({ ...previous, [key]: undefined }))
    }
  }

  function handlePlay(item: DownloadItem) {
    if (item.episode_id) {
      navigate(`/player/${item.content_id}/${item.episode_id}?offline=${item.id}`)
    } else {
      navigate(`/player/${item.content_id}?offline=${item.id}`)
    }
  }

  const groups = [
    { title: 'downloads.inProgress', items: items.filter(isTransferActive) },
    { title: 'downloads.availableOffline', items: items.filter((item) => item.status === 'completed') },
    { title: 'downloads.cancelledFailed', items: items.filter((item) => item.status === 'cancelled' || item.status === 'error') },
  ]

  return (
    <AppLayout>
      <div className="km-page space-y-6">
        <LibraryNav />
        <header className="flex min-h-28 flex-wrap items-center justify-between gap-4 rounded-xl bg-[var(--km-panel)] px-5 py-6 sm:px-8">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('downloads.title')}</h1>
          <button type="button" disabled={Boolean(pending[''])} onClick={() => void runAction('folder')} className="km-button-secondary min-h-11 px-4 text-sm disabled:opacity-50">
            {t(pending[''] ? 'common.loading' : 'downloads.openDownloadsFolder')}
          </button>
        </header>

        {loading && (
          <div className="py-4">
            <ListRowSkeleton count={4} ariaLabel={t('common.loading')} />
          </div>
        )}

        {errors[''] && <p role="alert" className="mb-4 text-sm text-red-300">{t(errors[''])}</p>}
        {loadError && (
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-red-300">{t('ui.downloadsLoadError')}</p>
            <button type="button" onClick={() => void refresh()} className="km-button-secondary text-xs">{t('common.retry')}</button>
          </div>
        )}
        {!loading && !loadError && items.length === 0 && (
          <EmptyState title={t('downloads.empty')} description={t('downloads.emptyDescription')} action={<button className="km-button-secondary" onClick={() => navigate('/browse')}>{t('ui.exploreLibrary')}</button>} />
        )}

        {groups.filter((group) => group.items.length > 0).map((group) => (
          <section key={group.title} className="mb-8 last:mb-0">
            <h2 className="mb-3 text-lg font-semibold">{t(group.title)}</h2>
            <div className="space-y-3">
              {group.items.map((item) => (
                <DownloadRow
                  key={item.id}
                  item={item}
                  pending={pending[item.id]}
                  error={errors[item.id]}
                  onAction={(action) => void runAction(action, item)}
                  onPlay={() => handlePlay(item)}
                />
              ))}
            </div>
          </section>
        ))}
        {items.length > 0 && <p className="mt-6 text-xs leading-relaxed text-[var(--km-text-muted)]">{t('downloads.retentionPolicy')}</p>}
      </div>
    </AppLayout>
  )
}

function isTransferActive({ status }: DownloadItem): boolean {
  return status === 'pending' || status === 'downloading' || status === 'paused'
}

function DownloadRow({
  item,
  pending,
  error,
  onAction,
  onPlay,
}: {
  item: DownloadItem
  pending?: DownloadAction
  error?: string
  onAction: (action: DownloadAction) => void
  onPlay: () => void
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const active = isTransferActive(item)
  const complete = item.status === 'completed'
  const actions: DownloadAction[] = []
  if (item.can_pause && (item.status === 'pending' || item.status === 'downloading')) actions.push('pause')
  if (item.status === 'paused') actions.push('resume')
  actions.push('folder', active ? 'cancel' : 'delete')
  const progress = Math.max(0, Math.min(100, item.progress_percent))

  return (
    <article aria-labelledby={titleId} className="grid min-w-0 items-center gap-4 rounded-xl bg-[var(--km-panel)] p-4 sm:grid-cols-[minmax(8rem,13.75rem)_minmax(0,1fr)] lg:grid-cols-[minmax(8rem,13.75rem)_minmax(0,1fr)_auto] lg:gap-6">
      {item.thumbnail_url ? (
        <img src={item.thumbnail_url} alt="" width={220} height={124} className="aspect-video w-full rounded-lg object-cover" />
      ) : (
        <div aria-hidden="true" className="grid aspect-video w-full place-items-center rounded-lg bg-[var(--km-control)] text-[var(--km-accent-hover)]">
          <svg className="size-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" /></svg>
        </div>
      )}
      <div className="min-w-0">
        <h3 id={titleId} className="line-clamp-2 break-words text-lg font-semibold" title={item.title}>{item.title}</h3>
        <p className={`mt-1 text-xs font-medium ${STATUS_COLOR[item.status]}`}>
          {t(`downloads.status.${item.status}`, { defaultValue: item.status })}
        </p>
        {item.status === 'error' && item.error_message && (
          <p className="mt-1 text-xs text-[var(--km-text-muted)]">{t(downloadErrorTranslationKey(item.error_message))}</p>
        )}
        {complete && (
          <p className="mt-1 text-xs tabular-nums text-[var(--km-text-muted)]">
            {formatBytes(item.total_bytes || item.downloaded_bytes)} · {t('downloads.retained')}
          </p>
        )}
        {active && (
          <div className="mt-3">
            <p className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--km-text-muted)]">
              <span>{formatBytes(item.downloaded_bytes)} / {item.total_bytes > 0 ? formatBytes(item.total_bytes) : t('downloads.calculating')}</span>
              {item.total_segments > 0 && <span>{item.completed_segments}/{item.total_segments}</span>}
              <span className="font-semibold text-[var(--km-accent-hover)]">{progress}%</span>
            </p>
            <progress aria-labelledby={titleId} max={100} value={progress} className="block h-1.5 w-full overflow-hidden rounded-full accent-[var(--km-accent)] [&::-webkit-progress-bar]:bg-[var(--km-control)] [&::-webkit-progress-value]:bg-[var(--km-accent)]" />
          </div>
        )}
        {pending && <p role="status" className="mt-2 text-xs text-[var(--km-text-muted)]">{t('common.loading')} {t(ACTION_LABELS[pending])}</p>}
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{t(error)}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:col-start-2 lg:col-start-3 lg:justify-end">
        {complete && (
          <button type="button" disabled={Boolean(pending)} onClick={onPlay} className="km-btn-primary min-h-10 rounded-lg px-3 text-xs disabled:opacity-50">
            {t('common.play')}
          </button>
        )}
        {actions.map((action) => (
          <button
            type="button"
            key={action}
            disabled={Boolean(pending)}
            onClick={() => onAction(action)}
            className={`min-h-10 rounded-lg px-3 text-xs disabled:opacity-50 ${action === 'resume' ? 'km-btn-primary' : 'km-button-secondary'}`}
          >
            {t(ACTION_LABELS[action])}
          </button>
        ))}
      </div>
    </article>
  )
}
