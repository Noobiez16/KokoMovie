import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

type UpdateState = 'idle' | 'available' | 'downloaded'

/**
 * Global toast that surfaces auto-update progress. The main process
 * (see client/src/main/updater.ts) downloads updates in the background and
 * emits `update:available` while downloading and `update:downloaded` once the
 * new version is staged. We show a subtle notice while downloading and a
 * "Restart & Install" prompt when it's ready.
 */
export function UpdateNotification() {
  const { t } = useTranslation()
  const [state, setState] = useState<UpdateState>('idle')
  const [version, setVersion] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState(false)

  useEffect(() => {
    const offAvailable = window.electronAPI?.onUpdateAvailable((v) => {
      if (v) setVersion(v)
      // Don't downgrade a "ready" notice back to "downloading".
      setState((s) => (s === 'downloaded' ? s : 'available'))
      setDismissed(false)
    })
    const offDownloaded = window.electronAPI?.onUpdateDownloaded((v) => {
      if (v) setVersion(v)
      setState('downloaded')
      setDismissed(false)
      setInstallError(false)
    })
    return () => {
      offAvailable?.()
      offDownloaded?.()
    }
  }, [])

  if (state === 'idle' || dismissed) return null

  const handleInstall = async () => {
    setInstalling(true)
    setInstallError(false)
    try {
      if (!window.electronAPI) throw new Error('Updater unavailable')
      await window.electronAPI.installUpdate()
    } catch {
      // quitAndInstall normally terminates the app; if it ever rejects, re-enable the button.
      setInstalling(false)
      setInstallError(true)
    }
  }

  const isReady = state === 'downloaded'

  // Always link the release notes / changelog. Point at the exact version's GitHub release
  // when known, otherwise the releases index.
  const REPO = 'https://github.com/Noobiez16/KokoMovie'
  const changelogUrl = version ? `${REPO}/releases/tag/v${version}` : `${REPO}/releases`

  return (
    <div className="km-toast-enter fixed bottom-6 right-6 z-[100] w-80 max-w-[calc(100vw-3rem)]">
      <div className="km-surface-glass overflow-hidden rounded-2xl p-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500/25 via-fuchsia-500/15 to-teal-400/15 text-violet-200">
            {isReady ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            ) : (
              <svg className="animate-spin motion-reduce:animate-none text-teal-300" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            )}
          </div>

          <div className="min-w-0 flex-1">
            {isReady ? (
              <>
                <p role="status" className="text-sm font-semibold text-white">
                  {version ? t('updates.versionReady', { version }) : t('updates.downloaded')}
                </p>
                <p className="mt-0.5 text-xs text-violet-200/75">
                  {t('updates.readyDescription')}
                </p>
                <a
                  href={changelogUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-teal-300/90 hover:text-teal-200 transition-colors"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                  </svg>
                  {t('updates.whatsNew')}
                </a>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleInstall}
                    disabled={installing}
                    className="km-btn-primary rounded-lg px-3.5 py-1.5 text-xs disabled:opacity-60"
                  >
                    {installing ? t('updates.restarting') : t('updates.install')}
                  </button>
                  <button
                    onClick={() => setDismissed(true)}
                    className="km-btn-ghost rounded-lg px-3 py-1.5 text-xs"
                  >
                    {t('updates.later')}
                  </button>
                </div>
                {installError && <p role="alert" className="mt-2 text-xs text-red-300">{t('updates.installError')}</p>}
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-white">
                  {version ? t('updates.downloadingVersion', { version }) : t('updates.downloading')}
                </p>
                <p className="mt-0.5 text-xs text-violet-200/75">
                  {t('updates.downloadingDescription')}
                </p>
                <progress aria-label={t('updates.downloading')} className="mt-2.5 block h-1.5 w-full overflow-hidden rounded-full accent-violet-400 motion-reduce:hidden" />
                <a
                  href={changelogUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-teal-300/90 hover:text-teal-200 transition-colors"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                  </svg>
                  {t('updates.whatsNew')}
                </a>
              </>
            )}
          </div>

          {!isReady && (
            <button
              onClick={() => setDismissed(true)}
              aria-label={t('updates.dismiss')}
              className="-mr-1 -mt-1 shrink-0 rounded-md p-1 text-violet-200/70 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
