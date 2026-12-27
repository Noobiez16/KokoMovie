import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { gzipSync } from 'node:zlib'
import type { IpcMainInvokeEvent } from 'electron'
import type { ProviderResult } from '../../main/providers/interface'
import type { ProviderSourceStatus } from '../../main/providers/source-discovery'
import { FIXTURE_HEADER_VALUE } from './security-test-fixtures'

const boundary = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  preferences: {} as Record<string, { enabled: boolean }>,
  mode: 'progressive',
  extract: vi.fn(),
  request: vi.fn(),
  lookup: vi.fn(),
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: (...args: any[]) => any) => boundary.handlers.set(name, handler) },
  session: {},
  app: { getPath: () => 'source-discovery-fixture' },
}))
vi.mock('fs', async (original) => {
  const actual = await original<typeof import('fs')>()
  return { ...actual, existsSync: (path: unknown) => String(path).endsWith('provider-prefs.json') || actual.existsSync(path as string),
    readFileSync: (path: unknown, ...args: any[]) => String(path).endsWith('provider-prefs.json')
      ? JSON.stringify(boundary.preferences) : (actual.readFileSync as any)(path, ...args) }
})
vi.mock('dns', async (original) => ({ ...await original<typeof import('dns')>(),
  lookup: boundary.lookup,
}))
vi.mock('https', async (original) => ({ ...await original<typeof import('https')>(), request: boundary.request }))
vi.mock('../../main/db/sqlite', () => ({ getDb: () => ({ prepare: () => ({ get: () => ({ source_discovery_mode: boundary.mode }) }) }) }))
vi.mock('../../main/diagnostics', () => ({ writeDiagnosticEvent: vi.fn() }))
vi.mock('../../main/stream-extractor/index', () => ({ extractStreamWithRetry: boundary.extract }))

import { getBundledProviders } from '../../main/providers/registry'
import {
  filterAndSortHlsMasterVariants,
  getStandardHeight,
  normalizeAudioLang,
  parseAudioLangs,
  registerProvidersIpc,
} from '../../main/ipc/providers'
import { setTrustedRendererWebContentsId } from '../../main/ipc/security'

type SearchResult = ProviderResult & { allStreams?: ProviderResult[]; sourceStatuses?: ProviderSourceStatus[] }
interface Fixture { url?: string; variantBody?: string; disposition?: string; delay?: number; resolution?: number; release?: string; body?: string; status?: number; hang?: boolean; direct?: boolean; probeDelay?: number; neverEnd?: boolean; redirect?: string; headers?: Record<string, string>; gzip?: boolean; responseFailure?: 'error' | 'aborted' }
const fixtures = new Map<string, Fixture>()
const request = { type: 'movie', tmdbId: 123 } as const
const frame = { url: 'http://localhost:5173/' }
const sender = { id: 19, mainFrame: frame, send: vi.fn(), once: vi.fn(), removeListener: vi.fn() }
const event = { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent

function sources(entries: Array<[string, Fixture]>) {
  for (const provider of getBundledProviders()) boundary.preferences[provider.id] = { enabled: entries.some(([id]) => id === provider.id) }
  for (const [id, fixture] of entries) {
    const provider = getBundledProviders().find((item) => item.id === id)!
    fixtures.set(new URL(provider.getEmbedUrl(request)!).hostname, fixture)
    fixtures.set(id, fixture)
  }
}

function search(searchId = 'lookup') {
  const state = { settled: false, value: undefined as SearchResult | null | undefined }
  const promise = (boundary.handlers.get('providers:getFirstStream')!(event, request, searchId) as Promise<SearchResult | null>)
    .then((value) => { state.settled = true; state.value = value; return value })
  return { state, promise }
}

beforeEach(() => {
  vi.useFakeTimers()
  fixtures.clear()
  boundary.preferences = {}
  boundary.mode = 'progressive'
  boundary.extract.mockReset()
  boundary.request.mockReset()
  boundary.lookup.mockReset().mockImplementation((_host: string, _options: unknown, callback: (...args: unknown[]) => void) => callback(null, '8.8.8.8', 4))
  sender.send.mockClear()
  setTrustedRendererWebContentsId(sender.id, frame.url)
  registerProvidersIpc()
  boundary.extract.mockImplementation((embedUrl: string, options: { signal: AbortSignal }) => {
    const fixture = fixtures.get(new URL(embedUrl).hostname)!
    const provider = getBundledProviders().find((item) => new URL(item.getEmbedUrl(request)!).hostname === new URL(embedUrl).hostname)!
    return new Promise((resolve) => {
      if (fixture.hang) { options.signal.addEventListener('abort', () => resolve(null), { once: true }); return }
      setTimeout(() => resolve({ url: fixture.url ?? `https://cdn.example.test/${provider.id}/${fixture.release ?? 'unknown'}/video.${fixture.direct ? 'mp4' : 'm3u8'}`, headers: fixture.headers ?? {} }), fixture.delay ?? 0)
    })
  })
  boundary.request.mockImplementation((url: string, _options: unknown, callback: (response: EventEmitter) => void) => {
    const fixture = fixtures.get(new URL(url).pathname.split('/')[1]!)!
    const body = (!new URL(url).pathname.endsWith('/video.m3u8') ? fixture.variantBody : undefined) ?? fixture.body ?? `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=${(fixture.resolution ?? 720) * 16 / 9}x${fixture.resolution ?? 720}\nvariant.m3u8`
    const redirected = fixture.redirect && new URL(url).pathname.endsWith('video.m3u8')
    const response = Object.assign(new EventEmitter(), { statusCode: redirected ? 302 : fixture.status ?? 200, headers: { 'content-type': fixture.direct ? 'video/mp4' : 'application/vnd.apple.mpegurl', ...(redirected ? { location: fixture.redirect } : {}), ...(fixture.gzip ? { 'content-encoding': 'gzip' } : {}), ...(fixture.disposition ? { 'content-disposition': fixture.disposition } : {}) }, destroy: vi.fn(function (this: EventEmitter) { this.emit('aborted'); this.emit('error', new Error('fixture response destroyed')) }) })
    const outgoing = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: () => {
      callback(response)
      const sendBody = () => {
        if (fixture.responseFailure) { response.emit(fixture.responseFailure, new Error('fixture upstream failure')); return }
        const bytes = Buffer.from(fixture.direct ? 'ftyp fixture video bytes' : body)
        response.emit('data', fixture.gzip ? gzipSync(bytes) : bytes)
        if (fixture.neverEnd) for (const delay of [1000, 5000, 10000]) setTimeout(() => response.emit('data', Buffer.from('# still streaming\n')), delay)
        if (!fixture.neverEnd) response.emit('end')
      }
      if (fixture.probeDelay) setTimeout(sendBody, fixture.probeDelay)
      else sendBody()
    } })
    return outgoing
  })
})

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); setTrustedRendererWebContentsId(null) })

describe('registered source discovery IPC', () => {
  it('probes the highest compatible 4K variant instead of validating only the first 720p entry', async () => {
    sources([['vidbinge', { body: '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=2000000,CODECS="avc1.64001f"\n720.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160,BANDWIDTH=12000000,CODECS="avc1.640033"\n4k.m3u8', variantBody: '#EXTM3U\n#EXTINF:200,\nsegment.ts\n#EXT-X-ENDLIST' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.resolution).toBe(2160)
    expect(boundary.request.mock.calls[1]?.[0]).toBe('https://cdn.example.test/vidbinge/unknown/4k.m3u8')
  })

  it('does not advertise an explicitly unsupported HEVC 4K rendition as the best playable tier', async () => {
    sources([['vidbinge', { body: '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160,CODECS="hvc1.1.6.L153.B0"\n4k.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS="avc1.640028"\n1080.m3u8', variantBody: '#EXTM3U\n#EXTINF:200,\nsegment.ts\n#EXT-X-ENDLIST' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.resolution).toBe(1080)
    expect(boundary.request.mock.calls[1]?.[0]).toContain('/1080.m3u8')
  })

  it.each([{ status: 403 }, { body: 'upstream temporarily unavailable' }, { variantBody: '<HTML>Forbidden</HTML>' }])('rejects invalid manual-provider streams instead of opening an endless loader: %j', async fixture => {
    sources([['vidbinge', fixture]])
    const pending = boundary.handlers.get('providers:getStream')!(event, 'vidbinge', request) as Promise<ProviderResult>
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending).streams).toEqual([])
  })

  it('applies the direct-provider deadline even when DNS never calls back', async () => {
    sources([['vidbinge', {}]])
    boundary.lookup.mockImplementation(() => {})
    const pending = boundary.handlers.get('providers:getStream')!(event, 'vidbinge', request) as Promise<ProviderResult>
    await vi.advanceTimersByTimeAsync(20001)
    expect((await pending).streams).toEqual([])
    expect(boundary.extract).not.toHaveBeenCalled()
  })

  it('cancels the actual main-process provider request before late DNS completion', async () => {
    sources([['vidbinge', {}]])
    boundary.lookup.mockImplementation(() => {})
    const pending = boundary.handlers.get('providers:getStream')!(event, 'vidbinge', request) as Promise<ProviderResult>
    expect(boundary.handlers.get('providers:cancel-request')!(event)).toEqual({ ok: true })
    expect((await pending).streams).toEqual([])
    expect(boundary.extract).not.toHaveBeenCalled()
  })

  it('keeps CAM evidence from a child playlist even when the master claims WEB-DL 1080p', async () => {
    sources([['vidbinge', { resolution: 1080, release: 'web-dl', variantBody: '#EXTM3U\n#EXTINF:200,\nMovie.HDCAMRip.1080p.ts\n#EXT-X-ENDLIST' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo).toMatchObject({ releaseType: 'cam', displayLabel: 'CAM', resolution: 1080 })
  })

  it('keeps a server filename warning for a direct video', async () => {
    sources([['vidbinge', { direct: true, disposition: 'inline; filename="Movie.HDCAMRip.mp4"' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.releaseType).toBe('cam')
  })

  it('validates a shared stream once per search without reusing results in a fresh lookup', async () => {
    const url = 'https://cdn.example.test/shared/web-dl/video.m3u8'
    sources([['vidbinge', { url }], ['vidsrc', { url }]])
    fixtures.set('shared', { resolution: 2160, probeDelay: 200 })
    const first = search('first-shared')
    await vi.advanceTimersByTimeAsync(500)
    expect((await first.promise)?.allStreams).toHaveLength(1)
    expect(boundary.request).toHaveBeenCalledTimes(2) // one master and one variant
    const second = search('second-shared')
    await vi.advanceTimersByTimeAsync(500)
    await second.promise
    expect(boundary.request).toHaveBeenCalledTimes(4)
  })

  it('never shares probes with different source credentials', async () => {
    const url = 'https://cdn.example.test/shared/web-dl/video.m3u8'
    sources([['vidbinge', { url, headers: { Referer: 'https://first.example/' } }], ['vidsrc', { url, headers: { Referer: 'https://second.example/' } }]])
    fixtures.set('shared', { resolution: 2160, probeDelay: 200 })
    const lookup = search()
    await vi.advanceTimersByTimeAsync(500)
    await lookup.promise
    expect(boundary.request).toHaveBeenCalledTimes(4)
  })

  it.each([1440, 2160])('waits beyond 3500ms for later %ip instead of early 720p', async (resolution) => {
    sources([['vidbinge', { delay: 100, resolution: 720, release: 'web-dl' }], ['vidsrc', { delay: 8000, resolution }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(3601)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(4400)
    expect((await lookup.promise)?.providerId).toBe('vidsrc')
    expect(lookup.state.value?.streams[0]?.qualityInfo?.resolution).toBe(resolution)
  })

  it('returns genuine 2160p immediately and keeps correlated background alternatives', async () => {
    sources([['vidbinge', { delay: 100, resolution: 2160 }], ['vidsrc', { delay: 8000, resolution: 1440 }]])
    const lookup = search('background-search')
    await vi.advanceTimersByTimeAsync(101)
    expect(lookup.state.settled).toBe(true)
    expect((await lookup.promise)?.providerId).toBe('vidbinge')
    expect(lookup.state.value?.allStreams).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(8000)
    const [, snapshot] = sender.send.mock.calls.at(-1)!
    expect(snapshot.searchId).toBe('background-search')
    expect(snapshot.allStreams.map((item: ProviderResult) => item.providerId)).toEqual(['vidbinge', 'vidsrc'])
    expect(snapshot.sourceStatuses.every((item: ProviderSourceStatus) => item.state === 'available')).toBe(true)
    expect(lookup.state.value?.allStreams).toHaveLength(1)
  })

  it('holds 2160p CAM until a validated non-CAM 720p finishes', async () => {
    sources([['vidbinge', { delay: 100, resolution: 2160, release: 'cam' }], ['vidsrc', { delay: 8000, resolution: 720, release: 'web-dl' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(3601)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(4400)
    expect((await lookup.promise)?.providerId).toBe('vidsrc')
  })

  it.each(['progressive', 'complete'])('%s mode returns only-CAM at the 40s deadline', async (mode) => {
    boundary.mode = mode
    sources([['vidbinge', { delay: 100, resolution: 2160, release: 'cam' }], ['vidsrc', { hang: true }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(39999)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.releaseType).toBe('cam')
    expect(lookup.state.value?.sourceStatuses).toContainEqual(expect.objectContaining({ providerId: 'vidsrc', state: 'timed-out' }))
  })

  it('complete scan waits even with genuine 2160p and returns when all providers finish', async () => {
    boundary.mode = 'complete'
    sources([['vidbinge', { delay: 100, resolution: 2160 }], ['vidsrc', { delay: 8000, resolution: 720 }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(3601)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(4400)
    expect((await lookup.promise)?.providerId).toBe('vidbinge')
    expect(lookup.state.value?.allStreams).toHaveLength(2)
  })

  it('returns only-CAM after completion and re-extracts WEB-DL on a fresh lookup', async () => {
    sources([['vidbinge', { resolution: 720, release: 'cam' }]])
    const first = search('cam-search')
    await vi.advanceTimersByTimeAsync(1)
    expect((await first.promise)?.streams[0]?.qualityInfo?.releaseType).toBe('cam')
    sources([['vidbinge', { resolution: 1080, release: 'web-dl' }]])
    const second = search('fresh-search')
    await vi.advanceTimersByTimeAsync(1)
    expect((await second.promise)?.streams[0]?.qualityInfo).toMatchObject({ releaseType: 'standard', resolution: 1080 })
    expect(boundary.extract).toHaveBeenCalledTimes(2)
    expect(second.state.value?.allStreams).toHaveLength(1)
  })

  it.each([
    ['media playlist', { body: '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:200,\nsegment.ts\n#EXT-X-ENDLIST' }],
    ['dimensionless master', { body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nvariant.m3u8' }],
    ['direct file', { direct: true }],
  ] as const)('keeps validated %s at unknown resolution and prefers a known 720p', async (_name, fixture) => {
    sources([['vidbinge', { ...fixture, delay: 100 }], ['vidsrc', { delay: 8000, resolution: 720 }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(3601)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(4400)
    expect((await lookup.promise)?.providerId).toBe('vidsrc')
    expect(lookup.state.value?.allStreams?.find((item) => item.providerId === 'vidbinge')?.streams[0]?.qualityInfo)
      .toMatchObject({ resolution: 0, resolutionLabel: 'Unknown', mediaValidated: true })
  })

  it('retains validated unknown-resolution media when it is the only usable source', async () => {
    sources([['vidbinge', { body: '#EXTM3U\n#EXTINF:200,\nsegment.ts\n#EXT-X-ENDLIST' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo).toMatchObject({ resolution: 0, mediaValidated: true })
  })

  it.each([{ status: 403 }, { body: '<html>not video</html>' }])('rejects failed media validation %j', async (fixture) => {
    sources([['vidbinge', fixture]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect(await lookup.promise).toBeNull()
  })

  it('returns null at the deadline when no usable media arrives', async () => {
    sources([['vidbinge', { hang: true }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(40000)
    expect(await lookup.promise).toBeNull()
    expect(sender.send.mock.calls.at(-1)?.[1].sourceStatuses[0].state).toBe('timed-out')
  })

  it('rejects an oversized manifest and destroys its upstream response', async () => {
    sources([['vidbinge', { body: '#EXTM3U\n' + 'x'.repeat(2 * 1024 * 1024) }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect(await lookup.promise).toBeNull()
    expect(boundary.request.mock.results[0]?.value.destroy).toHaveBeenCalled()
  })

  it('bounds a probe whose body never completes without waiting for socket inactivity', async () => {
    sources([['vidbinge', { neverEnd: true }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(14999)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(lookup.state.settled).toBe(true)
    expect(await lookup.promise).toBeNull()
    expect(boundary.request.mock.results[0]?.value.destroy).toHaveBeenCalled()
  })

  it.each([false, true])('aborts an in-flight probe direct=%s at the 40s deadline and ignores its late completion', async (direct) => {
    sources([['vidbinge', { delay: 39000, probeDelay: 2000, resolution: 2160, direct }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(40000)
    expect(await lookup.promise).toBeNull()
    expect(boundary.request.mock.results[0]?.value.destroy).toHaveBeenCalled()
    const count = sender.send.mock.calls.length
    await vi.advanceTimersByTimeAsync(1001)
    expect(sender.send).toHaveBeenCalledTimes(count)
    expect(sender.send.mock.calls.at(-1)?.[1].sourceStatuses[0].state).toBe('timed-out')
  })

  it('bounds a direct-file probe while waiting for its first bytes', async () => {
    sources([['vidbinge', { direct: true, probeDelay: 20000 }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(15001)
    expect(lookup.state.settled).toBe(true)
    expect(await lookup.promise).toBeNull()
    expect(boundary.request.mock.results[0]?.value.destroy).toHaveBeenCalled()
  })

  it('bounds decompressed manifest size as well as compressed bytes', async () => {
    sources([['vidbinge', { gzip: true, body: '#EXTM3U\n' + 'x'.repeat(2 * 1024 * 1024) }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect(await lookup.promise).toBeNull()
  })

  it.each(['error', 'aborted'] as const)('settles a probe on upstream response %s without unhandled errors', async (responseFailure) => {
    sources([['vidbinge', { responseFailure }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect(await lookup.promise).toBeNull()
  })

  it.each(['https://cdn.example.test/vidbinge/redirected.m3u8', 'https://other.example.test/vidbinge/redirected.m3u8'])
    ('scopes extracted credentials when following %s', async (redirect) => {
      const headers = { Cookie: FIXTURE_HEADER_VALUE, Authorization: FIXTURE_HEADER_VALUE, Referer: 'https://vidbinge.dev/' }
      sources([['vidbinge', { resolution: 2160, redirect, headers }]])
      const lookup = search()
      await vi.advanceTimersByTimeAsync(1)
      expect((await lookup.promise)?.streams[0]?.qualityInfo?.resolution).toBe(2160)
      expect(boundary.request.mock.calls[0]?.[1].headers).toMatchObject(headers)
      const targetHeaders = boundary.request.mock.calls[1]?.[1].headers
      if (new URL(redirect).hostname === 'cdn.example.test') expect(targetHeaders).toMatchObject(headers)
      else { expect(targetHeaders.Cookie).toBeUndefined(); expect(targetHeaders.Authorization).toBeUndefined() }
    })

  it('does not forward source credentials to an absolute variant on another origin', async () => {
    sources([['vidbinge', { headers: { Cookie: FIXTURE_HEADER_VALUE, Authorization: FIXTURE_HEADER_VALUE, Referer: 'https://vidbinge.dev/' },
      body: '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160\nhttps://other.example.test/vidbinge/cross/variant.m3u8' }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.resolution).toBe(2160)
    expect(boundary.request.mock.calls[1]?.[0]).toBe('https://other.example.test/vidbinge/cross/variant.m3u8')
    expect(boundary.request.mock.calls[1]?.[1].headers.Cookie).toBeUndefined()
    expect(boundary.request.mock.calls[1]?.[1].headers.Authorization).toBeUndefined()
    expect(boundary.request.mock.calls[1]?.[1].headers.Referer).toBe('https://vidbinge.dev/')
    expect(boundary.request.mock.calls[1]?.[1].headers['User-Agent']).toContain('Chrome/')
  })

  it('resolves relative variants against the final redirected manifest URL', async () => {
    sources([['vidbinge', { redirect: 'https://other.example.test/vidbinge/new-path/master.m3u8', resolution: 2160 }]])
    const lookup = search()
    await vi.advanceTimersByTimeAsync(1)
    expect((await lookup.promise)?.streams[0]?.qualityInfo?.resolution).toBe(2160)
    expect(boundary.request.mock.calls[2]?.[0]).toBe('https://other.example.test/vidbinge/new-path/variant.m3u8')
  })

  it('resolves progressive 1080p after 2200ms while a hung provider is still searching', async () => {
    sources([['vidbinge', { delay: 100, resolution: 1080, release: 'web-dl' }], ['vidsrc', { hang: true }]])
    const lookup = search('progressive-1080p')
    await vi.advanceTimersByTimeAsync(2299)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(lookup.state.settled).toBe(true)
    expect((await lookup.promise)?.providerId).toBe('vidbinge')
    expect(lookup.state.value?.streams[0]?.qualityInfo?.resolution).toBe(1080)
    expect(lookup.state.value?.sourceStatuses).toContainEqual(expect.objectContaining({ providerId: 'vidsrc', state: 'searching' }))
    await vi.advanceTimersByTimeAsync(40000)
    expect(sender.send.mock.calls.at(-1)?.[1].sourceStatuses).toContainEqual(expect.objectContaining({ providerId: 'vidsrc', state: 'timed-out' }))
  })

  it('upgrades 1080p to 2160p immediately when 4K arrives within the 2200ms window', async () => {
    sources([
      ['vidbinge', { delay: 100, resolution: 1080, release: 'web-dl' }],
      ['vidsrc', { delay: 1500, resolution: 2160, release: 'web-dl' }],
      ['vidlink', { hang: true }],
    ])
    const lookup = search('upgrade-1080-to-4k')
    await vi.advanceTimersByTimeAsync(1000)
    expect(lookup.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(501)
    expect(lookup.state.settled).toBe(true)
    expect((await lookup.promise)?.providerId).toBe('vidsrc')
    expect(lookup.state.value?.streams[0]?.qualityInfo?.resolution).toBe(2160)
  })

  it('upgrades 720p to 1080p within 8500ms and resolves 720p after 8500ms if others hang', async () => {
    sources([
      ['vidbinge', { delay: 100, resolution: 720, release: 'web-dl' }],
      ['vidsrc', { delay: 4000, resolution: 1080, release: 'web-dl' }],
      ['vidlink', { hang: true }],
    ])
    const upgraded = search('upgrade-720-to-1080')
    await vi.advanceTimersByTimeAsync(6199)
    expect(upgraded.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(upgraded.state.settled).toBe(true)
    expect((await upgraded.promise)?.providerId).toBe('vidsrc')
    expect(upgraded.state.value?.streams[0]?.qualityInfo?.resolution).toBe(1080)

    await boundary.handlers.get('providers:cancelSearch')!(event, 'upgrade-720-to-1080')

    sources([['vidbinge', { delay: 100, resolution: 720, release: 'web-dl' }], ['vidsrc', { hang: true }]])
    const fallback = search('fallback-720p')
    await vi.advanceTimersByTimeAsync(8599)
    expect(fallback.state.settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(fallback.state.settled).toBe(true)
    expect((await fallback.promise)?.providerId).toBe('vidbinge')
  })

  it('supersedes an active getFirstStream search when the same renderer starts another', async () => {
    sources([['vidbinge', { hang: true }]])
    const first = search('first-search')
    await vi.advanceTimersByTimeAsync(1)
    const firstSignal = boundary.extract.mock.calls[0]?.[1].signal as AbortSignal
    expect(firstSignal.aborted).toBe(false)

    sources([['vidbinge', { delay: 50, resolution: 2160 }]])
    const second = search('second-search')
    expect(firstSignal.aborted).toBe(true)
    expect(await first.promise).toBeNull()

    await vi.advanceTimersByTimeAsync(51)
    expect((await second.promise)?.providerId).toBe('vidbinge')
  })

  it('cancels an active search via providers:cancelSearch only when searchId matches or is omitted', async () => {
    sources([['vidbinge', { hang: true }]])
    const lookup = search('cancel-target')
    await vi.advanceTimersByTimeAsync(1)
    const signal = boundary.extract.mock.calls[0]?.[1].signal as AbortSignal

    expect(await boundary.handlers.get('providers:cancelSearch')!(event, 'different-id')).toEqual({ ok: true })
    expect(signal.aborted).toBe(false)
    expect(lookup.state.settled).toBe(false)

    expect(await boundary.handlers.get('providers:cancelSearch')!(event, 'cancel-target')).toEqual({ ok: true })
    expect(signal.aborted).toBe(true)
    expect(await lookup.promise).toBeNull()

    const second = search('cancel-any')
    await vi.advanceTimersByTimeAsync(1)
    const secondSignal = boundary.extract.mock.calls[1]?.[1].signal as AbortSignal
    expect(await boundary.handlers.get('providers:cancelSearch')!(event)).toEqual({ ok: true })
    expect(secondSignal.aborted).toBe(true)
    expect(await second.promise).toBeNull()
  })

  it('aborts an active search when the sender WebContents is destroyed', async () => {
    sources([['vidbinge', { hang: true }]])
    const destroyableSender = Object.assign(new EventEmitter(), { id: 99, mainFrame: frame, send: vi.fn() })
    const destroyableEvent = { sender: destroyableSender, senderFrame: frame } as unknown as IpcMainInvokeEvent
    setTrustedRendererWebContentsId(destroyableSender.id, frame.url)

    const lookupPromise = boundary.handlers.get('providers:getFirstStream')!(destroyableEvent, request, 'destroyed-search')
    await vi.advanceTimersByTimeAsync(1)
    const signal = boundary.extract.mock.calls[0]?.[1].signal as AbortSignal
    expect(signal.aborted).toBe(false)

    destroyableSender.emit('destroyed')
    expect(signal.aborted).toBe(true)
    expect(await lookupPromise).toBeNull()
  })

  it('prefers an equal-resolution stream carrying requested audioLang metadata', async () => {
    sources([
      ['vidbinge', {
        delay: 100,
        body: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="eng"\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nvariant.m3u8',
      }],
      ['vidsrc', {
        delay: 200,
        body: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="spa"\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nvariant.m3u8',
      }],
    ])

    const state = { settled: false, value: undefined as SearchResult | null | undefined }
    const promise = (boundary.handlers.get('providers:getFirstStream')!(event, { ...request, audioLang: 'es' }, 'audio-lang-search') as Promise<SearchResult | null>)
      .then((value) => { state.settled = true; state.value = value; return value })

    await vi.advanceTimersByTimeAsync(205)
    const winner = await promise
    expect(winner?.providerId).toBe('vidsrc')
    expect(winner?.streams[0]?.audioLangs).toEqual(['es'])
    expect(winner?.allStreams?.map((item) => item.providerId)).toEqual(['vidsrc', 'vidbinge'])
  })
})

describe('main nominal geometry', () => {
  it.each([[960, 540, 540], [1282, 534, 720], [1920, 800, 1080], [1000, 800, 720], [1800, 1400, 1080]])
    ('classifies %ix%i as %ip without promoting height alone', (width, height, expected) => {
      expect(getStandardHeight(width, height)).toBe(expected)
    })
  it.each([[3840, 0], [0, 0], [-1, 2160], [NaN, 2160], [3840, Infinity]])
    ('does not infer a tier from invalid dimensions %ix%i', (width, height) => {
      expect(getStandardHeight(width, height)).toBe(0)
    })

  it('filters sub-720p HLS variants, sorts high-res variants descending, and preserves non-variant tags', () => {
    const master = [
      '#EXTM3U',
      '#EXT-X-SESSION-KEY:METHOD=AES-128,URI="https://cdn.example.test/session.key"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="en.m3u8"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.test/key.bin"',
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
      '360p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
      '720p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x800',
      '1080p-low.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080',
      '1080p-high.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=10000000,RESOLUTION=2560x1440',
      '1440p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=18000000,RESOLUTION=3840x1600',
      '2160p.m3u8',
    ].join('\n')

    expect(filterAndSortHlsMasterVariants(master).split('\n')).toEqual([
      '#EXTM3U',
      '#EXT-X-SESSION-KEY:METHOD=AES-128,URI="https://cdn.example.test/session.key"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="en.m3u8"',
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.test/key.bin"',
      '#EXT-X-STREAM-INF:BANDWIDTH=18000000,RESOLUTION=3840x1600',
      '2160p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=10000000,RESOLUTION=2560x1440',
      '1440p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080',
      '1080p-high.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x800',
      '1080p-low.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
      '720p.m3u8',
    ])

    const sdOnly = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
      '360p.m3u8',
    ].join('\n')
    expect(filterAndSortHlsMasterVariants(sdOnly)).toBe(sdOnly)
  })

  it('normalizes HLS audio languages accurately and rejects generic non-language labels', () => {
    for (const label of ['Default', 'Original', 'Main', 'Track 1', 'Audio', 'Stereo', 'Mono', 'AAC', 'AC3', 'EAC3', 'und', 'Unknown', 'None', 'Commentary']) {
      expect(normalizeAudioLang(label)).toBe('')
    }
    expect(normalizeAudioLang('es-419')).toBe('es')
    expect(normalizeAudioLang('pt-BR')).toBe('pt')
    expect(normalizeAudioLang('und', 'Español Latino')).toBe('es')
    expect(normalizeAudioLang('und', 'TrueFrench')).toBe('fr')

    const master = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Default"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="und",NAME="Track 1"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="und",NAME="Spanish"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="es-419",NAME="Español Latino"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="pt-BR",NAME="Dublado"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="eng",NAME="English"',
    ].join('\n')

    expect(parseAudioLangs(master)).toEqual(['es', 'pt', 'en'])
  })
})
