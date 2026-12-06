import { app, BrowserWindow, ipcMain, session, shell, protocol, nativeImage } from 'electron'
import * as http from 'http'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { setupCertPinning } from './cert-pinning'
import { setupUpdater } from './updater'
import { purgeAccountEraKeychainEntries, purgeLegacyCredentialFile, registerAuthIpc } from './ipc/auth'
import { registerDownloadIpc, decryptLocalSegment, purgeExpiredDownloads, decryptLocalDirectVideoRange, readOfflineArtwork, readOfflineSubtitle, shutdownDownloadJobs } from './ipc/download'
import { registerAppIpc } from './ipc/app'
import { registerApiProxy } from './ipc/api-proxy'
import { registerLibraryIpc } from './ipc/library'
import { registerLibraryPortabilityIpc } from './ipc/library-portability'
import { registerDiagnosticsIpc } from './ipc/diagnostics'
import { registerTmdbRepositoryIpc } from './ipc/tmdb-repository'
import { registerProvidersIpc, initStreamHeaderInjector, isStreamHost, startStreamProxy } from './ipc/providers'
import { registerArtworkProtocol } from './catalog-artwork'
import { registerTorrentIpc, shutdownTorrentService } from './ipc/torrent'
import { destroyDiscordPresence, registerDiscordPresence } from './discord-presence'
import { installApplicationMenu } from './app-menu'
import { isTrustedRendererUrl, setTrustedRendererWebContentsId } from './ipc/security'
import { isAuthorizedLocalMediaRequest, isPermittedLocalMediaMethod } from './providers/local-media-capability'
import { rendererContentSecurityPolicy } from './content-security-policy'

// Guard against EPIPE crashes — Electron sometimes writes to stdout/stderr after
// the pipe has been closed (e.g. when the parent process exits or during rapid
// reload cycles in dev). Without this, the entire app crashes with
// "Uncaught Exception: Error: write EPIPE".
process.stdout?.on?.('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') return
  throw err
})
process.stderr?.on?.('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') return
  throw err
})

// Register offline:// before app is ready — required for privileged schemes
protocol.registerSchemesAsPrivileged([
  { scheme: 'catalog-cache', privileges: { secure: true, standard: true, supportFetchAPI: true } },
  { scheme: 'offline', privileges: { secure: true, standard: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

app.name = 'KokoMovie'
if (process.platform === 'win32') {
  app.setAppUserModelId('com.kokomovie.app')
}

const isBehavioralTest = process.env['KOKOMOVIE_E2E'] === '1'
const isDev = !isBehavioralTest && (!app.isPackaged || process.env['NODE_ENV'] === 'development')
const devProto = 'http'
const devHost = 'localhost:5173'
const RENDERER_URL = `${devProto}://${devHost}`
const DIST = join(__dirname, '../dist')
const RENDERER_ENTRY_URL = isDev ? RENDERER_URL : pathToFileURL(join(DIST, 'index.html')).toString()

let mainWindow: BrowserWindow | null = null
let devIpcServer: http.Server | null = null

function createWindow() {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icons', process.platform === 'win32' ? 'icon.ico' : process.platform === 'darwin' ? 'icon.icns' : '512x512.png')
    : join(__dirname, '..', 'build', 'icons', process.platform === 'win32' ? 'icon.ico' : process.platform === 'darwin' ? 'icon.icns' : '512x512.png')

  mainWindow = new BrowserWindow({
    title: 'KokoMovie',
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0a0a0a',
    icon: nativeImage.createFromPath(iconPath),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      // E1-S7: Security hardening — non-negotiable per architecture
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: join(__dirname, 'preload.js'),
      spellcheck: false,
      // Disable unnecessary features
      webgl: true,
      plugins: false,
      webviewTag: false,
      experimentalFeatures: false,
    },
  })
  setTrustedRendererWebContentsId(mainWindow.webContents.id, RENDERER_ENTRY_URL)

  // Show when ready to avoid white flash — with fallbacks for Windows/Linux
  // packaged builds where ready-to-show can fail to fire if the renderer
  // page doesn't load (e.g. missing dist/index.html, renderer crash).
  const showWindow = () => {
    if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.show()
      if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' })
    }
  }

  mainWindow.once('ready-to-show', showWindow)

  // Force-show after 8 s if ready-to-show never fires
  const showFallback = setTimeout(showWindow, 8000)
  mainWindow.once('ready-to-show', () => clearTimeout(showFallback))

  // Show immediately on renderer load failure so the user isn't left with
  // an invisible process in the task manager
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    console.error(`[window] Renderer failed to load: ${code} ${desc}`)
    if (isDev) {
      if (isMainFrame !== false && code !== -3) {
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL(RENDERER_URL)
        }, 600)
      }
      return
    }
    clearTimeout(showFallback)
    showWindow()
  })

  // E1-S5: Certificate pinning
  setupCertPinning(mainWindow)

  // Block navigation to external URLs — open in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  // Block navigation away from app origin
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault()
  })

  if (isDev) {
    mainWindow.loadURL(RENDERER_URL)
  } else {
    mainWindow.loadFile(join(DIST, 'index.html'))
  }

  mainWindow.on('closed', () => {
    setTrustedRendererWebContentsId(null)
    mainWindow = null
  })
}

// ─── Content Security Policy ──────────────────────────────────────────────────

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders: Record<string, string[]> = {
      ...details.responseHeaders as Record<string, string[]>,
    }
    // Never replace the security policy of a third-party frame or provider page.
    if (details.resourceType === 'mainFrame' && isTrustedRendererUrl(details.url)) {
      responseHeaders['Content-Security-Policy'] = [rendererContentSecurityPolicy(isDev)]
    }

    // Inject CORS headers for direct stream CDN fetches (fallback path).
    // Skip localhost — the local HLS proxy already sets these headers, and adding a second
    // copy here causes Chromium to reject the response with "*, *, but only one is allowed".
    try {
      const u = new URL(details.url)
      const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
      if (!isLocal && isStreamHost(details.url)) {
        for (const k of Object.keys(responseHeaders)) {
          const lk = k.toLowerCase()
          if (lk === 'access-control-allow-origin' || lk === 'access-control-allow-headers' || lk === 'access-control-allow-methods') {
            delete responseHeaders[k]
          }
        }
        responseHeaders['Access-Control-Allow-Origin'] = ['*']
        responseHeaders['Access-Control-Allow-Headers'] = ['*']
        responseHeaders['Access-Control-Allow-Methods'] = ['GET, HEAD, OPTIONS']
      }
    } catch { /* not a parseable URL — leave headers alone */ }

    callback({ responseHeaders })
  })

  // Serve encrypted offline segments via offline://downloadId/seg_N.enc
  protocol.handle('offline', (request) => {
    if (!isPermittedLocalMediaMethod(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, OPTIONS' } })
    }
    if (!isAuthorizedLocalMediaRequest({ url: request.url, headers: Object.fromEntries(request.headers.entries()) })) {
      return new Response(null, { status: 403, headers: { 'Access-Control-Allow-Origin': '*' } })
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        },
      })
    }

    const url = new URL(request.url)
    const downloadId = url.hostname
    const filename = url.pathname.slice(1) // strip leading /

    // Validate downloadId format (UUIDv4) to prevent path traversal
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuidRegex.test(downloadId)) {
      return new Response(null, {
        status: 400,
        headers: { 'Access-Control-Allow-Origin': '*' }
      })
    }

    if (filename.startsWith('subtitle/')) {
      const subtitle = readOfflineSubtitle(downloadId, filename.slice('subtitle/'.length))
      return subtitle !== null
        ? new Response(request.method === 'HEAD' ? null : subtitle, { status: 200, headers: { 'Content-Type': 'text/vtt; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400' } })
        : new Response(null, { status: 404 })
    }

    if (filename === 'artwork.jpg') {
      const artwork = readOfflineArtwork(downloadId)
      return artwork
        ? new Response(request.method === 'HEAD' ? null : new Uint8Array(artwork), { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } })
        : new Response(null, { status: 404 })
    }

    if (filename.startsWith('video.')) {
      const videoRegex = /^video\.[a-z0-9]+$/i
      if (!videoRegex.test(filename)) {
        return new Response(null, {
          status: 400,
          headers: { 'Access-Control-Allow-Origin': '*' }
        })
      }
      const rangeHeader = request.headers.get('range') || request.headers.get('Range')
      const result = decryptLocalDirectVideoRange(downloadId, rangeHeader)
      const body = (request.method === 'HEAD' || !result.data) ? null : new Uint8Array(result.data)
      return new Response(body, {
        status: result.status,
        headers: result.headers,
      })
    }

    const segmentRegex = /^seg_\d+\.enc$/
    if (!segmentRegex.test(filename)) {
      return new Response(null, {
        status: 400,
        headers: { 'Access-Control-Allow-Origin': '*' }
      })
    }

    const decrypted = decryptLocalSegment(downloadId, filename)
    if (!decrypted) {
      return new Response(null, {
        status: 404,
        headers: {
          'Access-Control-Allow-Origin': '*',
        },
      })
    }
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(decrypted), {
      status: 200,
      headers: {
        'Content-Type': 'video/mp2t',
        'Content-Length': String(decrypted.length),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      },
    })
  })

  registerArtworkProtocol()

  // Start the local stream proxy BEFORE creating the window
  // This proxies HLS requests through Node.js to bypass CORS enforcement
  await startStreamProxy()

  if (isDev) {
    const devHandlers = new Map<string, (...args: any[]) => any>()
    const origHandle = ipcMain.handle.bind(ipcMain)
    ipcMain.handle = ((channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any) => {
      devHandlers.set(channel, listener)
      return origHandle(channel, listener)
    }) as typeof ipcMain.handle

    devIpcServer = http.createServer((req, res) => {
      const remote = req.socket.remoteAddress
      const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
      if (!isLoopback) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Forbidden' }))
        return
      }
      if (req.method !== 'POST' || req.url !== '/__km_dev_ipc') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not found' }))
        return
      }
      const chunks: Buffer[] = []
      let totalBytes = 0
      let oversized = false
      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length
        if (totalBytes > 1024 * 1024) {
          oversized = true
          res.writeHead(413, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Payload too large' }))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (oversized) return
        void (async () => {
          try {
            if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents.mainFrame?.url?.startsWith(RENDERER_URL)) {
              res.writeHead(503, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: 'Main window unavailable' }))
              return
            }
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { channel?: unknown; args?: unknown[] }
            const channel = typeof parsed.channel === 'string' ? parsed.channel : ''
            const args = Array.isArray(parsed.args) ? parsed.args : []
            const handler = devHandlers.get(channel)
            if (!handler) {
              res.writeHead(404, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: `Unknown IPC channel: ${channel}` }))
              return
            }
            const syntheticEvent = {
              sender: mainWindow.webContents,
              senderFrame: mainWindow.webContents.mainFrame,
            } as unknown as Electron.IpcMainInvokeEvent
            const result = await handler(syntheticEvent, ...args)
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: true, result }))
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
          }
        })()
      })
    })
    devIpcServer.on('error', (err) => {
      console.warn(`[dev-ipc] Bridge server error: ${err.message}`)
    })
    devIpcServer.listen(5174, '127.0.0.1')
  }

  purgeExpiredDownloads()
  createWindow()
  installApplicationMenu()
  setupUpdater()
  registerAuthIpc()
  void purgeLegacyCredentialFile()
  void purgeAccountEraKeychainEntries()
  registerDownloadIpc()
  registerAppIpc()
  registerApiProxy()
  registerTmdbRepositoryIpc()
  registerLibraryIpc()
  registerDiagnosticsIpc()
  registerLibraryPortabilityIpc()
  initStreamHeaderInjector()
  registerProvidersIpc()
  registerTorrentIpc()
  registerDiscordPresence()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

let shutdownStarted = false
let shutdownComplete = false
app.on('before-quit', (event) => {
  destroyDiscordPresence()
  if (shutdownComplete) return
  event.preventDefault()
  if (shutdownStarted) return
  shutdownStarted = true
  void (async () => {
    try { await shutdownDownloadJobs() } catch { console.error('[shutdown] Download teardown failed') }
    try { await shutdownTorrentService() } catch { console.error('[shutdown] Torrent teardown failed') }
    shutdownComplete = true
    app.quit()
  })()
})

app.on('will-quit', () => {
  try { devIpcServer?.close() } catch { /* ignore */ }
  devIpcServer = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Prevent second instance
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, _argv, _cwd) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}
