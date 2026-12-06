import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { userApi } from '../api/user'

export function useWatchlistItem(id: string | undefined, profileId: string) {
  const queryClient = useQueryClient()
  const watchlist = useQuery({
    queryKey: ['watchlist-check', id, profileId],
    queryFn: () => userApi.checkWatchlist(id!, profileId),
    staleTime: 30 * 1000,
    enabled: !!id && !!profileId,
  })
  const mutation = useMutation({
    mutationFn: async ({ contentId, type, add }: { contentId: string; type: 'movie' | 'series'; add: boolean }) => {
      if (add) await userApi.addToWatchlist(contentId, type, profileId)
      else await userApi.removeFromWatchlist(contentId, profileId)
    },
    onMutate: async ({ contentId, add }) => {
      const queryKey = ['watchlist-check', contentId, profileId]
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<Awaited<ReturnType<typeof userApi.checkWatchlist>>>(queryKey)
      queryClient.setQueryData(queryKey, { success: true, data: { inWatchlist: add } })
      return { queryKey, previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(context.queryKey, context.previous)
    },
    onSettled: (_data, _error, { contentId }) => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['watchlist-check', contentId, profileId] }),
      queryClient.invalidateQueries({ queryKey: ['watchlist', profileId] }),
    ]),
  })
  const inWatchlist = watchlist.data?.data?.inWatchlist ?? false
  const isCurrentMutation = mutation.variables?.contentId === id
  return { watchlist, mutation, inWatchlist, isCurrentMutation }
}
