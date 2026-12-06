// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { providersApi } from '../api/providers'
import { ProvidersPage } from './Providers'

vi.mock('../components/layout/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('../i18n', () => ({ default: {} }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { name?: string }) => options?.name ?? key }) }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('keeps other providers operable and preserves the state of a failed switch', async () => {
  vi.spyOn(providersApi, 'list').mockResolvedValue([
    { id: 'a', name: 'Provider A', enabled: false, circuitOpen: false, failures: 0 },
    { id: 'b', name: 'Provider B', enabled: true, circuitOpen: false, failures: 0 },
  ])
  let finish: (result: { ok: boolean }) => void = () => {}
  vi.spyOn(providersApi, 'toggle').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  render(<QueryClientProvider client={new QueryClient()}><ProvidersPage /></QueryClientProvider>)

  const first = await screen.findByRole<HTMLButtonElement>('switch', { name: 'Provider A' })
  const second = screen.getByRole<HTMLButtonElement>('switch', { name: 'Provider B' })
  fireEvent.click(first)
  await screen.findByRole('status')
  expect(first.disabled).toBe(true)
  expect(second.disabled).toBe(false)
  finish({ ok: false })
  expect((await screen.findByRole('alert')).textContent).toBe('common.failedToSave')
  expect(first.disabled).toBe(false)
  expect(first.getAttribute('aria-checked')).toBe('false')
})
