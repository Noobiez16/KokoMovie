import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { isolatedCredentials } from './isolated-credentials'

test('a cold Vite session loads the HLS player and recovers from a stale dependency response', async () => {
  test.setTimeout(60_000)
  await mkdir(resolve('.codex/tmp'), { recursive: true })
  const directory = await mkdtemp(resolve('.codex/tmp/vite-player-'))
  let vite: ViteDevServer | undefined
  let application: ElectronApplication | undefined
  try {
    const ffmpeg = resolve('vendor/ffmpeg', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    await promisify(execFile)(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=purple:s=320x180:r=24',
      '-t', '3', '-c:v', 'libopenh264', '-g', '24', '-f', 'hls', '-hls_time', '1',
      '-hls_list_size', '0', '-hls_segment_filename', join(directory, 'segment-%d.ts'), join(directory, 'stream.m3u8'),
    ], { windowsHide: true })
    vite = await createServer({
      configFile: resolve('vite.config.ts'),
      cacheDir: join(directory, 'vite-cache'),
      server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    })
    await vite.listen()
    const address = vite.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Vite fixture bind failed')
    const origin = `http://127.0.0.1:${address.port}`
    application = await electron.launch({
      args: await isolatedCredentials(directory, 'fixture-key'),
      cwd: process.cwd(),
      env: { ...process.env, KOKOMOVIE_E2E: '1', KOKOMOVIE_OFFLINE_TEST: '1', NODE_ENV: 'test' },
    })
    await application.firstWindow()
    const testWindow = application.waitForEvent('window')
    await application.evaluate(async ({ BrowserWindow }) => {
      const window = new BrowserWindow({ show: false, webPreferences: { partition: 'vite-fixture', backgroundThrottling: false } })
      await window.loadURL('about:blank')
      return window.id
    })
    const page = await testWindow
    await page.addInitScript(() => {
      const item = { id: 100, title: 'Vite Player Fixture', overview: '', genres: [], credits: { cast: [] }, release_dates: { results: [] }, videos: { results: [] }, results: [] }
      const bridge = {
        getTmdbApiKey: async () => 'fixture-key',
        prefsGet: async () => ({ language: 'en-US', maturity_rating: 'TV-MA', autoplay: 1 }),
        tmdbRequest: async () => ({ body: JSON.stringify(item), source: 'network', stale: false }),
        positionList: async () => [],
        searchDownloadedCatalog: async () => [],
        listProviders: async () => [],
        getPosition: async () => null,
      }
      window.electronAPI = new Proxy(bridge, {
        get(target, key) {
          return Reflect.get(target, key) ?? (String(key).startsWith('on') ? () => () => {} : async () => null)
        },
      }) as unknown as Window['electronAPI']
    })
    await page.route(url => url.origin !== origin && /^https?:$/.test(url.protocol), route => route.abort())
    await page.route(url => url.origin === origin && /^\/fixture\/(stream\.m3u8|segment-\d+\.ts)$/.test(url.pathname), (route) => {
      const file = basename(new URL(route.request().url()).pathname)
      return route.fulfill({
        path: join(directory, file),
        contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
      })
    })
    const hlsModule = /\/deps\/hls__js\.js(?:\?|$)/
    let stale = true
    await page.route(hlsModule, route => stale
      ? route.fulfill({ status: 504, body: 'Outdated Optimize Dep' })
      : route.continue())

    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.goto(`${origin}/#/browse`)
    await expect(page.getByRole('link', { name: 'Home', exact: true })).toBeVisible()
    const failedHls = page.waitForResponse(response => hlsModule.test(response.url()) && response.status() === 504)
    await page.evaluate(() => {
      const next = { usr: { streamUrl: `${location.origin}/fixture/stream.m3u8` }, key: 'fixture-player', idx: 1 }
      history.pushState(next, '', '#/player/00000001-0000-4000-8000-000000000064')
      window.dispatchEvent(new PopStateEvent('popstate', { state: next }))
    })
    await failedHls
    const reload = page.getByRole('button', { name: 'Reload KokoMovie' })
    await expect(page.getByRole('alert')).toHaveText('The player could not load. Reload KokoMovie to try again.')
    await expect(reload).toBeVisible()

    stale = false
    const loadedHls = page.waitForResponse(response => hlsModule.test(response.url()))
    await reload.click()
    expect((await loadedHls).status()).toBe(200)
    const video = page.locator('video')
    await expect(video).toHaveCount(1)
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => ({ width: element.videoWidth, height: element.videoHeight })))
      .toEqual({ width: 320, height: 180 })
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(pageErrors).toEqual([])
  } finally {
    await application?.close()
    await vite?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
