import { categoryTitle, genreLabel } from '../components/catalog/genreLabel'
import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '../store/settings'
import { catalogApi } from '../api/catalog'
import { catalogHomeOptions } from '../api/navigationQueries'
import { AppLayout } from '../components/layout/AppLayout'
import { HeroBanner } from '../components/catalog/HeroBanner'
import { ContentRow } from '../components/catalog/ContentRow'
import { GenreNavigation } from '../components/catalog/GenreNavigation'
import { ContentCard } from '../components/catalog/ContentCard'
import { CatalogFallbackBanner } from '../components/catalog/CatalogFallbackBanner'
import { CategoryPagination, scrollCatalogToTop } from '../components/catalog/CategoryPagination'
import { PageHeader } from '../components/ui/PageHeader'
import { EmptyState } from '../components/ui/EmptyState'
import { CatalogHeroSkeleton, CatalogRowSkeleton, CatalogGridSkeleton } from '../components/ui/Skeleton'
import { ApiKeyRequired } from '../components/catalog/ApiKeyRequired'

export function MoviesPage() {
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

  useEffect(() => {
    setPage(1)
  }, [genre, collection])

  const goToPage = (next: number) => {
    setPage(next)
    scrollCatalogToTop()
  }


  const profileId = 'local'

  const { data: homeData, isLoading: isHomeLoading, isError: isHomeError, refetch: refetchHome } = useQuery({
    ...catalogHomeOptions(profileId, tmdbApiKey, 'movie'),
    enabled: !isCategory && !!tmdbApiKey,
  })

  const { data: genreData, isLoading: isGenreLoading, isError: isGenreError, refetch: refetchGenre } = useQuery({
    queryKey: ['movies-genre', profileId, genre, collection, page, tmdbApiKey],
    queryFn: () => catalogApi.browse({ type: 'movie', genre, ...(collection ? { collection } : {}), limit: 80, page }, profileId),
    staleTime: 5 * 60 * 1000,
    enabled: isCategory && !!tmdbApiKey,
  })

  if (tmdbKeyHydrated && !tmdbApiKey) return <ApiKeyRequired />

  const moviesData = homeData?.data
  const featured = moviesData?.featured
  const trending = moviesData?.trending ?? []
  const rows = moviesData?.rows ?? []
  const items = isCategory ? [...new Map((genreData?.data ?? []).map((m) => [m.id, m])).values()] : []
  const totalPages = genreData?.meta?.pagination?.pages ?? 1
  const genreTitle = isCategory ? categoryTitle(genre, collection, t) : ''
  const showHero = !isCategory && !isHomeLoading && !isHomeError && !!featured

  return (
    <AppLayout transparentNav={showHero}>
      {showHero ? <HeroBanner content={featured} /> : null}
      <GenreNavigation type="movie" />
      <CatalogFallbackBanner source={isCategory ? genreData?.meta?.source : homeData?.meta?.source} />

      {isCategory ? (
        isGenreLoading ? (
          <div className="km-catalog-gutter py-7">
            <CatalogGridSkeleton count={12} ariaLabel={t('common.loading')} />
          </div>
        ) : isGenreError ? (
          <EmptyState title={t('catalog.serviceError')} action={<button className="km-button-secondary" onClick={() => void refetchGenre()}>{t('common.retry')}</button>} />
        ) : (
          <div className="km-catalog-gutter py-7">
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => navigate('/movies')}
                  className="km-button-secondary !p-2 rounded-xl border-0 text-purple-200 hover:text-white"
                  title={t('catalog.backMovies')}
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
              <EmptyState title={t('catalog.noMovies')} />
            ) : (
              <>
                <div className="grid gap-x-4 gap-y-8" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                  {items.map((movie) => (
                    <ContentCard key={movie.id} content={movie} size="md" />
                  ))}
                </div>
                <CategoryPagination page={page} totalPages={totalPages} onPageChange={goToPage} />
              </>
            )}
          </div>
        )
      ) : isHomeLoading ? (
        <div className="bg-km-bg min-h-screen pb-12 space-y-8">
          <CatalogHeroSkeleton />
          <CatalogRowSkeleton count={6} />
          <CatalogRowSkeleton count={6} />
        </div>
      ) : isHomeError ? (
        <EmptyState title={t('catalog.serviceError')} action={<button className="km-button-secondary" onClick={() => void refetchHome()}>{t('common.retry')}</button>} />
      ) : (
        <div className="pt-6 pb-12">
          {trending.length > 0 && (
            <ContentRow
              title={t('catalog.trendingMovies')}
              accent="trending"
              items={trending}
              onViewAll={() => navigate('/movies?collection=trending')}
            />
          )}

          {rows.map((row) => (
            <ContentRow
              key={row.genre.id}
              title={genreLabel(row.genre.slug, row.genre.name, t)}
              items={row.items}
              onViewAll={() => navigate(`/movies?genre=${row.genre.slug}`)}
            />
          ))}

          {!featured && trending.length === 0 && rows.length === 0 && (
            <EmptyState title={t('catalog.noMoviesAvailable')} />
          )}
        </div>
      )}
    </AppLayout>
  )
}
