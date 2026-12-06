// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadsApi } from '../../api/downloads'
import { providersApi } from '../../api/providers'
import type { Episode } from '../../api/catalog'
import { usePlayerStore } from '../../store/player'
import { PlayerHost } from './PlayerHost'

const episode = { id: 'second', episodeNumber: 2 } as Episode

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../store/auth', () => ({ useAuthStore: () => ({ activeProfile: null }) }))
vi.mock('../../api/downloads', () => ({
  downloadsApi: { getManifest: vi.fn() },
}))
vi.mock('../../api/providers', () => ({
  providersApi: { getFirstStream: vi.fn(), cancelSearch: vi.fn().mockResolvedValue({ ok: true }), onStreamsCollected: () => () => {} },
  torrentApi: {},
}))
vi.mock('@tanstack/react-query', () => {
  const titles = new Map(['old-title', 'new-title'].map((id) => [id, { data: { id, title: id, type: 'series', seasons: [] } }]))
  return { useQuery: ({ queryKey }: { queryKey: string[] }) => ({ data: queryKey[0] === 'content' ? titles.get(queryKey[1]) : undefined }) }
})
vi.mock('./VideoPlayer', () => ({
  VideoPlayer: ({ onNextEpisode, session }: { onNextEpisode: (episode: Episode) => void; session: { manifestUrl: string } }) => {
    if (session.manifestUrl.endsWith('/broken.mp4')) throw new TypeError('Failed to fetch dynamically imported module')
    return <button type="button" onClick={() => onNextEpisode(episode)}>{session.manifestUrl}</button>
  },
}))

afterEach(() => {
  cleanup()
  usePlayerStore.getState().stop()
  vi.clearAllMocks()
})

const nextStream = { providerId: 'provider', streams: [{ url: 'https://fixture.invalid/second.mp4' }] } as Awaited<ReturnType<typeof providersApi.getFirstStream>>
const originalUrl = 'https://fixture.invalid/first.mp4'

it('contains a player load failure and leaves the surrounding app usable', async () => {
  usePlayerStore.getState().play({ contentId: 'old-title', streamUrl: 'https://fixture.invalid/broken.mp4' })
  render(<><button type="button">Catalog</button><PlayerHost /></>)
  const error = await screen.findByRole('alert')
  expect(error.textContent).toContain('player.moduleLoadFailed')
  expect(screen.getByRole('button', { name: 'player.reloadApp' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'common.back' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('button', { name: 'Catalog' })).toBeTruthy()
  expect(usePlayerStore.getState().request).toBeNull()

  act(() => { usePlayerStore.getState().play({ contentId: 'old-title', streamUrl: originalUrl }) })
  expect(await screen.findByRole('button', { name: originalUrl })).toBeTruthy()
})

async function beginDiscovery() {
  let resolveSearch!: (value: typeof nextStream) => void
  vi.mocked(providersApi.getFirstStream).mockImplementationOnce(() => new Promise((resolve) => { resolveSearch = resolve }))
  usePlayerStore.getState().play({ contentId: 'old-title', episodeId: 'first', streamUrl: originalUrl })
  render(<PlayerHost />)
  fireEvent.click(await screen.findByRole('button', { name: originalUrl }))
  const searchId = vi.mocked(providersApi.getFirstStream).mock.calls[0]?.[1]
  expect(searchId).toEqual(expect.any(String))
  return { resolveSearch, searchId }
}

describe('next episode discovery ownership', () => {
  it.each(['replaced', 'closed'])('cancels only the pending search when playback is %s', async (outcome) => {
    const { resolveSearch, searchId } = await beginDiscovery()
    const replacement = { contentId: 'new-title', streamUrl: 'https://fixture.invalid/new.mp4' }
    act(() => {
      const state = usePlayerStore.getState()
      if (outcome === 'replaced') state.play(replacement)
      else state.stop()
    })
    expect(providersApi.cancelSearch).toHaveBeenCalledExactlyOnceWith(searchId)
    await act(async () => { resolveSearch(nextStream) })
    expect(usePlayerStore.getState().request).toEqual(outcome === 'replaced' ? replacement : null)
  })

  it('keeps progressive discovery running once its search ID transfers to the next episode', async () => {
    const { resolveSearch, searchId } = await beginDiscovery()
    await act(async () => { resolveSearch(nextStream) })
    expect(usePlayerStore.getState().request).toMatchObject({ contentId: 'old-title', episodeId: episode.id, searchId })
    expect(providersApi.cancelSearch).not.toHaveBeenCalled()
  })
})

describe('PlayerHost unmount and pointer cleanup', () => {
  it('ignores stale offline manifest responses after unmount without leaking blob URLs and revokes old ones on switch', async () => {
    let resolveManifest!: (value: Awaited<ReturnType<typeof downloadsApi.getManifest>>) => void
    vi.mocked(downloadsApi.getManifest)
      .mockResolvedValueOnce({ manifestContent: '#EXTM3U\n#EXTINF:1,\nseg.ts', drmKeyId: null, subtitles: [] })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveManifest = resolve }))

    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    const createSpy = vi.fn(() => 'blob:offline-1')
    const revokeSpy = vi.fn()
    URL.createObjectURL = createSpy
    URL.revokeObjectURL = revokeSpy

    try {
      usePlayerStore.getState().play({ contentId: 'old-title', offlineId: 'offline-1' })
      const view = render(<PlayerHost />)
      await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1))
      expect(await screen.findByRole('button', { name: 'blob:offline-1' })).toBeTruthy()

      // Switching away from offline playback should immediately revoke the prior blob URL.
      act(() => { usePlayerStore.getState().play({ contentId: 'old-title', streamUrl: originalUrl }) })
      await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith('blob:offline-1'))

      // Unmounting while a second offline manifest load is in flight must not create a dangling blob URL.
      act(() => { usePlayerStore.getState().play({ contentId: 'old-title', offlineId: 'offline-2' }) })
      view.unmount()
      await act(async () => {
        resolveManifest({ manifestContent: '#EXTM3U\n#EXTINF:1,\nseg2.ts', drmKeyId: null, subtitles: [] })
      })
      expect(createSpy).toHaveBeenCalledTimes(1)
    } finally {
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('removes window pointer listeners if unmounted mid-PiP drag or resize', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    usePlayerStore.getState().play({ contentId: 'old-title', streamUrl: originalUrl })
    usePlayerStore.getState().enterPip()
    const view = render(<PlayerHost />)

    const resizeGrip = await screen.findByTitle('player.resize')
    const dragBar = screen.getByTitle('player.expand').parentElement!.parentElement!
    fireEvent.pointerDown(resizeGrip, { clientX: 100 })
    fireEvent.pointerDown(dragBar, { clientX: 100, clientY: 100 })
    removeSpy.mockClear()

    view.unmount()
    const removedTypes = removeSpy.mock.calls.map(([eventType]) => eventType)
    expect(removedTypes.filter((t) => t === 'pointermove').length).toBeGreaterThanOrEqual(2)
    expect(removedTypes.filter((t) => t === 'pointerup').length).toBeGreaterThanOrEqual(2)
    expect(removedTypes.filter((t) => t === 'pointercancel').length).toBeGreaterThanOrEqual(2)
    removeSpy.mockRestore()
  })
})
