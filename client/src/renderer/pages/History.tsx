import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { userApi, type HistoryItem } from '../api/user'
import { historyOptions } from '../api/navigationQueries'
import { playbackApi } from '../api/playback'
import { AppLayout } from '../components/layout/AppLayout'
import { PageHeader } from '../components/ui/PageHeader'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRowSkeleton } from '../components/ui/Skeleton'
import { FloatingNotchTabBar } from '../components/ui/FloatingNotchTabBar'

function formatDuration(secs: number): string {
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

export function HistoryPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') === 'list' ? 'list' : 'history'
  const setActiveTab = (tab: 'history' | 'list') => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'list') next.set('tab', 'list'); else next.delete('tab')
    setSearchParams(next)
  }


  const profileId = 'local'

  const queryClient = useQueryClient()
  const removeMutation = useMutation({
    // Deleting a history entry must also clear the matching resume position, otherwise
    // the title keeps reappearing in the resume row (the two are backed by
    // separate stores). We delete both, then refresh both Home-screen modules.
    mutationFn: async (item: HistoryItem) => {
      await userApi.deleteHistoryItem(item.watchedAtContentId, profileId)
      // Best-effort: a missing position shouldn't fail the whole delete.
      await playbackApi.deletePosition(item.contentId, item.episodeId, profileId).catch(() => {})
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['history', profileId] })
      queryClient.invalidateQueries({ queryKey: ['continue-watching', profileId] })
    },
  })

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading, isError, refetch } = useInfiniteQuery({
    ...historyOptions(profileId),
    enabled: activeTab === 'history',
  })

  const { data: watchlistData, isLoading: isWatchlistLoading, isError: isWatchlistError, refetch: refetchWatchlist } = useQuery({
    queryKey: ['watchlist', profileId],
    queryFn: () => userApi.getWatchlist(profileId),
    enabled: activeTab === 'list' && !!profileId,
    staleTime: 30 * 1000,
  })

  const watchlistItems = watchlistData?.data ?? []

  // Unify the formerly-split "In Progress" and "Completed" streams into one Viewing History
  // collection, newest first by last-viewed timestamp. Completion is now a per-row badge
  // rather than a separate tab.
  const historyItems = useMemo(() => {
    const items: HistoryItem[] = data?.pages.flatMap((page) => page.data) ?? []
    return [...items].sort(
      (a, b) => new Date(b.watchedAt).getTime() - new Date(a.watchedAt).getTime(),
    )
  }, [data?.pages])

  const handleItemClick = (item: HistoryItem, forceResume = false) => {
    const pct = item.durationSeconds > 0
      ? (item.positionSeconds / item.durationSeconds) * 100
      : 0
    const isCompleted = item.completedAt !== null || pct >= 95

    const navState: { resumePosition?: number; resumeEpisodeId?: string } = {}
    if (!isCompleted || forceResume) {
      if (item.positionSeconds > 0) {
        navState.resumePosition = item.positionSeconds
      }
      if (item.episodeId) {
        navState.resumeEpisodeId = item.episodeId
      }
    }

    navigate(`/content/${item.contentId}`, {
      state: Object.keys(navState).length > 0 ? navState : undefined,
    })
  }

  return (
    <AppLayout>
      <div className="km-page">
        <PageHeader title={t('ui.myLibrary')} />

        {/* Floating Notch Tabs — Viewing History (unified) vs the saved Watchlist */}
        <FloatingNotchTabBar
          items={[
            {
              id: 'history',
              label: t('history.title'),
              icon: (
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <polyline points="12 7 12 12 15 14" />
                </svg>
              ),
            },
            {
              id: 'list',
              label: t('history.myList'),
              icon: (
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
              ),
            },
          ]}
          activeId={activeTab}
          onSelect={(tab) => setActiveTab(tab === 'list' ? 'list' : 'history')}
          semantics="buttons"
          ariaLabel={t('ui.myLibrary')}
          className="mb-6"
        />

        {activeTab === 'history' ? (
          <>
            {isLoading && (
              <ListRowSkeleton count={5} ariaLabel={t('ui.loadingLibrary')} />
            )}

            {isError && (
              <EmptyState title={t('history.loadError')} action={<button className="km-button-secondary" onClick={() => refetch()}>{t('common.retry')}</button>} />
            )}

            {!isLoading && !isError && historyItems.length === 0 && (
              <EmptyState title={t('history.emptyDescription')} action={<button className="km-button-secondary" onClick={() => navigate('/browse')}>{t('ui.exploreLibrary')}</button>} />
            )}

            {historyItems.length > 0 && (
              <div className="space-y-2.5 max-w-4xl">
                {historyItems.map((item) => {
                  const pct = item.durationSeconds > 0
                    ? Math.round((item.positionSeconds / item.durationSeconds) * 100)
                    : 0
                  const isCompleted = item.completedAt !== null || pct >= 95 || pct === 100

                  return (
                    <article
                      key={item.watchedAt + item.contentId}
                      className="flex items-center gap-4 bg-transparent border-0 shadow-none rounded-xl p-3 hover:bg-white/[0.045] transition-colors duration-200 motion-reduce:transition-none group"
                    >
                      <button
                        type="button"
                        aria-label={item.contentTitle}
                        onClick={() => handleItemClick(item)}
                        className="flex items-center gap-4 flex-1 min-w-0 text-left rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                      >
                      {item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt={item.contentTitle} className="w-24 h-14 object-cover rounded-lg flex-shrink-0" />
                      ) : (
                        <div className="w-24 h-14 bg-white/5 rounded-lg flex-shrink-0 flex items-center justify-center">
                          <span className="text-white/20 text-xl">▶</span>
                        </div>
                      )}

                      <div className="flex-1 min-w-0">
                        <p className="text-white font-medium text-sm truncate group-hover:text-violet-200 transition-colors duration-200 motion-reduce:transition-none">{item.contentTitle}</p>
                        {item.episodeNumber !== undefined && item.seasonNumber !== undefined && (
                          <p className="text-purple-300/80 text-xs mt-0.5">
                            S{item.seasonNumber}:E{item.episodeNumber} {item.episodeTitle ? `— ${item.episodeTitle}` : ''}
                          </p>
                        )}
                        <p className="text-white/40 text-xs mt-0.5">{new Date(item.watchedAt).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                        {item.durationSeconds > 0 && (
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="flex-1 max-w-32 h-1 bg-white/10 rounded-full overflow-hidden">
                              <div className="h-full bg-gradient-to-r from-violet-500 via-fuchsia-400 to-teal-300 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-purple-200/45 text-xs tabular-nums">{pct}%</span>
                          </div>
                        )}
                      </div>
                      </button>

                      <div className="flex-shrink-0 flex flex-col items-end gap-2 text-right">
                        {/* Dynamic status badge — completed vs in-progress (with %). */}
                        {isCompleted ? (
                          <span className="km-badge-cyan border-0 inline-flex items-center gap-1 text-teal-300 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-teal-500/15">
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                            {t('history.completed')}
                          </span>
                        ) : (
                          <span className="km-badge-violet border-0 inline-flex items-center text-violet-300 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-violet-500/15">
                            {t('history.inProgress', { percent: pct })}
                          </span>
                        )}
                        {!isCompleted && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              handleItemClick(item, true)
                            }}
                            className="km-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold"
                          >
                            <svg className="w-2.5 h-2.5 fill-current ml-0.5" viewBox="0 0 24 24">
                              <path d="M8 5v14l11-7z" />
                            </svg>
                            {t('history.continue')}
                          </button>
                        )}
                        {item.durationSeconds > 0 && (
                          <span className="text-white/35 text-xs tabular-nums">{formatDuration(item.durationSeconds)}</span>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            removeMutation.mutate(item)
                          }}
                          disabled={removeMutation.isPending}
                          className="km-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold hover:text-rose-300 disabled:opacity-50"
                        >
                          <svg className="w-3 h-3 fill-current" viewBox="0 0 24 24">
                            <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                          </svg>
                          {t('common.remove')}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}

            {hasNextPage && (
              <div className="mt-6 flex justify-center">
                <button
                  onClick={() => fetchNextPage()}
                  disabled={isFetchingNextPage}
                  className="km-button-secondary rounded-xl border-0 px-6 py-2.5 text-sm font-semibold disabled:opacity-50"
                >
                  {isFetchingNextPage ? t('common.loading') : t('history.loadMore')}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            {isWatchlistLoading && (
              <ListRowSkeleton count={5} ariaLabel={t('ui.loadingLibrary')} />
            )}

            {isWatchlistError && (
              <EmptyState title={t('history.watchlistLoadError')} action={<button className="km-button-secondary" onClick={() => refetchWatchlist()}>{t('common.retry')}</button>} />
            )}

            {!isWatchlistLoading && !isWatchlistError && watchlistItems.length === 0 && (
              <EmptyState title={t('history.emptyList')} action={<button className="km-button-secondary" onClick={() => navigate('/browse')}>{t('ui.exploreLibrary')}</button>} />
            )}

            {!isWatchlistLoading && !isWatchlistError && watchlistItems.length > 0 && (
              <div className="space-y-2.5 max-w-4xl">
                {watchlistItems.map((item) => (
                  <button
                    type="button"
                    key={item.contentId}
                    aria-label={item.title || t('history.unknownTitle')}
                    className="w-full flex items-center gap-4 bg-transparent border-0 shadow-none rounded-xl p-3 cursor-pointer hover:bg-white/[0.045] transition-colors duration-200 motion-reduce:transition-none text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    onClick={() => navigate(`/content/${item.contentId}`)}
                  >
                    {item.s3Thumbnail ? (
                      <img src={item.s3Thumbnail} alt={item.title} className="w-24 h-14 object-cover rounded-lg flex-shrink-0" />
                    ) : (
                      <div className="w-24 h-14 bg-white/5 rounded-lg flex-shrink-0 flex items-center justify-center">
                        <span className="text-white/20 text-xl">▶</span>
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <p className="text-white font-medium text-sm truncate group-hover:text-violet-200 transition-colors duration-200 motion-reduce:transition-none">{item.title || t('history.unknownTitle')}</p>
                      <p className="text-white/40 text-xs mt-0.5">{t('history.addedOn', { date: new Date(item.addedAt).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric', year: 'numeric' }) })}</p>
                    </div>

                    <div className="flex-shrink-0 flex items-center gap-2 pr-2">
                      <span className="km-badge-violet border-0 text-violet-300/85 bg-violet-500/15 px-2.5 py-0.5 rounded-full text-[11px] uppercase tracking-wider font-semibold">{item.contentType}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppLayout>
  )
}
