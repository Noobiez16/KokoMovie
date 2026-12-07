const PREFS_STORAGE_KEY = 'km_dev_prefs_v1'
const WATCHLIST_STORAGE_KEY = 'km_dev_watchlist_v1'
const POSITIONS_STORAGE_KEY = 'km_dev_positions_v1'

type DevPrefs = {
  language: string
  subtitle_default: string | null
  autoplay: number
  maturity_rating: string
  source_discovery_mode: 'progressive' | 'complete'
}

type DevWatchlistRow = { content_id: string; content_type: string; added_at: string }

type DevPositionRow = {
  content_id: string
  episode_id: string
  content_type: string
  position_seconds: number
  duration_seconds: number
  completed_at: string | null
  updated_at: string
}

const DEFAULT_PREFS: DevPrefs = {
  language: 'en-US',
  subtitle_default: null,
  autoplay: 1,
  maturity_rating: 'TV-MA',
  source_discovery_mode: 'progressive',
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota or private-mode failures in dev shim.
  }
}

async function invokeDevIpc<T>(channel: string, ...args: unknown[]): Promise<T> {
  const response = await fetch('/__km_dev/ipc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel, args }),
  })
  const text = await response.text()
  let parsed: { ok?: boolean; result?: T; error?: string; code?: string } | undefined
  if (text) {
    try {
      parsed = JSON.parse(text) as typeof parsed
    } catch {
      if (!response.ok) throw new Error(text)
    }
  }
  if (!response.ok || parsed?.ok === false) {
    throw Object.assign(new Error(parsed?.error || `Dev IPC failed (${response.status})`), { code: parsed?.code })
  }
  if (parsed && 'result' in parsed) return parsed.result as T
  return parsed as unknown as T
}

async function withStorageFallback<T>(
  channel: string,
  args: unknown[],
  fallback: () => T,
): Promise<T> {
  try {
    return await invokeDevIpc<T>(channel, ...args)
  } catch {
    return fallback()
  }
}

function getStoredPrefs(): DevPrefs {
  return { ...DEFAULT_PREFS, ...readJson<Partial<DevPrefs>>(PREFS_STORAGE_KEY, {}) }
}

function setStoredPrefs(patch: {
  language?: string
  subtitleDefault?: string | null
  autoplay?: boolean
  maturityRating?: string
  sourceDiscoveryMode?: 'progressive' | 'complete'
}): DevPrefs {
  const current = getStoredPrefs()
  const next: DevPrefs = {
    language: patch.language ?? current.language,
    subtitle_default: patch.subtitleDefault !== undefined ? patch.subtitleDefault : current.subtitle_default,
    autoplay: patch.autoplay !== undefined ? (patch.autoplay ? 1 : 0) : current.autoplay,
    maturity_rating: patch.maturityRating ?? current.maturity_rating,
    source_discovery_mode: patch.sourceDiscoveryMode ?? current.source_discovery_mode,
  }
  writeJson(PREFS_STORAGE_KEY, next)
  return next
}

/**
 * Creates a dev-only ElectronAPI shim for http://localhost:5173 browser sessions,
 * forwarding IPC calls to Vite's `/__km_dev/ipc` bridge with localStorage fallback
 * for library preferences, watchlist, and playback positions.
 */
export function createDevBrowserElectronApi(): ElectronAPI & { __isBrowserDevShim: true } {
  const noopUnsub = () => () => {}

  return {
    __isBrowserDevShim: true,

    getTmdbApiKey: (accountId) => invokeDevIpc('keychain:get-tmdb-key', accountId),
    setTmdbApiKey: (accountId, key) => invokeDevIpc('keychain:set-tmdb-key', accountId, key),
    clearTmdbApiKey: (accountId) => invokeDevIpc('keychain:clear-tmdb-key', accountId),
    validateTmdbApiKey: (key) => invokeDevIpc('tmdb:validate-credential', key),
    tmdbRequest: (path, params = {}) => invokeDevIpc('tmdb:request', { path, params }),
    searchDownloadedCatalog: (query) => invokeDevIpc('tmdb:search-downloads', query),
    getTmdbCacheStats: () => invokeDevIpc('tmdb:cache:stats'),
    clearTmdbCache: () => invokeDevIpc('tmdb:cache:clear'),

    downloadContent: (opts) => invokeDevIpc('download:start', opts),
    cancelDownload: (id) => invokeDevIpc('download:cancel', id),
    pauseDownload: (id) => invokeDevIpc('download:pause', id),
    resumeDownload: (id) => invokeDevIpc('download:resume', id),
    deleteDownload: (id) => invokeDevIpc('download:delete', id),
    listDownloads: () => invokeDevIpc('download:list'),
    getOfflineManifest: (id) => invokeDevIpc('download:get-manifest', id),
    selectDirectory: () => invokeDevIpc('dialog:select-directory'),
    openDownloadFolder: (id) => invokeDevIpc('download:open-folder', id),
    getDefaultDownloadsDir: () => invokeDevIpc('download:get-default-dir'),
    onDownloadProgress: noopUnsub,

    getAppVersion: () => invokeDevIpc('app:version'),
    getPlatform: () => invokeDevIpc('app:platform'),
    setApplicationLocale: (locale) => invokeDevIpc('app:set-locale', locale),
    onHelpAction: noopUnsub,
    onUpdateAvailable: noopUnsub,
    onUpdateDownloaded: noopUnsub,
    installUpdate: () => invokeDevIpc('app:install-update'),
    getAutoUpdateEnabled: () => invokeDevIpc('app:get-auto-update'),
    getUpdateMode: () => invokeDevIpc<'manual' | 'automatic' | 'development'>('app:update-mode').catch(() => 'development' as const),
    setAutoUpdateEnabled: (enabled) => invokeDevIpc('app:set-auto-update', enabled),
    checkForUpdates: () => invokeDevIpc('app:check-for-updates'),
    setDiscordActivity: (activity) => invokeDevIpc('discord:set-activity', activity),

    apiRequest: (opts) => invokeDevIpc('api:request', opts),

    watchlistList: () =>
      withStorageFallback<DevWatchlistRow[]>('library:watchlist:list', [], () =>
        readJson<DevWatchlistRow[]>(WATCHLIST_STORAGE_KEY, []),
      ),
    likesList: () =>
      withStorageFallback<Array<{ content_id: string; content_type: string; updated_at: string }>>('library:likes:list', [], () => []),
    likeSet: (input) =>
      withStorageFallback<{ ok: boolean }>('library:likes:set', [input], () => ({ ok: true })),
    watchlistAdd: (contentId, contentType) =>
      withStorageFallback<{ ok: boolean }>('library:watchlist:add', [contentId, contentType], () => {
        const rows = readJson<DevWatchlistRow[]>(WATCHLIST_STORAGE_KEY, []).filter(
          (row) => row.content_id !== contentId,
        )
        rows.unshift({ content_id: contentId, content_type: contentType, added_at: new Date().toISOString() })
        writeJson(WATCHLIST_STORAGE_KEY, rows)
        return { ok: true }
      }),
    watchlistRemove: (contentId) =>
      withStorageFallback<{ ok: boolean }>('library:watchlist:remove', [contentId], () => {
        const rows = readJson<DevWatchlistRow[]>(WATCHLIST_STORAGE_KEY, []).filter(
          (row) => row.content_id !== contentId,
        )
        writeJson(WATCHLIST_STORAGE_KEY, rows)
        return { ok: true }
      }),
    watchlistHas: (contentId) =>
      withStorageFallback<{ inWatchlist: boolean }>('library:watchlist:has', [contentId], () => {
        const rows = readJson<DevWatchlistRow[]>(WATCHLIST_STORAGE_KEY, [])
        return { inWatchlist: rows.some((row) => row.content_id === contentId) }
      }),

    positionSave: (p) =>
      withStorageFallback<{ ok: boolean }>('library:position:save', [p], () => {
        const ep = p.episodeId ?? ''
        const rows = readJson<DevPositionRow[]>(POSITIONS_STORAGE_KEY, []).filter(
          (row) => !(row.content_id === p.contentId && row.episode_id === ep),
        )
        const now = new Date().toISOString()
        rows.unshift({
          content_id: p.contentId,
          episode_id: ep,
          content_type: p.contentType ?? 'movie',
          position_seconds: p.positionSeconds,
          duration_seconds: p.durationSeconds,
          completed_at: p.completed ? now : null,
          updated_at: now,
        })
        writeJson(POSITIONS_STORAGE_KEY, rows)
        return { ok: true }
      }),
    positionGet: (contentId, episodeId) =>
      withStorageFallback<DevPositionRow | null>('library:position:get', [contentId, episodeId], () => {
        const ep = episodeId ?? ''
        return (
          readJson<DevPositionRow[]>(POSITIONS_STORAGE_KEY, []).find(
            (row) => row.content_id === contentId && row.episode_id === ep,
          ) ?? null
        )
      }),
    positionList: () =>
      withStorageFallback<DevPositionRow[]>('library:position:list', [], () =>
        readJson<DevPositionRow[]>(POSITIONS_STORAGE_KEY, []),
      ),
    positionDelete: (contentId, episodeId) =>
      withStorageFallback<{ ok: boolean }>('library:position:delete', [contentId, episodeId], () => {
        const ep = episodeId ?? ''
        const rows = readJson<DevPositionRow[]>(POSITIONS_STORAGE_KEY, []).filter(
          (row) => !(row.content_id === contentId && row.episode_id === ep),
        )
        writeJson(POSITIONS_STORAGE_KEY, rows)
        return { ok: true }
      }),
    positionDeleteContent: (contentId) =>
      withStorageFallback<{ ok: boolean }>('library:position:delete-content', [contentId], () => {
        const rows = readJson<DevPositionRow[]>(POSITIONS_STORAGE_KEY, []).filter(
          (row) => row.content_id !== contentId,
        )
        writeJson(POSITIONS_STORAGE_KEY, rows)
        return { ok: true }
      }),

    prefsGet: () => withStorageFallback<DevPrefs>('library:prefs:get', [], getStoredPrefs),
    prefsSet: (p) => withStorageFallback<DevPrefs>('library:prefs:set', [p], () => setStoredPrefs(p)),

    exportLibraryFile: (input) => invokeDevIpc('library:export-file', input),
    selectLibraryImport: () => invokeDevIpc('library:import-select'),
    applyLibraryImport: (input) => invokeDevIpc('library:import-apply', input),
    previewDiagnostics: () => invokeDevIpc('diagnostics:preview'),
    saveDiagnostics: (input) => invokeDevIpc('diagnostics:save', input),

    listProviders: () => invokeDevIpc('providers:list'),
    toggleProvider: (id, enabled) => invokeDevIpc('providers:toggle', id, enabled),
    getStream: (providerId, req) => invokeDevIpc('providers:getStream', providerId, req),
    getFirstStream: (req, searchId) => invokeDevIpc('providers:getFirstStream', req, searchId),
    cancelStreamSearch: (searchId) => invokeDevIpc('providers:cancelSearch', searchId),
    onStreamsCollected: noopUnsub,
    registerStreamHeaders: (streamUrl, headers) =>
      invokeDevIpc('providers:registerStreamHeaders', streamUrl, headers),
    getProxyPort: () => invokeDevIpc('providers:getProxyPort'),
    cancelProviderRequest: () => invokeDevIpc('providers:cancel-request'),
    getProxyInfo: () => invokeDevIpc('providers:getProxyInfo'),

    torrentGetStreams: (req) => invokeDevIpc('torrent:get-streams', req),
    torrentResolve: (magnet, audioLang) => invokeDevIpc('torrent:resolve', magnet, audioLang),
    cancelTorrentResolve: () => invokeDevIpc('torrent:cancel-resolve'),
  }
}
