// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { LibraryMenu } from '../layout/LibraryMenu'
import { FloatingNotchTabBar } from './FloatingNotchTabBar'
import { SpinSwapIcon } from './SpinSwapIcon'
import { ToggleSwitch } from './ToggleSwitch'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function MenuLocationDisplay() {
  const location = useLocation()
  return <output data-testid="menu-location">{location.pathname}</output>
}

describe('Motion primitives', () => {
  it('moves one indicator between tabs without a second decoration or timer', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const onSelect = vi.fn()
    const items = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }]
    const { container, rerender } = render(
      <FloatingNotchTabBar items={items} activeId="one" onSelect={onSelect} />,
    )

    const indicator = container.querySelector('.km-notch-indicator')
    expect(indicator).toBeTruthy()
    expect(indicator?.getAttribute('aria-hidden')).toBe('true')
    const second = screen.getByRole('button', { name: 'Two' })
    fireEvent.click(second)
    expect(onSelect).toHaveBeenCalledWith('two')

    rerender(<FloatingNotchTabBar items={items} activeId="two" onSelect={onSelect} />)
    expect(container.querySelector('.km-notch-indicator')).toBe(indicator)
    expect(second.getAttribute('aria-pressed')).toBe('true')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('FloatingNotchTabBar supports tablist semantics and Arrow/Home/End roving focus', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const items = [
      { id: 's1', label: 'Season 1', elementId: 'season-tab-1', ariaControls: 'season-panel-1' },
      { id: 's2', label: 'Season 2', elementId: 'season-tab-2', ariaControls: 'season-panel-2' },
      { id: 's3', label: 'Season 3', elementId: 'season-tab-3', ariaControls: 'season-panel-3' },
    ]

    render(
      <FloatingNotchTabBar
        items={items}
        activeId="s1"
        onSelect={onSelect}
        semantics="tablist"
        ariaLabel="Seasons"
      />,
    )

    expect(screen.getByRole('tablist', { name: 'Seasons' })).toBeTruthy()
    const first = screen.getByRole('tab', { name: 'Season 1' })
    const second = screen.getByRole('tab', { name: 'Season 2' })
    const third = screen.getByRole('tab', { name: 'Season 3' })

    first.focus()
    await user.keyboard('{ArrowRight}')
    expect(onSelect).toHaveBeenCalledWith('s2')
    expect(document.activeElement).toBe(second)

    await user.keyboard('{End}')
    expect(onSelect).toHaveBeenLastCalledWith('s3')
    expect(document.activeElement).toBe(third)

    await user.keyboard('{Home}')
    expect(onSelect).toHaveBeenLastCalledWith('s1')
    expect(document.activeElement).toBe(first)

    await user.keyboard('{ArrowLeft}')
    expect(onSelect).toHaveBeenLastCalledWith('s3')
    expect(document.activeElement).toBe(third)
  })

  it('replaces the glyph on a state change without duplicating it or scheduling cleanup', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { container, rerender } = render(<SpinSwapIcon iconKey="closed">Open</SpinSwapIcon>)

    rerender(<SpinSwapIcon iconKey="open">Close</SpinSwapIcon>)
    expect(container.textContent).toBe('Close')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('toggles the named switch and moves one thumb with the controlled state', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(<ToggleSwitch checked={false} onChange={onChange} label="Autoplay" />)

    const button = screen.getByRole('switch', { name: 'Autoplay' })
    const thumb = button.querySelector('.km-switch-thumb')
    button.focus()
    await user.keyboard(' ')
    expect(onChange).toHaveBeenCalledWith(true)

    rerender(<ToggleSwitch checked onChange={onChange} label="Autoplay" />)
    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(button.querySelector('.km-switch-thumb')).toBe(thumb)
    expect(button.children).toHaveLength(1)
    expect(document.activeElement).toBe(button)
  })

  it('LibraryMenu renders SVG shortcuts and handles Changelog, Escape focus, outside dismiss, and 140ms closing', async () => {
    const user = userEvent.setup()
    const helpSpy = vi.fn()
    window.addEventListener('kokomovie:help', helpSpy)

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/history']}>
          <MenuLocationDisplay />
          <button type="button">Outside</button>
          <LibraryMenu />
        </MemoryRouter>
      </I18nextProvider>,
    )

    const toggle = screen.getByRole('button', { name: 'Library and tools' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    await user.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('data-open')).toBe('true')

    const panel = container.querySelector('.km-menu-panel.km-grid-pop-panel')
    expect(panel).toBeTruthy()
    const shortcuts = panel?.querySelectorAll('.km-grid-pop-grid > .km-grid-tile')
    expect(shortcuts).toHaveLength(5)
    expect(Array.from(shortcuts ?? []).every(shortcut => shortcut.querySelector('svg'))).toBe(true)

    expect(screen.getByRole('link', { name: 'Library' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Continue Watching' }).getAttribute('href')).toBe('/continue-watching')
    expect(screen.getByRole('link', { name: 'Downloads' }).getAttribute('href')).toBe('/downloads')
    expect(screen.getByRole('link', { name: 'Providers' }).getAttribute('href')).toBe('/providers')
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')

    await user.click(screen.getByRole('button', { name: 'Changelog' }))
    expect(helpSpy).toHaveBeenCalledTimes(1)

    await user.click(toggle)
    await user.keyboard('{Escape}')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle)
    expect(container.querySelector('.km-menu-panel')?.getAttribute('data-closing')).toBe('true')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }))
    expect(container.querySelector('.km-menu-panel')?.getAttribute('data-closing')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(140)
    })
    expect(container.querySelector('.km-menu-panel')).toBeNull()

    window.removeEventListener('kokomovie:help', helpSpy)
  })
})
