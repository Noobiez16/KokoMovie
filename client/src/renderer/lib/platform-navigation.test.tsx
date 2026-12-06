// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Link, MemoryRouter, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppLayout } from '../components/layout/AppLayout'
import { GlobalSearch } from '../components/layout/GlobalSearch'
import { LibraryMenu } from '../components/layout/LibraryMenu'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../api/user', () => ({ userApi: { getPreferences: vi.fn().mockResolvedValue({ success: true, data: { maturityRating: 'TV-MA' } }) } }))
vi.mock('../api/catalog', () => ({ catalogApi: { search: vi.fn() } }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals() })
function Contents() {
  const location = useLocation()
  return <><output data-testid="location">{location.pathname + location.search}</output>{location.pathname === '/search' && <GlobalSearch />}<button>Outside</button></>
}
function setup(path = '/browse', state?: unknown) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: path.includes('?') ? '?' + path.split('?')[1] : '', state }]}><AppLayout><Contents /></AppLayout></MemoryRouter></QueryClientProvider>)
}
describe('platform navigation', () => {
  it('uses the SVG logo as the only Home link', async () => {
    setup('/history?tab=list')
    const home = screen.getByRole('link', { name: 'nav.home' })
    expect(home.querySelector('img')?.getAttribute('src')).toMatch(/koko-logo-mark\.png/)
    expect(home.textContent).toBe('')
    expect(within(screen.getByRole('navigation', { name: 'ui.mainNavigation' })).getAllByRole('link').map(link => link.textContent)).toEqual(['nav.movies', 'nav.series', 'nav.library'])
    await userEvent.click(home)
    expect(screen.getByTestId('location').textContent).toBe('/browse')
    expect(home.getAttribute('aria-current')).toBe('page')
  })
  it('moves focus to main content without replacing the desktop route fragment', () => {
    setup('/movies')
    expect(fireEvent.click(screen.getByRole('link', { name: 'ui.skipContent' }))).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('main'))
    expect(screen.getByTestId('location').textContent).toBe('/movies')
  })
  it('cancels the closing timer when reopened before 140ms', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const scheduled = vi.spyOn(globalThis, 'setTimeout')
    const cancelled = vi.spyOn(globalThis, 'clearTimeout')
    const { container } = render(<MemoryRouter><LibraryMenu /></MemoryRouter>)
    const toggle = screen.getByRole('button', { name: 'ui.libraryMenu' })
    fireEvent.click(toggle)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(container.querySelector('.km-menu-panel')?.getAttribute('data-closing')).toBe('true')
    const closeCall = scheduled.mock.calls.findIndex(([, delay]) => delay === 140)
    expect(closeCall).toBeGreaterThanOrEqual(0)
    const closeTimer = scheduled.mock.results[closeCall].value
    cancelled.mockClear()
    act(() => vi.advanceTimersByTime(80))
    fireEvent.click(toggle)
    expect(cancelled).toHaveBeenCalledWith(closeTimer)
    act(() => vi.advanceTimersByTime(140))
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('link', { name: 'nav.library' })).toBeTruthy()
    expect(container.querySelector('.km-menu-panel')?.getAttribute('data-closing')).toBe('false')
  })
  it('clears the closing panel and timer immediately on navigation', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const scheduled = vi.spyOn(globalThis, 'setTimeout')
    const cancelled = vi.spyOn(globalThis, 'clearTimeout')
    const { container } = render(<MemoryRouter><LibraryMenu /><Contents /><Link to="/downloads">Navigate</Link></MemoryRouter>)
    const toggle = screen.getByRole('button', { name: 'ui.libraryMenu' })
    fireEvent.click(toggle)
    fireEvent.keyDown(document, { key: 'Escape' })
    const closeCall = scheduled.mock.calls.findIndex(([, delay]) => delay === 140)
    expect(closeCall).toBeGreaterThanOrEqual(0)
    const closeTimer = scheduled.mock.results[closeCall].value
    cancelled.mockClear()
    fireEvent.click(screen.getByRole('link', { name: 'Navigate' }))
    expect(screen.getByTestId('location').textContent).toBe('/downloads')
    expect(container.querySelector('.km-menu-panel')).toBeNull()
    expect(cancelled).toHaveBeenCalledWith(closeTimer)
    act(() => vi.advanceTimersByTime(140))
    expect(container.querySelector('.km-menu-panel')).toBeNull()
  })
  it('cancels a closing timer on unmount before mounting a new disclosure', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const scheduled = vi.spyOn(globalThis, 'setTimeout')
    const cancelled = vi.spyOn(globalThis, 'clearTimeout')
    const { unmount } = render(<MemoryRouter><LibraryMenu /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'ui.libraryMenu' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    const closeCall = scheduled.mock.calls.findIndex(([, delay]) => delay === 140)
    expect(closeCall).toBeGreaterThanOrEqual(0)
    const closeTimer = scheduled.mock.results[closeCall].value
    cancelled.mockClear()
    unmount()
    expect(cancelled).toHaveBeenCalledWith(closeTimer)
    render(<MemoryRouter><LibraryMenu /></MemoryRouter>)
    const toggle = screen.getByRole('button', { name: 'ui.libraryMenu' })
    fireEvent.click(toggle)
    act(() => vi.advanceTimersByTime(140))
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('link', { name: 'nav.library' })).toBeTruthy()
  })
  it('reveals one library destination for both list and history deep links', async () => {
    const user = userEvent.setup(); const { container } = setup('/history?tab=list')
    await user.click(screen.getByRole('button', { name: 'ui.libraryMenu' }))
    const menu = within(container.querySelector<HTMLElement>('.km-menu-panel')!)
    for (const [label, href] of [['nav.library', '/history'], ['catalog.continueWatching', '/continue-watching'], ['nav.downloads', '/downloads'], ['nav.providers', '/providers'], ['nav.settings', '/settings']]) {
      expect(menu.getByRole('link', { name: label }).getAttribute('href')).toBe(href)
    }
    expect(menu.getByRole('link', { name: 'nav.library' }).getAttribute('aria-current')).toBe('page')
    expect(menu.queryByRole('link', { name: 'nav.history' })).toBeNull()
  })
  it('returns focus after Escape closes the disclosure', async () => {
    const user = userEvent.setup(); const { container } = setup()
    const toggle = screen.getByRole('button', { name: 'ui.libraryMenu' })
    await user.click(toggle); await user.tab(); await user.keyboard('{Escape}')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle)
    expect(container.querySelector('.km-menu-panel')?.getAttribute('aria-hidden')).toBe('true')
  })
  it('closes on outside interaction and navigation', async () => {
    const user = userEvent.setup(); setup()
    const toggle = screen.getByRole('button', { name: 'ui.libraryMenu' })
    await user.click(toggle); await user.click(screen.getByText('Outside'))
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await user.click(toggle); await user.click(screen.getByRole('link', { name: 'nav.downloads' }))
    expect(screen.getByTestId('location').textContent).toBe('/downloads')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })
  it.each([['/movies', undefined, 'nav.movies'], ['/series', undefined, 'nav.series'], ['/content/00000002-0000-4000-8000-00000000002a', undefined, 'nav.series'], ['/content/42', { tmdbType: 'movie' }, 'nav.movies']])('marks the primary destination for %s', (path, state, label) => {
    setup(path as string, state)
    expect(screen.getByRole('link', { name: label as string }).getAttribute('aria-current')).toBe('page')
  })
  it.each([
    ['/content/00000001-0000-4000-8000-00000000002a', undefined, 'nav.movies'],
    ['/content/00000002-0000-4000-8000-00000000002a', undefined, 'nav.series'],
    ['/content/local-movie', { tmdbType: 'movie' }, 'nav.movies'],
    ['/content/local-series', { tmdbType: 'tv' }, 'nav.series'],
    ['/content/local-unknown', undefined, undefined],
  ])('shares detail active state in desktop and disclosure for %s', async (path, state, activeLabel) => {
    const user = userEvent.setup(); setup(path, state)
    await user.click(screen.getByRole('button', { name: 'ui.libraryMenu' }))
    const navigations = screen.getAllByRole('navigation', { name: 'ui.mainNavigation' })
    expect(navigations).toHaveLength(2)
    for (const navigation of navigations) {
      expect(within(navigation).queryByRole('link', { name: 'nav.home' })).toBeNull()
      for (const label of ['nav.movies', 'nav.series', 'nav.library']) {
        expect(within(navigation).getByRole('link', { name: label }).getAttribute('aria-current')).toBe(label === activeLabel ? 'page' : null)
      }
    }
  })
  it('opens inline search from the shell button without changing the route', async () => {
    const user = userEvent.setup(); setup()
    expect(screen.queryByRole('searchbox')).toBeNull()
    const search = screen.getByRole('button', { name: 'nav.search' })
    expect(search.querySelector('kbd')).toBeNull()
    await user.click(search)
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    expect(screen.getByTestId('location').textContent).toBe('/browse')
    expect(document.activeElement).toBe(screen.getByRole('combobox'))
  })
  it.each(['{Control>}k{/Control}', '{Meta>}k{/Meta}'])('opens and focuses inline Search with %s', async (keys) => {
    const user = userEvent.setup(); setup()
    await user.keyboard(keys)
    expect(screen.getByTestId('location').textContent).toBe('/browse')
    expect(document.activeElement).toBe(screen.getByRole('combobox'))
    await user.click(screen.getByText('Outside')); await user.keyboard(keys)
    expect(document.activeElement).toBe(screen.getByRole('combobox'))
  })
  it('encodes search text and preserves selected type while resetting page', async () => {
    const user = userEvent.setup(); setup('/search?q=Alien&type=movie&page=2')
    const input = screen.getByRole('searchbox')
    expect((input as HTMLInputElement).value).toBe('Alien')
    await user.clear(input); await user.type(input, 'Wall-E & friends{Enter}')
    expect(screen.getByTestId('location').textContent).toBe('/search?q=Wall-E+%26+friends&type=movie')
    expect((input as HTMLInputElement).value).toBe('Wall-E & friends')
  })
  it('crossfades the transparent hover video over the static logo on hover and skips it under reduced motion', () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
    try {
      setup('/movies')
      const home = screen.getByRole('link', { name: 'nav.home' })
      expect(home.querySelector('video')).toBeNull()
      fireEvent.mouseEnter(home)
      const hoverVideo = home.querySelector('video')
      expect(hoverVideo).not.toBeNull()
      expect(hoverVideo?.getAttribute('src')).toMatch(/koko-logo-hover\.webm/)
      expect(hoverVideo?.muted).toBe(true)
      expect(hoverVideo?.loop).toBe(true)
      fireEvent.playing(hoverVideo!)
      expect(home.getAttribute('data-hover-playing')).toBe('true')
      fireEvent.mouseLeave(home)
      expect(home.querySelector('video')).toBeNull()
      expect(home.getAttribute('data-hover-playing')).toBeNull()

      cleanup()
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia
      setup('/movies')
      const reducedHome = screen.getByRole('link', { name: 'nav.home' })
      fireEvent.mouseEnter(reducedHome)
      expect(reducedHome.querySelector('video')).toBeNull()
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })
})
