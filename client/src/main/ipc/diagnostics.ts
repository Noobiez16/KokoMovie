import { BrowserWindow, dialog, ipcMain } from 'electron'
import { randomUUID } from 'crypto'
import { writeFileSync } from 'fs'
import { z } from 'zod'
import { trustedIpcHandler } from './security.js'
import { buildDiagnosticReport, writeDiagnosticEvent, type DiagnosticReport } from '../diagnostics.js'

const MAX_PENDING_PREVIEWS = 10
const PREVIEW_TTL_MS = 10 * 60 * 1000
const pending = new Map<string, { report: DiagnosticReport; expiresAt: number; timer: ReturnType<typeof setTimeout> }>()
const tokenSchema = z.object({ token: z.string().uuid() }).strict()
function parentWindow(): BrowserWindow | undefined { return BrowserWindow.getAllWindows()[0] }

function deletePendingPreview(token: string): void {
  const entry = pending.get(token)
  if (!entry) return
  clearTimeout(entry.timer)
  pending.delete(token)
}

function pruneExpiredPreviews(now = Date.now()): void {
  for (const [token, entry] of pending) {
    if (entry.expiresAt < now) deletePendingPreview(token)
  }
}

export function registerDiagnosticsIpc(): void {
  ipcMain.handle('diagnostics:preview', trustedIpcHandler(() => {
    const now = Date.now()
    pruneExpiredPreviews(now)
    while (pending.size >= MAX_PENDING_PREVIEWS) {
      const oldest = pending.keys().next().value
      if (oldest === undefined) break
      deletePendingPreview(oldest)
    }
    const report = buildDiagnosticReport()
    const token = randomUUID()
    const timer = setTimeout(() => pending.delete(token), PREVIEW_TTL_MS)
    timer.unref?.()
    pending.set(token, { report, expiresAt: now + PREVIEW_TTL_MS, timer })
    writeDiagnosticEvent('diagnostics', 'report-previewed')
    return { token, report }
  }))
  ipcMain.handle('diagnostics:save', trustedIpcHandler(async (_event, input: unknown) => {
    pruneExpiredPreviews()
    const { token } = tokenSchema.parse(input)
    const entry = pending.get(token)
    deletePendingPreview(token)
    if (!entry || entry.expiresAt < Date.now()) throw new Error('Diagnostic preview expired. Prepare it again.')
    const options = {
      title: 'Save KokoMovie Diagnostic Report',
      defaultPath: 'KokoMovie-Diagnostics-' + new Date().toISOString().slice(0, 10) + '.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    }
    const result = parentWindow() ? await dialog.showSaveDialog(parentWindow()!, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { cancelled: true }
    writeFileSync(result.filePath, JSON.stringify(entry.report, null, 2) + '\n', 'utf8')
    writeDiagnosticEvent('diagnostics', 'report-saved')
    return { cancelled: false }
  }))
}
