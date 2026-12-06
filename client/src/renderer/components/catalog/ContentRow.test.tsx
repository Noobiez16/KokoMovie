// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ContentRow } from './ContentRow'
import type { ContentSummary } from '../../api/catalog'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const sampleItems: ContentSummary[] = Array.from({ length: 8 }, (_, idx) => ({
  id: `movie-${idx + 1}`,
  title: `Feature ${idx + 1}`,
  type: 'movie',
  releaseYear: 2026,
  s3Thumbnail: null,
  backdropUrl: null,
  rating: 'PG-13',
  imdbScore: '8.2',
  durationMins: 120,
  imdbId: `tt100${idx + 1}`,
  tmdbId: 100 + idx + 1,
  planMinimum: 'basic',
}))

describe('ContentRow carousel arrows', () => {
  let scrollToSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    scrollToSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      writable: true,
      value: scrollToSpy,
    })
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000)
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(3000)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
  })

  it('exposes arrow aria-labels and disables each arrow at its scroll edge', () => {
    const { container } = render(
      <MemoryRouter>
        <ContentRow title="Featured" items={sampleItems} />
      </MemoryRouter>,
    )

    const previous = screen.getByRole<HTMLButtonElement>('button', { name: 'Featured: common.previous' })
    const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Featured: common.next' })

    expect(previous.className).toContain('z-20')
    expect(previous.className).toContain('km-row-arrow')
    expect(previous.className).toContain('-mt-5')
    expect(previous.className).not.toContain('-translate-y-1/2')
    expect(next.className).toContain('km-row-arrow')
    expect(next.className).toContain('-mt-5')
    expect(next.className).not.toContain('-translate-y-1/2')
    expect(previous.disabled).toBe(true)
    expect(next.disabled).toBe(false)

    const track = container.querySelector('.km-row-track')!
    track.scrollLeft = 2000
    fireEvent.scroll(track)

    expect(previous.disabled).toBe(false)
    expect(next.disabled).toBe(true)
  })

  it('scrolls right and left on a single click and respects reduced motion', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <MemoryRouter>
        <ContentRow title="Featured" items={sampleItems} />
      </MemoryRouter>,
    )

    const next = screen.getByRole('button', { name: 'Featured: common.next' })
    await user.click(next)
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 850, behavior: 'smooth' })

    const track = container.querySelector('.km-row-track')!
    track.scrollLeft = 1000
    fireEvent(track, new Event('scrollend'))
    fireEvent.scroll(track)

    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const previous = screen.getByRole('button', { name: 'Featured: common.previous' })
    await user.click(previous)
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 150, behavior: 'auto' })
  })

  it('accumulates rapid stacked clicks clamped to maxScroll and resets on scrollend or fallback timeout', () => {
    vi.useFakeTimers()
    const { container } = render(
      <MemoryRouter>
        <ContentRow title="Featured" items={sampleItems} />
      </MemoryRouter>,
    )

    const next = screen.getByRole('button', { name: 'Featured: common.next' })
    fireEvent.click(next)
    fireEvent.click(next)
    fireEvent.click(next)

    expect(scrollToSpy.mock.calls).toEqual([
      [{ left: 850, behavior: 'smooth' }],
      [{ left: 1700, behavior: 'smooth' }],
      [{ left: 2000, behavior: 'smooth' }],
    ])

    const track = container.querySelector('.km-row-track')!
    track.scrollLeft = 1200
    act(() => {
      vi.advanceTimersByTime(450)
    })

    const previous = screen.getByRole('button', { name: 'Featured: common.previous' })
    fireEvent.click(previous)
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 350, behavior: 'smooth' })
  })
})
