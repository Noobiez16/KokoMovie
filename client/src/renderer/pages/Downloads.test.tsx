// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { downloadsApi, type DownloadItem } from '../api/downloads'
import { DownloadsPage } from './Downloads'

vi.mock('../components/layout/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('../components/layout/LibraryNav', () => ({ LibraryNav: () => null }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const item: DownloadItem = {
  id: 'download-a', content_id: 'movie-a', episode_id: null, title: 'First movie', content_type: 'movie',
  thumbnail_url: null, duration_mins: null, status: 'downloading', progress_percent: 42, can_pause: true,
  download_speed_kbps: 0, total_segments: 0, completed_segments: 0, downloaded_bytes: 512, total_bytes: 1024,
  manifest_path: null, downloaded_at: null, expires_at: '', error_message: null,
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('keeps a transfer and its progress visible when cancel fails, and leaves other transfers operable', async () => {
  vi.spyOn(downloadsApi, 'list').mockResolvedValue([item, { ...item, id: 'download-b', title: 'Second movie' }])
  let rejectCancel: (result: boolean) => void = () => {}
  const cancel = vi.spyOn(downloadsApi, 'cancel').mockImplementation(() => new Promise((resolve) => { rejectCancel = resolve }))
  render(<DownloadsPage />)

  const first = await screen.findByRole('article', { name: 'First movie' })
  const second = screen.getByRole('article', { name: 'Second movie' })
  expect(within(first).getByRole('progressbar').getAttribute('value')).toBe('42')
  const cancelButton = within(first).getByRole<HTMLButtonElement>('button', { name: 'common.cancel' })
  fireEvent.click(cancelButton)
  expect(cancelButton.disabled).toBe(true)
  expect(within(second).getByRole<HTMLButtonElement>('button', { name: 'common.cancel' }).disabled).toBe(false)
  rejectCancel(false)

  await waitFor(() => expect(within(first).getByRole('alert').textContent).toBe('downloads.actionFailed'))
  expect(within(first).getByText('downloads.status.downloading')).toBeTruthy()
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(cancelButton.disabled).toBe(false)
})

it('only removes a completed download after a confirmed, successful deletion', async () => {
  vi.spyOn(downloadsApi, 'list').mockResolvedValue([{ ...item, status: 'completed' }])
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const deleteDownload = vi.spyOn(downloadsApi, 'delete').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<DownloadsPage />)

  const title = await screen.findByText('First movie')
  const deleteButton = screen.getByRole('button', { name: 'common.delete' })
  fireEvent.click(deleteButton)
  expect(confirm).toHaveBeenCalled()
  expect(deleteDownload).not.toHaveBeenCalled()
  fireEvent.click(deleteButton)
  await screen.findByRole('alert')
  expect(title.isConnected).toBe(true)
  fireEvent.click(deleteButton)
  await waitFor(() => expect(title.isConnected).toBe(false))
})
