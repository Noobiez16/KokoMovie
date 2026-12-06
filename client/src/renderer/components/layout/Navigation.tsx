import { useContext } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { decodeTmdbContentId } from '../../lib/tmdb'
import { LOCAL_PROFILE_ID } from '../../lib/local-identity'
import { useSettingsStore } from '../../store/settings'
import { catalogApi } from '../../api/catalog'
import { catalogHomeOptions, historyOptions } from '../../api/navigationQueries'
import { useSlidingNavIndicator } from './SlidingNavIndicator'

export const primaryDestinations = [
  ['nav.movies', '/movies', 'movie'],
  ['nav.series', '/series', 'series'],
  ['nav.library', '/history', 'list'],
] as const

export function isPrimaryDestinationActive(location: { pathname: string; state: unknown }, path: string): boolean {
  const detail = location.pathname.startsWith('/content/')
  const tmdbType = (location.state as { tmdbType?: string } | null)?.tmdbType
  const detailType = tmdbType ?? decodeTmdbContentId(location.pathname.slice('/content/'.length))?.type
  return location.pathname === path || (detail && ((path === '/series' && detailType === 'tv') || (path === '/movies' && detailType === 'movie')))
}

export function usePrefetchPrimaryDestination() {
  const queryClient = useContext(QueryClientContext)
  const { i18n } = useTranslation()
  return (path: typeof primaryDestinations[number][1]) => {
    if (!queryClient) return
    if (path === '/history') {
      void queryClient.prefetchInfiniteQuery(historyOptions(LOCAL_PROFILE_ID))
    } else {
      const { tmdbApiKey, tmdbKeyHydrated } = useSettingsStore.getState()
      if (tmdbKeyHydrated && tmdbApiKey) {
        void queryClient.prefetchQuery(catalogHomeOptions(LOCAL_PROFILE_ID, tmdbApiKey, path === '/movies' ? 'movie' : 'series'))
        void queryClient.prefetchQuery({
          queryKey: ['catalog-genres', 'local', i18n?.language],
          queryFn: () => catalogApi.getGenres('local'),
          staleTime: 300000,
        })
      }
    }
  }
}

export function Navigation() {
  const { t } = useTranslation()
  const location = useLocation()
  const activePath = primaryDestinations.find(([, path]) => isPrimaryDestinationActive(location, path))?.[1]
  const { trackRef, markerRef } = useSlidingNavIndicator('primary', activePath)
  const prefetch = usePrefetchPrimaryDestination()
  return <nav ref={trackRef} className="km-primary-nav" aria-label={t('ui.mainNavigation')}>
    <span ref={markerRef} hidden aria-hidden="true" className="km-navigation-indicator" />
    {primaryDestinations.map(([label, path]) => (
      <Link
        key={path}
        to={path}
        aria-current={activePath === path ? 'page' : undefined}
        className="km-primary-link"
        onPointerEnter={(event) => { if (event.pointerType === 'mouse' && location.pathname !== path) prefetch(path) }}
        onPointerDown={() => { if (location.pathname !== path) prefetch(path) }}
        onFocus={() => { if (location.pathname !== path) prefetch(path) }}
      >{t(label)}</Link>
    ))}
  </nav>
}
