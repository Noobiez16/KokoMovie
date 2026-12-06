import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { catalogApi } from './catalog'
import { userApi } from './user'

export function catalogHomeOptions(profileId: string, tmdbApiKey: string | null, type?: 'movie' | 'series') {
  return queryOptions({
    queryKey: [type === 'movie' ? 'movies-home' : type === 'series' ? 'series-home' : 'home', profileId, tmdbApiKey],
    queryFn: () => catalogApi.getHome(type ? { type } : {}, profileId),
    staleTime: 5 * 60 * 1000,
  })
}

export function historyOptions(profileId: string) {
  return infiniteQueryOptions({
    queryKey: ['history', profileId],
    queryFn: ({ pageParam }) => userApi.getHistory(profileId, 50, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.meta?.nextCursor,
    staleTime: 60 * 1000,
  })
}
