import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { version } from './package.json'
import { PRODUCTION_RENDERER_CSP } from './src/main/content-security-policy'
import { DESKTOP_PLAYBACK_UNAVAILABLE } from './src/shared/dev-playback'

function kmDevIpcBridgePlugin(): Plugin {
  const SERVICE = 'kokomovie-pc'
  const ACCOUNT = 'tmdb-key-local'
  let devTmdbKey: string | null = null
  const devPrefs = {
    language: 'en',
    subtitle_default: null as string | null,
    autoplay: 1,
    maturity_rating: 'TV-MA',
    source_discovery_mode: 'progressive' as 'progressive' | 'complete',
  }
  const devWatchlist: Array<{ content_id: string; content_type: string; added_at: string }> = []
  const devPositions: Array<{
    content_id: string
    episode_id: string
    content_type: string
    position_seconds: number
    duration_seconds: number
    completed_at: string | null
    updated_at: string
  }> = []

  const loadKeytar = async () => {
    try {
      const mod = await import('node:module')
      const req = mod.createRequire(import.meta.url)
      const loaded = req('keytar')
      return (loaded?.default ?? loaded) as {
        getPassword(service: string, account: string): Promise<string | null>
        setPassword(service: string, account: string, password: string): Promise<void>
        deletePassword(service: string, account: string): Promise<boolean>
      }
    } catch {
      return null
    }
  }

  const readTmdbKey = async (): Promise<string | null> => {
    const kt = await loadKeytar()
    if (kt) {
      try {
        const stored = await kt.getPassword(SERVICE, ACCOUNT)
        if (stored) {
          devTmdbKey = stored
          return stored
        }
      } catch { /* fall back to in-memory dev key */ }
    }
    return devTmdbKey
  }

  const writeTmdbKey = async (key: string | null): Promise<void> => {
    devTmdbKey = key
    const kt = await loadKeytar()
    if (!kt) return
    try {
      if (!key) await kt.deletePassword(SERVICE, ACCOUNT)
      else await kt.setPassword(SERVICE, ACCOUNT, key)
    } catch { /* ignore keytar errors in standalone browser dev mode */ }
  }

  const fetchTmdbJson = async (path: string, params: Record<string, string>, credential: string): Promise<string> => {
    if (!path.startsWith('/')) throw new Error('Invalid TMDB path')
    const url = new URL(`https://api.themoviedb.org/3${path}`)
    if (url.origin !== 'https://api.themoviedb.org' || !url.pathname.startsWith('/3/')) {
      throw new Error('Invalid TMDB destination')
    }
    const isV4 = credential.startsWith('eyJ') || credential.length > 40
    if (!isV4) url.searchParams.set('api_key', credential)
    for (const [k, v] of Object.entries(params)) {
      if (typeof v === 'string') url.searchParams.set(k, v)
    }
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: isV4 ? { Authorization: `Bearer ${credential}` } : {},
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`TMDB request failed with status ${response.status}`)
    return await response.text()
  }

  const handleFallbackIpc = async (channel: string, args: unknown[]): Promise<unknown> => {
    switch (channel) {
      case 'keychain:get-tmdb-key':
        return await readTmdbKey()
      case 'keychain:set-tmdb-key': {
        const credential = args[1]
        await writeTmdbKey(credential === null || credential === '' ? null : String(credential))
        return undefined
      }
      case 'keychain:clear-tmdb-key':
        await writeTmdbKey(null)
        return undefined
      case 'tmdb:validate-credential': {
        const key = String(args[0] ?? '').trim()
        if (!key) return false
        try {
          await fetchTmdbJson('/configuration', {}, key)
          await writeTmdbKey(key)
          return true
        } catch {
          return false
        }
      }
      case 'tmdb:request': {
        const key = await readTmdbKey()
        if (!key) throw new Error('TMDB_KEY_MISSING')
        const input = (args[0] ?? {}) as { path?: string; params?: Record<string, string> }
        const body = await fetchTmdbJson(String(input.path ?? ''), input.params ?? {}, key)
        return { body, source: 'network' as const, stale: false, fetchedAt: new Date().toISOString() }
      }
      case 'library:prefs:get':
        return { ...devPrefs }
      case 'library:prefs:set': {
        const patch = (args[0] ?? {}) as {
          language?: string
          subtitleDefault?: string | null
          autoplay?: boolean
          maturityRating?: string
          sourceDiscoveryMode?: 'progressive' | 'complete'
        }
        if (patch.language !== undefined) devPrefs.language = patch.language
        if (patch.subtitleDefault !== undefined) devPrefs.subtitle_default = patch.subtitleDefault
        if (patch.autoplay !== undefined) devPrefs.autoplay = patch.autoplay ? 1 : 0
        if (patch.maturityRating !== undefined) devPrefs.maturity_rating = patch.maturityRating
        if (patch.sourceDiscoveryMode !== undefined) {
          devPrefs.source_discovery_mode = patch.sourceDiscoveryMode === 'complete' ? 'complete' : 'progressive'
        }
        return { ...devPrefs }
      }
      case 'library:watchlist:list':
        return [...devWatchlist]
      case 'library:watchlist:add': {
        const contentId = String(args[0] ?? '')
        const contentType = String(args[1] ?? 'movie')
        const existing = devWatchlist.findIndex((item) => item.content_id === contentId)
        const entry = { content_id: contentId, content_type: contentType || 'movie', added_at: new Date().toISOString() }
        if (existing >= 0) devWatchlist.splice(existing, 1, entry)
        else devWatchlist.unshift(entry)
        return { ok: true }
      }
      case 'library:watchlist:remove': {
        const contentId = String(args[0] ?? '')
        const idx = devWatchlist.findIndex((item) => item.content_id === contentId)
        if (idx >= 0) devWatchlist.splice(idx, 1)
        return { ok: true }
      }
      case 'library:watchlist:has': {
        const contentId = String(args[0] ?? '')
        return { inWatchlist: devWatchlist.some((item) => item.content_id === contentId) }
      }
      case 'library:position:save': {
        const p = (args[0] ?? {}) as {
          contentId: string
          episodeId?: string | null
          contentType?: string
          positionSeconds: number
          durationSeconds: number
          completed?: boolean
        }
        const episodeId = p.episodeId ?? ''
        const idx = devPositions.findIndex((item) => item.content_id === p.contentId && item.episode_id === episodeId)
        const row = {
          content_id: p.contentId,
          episode_id: episodeId,
          content_type: p.contentType ?? 'movie',
          position_seconds: Math.floor(p.positionSeconds),
          duration_seconds: Math.floor(p.durationSeconds),
          completed_at: p.completed ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        }
        if (idx >= 0) devPositions.splice(idx, 1, row)
        else devPositions.unshift(row)
        return { ok: true }
      }
      case 'library:position:get': {
        const contentId = String(args[0] ?? '')
        const episodeId = String(args[1] ?? '')
        return devPositions.find((item) => item.content_id === contentId && item.episode_id === episodeId) ?? null
      }
      case 'library:position:list':
        return [...devPositions].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      case 'library:position:delete': {
        const contentId = String(args[0] ?? '')
        const episodeId = String(args[1] ?? '')
        const idx = devPositions.findIndex((item) => item.content_id === contentId && item.episode_id === episodeId)
        if (idx >= 0) devPositions.splice(idx, 1)
        return { ok: true }
      }
      case 'library:position:delete-content': {
        const contentId = String(args[0] ?? '')
        for (let i = devPositions.length - 1; i >= 0; i--) {
          if (devPositions[i]!.content_id === contentId && devPositions[i]!.completed_at === null) {
            devPositions.splice(i, 1)
          }
        }
        return { ok: true }
      }
      case 'tmdb:search-downloads':
      case 'providers:list':
      case 'download:list':
        return []
      case 'tmdb:cache:stats':
        return { entries: 0, bytes: 0 }
      case 'tmdb:cache:clear':
        return { removed: 0 }
      case 'download:get-default-dir': {
        const [{ homedir }, { join }] = await Promise.all([import('node:os'), import('node:path')])
        return join(homedir(), 'Downloads', 'KokoMovie')
      }
      case 'app:version':
        return version
      case 'app:platform':
        return process.platform
      case 'app:set-locale':
        return { locale: args[0] ?? 'en-US' }
      case 'app:get-auto-update':
        return false
      case 'discord:set-activity':
        return { ok: false, reason: 'browser-dev' }
      default:
        return null
    }
  }

  return {
    name: 'km-dev-ipc-bridge',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__km_dev/ipc', (req, res, next) => {
        if (req.method !== 'POST') {
          next()
          return
        }
        void (async () => {
          try {
            const chunks: Buffer[] = []
            let total = 0
            for await (const chunk of req) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              total += buf.length
              if (total > 1024 * 1024) {
                res.writeHead(413, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ error: 'Payload too large' }))
                return
              }
              chunks.push(buf)
            }
            const rawBody = Buffer.concat(chunks).toString('utf8')

            try {
              const upstream = await fetch('http://127.0.0.1:5174/__km_dev_ipc', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: rawBody,
                signal: AbortSignal.timeout(70_000),
              })
              if (upstream.status !== 503) {
                const upstreamText = await upstream.text()
                res.writeHead(upstream.status, { 'Content-Type': 'application/json' })
                res.end(upstreamText)
                return
              }
            } catch {
              // Electron main dev IPC bridge is unavailable; serve standalone dev fallback.
            }

            const parsed = JSON.parse(rawBody) as { channel?: unknown; args?: unknown[] }
            const channel = typeof parsed.channel === 'string' ? parsed.channel : ''
            if (channel === 'providers:getFirstStream') {
              res.writeHead(503, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: false, code: DESKTOP_PLAYBACK_UNAVAILABLE, error: 'Desktop playback connection unavailable' }))
              return
            }
            const args = Array.isArray(parsed.args) ? parsed.args : []
            const result = await handleFallbackIpc(channel, args)
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: true, result }))
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), kmDevIpcBridgePlugin(), {
    name: 'production-renderer-csp',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: PRODUCTION_RENDERER_CSP }, injectTo: 'head-prepend' }]
    },
  }],
  root: 'src/renderer',
  base: './',
  optimizeDeps: {
    include: ['hls.js'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'src/renderer/index.html'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
})
