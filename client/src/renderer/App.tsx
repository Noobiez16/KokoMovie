import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from './store/auth'
import { useSettingsStore } from './store/settings'
import { LOCAL_PROFILE, LOCAL_PROFILE_ID } from './api/user'
import { UpdateNotification } from './components/UpdateNotification'
import { PlayerHost } from './components/player/PlayerHost'
import { HelpCenter } from './components/HelpCenter'
import { AppLoadingScreen } from './components/ui/AppLoadingScreen'
import { AppShellLayout } from './components/layout/AppLayout'
import { NavigationMotionProvider } from './components/layout/SlidingNavIndicator'
import { BrowsePage } from './pages/Browse'
import { MoviesPage } from './pages/Movies'
import { SeriesPage } from './pages/Series'
import { HistoryPage } from './pages/History'
import { PlayerPage } from './pages/Player'

const SearchPage = lazy(() => import('./pages/Search').then((m) => ({ default: m.SearchPage })))
const ContentDetailPage = lazy(() => import('./pages/ContentDetail').then((m) => ({ default: m.ContentDetailPage })))
const ContinueWatchingPage = lazy(() => import('./pages/ContinueWatching').then((m) => ({ default: m.ContinueWatchingPage })))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
const DownloadsPage = lazy(() => import('./pages/Downloads').then((m) => ({ default: m.DownloadsPage })))
const ProvidersPage = lazy(() => import('./pages/Providers').then((m) => ({ default: m.ProvidersPage })))

const INTRO_SAFETY_TIMEOUT_MS = 7600
const INTRO_EXIT_DURATION_MS = 360

function isDirectPlayerRoute(): boolean {
  if (typeof window === 'undefined') return false
  return /^#\/player(?:\/|$|\?)/.test(window.location.hash) || /^\/player(?:\/|$)/.test(window.location.pathname)
}

function shouldSkipIntroImmediately(): boolean {
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)
  const isWebdriver = typeof navigator !== 'undefined' && navigator.webdriver === true
  const prefersReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  return isJsdom || isWebdriver || prefersReducedMotion || isDirectPlayerRoute()
}

function HydratedAppShell({ hideFallback }: { hideFallback: boolean }) {
  const tmdbKeyHydrated = useSettingsStore((s) => s.tmdbKeyHydrated)
  if (!tmdbKeyHydrated) {
    return hideFallback ? null : <div role="status" aria-busy="true" className="min-h-screen w-full bg-km-bg" />
  }
  return <AppShellLayout />
}

function RedirectToBrowse() {
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    if (window.location.hash) {
      const currentHashPath = window.location.hash.replace(/^#/, '').split(/[?#]/)[0] || '/'
      if (currentHashPath !== location.pathname) return
    }
    navigate('/browse', { replace: true })
  }, [location.pathname, navigate])
  return null
}

export function App() {
  const setAccount = useAuthStore((s) => s.setAccount)
  const setActiveProfile = useAuthStore((s) => s.setActiveProfile)
  const hydrateTmdbApiKey = useSettingsStore((s) => s.hydrateTmdbApiKey)
  const tmdbKeyHydrated = useSettingsStore((s) => s.tmdbKeyHydrated)
  const location = useLocation()
  const initialPathRef = useRef(location.pathname)
  const [introReadyToExit, setIntroReadyToExit] = useState(shouldSkipIntroImmediately)
  const [introDone, setIntroDone] = useState(shouldSkipIntroImmediately)

  useEffect(() => {
    if (introDone) return
    if (initialPathRef.current === '/' && location.pathname === '/browse') {
      initialPathRef.current = '/browse'
      return
    }
    if (location.pathname !== initialPathRef.current) {
      setIntroReadyToExit(true)
      setIntroDone(true)
    }
  }, [introDone, location.pathname])

  const handleIntroComplete = useCallback(() => {
    setIntroReadyToExit(true)
  }, [])

  useEffect(() => {
    if (introReadyToExit) return
    const safetyTimer = window.setTimeout(() => {
      setIntroReadyToExit(true)
    }, INTRO_SAFETY_TIMEOUT_MS)
    return () => window.clearTimeout(safetyTimer)
  }, [introReadyToExit])

  useEffect(() => {
    if (!introReadyToExit || !tmdbKeyHydrated || introDone) return
    const exitTimer = window.setTimeout(() => {
      setIntroDone(true)
    }, INTRO_EXIT_DURATION_MS)
    return () => window.clearTimeout(exitTimer)
  }, [introDone, introReadyToExit, tmdbKeyHydrated])

  const showIntroOverlay = !introDone
  const isIntroExiting = introReadyToExit && tmdbKeyHydrated && !introDone

  // KokoMovie is fully local: there is no login. Seed a single on-device
  // identity so components that key off the active profile keep working.
  useEffect(() => {
    setAccount({ id: LOCAL_PROFILE_ID, email: 'local', plan: 'basic', mfaEnabled: false })
    const savedProfile = useAuthStore.getState().activeProfile
    if (!savedProfile || savedProfile.id !== LOCAL_PROFILE_ID) setActiveProfile(LOCAL_PROFILE)
  }, [setAccount, setActiveProfile])

  // Hydrate the saved TMDB key before the initial route requests catalog data.
  useEffect(() => {
    let active = true
    const getKey = window.electronAPI?.getTmdbApiKey
    if (!getKey) {
      hydrateTmdbApiKey(null)
      return
    }
    getKey(LOCAL_PROFILE_ID)
      .then((key) => {
        if (active) hydrateTmdbApiKey(key)
      })
      .catch(() => {
        if (active) hydrateTmdbApiKey(null)
      })
    return () => { active = false }
  }, [hydrateTmdbApiKey])

  return (
    <NavigationMotionProvider>
      <div className="km-cosmic-background" aria-hidden="true" />
      <UpdateNotification />
      <HelpCenter />
      <Suspense fallback={null}>
        <Routes>
          <Route element={<HydratedAppShell hideFallback={showIntroOverlay} />}>
            <Route path="/browse" element={<BrowsePage />} />
            <Route path="/movies" element={<MoviesPage />} />
            <Route path="/series" element={<SeriesPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/content/:id" element={<ContentDetailPage />} />
            <Route path="/downloads" element={<DownloadsPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/continue-watching" element={<ContinueWatchingPage />} />
            <Route path="/providers" element={<ProvidersPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
          <Route path="/player/:contentId" element={<PlayerPage />} />
          <Route path="/player/:contentId/:episodeId" element={<PlayerPage />} />
          {/* Legacy redirects → straight into the app */}
          <Route path="/home" element={<RedirectToBrowse />} />
          <Route path="/login" element={<RedirectToBrowse />} />
          <Route path="/register" element={<RedirectToBrowse />} />
          <Route path="/profiles" element={<RedirectToBrowse />} />
          <Route path="/" element={<RedirectToBrowse />} />
          <Route path="*" element={<RedirectToBrowse />} />
        </Routes>
      </Suspense>
      {showIntroOverlay && (
        <AppLoadingScreen exiting={isIntroExiting} onComplete={handleIntroComplete} />
      )}
      <PlayerHost />
    </NavigationMotionProvider>
  )
}
