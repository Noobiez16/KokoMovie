// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../i18n'
import { AppLoadingScreen, INTRO_POST_LOADING_MS } from './AppLoadingScreen'

const originalMatchMedia = window.matchMedia

function mockReducedMotion(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

afterEach(async () => {
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  vi.restoreAllMocks()
  cleanup()
  await act(async () => {
    await i18n.changeLanguage('en-US')
  })
})

describe('AppLoadingScreen', () => {
  it('renders zero-text animated video intro with accessible status semantics', () => {
    mockReducedMotion(false)
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen />
      </I18nextProvider>,
    )

    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.getAttribute('aria-label')).toBe('Loading…')
    expect(status.getAttribute('data-testid')).toBe('km-app-loading-screen')
    expect(status.getAttribute('data-phase')).toBe('intro')
    expect(status.getAttribute('data-exiting')).toBeNull()
    expect(status.textContent?.trim() ?? '').toBe('')

    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByTestId('km-uiverse-loader')).toBeNull()
    expect(screen.queryByTestId('km-intro-loader')).toBeNull()

    const stage = screen.getByRole('img', { name: 'KokoMovie' })
    expect(stage.getAttribute('data-testid')).toBe('km-intro-palm')
    expect(container.querySelector('.km-intro-aura')).not.toBeNull()

    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video?.getAttribute('data-ready')).toBeNull()
    fireEvent.loadedData(video!)
    expect(video?.getAttribute('data-ready')).toBe('true')
    expect(video?.muted).toBe(true)
    expect(video?.autoplay).toBe(true)
    expect(video?.playsInline).toBe(true)
    expect(video?.getAttribute('poster')).toMatch(/koko-logo-mark\.png/)
  })

  it.each([
    ['es-ES', 'Cargando…'],
    ['fr-FR', 'Chargement…'],
  ] as const)('sets localized aria-label and keeps zero visible text for %s', async (locale, loadingLabel) => {
    mockReducedMotion(false)
    await act(async () => {
      await i18n.changeLanguage(locale)
    })

    render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen />
      </I18nextProvider>,
    )

    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.getAttribute('aria-label')).toBe(loadingLabel)
    expect(status.textContent?.trim() ?? '').toBe('')
    expect(screen.getByRole('img', { name: 'KokoMovie' })).toBeTruthy()
  })

  it('transitions from intro video to a 2000ms loading screen before invoking onComplete', () => {
    vi.useFakeTimers()
    mockReducedMotion(false)
    const onComplete = vi.fn()
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen onComplete={onComplete} />
      </I18nextProvider>,
    )

    const status = screen.getByTestId('km-app-loading-screen')
    expect(status.getAttribute('data-phase')).toBe('intro')
    const video = container.querySelector('video')
    expect(video).not.toBeNull()

    fireEvent.ended(video!)

    expect(status.getAttribute('data-phase')).toBe('loading')
    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/koko-logo-mark\.png/)
    const loader = screen.getByTestId('km-intro-loader')
    expect(loader.getAttribute('role')).toBe('progressbar')
    expect(loader.getAttribute('aria-label')).toBe('Loading…')
    expect(status.textContent?.trim() ?? '').toBe('')
    expect(onComplete).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(INTRO_POST_LOADING_MS - 1)
    })
    expect(onComplete).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('skips cleanly via click or keyboard in both intro and loading phases and cleans timers on unmount', () => {
    vi.useFakeTimers()
    mockReducedMotion(false)

    const onIntroClickSkip = vi.fn()
    const first = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen onComplete={onIntroClickSkip} />
      </I18nextProvider>,
    )
    fireEvent.click(screen.getByTestId('km-app-loading-screen'))
    expect(onIntroClickSkip).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    first.unmount()

    const onLoadingSkip = vi.fn()
    const second = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen onComplete={onLoadingSkip} />
      </I18nextProvider>,
    )
    fireEvent.ended(second.container.querySelector('video')!)
    expect(screen.getByTestId('km-app-loading-screen').getAttribute('data-phase')).toBe('loading')
    expect(vi.getTimerCount()).toBe(1)

    second.rerender(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen exiting onComplete={onLoadingSkip} />
      </I18nextProvider>,
    )
    expect(screen.getByTestId('km-app-loading-screen').getAttribute('data-exiting')).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onLoadingSkip).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    act(() => {
      vi.advanceTimersByTime(INTRO_POST_LOADING_MS)
    })
    expect(onLoadingSkip).toHaveBeenCalledTimes(1)
    second.unmount()

    const onUnmountSkip = vi.fn()
    const third = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen onComplete={onUnmountSkip} />
      </I18nextProvider>,
    )
    fireEvent.ended(third.container.querySelector('video')!)
    expect(vi.getTimerCount()).toBe(1)
    third.unmount()
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      vi.advanceTimersByTime(INTRO_POST_LOADING_MS)
    })
    expect(onUnmountSkip).not.toHaveBeenCalled()
  })

  it('falls back to static emblem on video error or reduced motion preference', () => {
    mockReducedMotion(false)
    const { container, unmount } = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen />
      </I18nextProvider>,
    )

    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    fireEvent.error(video!)
    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/koko-logo-mark\.png/)
    expect(screen.getByTestId('km-app-loading-screen').getAttribute('data-phase')).toBe('loading')
    unmount()

    mockReducedMotion(true)
    const reduced = render(
      <I18nextProvider i18n={i18n}>
        <AppLoadingScreen />
      </I18nextProvider>,
    )
    expect(reduced.container.querySelector('video')).toBeNull()
    expect(reduced.container.querySelector('img')?.getAttribute('src')).toMatch(/koko-logo-mark\.png/)
  })
})
