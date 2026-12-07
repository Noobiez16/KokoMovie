import { useState, useEffect, useCallback, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSettingsStore } from '../store/settings'
import { userApi, type Preferences } from '../api/user'
import { libraryPortabilityApi, type LibraryImportSelection } from '../api/library-portability'
import { LOCAL_PROFILE } from '../lib/local-identity'
import { AppLayout } from '../components/layout/AppLayout'
import tmdbLogo from '../assets/tmdb/tmdb-logo.svg'
import { ToggleSwitch } from '../components/ui/ToggleSwitch'
import { LanguageSelect } from '../components/ui/LanguageSelect'
import { DarkSelect } from '../components/ui/DarkSelect'
import { ListRowSkeleton } from '../components/ui/Skeleton'
import { SpinSwapIcon } from '../components/ui/SpinSwapIcon'
import { FloatingNotchTabBar } from '../components/ui/FloatingNotchTabBar'
import { useTranslation } from 'react-i18next'
import { normalizeLocale, type AppLocale } from '../../main/locales'
import { applyLocale } from '../i18n/locale-controller'
import { createBrowserLocaleDependencies } from '../i18n/LocaleBootstrap'

const RATINGS = ['G', 'PG', 'PG-13', 'R', 'TV-MA'] as const

// ─── Reusable Components ─────────────────────────────────────────────────────

function SectionCard({ icon, title, children, className = '' }: {
  icon: React.ReactNode
  title: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`min-w-0 rounded-xl bg-[var(--km-panel)] p-5 sm:p-6 ${className}`}>
      <div className="mb-5 flex items-center gap-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-km-accent/[.12] text-[var(--km-accent-hover)]">{icon}</span>
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function SettingRow({ label, description, controlId, children }: {
  label: string
  description?: string
  controlId?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--km-control)] pt-4">
      <div className="min-w-0 flex-1 basis-48">
        {controlId ? <label htmlFor={controlId} className="text-sm font-medium">{label}</label> : <p className="text-sm font-medium">{label}</p>}
        {description && <p id={controlId && `${controlId}-description`} className="mt-0.5 text-xs leading-relaxed text-[var(--km-text-muted)]">{description}</p>}
      </div>
      <div className="min-w-0 max-w-full">{children}</div>
    </div>
  )
}

function SaveToast({ status }: { status: 'idle' | 'saving' | 'saved' | 'error' }) {
  const { t } = useTranslation()
  if (status === 'idle') return null
  return (
    <div role={status === 'error' ? 'alert' : 'status'} className={`km-surface-glass km-toast-enter fixed bottom-6 right-6 z-50 px-5 py-3 rounded-xl text-sm font-medium flex items-center gap-2.5 ${
      status === 'saved' ? 'text-teal-200' :
      status === 'error' ? 'text-red-200' :
      'text-violet-100'
    }`}>
      {status === 'saved' && (
        <>
          <svg className="w-4 h-4 text-teal-300 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          {t('settings.settingsSaved')}
        </>
      )}
      {status === 'error' && (
        <>
          <svg className="w-4 h-4 text-red-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
          {t('common.failedToSave')}
        </>
      )}
      {status === 'saving' && (
        <>
          <div className="w-3.5 h-3.5 border-2 border-violet-300/30 border-t-teal-300 rounded-full animate-spin motion-reduce:animate-none shrink-0" />
          {t('common.saving')}
        </>
      )}
    </div>
  )
}

// ─── TMDB Instructions Panel ─────────────────────────────────────────────────

function TmdbInstructions({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="mt-4">
      <button
        onClick={onToggle}
        className="flex items-center gap-2 text-violet-400 hover:text-violet-300 text-xs font-medium transition-colors"
      >
        <svg className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        {isOpen ? t('settings.hideInstructions') : t('settings.getTmdbKey')}
      </button>

      <div className={`overflow-hidden transition-all duration-300 ease-in-out ${isOpen ? 'max-h-[600px] opacity-100 mt-4' : 'max-h-0 opacity-0'}`}>
        <div className="bg-white/[0.03] rounded-xl p-5 space-y-4">
          <p className="text-[var(--km-text-muted)] text-xs leading-relaxed">
            {t('settings.tmdbInstructionsIntro')}
          </p>

          <ol className="space-y-3">
            {[
              { step: '1', title: t('settings.tmdbStep1Title'), desc: t('settings.tmdbStep1') },
              { step: '2', title: t('settings.tmdbStep2Title'), desc: t('settings.tmdbStep2') },
              { step: '3', title: t('settings.tmdbStep3Title'), desc: t('settings.tmdbStep3') },
              { step: '4', title: t('settings.tmdbStep4Title'), desc: t('settings.tmdbStep4') },
              { step: '5', title: t('settings.tmdbStep5Title'), desc: t('settings.tmdbStep5') },
              { step: '6', title: t('settings.tmdbStep6Title'), desc: t('settings.tmdbStep6') },
            ].map(({ step, title, desc }) => (
              <li key={step} className="flex gap-3">
                <span className="shrink-0 w-6 h-6 rounded-full bg-violet-500/20 text-violet-400 text-xs font-bold flex items-center justify-center mt-0.5">
                  {step}
                </span>
                <div>
                  <p className="text-white/80 text-sm font-medium">{title}</p>
                  <p className="text-[var(--km-text-muted)] text-xs mt-0.5 leading-relaxed">{desc}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="flex items-start gap-2 pt-2">
            <svg className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="text-white/40 text-[11px] leading-relaxed">
              {t('settings.tmdbKeyPrivacy')}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Main Settings Page ──────────────────────────────────────────────────────

export function SettingsPage() {
  const { t, i18n } = useTranslation()
  const activeProfile = LOCAL_PROFILE
  const { tmdbApiKey, setTmdbApiKey, clearTmdbApiKey } = useSettingsStore()
  const qc = useQueryClient()
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [languagePending, setLanguagePending] = useState(false)
  const [subtitleDraft, setSubtitleDraft] = useState<string | null>(null)
  const [downloadPath, setDownloadPath] = useState('')
  const [defaultDownloadPath, setDefaultDownloadPath] = useState('')
  // Auto-update preference. Authoritative copy lives in the main process (so startup
  // respects it); we hydrate the toggle from there and mirror to localStorage for instant UI.
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(() => localStorage.getItem('km_auto_update') !== 'false')
  const [autoUpdateHydrated, setAutoUpdateHydrated] = useState(false)
  const [savingAutoUpdate, setSavingAutoUpdate] = useState(false)
  const [selectingFolder, setSelectingFolder] = useState(false)
  const [manualUpdates, setManualUpdates] = useState(false)
  const [updateCheck, setUpdateCheck] = useState<{ status: 'idle' | 'checking' | 'available' | 'up-to-date' | 'error' | 'dev'; version?: string; message?: string }>({ status: 'idle' })

  // Layout Tab selection
  const [activeTab, setActiveTab] = useState<'preferences' | 'library' | 'api' | 'downloads' | 'privacy'>('preferences')

  // TMDB key state
  const [tmdbKeyInput, setTmdbKeyInput] = useState(tmdbApiKey)
  const [tmdbKeyVisible, setTmdbKeyVisible] = useState(false)
  const [tmdbValidation, setTmdbValidation] = useState<'idle' | 'validating' | 'valid' | 'invalid'>('idle')
  const [tmdbInstructionsOpen, setTmdbInstructionsOpen] = useState(false)
  const [cacheStats, setCacheStats] = useState<{ entries: number; bytes: number } | null>(null)
  const [clearingCache, setClearingCache] = useState(false)
  const [includeExportArtwork, setIncludeExportArtwork] = useState(false)
  const [portabilityBusy, setPortabilityBusy] = useState(false)
  const [importSelection, setImportSelection] = useState<LibraryImportSelection | null>(null)

  const [diagnosticPreview, setDiagnosticPreview] = useState<{ token: string; report: DiagnosticReport } | null>(null)
  const [diagnosticBusy, setDiagnosticBusy] = useState(false)
  useEffect(() => {
    setTmdbKeyInput(tmdbApiKey)
    if (tmdbApiKey) setTmdbValidation('valid')
  }, [tmdbApiKey])

  useEffect(() => {
    let active = true
    if (window.electronAPI) {
      window.electronAPI.getDefaultDownloadsDir().then((dir) => {
        if (!active) return
        setDefaultDownloadPath(dir)
        const custom = localStorage.getItem('custom_download_path')
        setDownloadPath(custom || dir)
      }).catch(() => {
        if (active) setSaveStatus('error')
      })
      // Hydrate the auto-update toggle from the main process (the source of truth).
      Promise.resolve(window.electronAPI.getAutoUpdateEnabled?.()).then((enabled) => {
        if (!active || enabled === undefined) return
        setAutoUpdateEnabled(enabled)
        localStorage.setItem('km_auto_update', String(enabled))
      }).catch(() => {
        if (active) setSaveStatus('error')
      }).finally(() => {
        if (active) setAutoUpdateHydrated(true)
      })
      window.electronAPI.getTmdbCacheStats?.().then((stats) => {
        if (active) setCacheStats(stats)
      }).catch(() => {})
      window.electronAPI.getUpdateMode?.().then((mode) => {
        if (active) setManualUpdates(mode === 'manual')
      }).catch(() => {})
    }
    return () => {
      active = false
    }
  }, [])

  useEffect(() => () => clearTimeout(saveTimer.current), [])

  const flashSaved = useCallback(() => {
    clearTimeout(saveTimer.current)
    setSaveStatus('saved')
    saveTimer.current = setTimeout(() => setSaveStatus((current) => current === 'saved' ? 'idle' : current), 2500)
  }, [])

  const handleClearCatalogCache = useCallback(async () => {
    if (!window.electronAPI) return
    setClearingCache(true)
    try {
      await window.electronAPI.clearTmdbCache()
      setCacheStats({ entries: 0, bytes: 0 })
      flashSaved()
    } catch {
      setSaveStatus('error')
    } finally {
      setClearingCache(false)
    }
  }, [flashSaved])

  const onToggleAutoUpdate = useCallback(async (newValue: boolean) => {
    setSavingAutoUpdate(true)
    try {
      const enabled = await window.electronAPI?.setAutoUpdateEnabled?.(newValue)
      if (enabled !== newValue) throw new Error('Auto-update preference was not saved')
      setAutoUpdateEnabled(enabled)
      localStorage.setItem('km_auto_update', String(enabled))
      flashSaved()
    } catch {
      setSaveStatus('error')
    } finally {
      setSavingAutoUpdate(false)
    }
  }, [flashSaved])

  // On-demand update check — no need to wait for the automatic 4-hour cycle.
  const handleCheckForUpdates = useCallback(async () => {
    setUpdateCheck({ status: 'checking' })
    try {
      const res = await window.electronAPI?.checkForUpdates?.()
      if (!res) { setUpdateCheck({ status: 'error', message: 'Updater unavailable' }); return }
      if (res.status === 'available') setUpdateCheck({ status: 'available', version: res.version })
      else if (res.status === 'not-available') setUpdateCheck({ status: 'up-to-date', version: res.version })
      else if (res.status === 'dev') setUpdateCheck({ status: 'dev', version: res.version })
      else if (res.status === 'manual') { setManualUpdates(true); setUpdateCheck({ status: 'idle' }) }
      else setUpdateCheck({ status: 'error', message: res.message })
    } catch (e) {
      setUpdateCheck({ status: 'error', message: e instanceof Error ? e.message : 'Check failed' })
    }
  }, [])

  const handleBrowseFolder = async () => {
    if (!window.electronAPI) return
    setSelectingFolder(true)
    try {
      const dir = await window.electronAPI.selectDirectory()
      if (dir) {
        localStorage.setItem('custom_download_path', dir)
        setDownloadPath(dir)
        flashSaved()
      }
    } catch {
      setSaveStatus('error')
    } finally {
      setSelectingFolder(false)
    }
  }

  const handleManualPathChange = (val: string) => {
    setDownloadPath(val)
    if (val.trim()) {
      localStorage.setItem('custom_download_path', val.trim())
    } else {
      localStorage.removeItem('custom_download_path')
    }
  }

  const handleValidateTmdbKey = async () => {
    const key = tmdbKeyInput.trim()
    if (!key) return

    setTmdbValidation('validating')
    try {
      const valid = window.electronAPI
        ? await window.electronAPI.validateTmdbApiKey(key)
        : false
      if (!valid) {
        setTmdbValidation('invalid')
        return
      }
      setTmdbApiKey(key)
      setTmdbValidation('valid')
      flashSaved()
    } catch {
      setTmdbValidation('invalid')
    }
  }

  const handleClearTmdbKey = () => {
    clearTmdbApiKey()
    setTmdbKeyInput('')
    setTmdbValidation('idle')
    flashSaved()
  }


  const profileId = activeProfile.id

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['preferences', profileId],
    queryFn: () => userApi.getPreferences(profileId),
    staleTime: 5 * 60 * 1000,
  })

  const prefs: Preferences = data?.data ?? {
    language: 'en-US',
    subtitleDefault: null,
    autoplay: true,
    maturityRating: 'TV-MA',
    isKids: false,
    sourceDiscoveryMode: 'progressive',
  }

  const updateMutation = useMutation({
    onMutate: () => setSaveStatus('saving'),
    mutationFn: (payload: Partial<Omit<Preferences, 'isKids'>>) =>
      userApi.updatePreferences(payload, profileId),
    onSuccess: (response, payload) => {
      qc.setQueryData(['preferences', profileId], response)
      if (payload.maturityRating) {
        // A stricter maximum must not leave previously-authorized detail records
        // or saved-list enrichment visible until their normal stale time expires.
        const maturityDependentKeys = [
          'content', 'similar', 'home', 'browse-genre', 'movies-home', 'movies-genre',
          'series-home', 'series-genre', 'search', 'trending', 'recommendations',
          'watchlist', 'history', 'continue-watching',
        ]
        for (const queryKey of maturityDependentKeys) qc.removeQueries({ queryKey: [queryKey] })
      }
      flashSaved()
    },
    onError: () => setSaveStatus('error'),
    onSettled: (_response, _error, payload) => {
      if ('subtitleDefault' in payload) setSubtitleDraft(null)
    },
  })

  async function handleLanguageChange(locale: AppLocale) {
    setLanguagePending(true)
    try {
      await applyLocale(locale, createBrowserLocaleDependencies(qc))
      await qc.invalidateQueries({ queryKey: ['preferences', profileId] })
      flashSaved()
    } catch {
      setSaveStatus('error')
    } finally {
      setLanguagePending(false)
    }
  }

  async function handleExport() {
    setPortabilityBusy(true)
    try {
      const result = await libraryPortabilityApi.exportFile(includeExportArtwork)
      if (!result.cancelled) flashSaved()
    } catch {
      setSaveStatus('error')
    } finally {
      setPortabilityBusy(false)
    }
  }

  async function handleSelectImport() {
    setPortabilityBusy(true)
    try {
      const selection = await libraryPortabilityApi.selectImport()
      setImportSelection(selection.cancelled ? null : selection)
    } catch {
      setSaveStatus('error')
    } finally {
      setPortabilityBusy(false)
    }
  }

  async function handleApplyImport(mode: 'merge' | 'replace') {
    if (!importSelection?.token) return
    if (mode === 'replace' && !window.confirm(t('settings.replaceLibraryConfirmation'))) return
    setPortabilityBusy(true)
    try {
      await libraryPortabilityApi.applyImport(importSelection.token, mode)
      setImportSelection(null)
      await qc.invalidateQueries()
      flashSaved()
    } catch {
      setSaveStatus('error')
    } finally {
      setPortabilityBusy(false)
    }
  }

  async function handlePrepareDiagnostics() {
    if (!window.electronAPI) return
    setDiagnosticBusy(true)
    try {
      setDiagnosticPreview(await window.electronAPI.previewDiagnostics())
    } catch {
      setSaveStatus('error')
    } finally {
      setDiagnosticBusy(false)
    }
  }

  async function handleSaveDiagnostics() {
    if (!window.electronAPI || !diagnosticPreview) return
    setDiagnosticBusy(true)
    try {
      const result = await window.electronAPI.saveDiagnostics({ token: diagnosticPreview.token })
      if (!result.cancelled) {
        setDiagnosticPreview(null)
        flashSaved()
      }
    } catch {
      setSaveStatus('error')
    } finally {
      setDiagnosticBusy(false)
    }
  }


  const tabs = [
    { id: 'preferences', label: t('settings.preferences') },
    { id: 'library', label: t('nav.library') },
    { id: 'api', label: t('settings.apiConfiguration') },
    { id: 'downloads', label: t('ui.storage') },
    { id: 'privacy', label: t('ui.advanced') },
  ] as const
  const portableLibraryCard = (
    <SectionCard
      icon={<svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h16v12H4zM3 4h18v4H3zM10 12h4" /></svg>}
      title={t('settings.portableLibrary')}
    >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
              <button
                onClick={handleSelectImport}
                disabled={portabilityBusy}
                className="km-button-secondary px-4 py-2 text-sm disabled:opacity-50"
              >
                {t('settings.import')}
              </button>
              <button
                onClick={handleExport}
                disabled={portabilityBusy}
                className="km-button-secondary px-4 py-2 text-sm disabled:opacity-50"
              >
                {t('settings.export')}
              </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--km-text-muted)]">
            <input
              type="checkbox"
              checked={includeExportArtwork}
              onChange={(event) => setIncludeExportArtwork(event.target.checked)}
              className="accent-[var(--km-accent)]"
            />
            {t('settings.includeArtwork')}
          </label>
          {importSelection?.preview && (
            <div className="rounded-xl bg-[var(--km-panel-raised)] p-3.5">
              <p className="text-white/80 text-xs font-semibold">{t('settings.importPreview')}</p>
              <p className="text-[var(--km-text-muted)] text-xs mt-1">
                {t('settings.importCounts', { watchlist: importSelection.preview.watchlist, history: importSelection.preview.positions, artwork: importSelection.preview.artwork })}
                {' · '}{t('settings.importLikes', { count: importSelection.preview.likes ?? 0 })}
              </p>
              <p className="text-[var(--km-text-muted)] text-[11px] mt-1">
                {t('settings.importConflicts', { count: importSelection.preview.watchlistConflicts + importSelection.preview.positionConflicts })}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => handleApplyImport('merge')}
                  disabled={portabilityBusy}
                  className="km-btn-primary rounded-lg px-3.5 py-1.5 text-xs disabled:opacity-50"
                >
                  {t('settings.mergeNewest')}
                </button>
                <button
                  onClick={() => handleApplyImport('replace')}
                  disabled={portabilityBusy}
                  className="km-btn-danger rounded-lg px-3.5 py-1.5 text-xs disabled:opacity-50"
                >
                  {t('settings.replaceLibrary')}
                </button>
                <button
                  onClick={() => setImportSelection(null)}
                  disabled={portabilityBusy}
                  className="km-btn-ghost px-2.5 py-1.5 text-xs disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
    </SectionCard>
  )
  const privacyCard = (
    <SectionCard
      icon={(
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
        </svg>
      )}
      title={t('settings.privacy')}
    >
      <div className="space-y-4">
        <div className="pt-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[var(--km-text)] text-sm">{t('settings.diagnosticReport')}</p>
            </div>
            <button
              onClick={handlePrepareDiagnostics}
              disabled={diagnosticBusy}
              className="km-button-secondary px-4 py-2 text-sm disabled:opacity-50 shrink-0"
            >
              {diagnosticBusy ? t('settings.preparing') : t('settings.prepareReport')}
            </button>
          </div>
          {diagnosticPreview && (
            <div className="mt-3 rounded-xl bg-[var(--km-panel-raised)] p-3.5">
              <p className="text-white/85 text-xs font-semibold">{t('settings.reviewBeforeSaving')}</p>
              <p className="text-[var(--km-text-muted)] text-[11px] mt-1">
                {t('settings.diagnosticExcludes')}
              </p>
              <pre className="km-scrollbar-thin mt-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-black/30 p-2.5 text-[10px] text-[var(--km-text-muted)]">
                {JSON.stringify(diagnosticPreview.report, null, 2)}
              </pre>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={handleSaveDiagnostics}
                  disabled={diagnosticBusy}
                  className="km-btn-primary rounded-lg px-3.5 py-1.5 text-xs disabled:opacity-50"
                >
                  {t('settings.saveReviewedReport')}
                </button>
                <button
                  onClick={() => setDiagnosticPreview(null)}
                  disabled={diagnosticBusy}
                  className="km-btn-ghost px-2.5 py-1.5 text-xs disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--km-control)] pt-4">
          <div>
            <p className="text-[var(--km-text)] text-sm">{t('settings.catalogCache')}</p>
            <p className="text-[var(--km-text-muted)] text-xs mt-0.5">
              {cacheStats ? t('settings.cacheUsage', { count: cacheStats.entries, size: (cacheStats.bytes / 1024 / 1024).toFixed(1) }) : t('settings.loadingCache')}
            </p>
            <p className="text-[var(--km-text-muted)] text-xs mt-1">{t('settings.clearCacheSafety')}</p>
          </div>
          <button
            onClick={handleClearCatalogCache}
            disabled={clearingCache}
            className="km-button-secondary px-5 py-2 text-sm disabled:opacity-50 shrink-0"
          >
            {clearingCache ? t('settings.clearing') : t('settings.clearCache')}
          </button>
        </div>
      </div>
    </SectionCard>
  )

  return (
    <AppLayout>
      <div className="km-page max-w-[76rem]">
        <header className="mb-8 grid justify-items-center gap-4">
          <h1 className="text-center text-3xl font-semibold tracking-tight sm:text-4xl">{t('settings.title')}</h1>
          <FloatingNotchTabBar
            items={[...tabs]}
            activeId={activeTab}
            onSelect={(id) => setActiveTab(id as typeof activeTab)}
            semantics="buttons"
            ariaLabel={t('settings.title')}
          />
        </header>

        {isLoading ? (
          <ListRowSkeleton count={4} ariaLabel={t('common.loading')} />
        ) : (
          <>
            {activeTab === 'preferences' && (
              <div className="km-settings-preferences grid gap-5 xl:grid-cols-2">
                <SectionCard icon={<svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z" /></svg>} title={t('ui.languages')}>
                  <SettingRow controlId="setting-interface-language" label={t('settings.interfaceLanguage')}>
                    <LanguageSelect
                      id="setting-interface-language"
                      value={normalizeLocale(i18n.language || prefs.language)}
                      disabled={languagePending || updateMutation.isPending}
                      onChange={(locale) => { void handleLanguageChange(locale) }}
                    />
                  </SettingRow>
                </SectionCard>
                {portableLibraryCard}
                <SectionCard
                  className="xl:col-span-2"
                  icon={(
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )}
                  title={t('settings.playback')}
                >

                  {isError && <div className="flex flex-wrap items-center gap-3">
                    <p role="alert" className="text-sm text-red-300">{t('settings.preferencesLoadError')}</p>
                    <button type="button" className="km-button-secondary text-sm" onClick={() => void refetch()}>{t('common.retry')}</button>
                  </div>}
                  <SettingRow controlId="setting-autoplay" label={t('settings.autoplay')}>
                    <ToggleSwitch id="setting-autoplay" checked={prefs.autoplay} disabled={isError || languagePending || updateMutation.isPending} onChange={(autoplay) => updateMutation.mutate({ autoplay })} />
                  </SettingRow>

                  <SettingRow label={t('settings.sourceDiscovery')} description={t('settings.sourceDiscoveryDescription')}>
                    <div role="group" aria-label={t('settings.sourceDiscovery')} className="flex flex-wrap rounded-lg bg-[var(--km-panel-raised)] p-1 text-xs">
                      {(['progressive', 'complete'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={isError || languagePending || updateMutation.isPending}
                          aria-pressed={prefs.sourceDiscoveryMode === mode}
                          title={mode === 'progressive' ? t('settings.recommended') : undefined}
                          onClick={() => updateMutation.mutate({ sourceDiscoveryMode: mode })}
                          className={`rounded-md px-3 py-1.5 font-medium transition-colors duration-200 motion-reduce:transition-none disabled:opacity-50 ${
                            prefs.sourceDiscoveryMode === mode
                              ? 'bg-[var(--km-control)] text-[var(--km-accent-hover)]'
                              : 'text-[var(--km-text-muted)] hover:bg-[var(--km-control)]'
                          }`}
                        >
                          {mode === 'progressive' ? t('settings.sourceDiscoveryProgressive') : t('settings.sourceDiscoveryComplete')}
                        </button>
                      ))}
                    </div>
                  </SettingRow>

                  <SettingRow controlId="setting-maturity-rating" label={t('settings.maturity')} description={t('settings.maturityDescription')}>
                    <DarkSelect
                      id="setting-maturity-rating"
                      disabled={isError || languagePending || updateMutation.isPending}
                      value={prefs.maturityRating}
                      onChange={(next) => updateMutation.mutate({ maturityRating: next as typeof RATINGS[number] })}
                      options={RATINGS.map((r) => ({ value: r, label: r }))}
                      className="min-w-28"
                    />
                  </SettingRow>

                  <SettingRow controlId="setting-subtitle-language" label={t('settings.subtitleDefault')} description={t('settings.subtitleDescription')}>
                    <input
                      id="setting-subtitle-language"
                      aria-describedby="setting-subtitle-language-description"
                      type="text"
                      value={subtitleDraft ?? prefs.subtitleDefault ?? ''}
                      placeholder={t('common.off')}
                      maxLength={10}
                      disabled={isError || languagePending || updateMutation.isPending}
                      onChange={(e) => setSubtitleDraft(e.target.value)}
                      onBlur={() => {
                        if (subtitleDraft === null) return
                        const subtitleDefault = subtitleDraft.trim() || null
                        if (subtitleDefault === prefs.subtitleDefault) setSubtitleDraft(null)
                        else updateMutation.mutate({ subtitleDefault })
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                      className="km-input w-36 py-1.5 px-3 text-center text-sm"
                    />
                  </SettingRow>
                </SectionCard>
                <SectionCard
                  icon={(
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  )}
                  title={t('settings.applicationUpdates')}
                >
                  {manualUpdates ? (
                    <SettingRow label={t('settings.manualUpdates')} description={t('settings.manualUpdatesDescription')}>
                      <a href="https://github.com/Noobiez16/KokoMovie/releases/latest" target="_blank" rel="noreferrer" className="km-button-secondary px-3.5 py-1.5 text-sm">{t('settings.openDownloads')}</a>
                    </SettingRow>
                  ) : (
                    <>
                      <SettingRow
                        controlId="setting-auto-updates"
                        label={t('settings.automaticUpdates')}
                      >
                        <ToggleSwitch id="setting-auto-updates" checked={autoUpdateEnabled} onChange={onToggleAutoUpdate} disabled={!autoUpdateHydrated || savingAutoUpdate} />
                      </SettingRow>

                      <SettingRow
                        label={t('settings.checkForUpdates')}
                      >
                        <div className="flex flex-col items-end gap-1.5">
                          <button
                            onClick={handleCheckForUpdates}
                            disabled={updateCheck.status === 'checking'}
                            className="km-button-secondary px-3.5 py-1.5 text-sm disabled:opacity-60"
                          >
                            {updateCheck.status === 'checking' && (
                              <span className="w-3.5 h-3.5 border-2 border-violet-200/30 border-t-teal-300 rounded-full animate-spin motion-reduce:animate-none" />
                            )}
                            {updateCheck.status === 'checking' ? t('settings.checkingUpdates') : t('settings.checkNow')}
                          </button>
                          <div aria-live="polite">
                          {updateCheck.status === 'up-to-date' && (
                            <span className="text-[11px] text-emerald-300/80">{t('settings.latestVersion', { version: updateCheck.version ? `v${updateCheck.version}` : '' })}</span>
                          )}
                          {updateCheck.status === 'available' && (
                            <span className="text-[11px] text-violet-300">{t('settings.updateFound', { version: updateCheck.version ? `v${updateCheck.version}` : '' })}</span>
                          )}
                          {updateCheck.status === 'dev' && (
                            <span className="text-xs text-[var(--km-text-muted)]">{t('settings.installedAppOnly')}</span>
                          )}
                          </div>
                          {updateCheck.status === 'error' && (
                            <span className="text-[11px] text-red-300/80">{updateCheck.message || t('settings.checkFailed')}</span>
                          )}
                        </div>
                      </SettingRow>
                    </>
                  )}
                </SectionCard>
                {privacyCard}
              </div>
            )}

            {activeTab === 'api' && (
              <SectionCard
                icon={(
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 7a2 2 0 012 2m-2 4a5 5 0 110-10 5 5 0 010 10zM19 9h3m-3 3h3m-9 3h-2a2 2 0 00-2 2v3h6v-3a2 2 0 00-2-2z" />
                  </svg>
                )}
                title={t('settings.apiConfiguration')}
              >
                <div className="space-y-4">
                  {/* Key input */}
                  <div>
                    <label htmlFor="setting-tmdb-api-key" className="text-[var(--km-text)] text-sm font-medium block mb-2">{t('settings.tmdbApiKey')}</label>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          id="setting-tmdb-api-key"
                          disabled={tmdbValidation === 'validating'}
                          type={tmdbKeyVisible ? 'text' : 'password'}
                          value={tmdbKeyInput}
                          onChange={(e) => {
                            setTmdbKeyInput(e.target.value)
                            if (tmdbValidation !== 'idle') setTmdbValidation('idle')
                          }}
                          placeholder={t('settings.tmdbKeyPlaceholder')}
                          spellCheck={false}
                          autoComplete="off"
                          className="km-input text-sm pl-3.5 pr-10 py-2.5 font-mono tracking-wider"
                        />
                        <button
                          onClick={() => setTmdbKeyVisible(!tmdbKeyVisible)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70 transition-colors"
                          title={tmdbKeyVisible ? t('settings.hideKey') : t('settings.showKey')}
                        >
                          <SpinSwapIcon iconKey={tmdbKeyVisible ? 'visible' : 'hidden'}>
                            {tmdbKeyVisible ? (
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L6.59 6.59m7.532 7.532l3.29 3.29M3 3l18 18" />
                              </svg>
                            ) : (
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                              </svg>
                            )}
                          </SpinSwapIcon>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={handleValidateTmdbKey}
                      disabled={!tmdbKeyInput.trim() || tmdbValidation === 'validating'}
                      className="km-btn-primary text-sm px-5 py-2 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {tmdbValidation === 'validating' ? (
                        <span className="flex items-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin motion-reduce:animate-none" />
                          {t('settings.validating')}
                        </span>
                      ) : t('settings.validateKey')}
                    </button>

                    {tmdbApiKey && (
                      <button
                        onClick={handleClearTmdbKey}
                        disabled={tmdbValidation === 'validating'}
                        className="km-btn-danger px-3.5 py-2 text-sm"
                      >
                        {t('settings.removeKey')}
                      </button>
                    )}

                    {/* Status indicator */}
                    {tmdbValidation === 'valid' && (
                      <span role="status" className="flex items-center gap-1.5 text-emerald-400 text-sm font-medium animate-fade-in">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                        {t('settings.valid')}
                      </span>
                    )}
                    {tmdbValidation === 'invalid' && (
                      <span role="alert" className="flex items-center gap-1.5 text-red-400 text-sm font-medium animate-fade-in">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                        {t('settings.invalidKey')}
                      </span>
                    )}
                  </div>

                  {/* Instructions toggle */}
                  <TmdbInstructions
                    isOpen={tmdbInstructionsOpen}
                    onToggle={() => setTmdbInstructionsOpen(!tmdbInstructionsOpen)}
                  />

                  <div className="flex items-center gap-4 rounded-xl bg-white/[0.03] p-4">
                    <a
                      href="https://www.themoviedb.org/"
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0"
                      aria-label={t('settings.visitTmdb')}
                    >
                      <img src={tmdbLogo} alt="The Movie Database" className="h-12 w-12" />
                    </a>
                    <p className="text-xs leading-relaxed text-[var(--km-text-muted)]">
                      {t('settings.tmdbAttribution')}
                    </p>
                  </div>
                </div>
              </SectionCard>
            )}

            {activeTab === 'downloads' && (
              <SectionCard
                icon={(
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                )}
                title={t('settings.downloads')}
              >
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <label htmlFor="setting-download-location" className="text-[var(--km-text)] text-sm">{t('settings.downloadLocation')}</label>
                    {downloadPath !== defaultDownloadPath && (
                      <button
                        disabled={selectingFolder}
                        onClick={() => {
                          setDownloadPath(defaultDownloadPath)
                          localStorage.removeItem('custom_download_path')
                          flashSaved()
                        }}
                        className="text-violet-400 hover:text-violet-300 text-xs font-medium transition-colors"
                      >
                        {t('settings.resetDefault')}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                    <input
                      id="setting-download-location"
                      aria-describedby="setting-download-location-description"
                      disabled={selectingFolder}
                      type="text"
                      value={downloadPath}
                      onChange={(e) => handleManualPathChange(e.target.value)}
                      className="km-input text-sm px-3.5 py-2 flex-1"
                      placeholder={t('settings.defaultDownloadFolder')}
                    />
                    <button
                      onClick={handleBrowseFolder}
                      disabled={selectingFolder}
                      className="km-button-secondary text-sm px-4 py-2 shrink-0 disabled:opacity-50"
                    >
                      {t('settings.browseFolder')}
                    </button>
                  </div>
                  <p id="setting-download-location-description" className="text-[var(--km-text-muted)] text-xs leading-relaxed">
                    {t('settings.downloadFolderDescription')} {' '}{t('downloads.retentionPolicy')}
                  </p>
                </div>
              </SectionCard>
            )}
            {activeTab === 'library' && portableLibraryCard}
            {activeTab === 'privacy' && privacyCard}
          </>
        )}
      </div>

      <SaveToast status={languagePending || savingAutoUpdate ? 'saving' : saveStatus} />
    </AppLayout>
  )
}
