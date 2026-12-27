import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

function trustedEvent(senderId = 7, url = 'http://localhost:5173/') {
  const mainFrame = { url }
  const sender = Object.assign(new EventEmitter(), {
    id: senderId,
    getURL: () => url,
    mainFrame,
    send: vi.fn(),
  })
  return {
    sender,
    senderFrame: mainFrame,
  } as unknown as IpcMainInvokeEvent
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('main-process resource and memory leak guards', () => {
  it('expires and bounds diagnostic preview entries when save is skipped', async () => {
    vi.useFakeTimers()
    const handlers = new Map<string, (...args: any[]) => any>()
    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: true })

    vi.doMock('electron', () => ({
      BrowserWindow: { getAllWindows: () => [] },
      dialog: { showSaveDialog },
      ipcMain: { handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) },
      app: { getPath: () => 'diag-fixture', getVersion: () => '2.2.1', isPackaged: false },
    }))
    vi.doMock('../../main/diagnostics.js', () => ({
      buildDiagnosticReport: () => ({
        format: 'kokomovie-diagnostics',
        schemaVersion: 1,
        generatedAt: '2026-12-05T00:00:00.000Z',
        application: { version: '2.2.1', platform: 'win32', arch: 'x64', packaged: false },
        storage: { watchlistItems: 0, savedPositions: 0, downloadStates: {} },
        events: [],
        privacy: { excludes: [] },
      }),
      writeDiagnosticEvent: vi.fn(),
      reclaimOversizedLog: vi.fn(),
      rotateLogIfNeeded: vi.fn(),
    }))

    const security = await import('../../main/ipc/security')
    security.setTrustedRendererWebContentsId(7, 'http://localhost:5173/')
    const { registerDiagnosticsIpc } = await import('../../main/ipc/diagnostics')
    registerDiagnosticsIpc()

    const event = trustedEvent(7)
    const preview = handlers.get('diagnostics:preview')!
    const save = handlers.get('diagnostics:save')!

    const tokens: string[] = []
    for (let i = 0; i < 12; i++) {
      tokens.push((await preview(event)).token)
    }

    // Oldest entries beyond the cap must already be evicted (sanitized by trustedIpcHandler).
    await expect(save(event, { token: tokens[0] })).rejects.toThrow('IPC request failed')
    await expect(save(event, { token: tokens[1] })).rejects.toThrow('IPC request failed')

    // Latest entry works before TTL and clears its own expiry cleanly.
    await expect(save(event, { token: tokens[11] })).resolves.toEqual({ cancelled: true })

    // Remaining entries automatically expire after 10 minutes.
    vi.advanceTimersByTime(10 * 60 * 1000 + 1)
    await expect(save(event, { token: tokens[10] })).rejects.toThrow('IPC request failed')
    vi.doUnmock('electron')
    vi.doUnmock('../../main/diagnostics.js')
  })

  it('clears import preview timers on apply and bounds concurrent cached import payloads', async () => {
    vi.useFakeTimers()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const handlers = new Map<string, (...args: any[]) => any>()
    const validExport = JSON.stringify({
      format: 'kokomovie-library',
      schemaVersion: 1,
      exportedAt: '2026-12-05T00:00:00.000Z',
      appVersion: '2.2.1',
      library: {
        watchlist: [],
        positions: [],
        preferences: {
          language: 'en',
          subtitle_default: null,
          autoplay: 1,
          maturity_rating: 'TV-MA',
          source_discovery_mode: 'progressive',
        },
      },
    })

    vi.doMock('electron', () => ({
      app: { getPath: () => 'import-fixture', getVersion: () => '2.2.1' },
      BrowserWindow: { getAllWindows: () => [] },
      dialog: {
        showOpenDialog: vi.fn().mockResolvedValue({ canceled: false, filePaths: ['C:\\fake\\lib.kokomovie-library.json'] }),
        showSaveDialog: vi.fn(),
      },
      ipcMain: { handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) },
    }))
    vi.doMock('fs', async (original) => {
      const actual = await original<typeof import('fs')>()
      return {
        ...actual,
        mkdirSync: vi.fn(),
        statSync: () => ({ size: validExport.length }),
        readFileSync: () => validExport,
      }
    })
    const statement = {
      all: () => [],
      get: () => ({
        language: 'en',
        subtitle_default: null,
        autoplay: 1,
        maturity_rating: 'TV-MA',
        source_discovery_mode: 'progressive',
      }),
      run: () => ({ changes: 0 }),
    }
    vi.doMock('../../main/db/sqlite.js', () => ({
      getDb: () => ({
        prepare: () => statement,
        backup: vi.fn().mockResolvedValue(undefined),
        transaction: (fn: () => any) => fn,
      }),
    }))

    const security = await import('../../main/ipc/security')
    security.setTrustedRendererWebContentsId(9, 'http://localhost:5173/')
    const { registerLibraryPortabilityIpc } = await import('../../main/ipc/library-portability')
    registerLibraryPortabilityIpc()

    const event = trustedEvent(9)
    const selectImport = handlers.get('library:import-select')!
    const applyImport = handlers.get('library:import-apply')!

    const tokens: string[] = []
    clearTimeoutSpy.mockClear()
    for (let i = 0; i < 4; i++) {
      tokens.push((await selectImport(event)).token)
    }

    // Evicting the 1st cached preview beyond the cap of 3 clears its TTL timer.
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1)
    await expect(applyImport(event, { token: tokens[0], mode: 'merge' })).rejects.toThrow('IPC request failed')

    // Applying the latest preview clears its TTL timer too.
    clearTimeoutSpy.mockClear()
    await expect(applyImport(event, { token: tokens[3], mode: 'merge' })).resolves.toMatchObject({ ok: true, mode: 'merge' })
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1)
    vi.doUnmock('electron')
    vi.doUnmock('fs')
    vi.doUnmock('../../main/db/sqlite.js')
  })

  it('removes abort listeners on extraction retry delay completion', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    class MockBrowserWindow extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), {
        setAudioMuted: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        setUserAgent: vi.fn(),
        sendInputEvent: vi.fn(),
      })
      isDestroyed() { return true }
      destroy() {}
      loadURL = vi.fn().mockRejectedValue(new Error('load aborted'))
    }

    vi.doMock('electron', () => ({
      app: { getPath: () => 'extractor-fixture' },
      BrowserWindow: MockBrowserWindow,
      session: {
        fromPartition: () => ({
          setPermissionRequestHandler: vi.fn(),
          on: vi.fn(),
          setProxy: vi.fn().mockResolvedValue(undefined),
          clearStorageData: vi.fn().mockResolvedValue(undefined),
          webRequest: {
            onSendHeaders: vi.fn(),
            onHeadersReceived: vi.fn(),
            onBeforeRequest: vi.fn(),
          },
        }),
      },
    }))
    vi.doMock('../../main/stream-extractor/filtering-proxy.js', () => ({
      startFilteringProxy: () => Promise.resolve('http://127.0.0.1:9999'),
    }))
    vi.doMock('../../main/stream-extractor/slot-limiter.js', () => ({
      ExtractionSlotLimiter: class {
        acquire() { return Promise.resolve(() => {}) }
      },
    }))

    try {
      const { extractStreamWithRetry } = await import('../../main/stream-extractor/index')
      const controller = new AbortController()
      const addSpy = vi.spyOn(controller.signal, 'addEventListener')
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')

      const promise = extractStreamWithRetry('https://provider.example/embed/1', {
        maxAttempts: 2,
        timeoutMs: 100,
        signal: controller.signal,
      })

      // Flush attempt 0 failure + enter retry wait + complete 1000ms pause + finish attempt 1.
      for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => setImmediate(resolve))
        vi.advanceTimersByTime(300)
      }
      await expect(promise).resolves.toBeNull()

      const addedRetryAbort = addSpy.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)
      const removedRetryAbort = removeSpy.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)
      expect(addedRetryAbort.length).toBeGreaterThan(0)
      for (const handler of addedRetryAbort) {
        expect(removedRetryAbort).toContain(handler)
      }
    } finally {
      vi.doUnmock('electron')
      vi.doUnmock('../../main/stream-extractor/filtering-proxy.js')
      vi.doUnmock('../../main/stream-extractor/slot-limiter.js')
    }
  })

  it('detaches streamSegment client lifecycle listeners on early 502 error exits', async () => {
    vi.doMock('electron', () => ({
      ipcMain: { handle: vi.fn() },
      session: { defaultSession: { webRequest: { onBeforeSendHeaders: vi.fn() } } },
    }))
    vi.doMock('dns', async (original) => ({
      ...await original<typeof import('dns')>(),
      lookup: (_host: string, _opts: unknown, cb: (...args: any[]) => void) => cb(null, '93.184.216.34', 4),
    }))
    vi.doMock('../../main/diagnostics.js', () => ({ writeDiagnosticEvent: vi.fn() }))

    let redirectCount = 0
    vi.doMock('https', async (original) => {
      const actual = await original<typeof import('https')>()
      return {
        ...actual,
        request: (_url: string, _opts: any, onResponse: (res: EventEmitter) => void) => {
          const clientReq = Object.assign(new EventEmitter(), {
            end: () => {
              const upstreamRes = Object.assign(new EventEmitter(), {
                statusCode: 302,
                headers: { location: `https://cdn.example/hop-${++redirectCount}.ts` },
                resume: vi.fn(),
                destroy: vi.fn(),
              })
              onResponse(upstreamRes)
            },
            destroy: vi.fn(),
          })
          return clientReq
        },
      }
    })

    const { streamSegment } = await import('../../main/ipc/providers')
    const req = Object.assign(new EventEmitter(), {
      method: 'GET',
      headers: {},
      destroyed: false,
    }) as any
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead: vi.fn(),
      end: vi.fn(() => { res.writableEnded = true }),
      destroy: vi.fn(),
    }) as any

    streamSegment('https://cdn.example/start.ts', {}, req, res)

    expect(res.writeHead).toHaveBeenCalledWith(502)
    expect(res.end).toHaveBeenCalledWith('Too many redirects')
    expect(req.listenerCount('aborted')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
    vi.doUnmock('electron')
    vi.doUnmock('dns')
    vi.doUnmock('../../main/diagnostics.js')
    vi.doUnmock('https')
  })

  it('propagates client socket close to upstream tunnel sockets in filtering-proxy', async () => {
    const netActual = await vi.importActual<typeof import('node:net')>('node:net')
    let upstreamSocket!: PassThrough & { setTimeout?: ReturnType<typeof vi.fn>; destroyed: boolean }

    vi.doUnmock('../../main/stream-extractor/filtering-proxy.js')
    vi.doMock('dns', () => ({
      lookup: (_host: string, _opts: unknown, cb: Function) => cb(null, [{ address: '93.184.216.34', family: 4 }]),
      Resolver: class {
        setServers = vi.fn()
        resolve4 = (_host: string, cb: Function) => cb(null, [])
        resolve6 = (_host: string, cb: Function) => cb(null, [])
      },
    }))
    vi.doMock('node:net', () => {
      const fakeConnect = vi.fn(() => {
        const duplex = new PassThrough() as PassThrough & { setTimeout: ReturnType<typeof vi.fn> }
        duplex.setTimeout = vi.fn()
        upstreamSocket = duplex
        queueMicrotask(() => duplex.emit('connect'))
        return duplex
      })
      return { ...netActual, connect: fakeConnect }
    })

    const { startFilteringProxy } = await import('../../main/stream-extractor/filtering-proxy')
    const proxyUrl = await startFilteringProxy()
    const port = Number(new URL(proxyUrl).port)

    const client = netActual.connect(port, '127.0.0.1')
    try {
      await new Promise<void>((resolve, reject) => {
        let buf = ''
        client.once('error', reject)
        client.on('data', (chunk) => {
          buf += chunk.toString('utf8')
          if (buf.includes('200 Connection Established')) resolve()
        })
        client.once('connect', () => {
          client.write('CONNECT media.example:443 HTTP/1.1\r\nHost: media.example:443\r\n\r\n')
        })
      })

      expect(upstreamSocket.destroyed).toBe(false)
      const upstreamClosed = new Promise<void>((resolve) => upstreamSocket.once('close', resolve))
      client.destroy()
      await upstreamClosed
      expect(upstreamSocket.destroyed).toBe(true)
    } finally {
      client.destroy()
      vi.doUnmock('dns')
      vi.doUnmock('node:net')
    }
  })
})
