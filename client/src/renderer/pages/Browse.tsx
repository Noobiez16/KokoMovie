import { categoryTitle, genreLabel } from '../components/catalog/genreLabel'
import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '../store/settings'
import { catalogApi, type ContentSummary } from '../api/catalog'
import { catalogHomeOptions } from '../api/navigationQueries'
import { playbackApi } from '../api/playback'
import { AppLayout } from '../components/layout/AppLayout'
import { HeroBanner } from '../components/catalog/HeroBanner'
import { ContentRow } from '../components/catalog/ContentRow'
import { ContentCard } from '../components/catalog/ContentCard'
import { CatalogFallbackBanner } from '../components/catalog/CatalogFallbackBanner'
import { CategoryPagination, scrollCatalogToTop } from '../components/catalog/CategoryPagination'
import { PageHeader } from '../components/ui/PageHeader'
import { EmptyState } from '../components/ui/EmptyState'
import { CatalogHeroSkeleton, CatalogRowSkeleton, CatalogGridSkeleton } from '../components/ui/Skeleton'
import { ApiKeyRequired } from '../components/catalog/ApiKeyRequired'
import { Icon } from '../components/ui/Icon'
import { useWatchlistItem } from '../hooks/useWatchlistItem'
import { PersonalSuggestions, usePersonalSuggestions } from '../components/catalog/PersonalSuggestions'

export function BrowsePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const legacyTrending = searchParams.get('genre') === 'trending'
  const collection = searchParams.get('collection') === 'trending' || legacyTrending ? 'trending' : undefined
  const genre = collection ? undefined : searchParams.get('genre') || undefined
  const isCategory = !!genre || !!collection

  useEffect(() => {
    if (!legacyTrending) return
    const normalized = new URLSearchParams(searchParams)
    normalized.delete('genre')
    normalized.set('collection', 'trending')
    setSearchParams(normalized, { replace: true })
  }, [legacyTrending, searchParams, setSearchParams])
  const [page, setPage] = useState(1)

  const tmdbApiKey = useSettingsStore((s) => s.tmdbApiKey)
  const tmdbKeyHydrated = useSettingsStore((s) => s.tmdbKeyHydrated)
  const suggestions = usePersonalSuggestions(!isCategory)
  const suggestedItems = suggestions.data?.data ?? []

  useEffect(() => {
    setPage(1)
  }, [genre, collection])

  const goToPage = (next: number) => {
    setPage(next)
    scrollCatalogToTop()
  }


  const profileId = 'local'

  const { data, isLoading, isError, refetch: refetchHome } = useQuery({
    ...catalogHomeOptions(profileId, tmdbApiKey),
    enabled: !isCategory && !!tmdbApiKey,
  })

  const { data: genreData, isLoading: isGenreLoading, isError: isGenreError, refetch: refetchGenre } = useQuery({
    queryKey: ['browse-genre', profileId, genre, collection, page, tmdbApiKey],
    queryFn: () => catalogApi.browse({ genre, ...(collection ? { collection } : {}), limit: 80, page }, profileId),
    staleTime: 5 * 60 * 1000,
    enabled: isCategory && !!tmdbApiKey,
  })

  const { data: cwData, isLoading: isCwLoading } = useQuery({
    queryKey: ['continue-watching', profileId, tmdbApiKey],
    queryFn: () => playbackApi.getContinueWatching(profileId),
    refetchOnWindowFocus: 'always',
    enabled: !isCategory,
  })

  const queryClient = useQueryClient()
  const featured = data?.data?.featured
  const { watchlist, mutation: saveFeatured, inWatchlist, isCurrentMutation } = useWatchlistItem(isCategory ? undefined : featured?.id, profileId)

  // Remove a title from the resume row: drop it from the UI immediately (optimistic), then
  // cascade-delete its in-progress records so it also leaves Viewing History's In-Progress.
  const handleRemoveFromHistory = useCallback(async (mediaId: string) => {
    const key = ['continue-watching', profileId, tmdbApiKey]
    const previous = queryClient.getQueryData(key)
    queryClient.setQueryData(key, (old: any) =>
      old?.data ? { ...old, data: old.data.filter((i: { contentId: string }) => i.contentId !== mediaId) } : old,
    )
    try {
      await playbackApi.removeFromContinueWatching(mediaId, profileId)
      queryClient.invalidateQueries({ queryKey: ['continue-watching', profileId] })
      queryClient.invalidateQueries({ queryKey: ['history'] })
    } catch {
      // Restore the row if the deletion failed.
      if (previous !== undefined) queryClient.setQueryData(key, previous)
    }
  }, [queryClient, profileId, tmdbApiKey])

  if (tmdbKeyHydrated && !tmdbApiKey) return <ApiKeyRequired />

  if (isCategory) {
    if (isGenreLoading) {
      return (
        <AppLayout>
          <div className="px-6 lg:px-10 py-7">
            <CatalogGridSkeleton count={12} ariaLabel={t('common.loading')} />
          </div>
        </AppLayout>
      )
    }

    if (isGenreError) {
      return (
        <AppLayout>
          <EmptyState title={t('catalog.serviceError')} action={<button className="km-button-secondary" onClick={() => void refetchGenre()}>{t('common.retry')}</button>} />
        </AppLayout>
      )
    }

    const items = [...new Map((genreData?.data ?? []).map((i) => [i.id, i])).values()]
    const totalPages = genreData?.meta?.pagination?.pages ?? 1
    const genreTitle = categoryTitle(genre, collection, t)

    return (
      <AppLayout>
        <div className="px-6 lg:px-10 py-7 animate-fade-in motion-reduce:animate-none">
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate('/browse')}
                className="km-button-secondary !p-2 rounded-xl border-0 text-purple-200 hover:text-white"
                title={t('catalog.backHome')}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                  <path d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <PageHeader title={genreTitle} />
            </div>

            {totalPages > 1 && (
              <span className="text-xs px-3 py-1 rounded-full border-0 bg-purple-500/10 text-purple-200/75 font-medium">{t('catalog.pageLabel', { page, total: totalPages })}</span>
            )}
          </div>

          {items.length === 0 ? (
            <EmptyState title={t('catalog.noItems')} />
          ) : (
            <>
              <div className="grid gap-x-4 gap-y-8" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                {items.map((item) => (
                  <ContentCard key={item.id} content={item} size="md" />
                ))}
              </div>
              <CategoryPagination page={page} totalPages={totalPages} onPageChange={goToPage} />
            </>
          )}
        </div>
      </AppLayout>
    )
  }

  if (isLoading && !suggestedItems.length) {
    return (
      <AppLayout>
        <div className="bg-km-bg min-h-screen pb-12 space-y-8">
          <CatalogHeroSkeleton />
          <CatalogRowSkeleton count={6} />
          <CatalogRowSkeleton count={6} />
        </div>
      </AppLayout>
    )
  }

  if (isError && !cwData?.data?.length && !suggestedItems.length && !isCwLoading && !suggestions.isFetching) {
    return (
      <AppLayout>
        <EmptyState title={t('catalog.serviceError')} action={<button className="km-button-secondary" onClick={() => void refetchHome()}>{t('common.retry')}</button>} />
      </AppLayout>
    )
  }

  const homeData = data?.data
  const trending: ContentSummary[] = homeData?.trending ?? []

  const cwItems = cwData?.data ?? []
  const mappedCw = cwItems.map((item) => ({
    id: item.contentId,
    title: item.title,
    type: item.type,
    releaseYear: item.releaseYear,
    s3Thumbnail: item.s3Thumbnail,
    backdropUrl: item.backdropUrl,
    rating: null,
    imdbScore: null,
    durationMins: null,
    imdbId: null,
    tmdbId: null,
    planMinimum: 'basic',
    positionSeconds: item.positionSeconds,
    durationSeconds: item.durationSeconds,
    episodeId: item.episodeId,
  })) as unknown as ContentSummary[]

  const hasContent = mappedCw.length > 0 || suggestedItems.length > 0 || featured || trending.length > 0 || (homeData?.rows?.length ?? 0) > 0

  if (!hasContent) {
    return (
      <AppLayout>
        <EmptyState title={t('catalog.noContent')} description={t('catalog.addKeyInSettings')} action={<button onClick={() => navigate('/settings')} className="km-btn-primary rounded-xl px-5 py-3 text-sm font-semibold">{t('nav.settings')}</button>} />
      </AppLayout>
    )
  }

  return (
    <AppLayout transparentNav={!!featured}>
      {featured && <HeroBanner content={featured} action={
        <button
          type="button"
          className="km-button-secondary size-10 !p-0 disabled:opacity-50"
          aria-pressed={inWatchlist}
          aria-label={inWatchlist ? t('detail.removeFromList') : t('detail.addToList')}
          title={inWatchlist ? t('detail.removeFromList') : t('detail.addToList')}
          disabled={(!watchlist.data && !watchlist.isError) || watchlist.isFetching || (isCurrentMutation && saveFeatured.isPending)}
          onClick={() => {
            if (!watchlist.data) void watchlist.refetch()
            else saveFeatured.mutate({ contentId: featured.id, type: featured.type, add: !inWatchlist })
          }}
        >
          <Icon name="list" className={inWatchlist ? 'size-4 fill-current text-[var(--km-accent-hover)]' : 'size-4'} />
        </button>
      } status={isCurrentMutation && saveFeatured.isError ? t('detail.watchlistSaveError') : undefined} />}

      <CatalogFallbackBanner source={data?.meta?.source} />

      <div className="km-home-catalog pb-12 animate-fade-in motion-reduce:animate-none">
        {mappedCw.length > 0 && (
          <ContentRow
            title={t('catalog.continueWatching')}
            items={mappedCw}
            accent="resume"
            variant="landscape"
            size="lg"
            onRemove={handleRemoveFromHistory}
          />
        )}

        {isError && <EmptyState title={t('catalog.serviceError')} action={<button className="km-button-secondary" onClick={() => void refetchHome()}>{t('common.retry')}</button>} />}

        <PersonalSuggestions items={suggestedItems} />

        {trending.length > 0 && (
          <ContentRow
            title={t('catalog.trending')}
            items={trending}
            accent="trending"
            variant="landscape"
            onViewAll={() => navigate('/browse?collection=trending')}
          />
        )}

        {homeData?.rows?.map((row) => (
          <ContentRow
            key={row.genre.id}
            title={genreLabel(row.genre.slug, row.genre.name, t)}
            items={row.items}
            onViewAll={() => navigate(`/browse?genre=${row.genre.slug}`)}
          />
        ))}
      </div>
    </AppLayout>
  )
}
