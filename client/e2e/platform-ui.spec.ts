import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { isolatedCredentials } from './isolated-credentials'

// Real built renderer/main, deterministic catalog only. Never exercises provider playback.
let application: ElectronApplication
let page: Page
let directory: string
const visual = resolve('.codex/visual')

test.beforeAll(async () => {
  await mkdir(resolve('.codex/tmp'), { recursive: true })
  await mkdir(visual, { recursive: true })
  directory = await mkdtemp(resolve('.codex/tmp/platform-'))
  application = await electron.launch({ args: await isolatedCredentials(directory, 'fixture-key'), cwd: process.cwd(), env: { ...process.env, KOKOMOVIE_E2E: '1', KOKOMOVIE_OFFLINE_TEST: '1', NODE_ENV: 'test' } })
  page = await application.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await application.evaluate(({ ipcMain, session, protocol }) => {
    for (const channel of ['keychain:get-tmdb-key', 'keychain:set-tmdb-key', 'keychain:clear-tmdb-key', 'tmdb:request']) ipcMain.removeHandler(channel)
    ipcMain.handle('keychain:get-tmdb-key', () => 'fixture-key')
    ipcMain.handle('keychain:set-tmdb-key', () => undefined)
    ipcMain.handle('keychain:clear-tmdb-key', () => undefined)
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_details, callback) => callback({ cancel: true }))
    protocol.unhandle('catalog-cache')
    protocol.handle('catalog-cache', request => {
      const seed = Array.from(request.url).reduce((value, character) => value + character.charCodeAt(0), 0)
      const x = 700 + seed % 600
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#1b1333"/><stop offset="1" stop-color="#8b5cf6" stop-opacity=".7"/></linearGradient></defs><rect width="1600" height="900" fill="url(#sky)"/><circle cx="${x}" cy="${180 + seed % 120}" r="150" fill="#a78bfa" opacity=".55"/><path d="M0 760L400 ${360 + seed % 170}L700 680L1100 330L1600 680V900H0Z" fill="#100b21" opacity=".8"/><path d="M0 830L600 600L1100 860L1600 650V900H0Z" fill="#090611"/><path d="M${x - 60} 900V510Q${x} 400 ${x + 60} 510V900" fill="#f3e8ff" opacity=".1"/></svg>`
      return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } })
    })
    ipcMain.handle('tmdb:request', async (_event, input: { path: string; params: Record<string, string> }) => {
      if (input.path === '/trending/movie/week' && process.env.KOKOMOVIE_HOLD_MOVIES === '1') {
        process.env.KOKOMOVIE_MOVIES_PENDING = '1'
        while (process.env.KOKOMOVIE_HOLD_MOVIES === '1') await new Promise(resolve => setTimeout(resolve, 20))
      }
      const number = Number(input.params.page ?? 1)
      const tv = /\/(?:tv|trending\/tv|discover\/tv|search\/tv)(?:\/|$)/.test(input.path)
      const items = Array.from({ length: 8 }, (_, i) => ({ id: number * 100 + i, ...(tv ? { name: `Fixture Series ${number}-${i + 1}` } : { title: `Fixture Movie ${number}-${i + 1}` }), overview: 'A deterministic catalog fixture for desktop layout verification.', poster_path: `/poster-${number}-${i}.jpg`, backdrop_path: `/backdrop-${number}-${i}.jpg`, release_date: '2026-01-01', first_air_date: '2026-01-01', vote_average: 8.1, media_type: tv ? 'tv' : 'movie', original_language: 'en', runtime: 110 }))
      let result: unknown = { results: items, total_pages: 3, total_results: 24 }
      if (input.path.startsWith('/search/') && input.params.query?.startsWith('inline ')) {
        if (input.params.query === 'inline slow') {
          process.env.KOKOMOVIE_INLINE_PENDING = '1'
          await new Promise(resolve => setTimeout(resolve, 900))
          process.env.KOKOMOVIE_INLINE_SETTLED = '1'
        }
        result = { results: items.map(item => ({ ...item, title: `${input.params.query} ${item.id}` })), total_pages: 1, total_results: 8 }
      }
      if (/\/(movie|tv)\/\d+$/.test(input.path)) result = { ...items[0], id: Number(input.path.split('/')[2]), genres: [], credits: { cast: [] }, external_ids: { imdb_id: null }, release_dates: { results: [] }, content_ratings: { results: [] }, videos: { results: [] }, seasons: [1, 2].map(n => ({ id: n, season_number: n, name: `Season ${n}`, episode_count: 4, poster_path: '/fixture.jpg' })), number_of_episodes: 8 }
      if (/\/tv\/\d+\/season\/\d+$/.test(input.path)) {
        const n = Number(input.path.split('/')[4])
        result = { id: n, season_number: n, name: `Season ${n}`, episodes: Array.from({ length: 4 }, (_, i) => ({ id: n * 1000 + i, episode_number: i + 1, season_number: n, show_id: Number(input.path.split('/')[2]), name: `Fixture Episode ${n}-${i + 1}`, overview: 'A deterministic episode description for season selection and desktop layout verification.', runtime: 45 + i, still_path: '/fixture.jpg', air_date: '2026-01-01' })) }
      }
      if (input.path === '/configuration/countries' || input.path.endsWith('/watch/providers')) throw new Error('Removed viewing-availability feature must not request these endpoints')
      if (input.path.endsWith('/release_dates') || input.path.endsWith('/content_ratings')) result = { results: [] }
      if (process.env.KOKOMOVIE_UI_FIXTURE_EMPTY === '1' && /\/(?:trending|discover|search)\//.test(input.path)) result = { results: [], total_pages: 1, total_results: 0 }
      return { body: JSON.stringify(result), source: 'network', stale: false }
    })
  })
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  await application?.close()
  if (directory) await rm(directory, { recursive: true, force: true })
})

async function screenshot(name: string, width = 1440, height = 900) {
  await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
  await page.evaluate(() => document.getElementById('km-scroll-area')?.scrollTo({ top: 0, behavior: 'instant' }))
  await expect.poll(() => page.evaluate(() => document.getElementById('km-scroll-area')?.scrollTop)).toBe(0)
  await page.screenshot({ path: join(visual, `${name}-${width}.png`), animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test('desktop navigation, URL search state, library and translated settings', async () => {
  const nav = page.locator('.km-primary-nav')
  const home = page.getByRole('link', { name: 'Home', exact: true })
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(home.locator('img')).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Home', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Library', exact: true })).toBeVisible()
  await expect(page.locator('.km-topbar')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('body')).toHaveCSS('font-family', '"Space Grotesk", system-ui, sans-serif')
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready
    return Array.from(document.fonts).some(font => font.family.includes('Space Grotesk') && font.status === 'loaded')
  })).toBe(true)
  await expect(page.locator('.km-header-search-trigger kbd')).toHaveCount(0)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(page.getByText('Fixture Movie 1-1').first()).toBeVisible()
  const hero = page.locator('.km-hero')
  await expect(hero.getByRole('button', { name: 'Play', exact: true })).toHaveCSS('background-color', 'rgb(182, 155, 255)')
  await expect(hero.getByText('★ 8.1', { exact: true })).toHaveCSS('color', 'rgb(255, 210, 148)')
  await expect(page.getByRole('heading', { name: 'Trending Now', exact: true })).toHaveCSS('color', 'rgb(244, 156, 231)')
  const save = hero.getByRole('button', { name: 'Add to My List', exact: true })
  await expect(save).toBeEnabled()
  await save.click()
  const unsave = hero.getByRole('button', { name: 'Remove from My List', exact: true })
  await expect(unsave).toBeEnabled()
  await expect.poll(() => page.evaluate(async () => (await window.electronAPI?.watchlistHas('00000001-0000-4000-8000-000000000064'))?.inWatchlist)).toBe(true)
  await unsave.click()
  await expect(save).toBeEnabled()
  await screenshot('home')
  await screenshot('home', 1024, 768)
  await expect(nav).toBeHidden()
  await page.getByRole('button', { name: 'Library and tools', exact: true }).click()
  await expect(page.locator('.km-menu-panel').getByRole('link', { name: 'Home', exact: true })).toHaveCount(0)
  await expect(home).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Library and tools', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'More Info', exact: true }).click()
  await expect(page).toHaveURL(/content\//)
  await expect(page.getByRole('heading', { name: 'Fixture Movie 1-1', exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Country', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Where to watch', exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Fixture Movie 1-1', exact: true })).toBeVisible()
  await screenshot('detail')
  await screenshot('detail', 1024, 768)
  await primary('Home')
  // Keep legacy links and URL-filter/history behavior covered independently of the inline control.
  await page.goto(page.url().split('#')[0] + '#/search')
  const search = page.getByRole('searchbox')
  await expect(search).toHaveCount(1)
  await search.fill('fixture moon')
  await search.press('Enter')
  await expect(page).toHaveURL(/q=fixture\+moon/)
  await page.getByRole('button', { name: 'Movies', exact: true }).click()
  await expect(page).toHaveURL(/type=movie/)
  await page.getByRole('button', { name: /Next/ }).click()
  await expect(page).toHaveURL(/page=2/)
  await expect(page.getByText('Fixture Movie 2-1').first()).toBeVisible()
  await screenshot('search')
  await screenshot('search', 1024, 768)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).not.toHaveURL(/page=2/)
  await expect(page).toHaveURL(/type=movie/)
  await expect(search).toHaveValue('fixture moon')
  await page.getByRole('button', { name: /Next/ }).click()
  await search.fill('fixture stars')
  await expect(page).not.toHaveURL(/page=2/)
  await expect(page).toHaveURL(/type=movie/)
  await library('Library')
  await expect(page.getByRole('heading', { name: 'My Library', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'My List', exact: true }).click()
  await expect(page).toHaveURL(/history\?tab=list/)
  await page.getByRole('button', { name: 'Library and tools', exact: true }).click()
  await expect(page.locator('.km-menu-panel').getByRole('link', { name: 'Library', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.km-menu-panel').getByRole('link', { name: /^(My List|Viewing History)$/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Library and tools', exact: true })).toBeFocused()
  await screenshot('library')
  await screenshot('library', 1024, 768)
  await page.evaluate(() => {
    if (!window.electronAPI) throw new Error('Desktop preload bridge is required')
    return window.electronAPI.watchlistAdd('00000001-0000-4000-8000-000000000064', 'movie')
  })
  await page.reload()
  await expect(page.getByText('Fixture Movie 1-1').first()).toBeVisible()
  await screenshot('library-saved')
  await screenshot('library-saved', 1024, 768)
  await library('Continue Watching')
  await expect(page).toHaveURL(/continue-watching/)
  await expect(page.getByText('Nothing to resume yet')).toBeVisible()
  await screenshot('continue')
  await screenshot('continue', 1024, 768)
  await page.evaluate(() => {
    if (!window.electronAPI) throw new Error('Desktop preload bridge is required')
    return window.electronAPI.positionSave({ contentId: '00000001-0000-4000-8000-000000000064', contentType: 'movie', positionSeconds: 120, durationSeconds: 600, completed: false })
  })
  await page.reload()
  await expect(page.getByText('Fixture Movie 1-1').first()).toBeVisible()
  await screenshot('continue-saved')
  await screenshot('continue-saved', 1024, 768)
  await primary('Home')
  await expect(page.getByRole('heading', { name: 'My List', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Continue Watching', exact: true })).toHaveCSS('color', 'rgb(111, 214, 255)')
  const landscape = page.locator('.km-content-card--landscape').first()
  expect(await landscape.evaluate(element => (element as HTMLElement).offsetWidth)).toBeLessThanOrEqual(360)
  const landscapeSize = await landscape.locator('.km-card-artwork').evaluate(element => ({ width: (element as HTMLElement).offsetWidth, height: (element as HTMLElement).offsetHeight }))
  expect(landscapeSize.width / landscapeSize.height).toBeCloseTo(16 / 9, 1)
  await screenshot('home-saved')
  await screenshot('home-saved', 1024, 768)
  await screenshot('home-library', 1440, 1350)
  for (const [name, route] of [['Downloads', 'downloads'], ['Providers', 'providers'], ['Settings', 'settings']]) {
    await library(name)
    await expect(page).toHaveURL(new RegExp(route))
    await screenshot(route)
    await screenshot(route, 1024, 768)
  }
  const settingsTabs = page.locator('.km-notch-track')
  const settingsIndicator = settingsTabs.locator('.km-notch-indicator')
  await settingsTabs.getByRole('button', { name: 'Library', exact: true }).click()
  await expect.poll(() => settingsIndicator.evaluate(el => el.getAnimations().some(a => a.playState === 'running')), { intervals: [25, 50, 75] }).toBe(true)
  await expect(settingsTabs.getByRole('button', { name: 'Library', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await settingsTabs.getByRole('button', { name: 'Preferences', exact: true }).click()
  await expect(settingsTabs.getByRole('button', { name: 'Preferences', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => settingsTabs.evaluate(track => {
    const ind = track.querySelector('.km-notch-indicator')!.getBoundingClientRect()
    const btn = track.querySelector('button[aria-pressed="true"]')!.getBoundingClientRect()
    return Math.abs(ind.left - btn.left)
  })).toBeLessThan(2)
  await page.locator('button[role=combobox]').click()
  await page.getByRole('option', { name: 'Español', exact: true }).click()
  await page.getByRole('button', { name: 'Biblioteca y herramientas', exact: true }).click()
  await expect(page.locator('.km-menu-panel').getByRole('link', { name: 'Biblioteca', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await screenshot('settings-es-wide', 2313, 1253)
  const settings = page.locator('.km-settings-preferences')
  const cards = await settings.locator(':scope > section').evaluateAll(sections => sections.map(section => {
    const { top, bottom, left, right, width } = section.getBoundingClientRect()
    return { top, bottom, left, right, width }
  }))
  expect(cards).toHaveLength(5)
  for (const [left, right] of [[cards[0]!, cards[1]!], [cards[3]!, cards[4]!]]) {
    expect(left.top).toBeCloseTo(right.top, 1)
    expect(left.bottom).toBeCloseTo(right.bottom, 1)
    expect(left.width).toBeCloseTo(right.width, 1)
  }
  expect(cards[2]!.left).toBeCloseTo(cards[0]!.left, 1)
  expect(cards[2]!.right).toBeCloseTo(cards[1]!.right, 1)
  const settingsCenter = await settings.evaluate(element => {
    const { left, right } = element.getBoundingClientRect()
    const main = document.getElementById('km-scroll-area')!
    return { grid: (left + right) / 2, page: main.getBoundingClientRect().left + main.clientWidth / 2 }
  })
  expect(settingsCenter.grid).toBeCloseTo(settingsCenter.page, 0)
  await screenshot('settings-es')
  await screenshot('settings-es', 1024, 768)
  await primary('Películas')
  await expect(page.getByRole('link', { name: 'Acción', exact: true })).toBeVisible()
  await screenshot('movies-featured-es')
  await screenshot('movies-featured-es', 1024, 768)
  await library('Configuración')
  await page.locator('button[role=combobox]').click()
  await page.getByRole('option', { name: 'Français', exact: true }).click()
  await page.getByRole('button', { name: 'Bibliothèque et outils', exact: true }).click()
  await expect(page.locator('.km-menu-panel').getByRole('link', { name: 'Bibliothèque', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await screenshot('settings-fr')
  await screenshot('settings-fr', 1024, 768)
  await primary('Films')
  await expect(page.getByRole('link', { name: 'Comédie', exact: true })).toBeVisible()
  await screenshot('movies-featured-fr')
  await screenshot('movies-featured-fr', 1024, 768)
  await library('Paramètres')
  await page.locator('button[role=combobox]').click()
  await page.getByRole('option', { name: 'English', exact: true }).click()
  await screenshot('settings-en')
  await page.getByRole('button', { name: 'Library and tools', exact: true }).click()
  const compactLibrary = page.locator('.km-menu-panel').getByRole('link', { name: 'Library', exact: true })
  await expect(compactLibrary).toBeHidden()
  await screenshot('library-menu', 1024, 768)
  await expect(compactLibrary).toBeVisible()
  await page.keyboard.press('Escape')
  const beforeShortcut = page.url()
  await page.keyboard.press('Control+k')
  await expect(page).toHaveURL(beforeShortcut)
  await expect(page.locator('[data-header-search]')).toBeFocused()
  await page.getByRole('button', { name: 'Library and tools', exact: true }).focus()
  await page.keyboard.press('Meta+k')
  await expect(page.locator('[data-header-search]')).toBeFocused()
  await page.keyboard.press('Escape')
})

async function library(name: string) {
  await page.locator('.km-library-menu > button').click()
  await page.locator('.km-menu-panel').getByRole('link', { name, exact: true }).click()
}

async function primary(name: string) {
  if (name === 'Home') {
    await page.getByRole('link', { name, exact: true }).click()
    return
  }
  const link = page.locator('.km-primary-nav').getByRole('link', { name, exact: true })
  if (await link.isVisible()) await link.click()
  else await library(name)
}

test('desktop startup and destination feedback do not wait for catalog data', async () => {
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900))
  await primary('Home')
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { configurable: true, value: false }))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav).toBeVisible({ timeout: 3500 })
  await application.evaluate(() => { process.env.KOKOMOVIE_HOLD_MOVIES = '1' })

  async function activate(name: string) {
    const link = nav.getByRole('link', { name, exact: true })
    const elapsed = await link.evaluate(async (element) => {
      const anchor = element as HTMLAnchorElement
      const href = anchor.getAttribute('href')
      const started = performance.now()
      anchor.click()
      while (performance.now() - started < 1000) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (document.querySelector('.km-primary-nav a[aria-current="page"]')?.getAttribute('href') === href) {
          return performance.now() - started
        }
      }
      return Infinity
    })
    expect(elapsed, `click to visible ${name} selection`).toBeLessThan(300)
    await expect(link).toBeVisible()
    await expect(page.getByTestId('km-intro-palm')).toHaveCount(0)
  }

  try {
    const movies = nav.getByRole('link', { name: 'Movies', exact: true })
    await movies.hover()
    await expect.poll(() => application.evaluate(() => process.env.KOKOMOVIE_MOVIES_PENDING)).toBe('1')
    await expect(page).toHaveURL(/#\/browse$/)
    await activate('Movies')
    await expect(page.locator('.km-skeleton').first()).toBeVisible()
    await activate('Series')
    await activate('Library')
    await application.evaluate(() => { delete process.env.KOKOMOVIE_HOLD_MOVIES })
    await activate('Movies')
    await expect(page.getByRole('button', { name: 'More Info', exact: true })).toBeVisible()
  } finally {
    await application.evaluate(() => {
      delete process.env.KOKOMOVIE_HOLD_MOVIES
      delete process.env.KOKOMOVIE_MOVIES_PENDING
    })
    await primary('Home')
  }
})

test('featured movies and selected series retain genre and keyboard season navigation', async () => {
  const primaryIndicator = page.locator('.km-primary-nav .km-navigation-indicator')
  const genreIndicator = page.locator('.km-genre-navigation .km-navigation-indicator')
  await screenshot('catalog-start')
  await primary('Movies')
  await expect(page.getByRole('button', { name: 'More Info', exact: true })).toBeVisible()
  await expectIndicatorAligned(primaryIndicator)
  await screenshot('movies-featured')
  await screenshot('movies-featured', 1024, 768)
  const action = page.getByRole('link', { name: 'Action', exact: true })
  await action.click()
  await expect.poll(() => genreIndicator.evaluate(element => element.getAnimations().some(animation => animation.playState === 'running')), { intervals: [25, 50, 75] }).toBe(true)
  await expect(page).toHaveURL(/movies.*genre=action/)
  await expect(action).toHaveAttribute('aria-current', 'page')
  await expectIndicatorAligned(genreIndicator)
  await screenshot('movies-action')
  await primary('Movies')
  await expect(page).not.toHaveURL(/genre=/)
  await expect(page.getByRole('button', { name: 'More Info', exact: true })).toBeVisible()
  await primary('Series')
  await expect.poll(() => primaryIndicator.evaluate(element => element.getAnimations().some(animation => animation.playState === 'running')), { intervals: [25, 50, 75] }).toBe(true)
  await expectIndicatorAligned(primaryIndicator)
  await page.getByRole('button', { name: 'View episodes', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Fixture Series 1-1', exact: true })).toBeVisible()
  const tabs = page.getByRole('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Fixture Episode 1-1', exact: true })).toBeVisible()
  await screenshot('series-selected')
  await episodeGeometry()
  await screenshot('series-selected', 1152, 820)
  await episodeGeometry()
  await screenshot('series-selected', 1024, 768)
  await episodeGeometry()
  await tabs.nth(0).focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(1)).toBeFocused()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Fixture Episode 2-1', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fixture Episode 1-1', exact: true })).toHaveCount(0)
  const episodeGrid = page.locator('.km-episode-grid')
  expect(await episodeGrid.evaluate(element => getComputedStyle(element).animationDuration)).toBe('0.2s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => episodeGrid.evaluate(element => getComputedStyle(element).animationName)).toBe('none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await screenshot('series-season-2')
  await screenshot('series-season-2', 1024, 768)
  await page.keyboard.press('Home')
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Fixture Episode 1-1', exact: true })).toBeVisible()
})

async function expectIndicatorAligned(indicator: Locator) {
  await expect(indicator).toBeVisible()
  await expect.poll(() => indicator.evaluate(element => {
    const target = element.parentElement!.querySelector('a[aria-current="page"]')!.getBoundingClientRect()
    const bar = element.getBoundingClientRect()
    return Math.max(Math.abs(target.left - bar.left), Math.abs(target.width - bar.width))
  })).toBeLessThan(1.1)
}

async function episodeGeometry() {
  const cards = page.locator('.km-episode-card')
  await expect(cards).toHaveCount(4)
  const rows = await cards.evaluateAll(elements => elements.map(element => {
    const { top, bottom, left, width } = element.getBoundingClientRect()
    return { top, bottom, left, width }
  }))
  for (const [index, row] of rows.entries()) {
    expect(row.left).toBeCloseTo(rows[0]!.left)
    expect(row.width).toBeCloseTo(rows[0]!.width)
    if (index > 0) expect(row.top).toBeGreaterThan(rows[index - 1]!.bottom)
  }
  const size = await page.locator('.km-episode-visual').first().evaluate(element => ({ width: (element as HTMLElement).offsetWidth, height: (element as HTMLElement).offsetHeight }))
  expect(size.width / size.height).toBeCloseTo(16 / 9, 1)
}

test('desktop motion preserves focus and honors reduced movement', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await primary('Home')
  await screenshot('motion-home')
  const background = page.locator('.km-cosmic-background')
  await expect.poll(() => background.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('km-nebula-drift')
  await page.mouse.move(5, 80)
  const card = page.getByRole('button', { name: 'Fixture Movie 1-1', exact: true }).first()
  const artwork = card.locator('img').first()
  await card.scrollIntoViewIfNeeded()
  const restingWidth = await artwork.evaluate(element => element.getBoundingClientRect().width)
  await artwork.screenshot({ path: join(visual, 'motion-card-rest.png'), animations: 'allow' })
  await card.hover()
  await expect.poll(async () => (await artwork.evaluate(element => element.getBoundingClientRect().width)) / restingWidth).toBeGreaterThan(1.015)
  const hoveredWidth = await artwork.evaluate(element => element.getBoundingClientRect().width)
  expect(hoveredWidth / restingWidth).toBeLessThanOrEqual(1.036)
  await artwork.screenshot({ path: join(visual, 'motion-card-hover.png'), animations: 'allow' })
  const toggle = page.getByRole('button', { name: 'Library and tools', exact: true })
  await toggle.click()
  const panel = page.locator('.km-menu-panel')
  const metrics = await panel.evaluate(element => ({ menuDuration: getComputedStyle(element).transitionDuration, menuTransition: getComputedStyle(element).transitionProperty, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches }))
  expect(metrics.menuTransition).toBe('transform, opacity')
  await expect.poll(() => panel.evaluate(element => parseFloat(getComputedStyle(element).transformOrigin.split(' ')[1]!))).toBe(-25)
  await expect(panel).toHaveCSS('opacity', '1')
  const reversal = await panel.evaluate(async element => {
    const launcher = element.parentElement!.querySelector('button')!
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    launcher.click()
    await frame()
    const exit = element.getAnimations().find(animation => animation instanceof CSSTransition && animation.transitionProperty === 'opacity')
    if (!exit) throw new Error('Expected an opacity transition on dismissal')
    exit.pause()
    exit.currentTime = 70
    const before = Number(getComputedStyle(element).opacity)
    launcher.click()
    await frame()
    return { before, after: Number(getComputedStyle(element).opacity), connected: element.isConnected }
  })
  expect(reversal.connected).toBe(true)
  expect(reversal.before).toBeGreaterThan(0)
  expect(reversal.before).toBeLessThan(1)
  expect(reversal.after).toBeGreaterThanOrEqual(reversal.before - .1)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toHaveCSS('opacity', '1')
  await panel.screenshot({ path: join(visual, 'motion-menu-open.png'), animations: 'allow' })
  await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle).toBeFocused()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await expect.poll(() => background.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('none')
  await expect.poll(() => page.locator('.km-route-content').evaluate(element => getComputedStyle(element).animationName)).toBe('none')
  await card.hover()
  await expect.poll(async () => (await artwork.evaluate(element => element.getBoundingClientRect().width)) / restingWidth).toBeCloseTo(1, 3)
  await artwork.screenshot({ path: join(visual, 'motion-card-reduced.png'), animations: 'allow' })
  const trending = page.locator('.km-content-row').filter({ has: page.getByRole('heading', { name: 'Trending Now', exact: true }) })
  await expect(trending.getByRole('button', { name: 'Trending Now: Previous', exact: true })).toHaveCount(0)
  const arrow = trending.getByRole('button', { name: 'Trending Now: Next', exact: true })
  await expect(arrow).toBeVisible()
  await arrow.scrollIntoViewIfNeeded()
  const relativeTop = () => arrow.evaluate(element => element.getBoundingClientRect().top - element.parentElement!.getBoundingClientRect().top)
  const arrowTop = await relativeTop()
  await arrow.hover()
  await expect.poll(relativeTop).toBeCloseTo(arrowTop, 2)
  await toggle.click()
  await expect(panel).toHaveCSS('transition-duration', '0s')
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await writeFile(join(visual, 'hbo-motion-metrics.json'), JSON.stringify({ ...metrics, restingWidth, hoveredWidth, hoverScale: hoveredWidth / restingWidth, reducedRouteAnimation: 'none', reducedHoverScale: await artwork.evaluate(element => element.getBoundingClientRect().width) / restingWidth }, null, 2))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(() => page.locator('.km-route-content').evaluate(element => element.getAnimations().some(animation => animation.playState === 'running'))).toBe(false)

  const arrowViewportTop = await arrow.evaluate(element => element.getBoundingClientRect().top)
  const arrowBox = (await arrow.boundingBox())!
  await page.mouse.move(arrowBox.x + arrowBox.width / 2, arrowBox.y + arrowBox.height * 0.25)
  await page.mouse.down()
  const pressedTop = await arrow.evaluate(element => element.getBoundingClientRect().top)
  expect(Math.abs(pressedTop - arrowViewportTop)).toBeLessThan(2)
  await page.mouse.up()
  await expect.poll(() => trending.locator('.km-row-track').evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  const prevArrow = trending.getByRole('button', { name: 'Trending Now: Previous', exact: true })
  await expect(prevArrow).toBeVisible()
  const prevBox = (await prevArrow.boundingBox())!
  await page.mouse.click(prevBox.x + prevBox.width / 2, prevBox.y + prevBox.height * 0.25)
  await expect.poll(() => trending.locator('.km-row-track').evaluate(element => element.scrollLeft)).toBe(0)
})

test('catalog without a featured hero keeps local records and genres below the topbar', async () => {
  await page.evaluate(async () => {
    if (!window.electronAPI) throw new Error('Desktop preload bridge is required')
    await window.electronAPI.watchlistAdd('00000001-0000-4000-8000-000000000064', 'movie')
    await window.electronAPI.positionSave({ contentId: '00000001-0000-4000-8000-000000000064', contentType: 'movie', positionSeconds: 120, durationSeconds: 600, completed: false })
  })
  await application.evaluate(() => { process.env.KOKOMOVIE_UI_FIXTURE_EMPTY = '1' })
  await primary('Home')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Continue Watching', exact: true })).toBeVisible()
  await expect(page.locator('.km-hero')).toHaveCount(0)
  await screenshot('home-no-featured')
  const headerBottom = await page.locator('.km-topbar').evaluate(element => element.getBoundingClientRect().bottom)
  const resumeHeading = page.getByRole('heading', { name: 'Continue Watching', exact: true })
  expect(await resumeHeading.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(headerBottom)
  await expect(page.getByRole('heading', { name: 'My List', exact: true })).toHaveCount(0)
  for (const destination of ['Movies', 'Series']) {
    await primary(destination)
    await expect(page.locator('.km-hero')).toHaveCount(0)
    const featured = page.getByRole('link', { name: 'Featured', exact: true })
    await expect(featured).toBeVisible()
    await screenshot(`${destination.toLowerCase()}-no-featured`)
    expect(await featured.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(headerBottom)
  }
})

test('same-route search results enter after valid data and honor reduced motion', async () => {
  await application.evaluate(() => { process.env.KOKOMOVIE_UI_FIXTURE_EMPTY = '0' })
  await page.goto(page.url().split('#')[0] + '#/search')
  await page.reload()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const search = page.getByRole('searchbox')
  const results = page.locator('.km-search-results')
  await search.fill('fixture entrance')
  await expect(page).toHaveURL(/search\?q=fixture\+entrance/)
  await expect(results).toBeVisible()
  const first = await results.elementHandle()
  await search.fill('fixture replacement')
  await expect(page).toHaveURL(/search\?q=fixture\+replacement/)
  await expect(results).toBeVisible()
  expect(await first!.evaluate(element => element.isConnected)).toBe(false)
  const motion = await results.evaluate(element => ({ duration: getComputedStyle(element).animationDuration, animation: getComputedStyle(element).animationName }))
  expect(motion.duration).toBe('0.2s')
  expect(motion.animation).not.toBe('none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await search.fill('fixture reduced')
  await expect(page).toHaveURL(/search\?q=fixture\+reduced/)
  await expect(results).toBeVisible()
  expect(await results.evaluate(element => getComputedStyle(element).animationName)).toBe('none')
  await writeFile(join(visual, 'hbo-data-motion-metrics.json'), JSON.stringify({ ...motion, reducedAnimation: 'none', validIdentityRemounted: true }, null, 2))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
})

test('inline search expands left, suggests current titles and preserves catalog navigation', async () => {
  await application.evaluate(() => { process.env.KOKOMOVIE_UI_FIXTURE_EMPTY = '0' })
  await primary('Home')
  await expect(page).toHaveURL(/#\/browse$/)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const header = page.locator('.km-topbar')
  const field = page.locator('[data-header-search]')
  const control = page.locator('.km-header-actions').getByRole('button', { name: 'Search', exact: true })
  const suggestions = page.locator('.km-header-search-panel')
  const route = page.url()
  await expect(header).toHaveCSS('border-bottom-width', '0px')
  await expect(page.locator('.km-header-actions').getByRole('link', { name: 'Search', exact: true })).toHaveCount(0)
  await control.click()
  await expect(field).toBeFocused()
  await field.fill('i')
  await expect(suggestions).toHaveCount(0)
  await expect(suggestions.getByRole('option')).toHaveCount(0)
  await field.fill('inline slow')
  await expect.poll(() => application.evaluate(() => process.env.KOKOMOVIE_INLINE_PENDING)).toBe('1')
  await field.fill('inline fresh')
  await expect(suggestions.getByRole('option')).toHaveCount(8)
  await expect(suggestions).toContainText('inline fresh 100')
  await expect.poll(() => application.evaluate(() => process.env.KOKOMOVIE_INLINE_SETTLED)).toBe('1')
  await expect(suggestions).not.toContainText('inline slow')
  await expect(page).toHaveURL(route)
  const normalDuration = await field.evaluate(element => getComputedStyle(element).animationDuration)
  expect(normalDuration).not.toBe('0s')
  expect(await field.evaluate(element => getComputedStyle(element).animationName)).toBe('km-search-expand')
  for (const width of [1440, 1024, 960]) {
    await screenshot('inline-search', width, width === 1440 ? 900 : 768)
    const geometry = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
      }
      return { field: box('[data-header-search]'), brand: box('.km-brand'), menu: box('.km-library-menu'), panel: box('.km-header-search-panel') }
    })
    expect(geometry.field.left).toBeGreaterThanOrEqual(geometry.brand.right + 8)
    expect(geometry.field.right).toBeLessThanOrEqual(geometry.menu.left)
    expect(geometry.panel.left).toBeGreaterThanOrEqual(0)
    expect(geometry.panel.right).toBeLessThanOrEqual(width)
    expect(geometry.panel.top).toBeGreaterThanOrEqual(geometry.field.bottom)
  }
  const closing = await field.evaluate(element => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return new Promise(resolve => requestAnimationFrame(() => {
      const disclosure = document.querySelector('.km-header-search-expanded')!
      resolve({ closing: disclosure.getAttribute('data-closing'), hidden: disclosure.getAttribute('aria-hidden'), inert: disclosure.hasAttribute('inert'), disabled: (element as HTMLInputElement).disabled, animation: getComputedStyle(element).animationName })
    }))
  })
  expect(closing).toEqual({ closing: 'true', hidden: 'true', inert: true, disabled: true, animation: 'km-search-collapse' })
  await expect(suggestions).toHaveCount(0)
  await expect(control).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(field).toBeFocused()
  await expect(page).toHaveURL(route)
  await field.fill('inline fresh')
  await expect(suggestions.getByRole('option')).toHaveCount(8)
  await field.press('ArrowDown')
  await expect(suggestions.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await field.press('Enter')
  await expect(page).toHaveURL(/content\/00000001-0000-4000-8000-000000000064/)
  await expect(page.getByRole('heading', { name: 'Fixture Movie 1-1', exact: true })).toBeVisible()
  await expect(suggestions).toHaveCount(0)
  await primary('Home')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await control.click()
  await expect(field).toBeFocused()
  await field.fill('inline fresh')
  await expect(suggestions.getByRole('option')).toHaveCount(8)
  expect(await field.evaluate(element => getComputedStyle(element).animationName)).toBe('none')
  await screenshot('inline-search-reduced', 1024, 768)
  const libraryToggle = page.getByRole('button', { name: 'Library and tools', exact: true })
  await libraryToggle.click()
  await expect(suggestions).toHaveCount(0)
  await expect(libraryToggle).toBeFocused()
  await page.keyboard.press('Escape')
  await writeFile(join(visual, 'inline-search-metrics.json'), JSON.stringify({ normalDuration, reducedAnimation: 'none', widths: [1440, 1024, 960], routeStableWhileTyping: true, delayedOldResponseSuppressed: true }, null, 2))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
})

test('large desktop and native fullscreen show complete hero artwork with adaptive height', async () => {
  const displays = await application.evaluate(({ screen }) => screen.getAllDisplays().map(display => ({ width: display.bounds.width, height: display.bounds.height, scaleFactor: display.scaleFactor, physicalWidth: Math.round(display.bounds.width * display.scaleFactor), physicalHeight: Math.round(display.bounds.height * display.scaleFactor) })))
  await writeFile(join(visual, 'display-metrics.json'), JSON.stringify(displays, null, 2))
  await application.evaluate(() => { process.env.KOKOMOVIE_UI_FIXTURE_EMPTY = '0' })
  await primary('Home')
  const artwork = page.locator('.km-hero-artwork').first()
  await expect(artwork).toBeVisible()
  for (const [width, height] of [[3840, 2160], [3440, 1440], [1024, 768]]) {
    await screenshot('fullscreen-hero', width, height)
    const frame = await artwork.evaluate(element => {
      const image = element as HTMLImageElement
      const rect = image.getBoundingClientRect()
      return { fit: getComputedStyle(image).objectFit, height: rect.height, source: image.currentSrc, complete: image.complete, naturalWidth: image.naturalWidth }
    })
    expect(frame.fit).toBe('contain')
    expect(frame.complete && frame.naturalWidth > 0).toBe(true)
    expect(frame.height).toBeGreaterThanOrEqual(height * .6)
    if (width > 3000) expect(frame.source).toContain('/original/')
    await expect(page.getByRole('button', { name: 'More Info', exact: true })).toBeVisible()
  }
  try {
    const display = await application.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0]!
      const bounds = window.getBounds()
      const display = screen.getDisplayNearestPoint({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 })
      window.setFullScreen(true)
      return display.bounds
    })
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true)
    await expect.poll(() => page.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual({ width: display.width, height: display.height })
    await expect(artwork).toHaveCSS('object-fit', 'contain')
    await page.screenshot({ path: join(visual, 'fullscreen-hero-native.png'), animations: 'disabled' })
    await writeFile(join(visual, 'fullscreen-viewport.json'), JSON.stringify(await page.evaluate(() => ({ width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio })), null, 2))
    await page.getByRole('button', { name: 'More Info', exact: true }).click()
    await expect(page.locator('.km-detail-artwork')).toHaveCSS('object-fit', 'contain')
    await page.screenshot({ path: join(visual, 'fullscreen-detail-native.png'), animations: 'disabled' })
  } finally {
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(false))
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false)
  }
})

test('local likes survive reload and produce personalized suggestions without repeating the liked title', async () => {
  await application.evaluate(() => { process.env.KOKOMOVIE_UI_FIXTURE_EMPTY = '0' })
  await page.evaluate(async () => {
    if (!window.electronAPI) throw new Error('Desktop preload bridge is required')
    await window.electronAPI.prefsSet({ language: 'en-US' })
    for (const row of await window.electronAPI.likesList()) {
      await window.electronAPI.likeSet({ contentId: row.content_id, contentType: row.content_type, liked: false })
    }
  })
  const base = page.url().split('#')[0]
  const contentId = '00000001-0000-4000-8000-000000000064'
  await page.goto(`${base}#/content/${contentId}`)
  await page.reload()
  const like = page.getByRole('button', { name: 'Like', exact: true })
  await expect(like).toBeEnabled()
  await like.click()
  await expect(page.getByRole('button', { name: 'Liked', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Liked', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await screenshot('personal-like-detail')
  await page.goto(`${base}#/browse`)
  const suggestions = page.locator('.km-content-row').filter({ has: page.getByRole('heading', { name: 'Picked for You', exact: true }) })
  await expect(suggestions).toBeVisible()
  await expect(suggestions.getByRole('button', { name: 'Fixture Movie 1-1', exact: true })).toHaveCount(0)
  expect(await suggestions.locator('.km-content-card').count()).toBeGreaterThan(0)
  await screenshot('personal-suggestions')
  await screenshot('personal-suggestions', 960, 768)
  await suggestions.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(visual, 'personal-suggestions-row-960.png'), animations: 'disabled' })
  await page.goto(`${base}#/content/${contentId}`)
  await page.getByRole('button', { name: 'Liked', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(async () => (await window.electronAPI!.likesList()).some(row => row.content_id === '00000001-0000-4000-8000-000000000064'))).toBe(false)
})
