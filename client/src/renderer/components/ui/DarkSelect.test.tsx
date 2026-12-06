// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DarkSelect, type DarkSelectOption } from './DarkSelect'

const OPTIONS: DarkSelectOption[] = [
  { value: 'G', label: 'G', badge: 'All' },
  { value: 'PG-13', label: 'PG-13' },
  { value: 'R', label: 'R' },
  { value: 'TV-MA', label: 'TV-MA' },
]

afterEach(() => {
  cleanup()
})

describe('DarkSelect', () => {
  it('renders a non-combobox listbox trigger and opens/selects on click', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <DarkSelect
        id="maturity-select"
        ariaLabel="Maturity rating"
        value="PG-13"
        options={OPTIONS}
        onChange={onChange}
      />,
    )

    expect(screen.queryByRole('combobox')).toBeNull()
    const trigger = screen.getByRole('button', { name: /Maturity rating/i })
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBeNull()

    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const listbox = screen.getByRole('listbox', { name: 'Maturity rating' })
    expect(listbox).toBeTruthy()
    expect(screen.getByRole('option', { name: 'PG-13' }).getAttribute('aria-selected')).toBe('true')

    await user.click(screen.getByRole('option', { name: 'TV-MA' }))
    expect(onChange).toHaveBeenCalledWith('TV-MA')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('supports keyboard navigation with ArrowDown, ArrowUp, Home, End, Enter, Space, and Escape', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <DarkSelect
        ariaLabel="Rating"
        value="PG-13"
        options={OPTIONS}
        onChange={onChange}
      />,
    )

    const trigger = screen.getByRole('button', { name: /Rating/i })
    trigger.focus()

    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeTruthy()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()

    await user.keyboard('{ArrowDown}')
    await user.keyboard('{End}')
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('TV-MA')
    expect(screen.queryByRole('listbox')).toBeNull()

    await user.keyboard(' ')
    expect(screen.getByRole('listbox')).toBeTruthy()
    await user.keyboard('{Home}')
    await user.keyboard(' ')
    expect(onChange).toHaveBeenLastCalledWith('G')
  })

  it('closes when clicking outside and respects disabled state', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    const { rerender } = render(
      <div>
        <button type="button">Outside</button>
        <DarkSelect ariaLabel="Rating" value="G" options={OPTIONS} onChange={onChange} />
      </div>,
    )

    await user.click(screen.getByRole('button', { name: /Rating/i }))
    expect(screen.getByRole('listbox')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Outside' }))
    expect(screen.queryByRole('listbox')).toBeNull()

    rerender(
      <DarkSelect ariaLabel="Rating" value="G" options={OPTIONS} onChange={onChange} disabled />,
    )

    const disabledTrigger = screen.getByRole('button', { name: /Rating/i })
    expect((disabledTrigger as HTMLButtonElement).disabled).toBe(true)
    await user.click(disabledTrigger)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})
