// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SettingsPage } from '../pages/Settings'
import { userApi } from '../api/user'
vi.mock('../components/layout/AppLayout', () => ({ AppLayout: ({ children }: any) => children }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }))
vi.mock('../i18n/LocaleBootstrap', () => ({ createBrowserLocaleDependencies: vi.fn() }))
vi.mock('../api/user', () => ({ userApi: { getPreferences: vi.fn().mockResolvedValue({ data: { language: 'en-US', subtitleDefault: null, autoplay: true, maturityRating: 'TV-MA', isKids: false, sourceDiscoveryMode: 'progressive' } }), updatePreferences: vi.fn().mockResolvedValue({ success: true }) } }))
const exportFile = vi.fn().mockResolvedValue({ cancelled: true })
const selectImport = vi.fn().mockResolvedValue({ cancelled: false, token: 'import-token', preview: { watchlist: 2, positions: 1, artwork: 0, watchlistConflicts: 0, positionConflicts: 0 } })
const applyImport = vi.fn().mockResolvedValue({ success: true })
function mount() { return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><SettingsPage /></QueryClientProvider>) }
beforeEach(() => { window.electronAPI = { getDefaultDownloadsDir: vi.fn().mockResolvedValue('Downloads'), exportLibraryFile: exportFile, selectLibraryImport: selectImport, applyLibraryImport: applyImport } as any })
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear() })
describe('Settings groups', () => {
  it('opens working import and export controls from Library', async () => {
    const user = userEvent.setup(); const { container } = mount()
    await screen.findByRole('heading', { name: 'settings.playback' })
    const indicator = container.querySelector('.km-notch-indicator')
    expect(indicator).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'nav.library' }))
    expect(container.querySelector('.km-notch-indicator')).toBe(indicator)
    expect(container.querySelectorAll('.km-notch-indicator')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'settings.portableLibrary' })).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'settings.includeArtwork' }))
    await user.click(screen.getByRole('button', { name: 'settings.export' }))
    expect(exportFile).toHaveBeenCalledWith({ includeArtwork: true })
    await user.click(screen.getByRole('button', { name: 'settings.import' }))
    await user.click(await screen.findByRole('button', { name: 'settings.mergeNewest' }))
    expect(applyImport).toHaveBeenCalledWith({ token: 'import-token', mode: 'merge' })
    await user.click(screen.getByRole('button', { name: 'ui.advanced' }))
    expect(container.querySelector('.km-notch-indicator')).toBe(indicator)
    expect(screen.queryByRole('button', { name: 'settings.import' })).toBeNull()
    expect(screen.getByRole('button', { name: 'settings.clearCache' })).toBeTruthy()
  })
  it('preserves Languages and Playback controls in preferences', async () => {
    const user = userEvent.setup(); mount()
    expect(await screen.findByRole('heading', { name: 'ui.languages' })).toBeTruthy()
    await user.click(screen.getAllByRole('combobox')[0])
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map(option => option.textContent)).toEqual(['English', 'Español', 'Français'])
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('switch', { name: 'settings.autoplay' }))
    await waitFor(() => expect(userApi.updatePreferences).toHaveBeenCalledWith({ autoplay: false }, 'local'))
  })
  it('ignores startup IPC resolutions after unmount without writing storage or throwing', async () => {
    let resolveDir!: (dir: string) => void
    let resolveAutoUpdate!: (enabled: boolean) => void
    let resolveCache!: (stats: { entries: number; bytes: number }) => void
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.electronAPI = {
      getDefaultDownloadsDir: vi.fn(() => new Promise((resolve) => { resolveDir = resolve })),
      getAutoUpdateEnabled: vi.fn(() => new Promise((resolve) => { resolveAutoUpdate = resolve })),
      getTmdbCacheStats: vi.fn(() => new Promise((resolve) => { resolveCache = resolve })),
    } as any
    try {
      const { unmount } = mount()
      unmount()
      resolveDir('Downloads/Late')
      resolveAutoUpdate(false)
      resolveCache({ entries: 10, bytes: 1024 })
      await Promise.resolve()
      await Promise.resolve()
      expect(localStorage.getItem('km_auto_update')).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})





