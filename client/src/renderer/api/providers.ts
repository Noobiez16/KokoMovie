import i18n from '../i18n'

export const providersApi = {
  cancelRequest: () => window.electronAPI?.cancelProviderRequest?.().catch(() => {}),
  list: () => window.electronAPI!.listProviders(),
  toggle: (id: string, enabled: boolean) => window.electronAPI!.toggleProvider(id, enabled),
  getStream: (providerId: string, req: StreamRequest) => window.electronAPI!.getStream(providerId, req),
  getFirstStream: (req: StreamRequest, searchId?: string) => window.electronAPI!.getFirstStream(req, searchId),
  cancelSearch: (searchId?: string) => window.electronAPI?.cancelStreamSearch?.(searchId) ?? Promise.resolve({ ok: false }),
  onStreamsCollected: (
    callback: (payload: { searchId: string; allStreams: ProviderResult[]; sourceStatuses?: ProviderSourceStatus[] }) => void
  ) => window.electronAPI!.onStreamsCollected(callback),
  registerStreamHeaders: (streamUrl: string, headers: Record<string, string>) =>
    window.electronAPI!.registerStreamHeaders(streamUrl, headers),
}

// Built-in P2P torrent streaming: discovers dubbed releases (e.g. Spanish/Latino) and resolves
// a chosen magnet to a localhost MP4 URL on demand.
export const torrentApi = {
  getStreams: (req: StreamRequest) => window.electronAPI!.torrentGetStreams(req),
  resolve: async (magnet: string, audioLang?: string) => {
    const result = await window.electronAPI!.torrentResolve(magnet, audioLang)
    return result.error === 'TORRENT_CAPACITY_BUSY'
      ? { ...result, error: i18n.t('player.torrentCapacityBusy') }
      : result
  },
  cancelResolve: () => window.electronAPI?.cancelTorrentResolve?.() ?? Promise.resolve({ ok: false }),
}
