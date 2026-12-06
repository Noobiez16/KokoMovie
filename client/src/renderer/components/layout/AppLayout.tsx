import {
  Suspense,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import kokoLogoMark from '../../assets/koko-logo-mark.png'
import kokoLogoHoverVideo from '../../assets/koko-logo-hover.webm'
import { Navigation } from './Navigation'
import { LibraryMenu } from './LibraryMenu'
import { HeaderSearch } from './HeaderSearch'

interface AppShellContextValue {
  setTransparentNav: (transparent: boolean) => void
}

const AppShellContext = createContext<AppShellContextValue | null>(null)

interface AppShellFrameProps {
  children: ReactNode
  transparentNav: boolean
  scrolled: boolean
  onScrolledChange: (scrolled: boolean) => void
  scrollRef: RefObject<HTMLElement | null>
}

function BrandHomeLink() {
  const { t } = useTranslation()
  const location = useLocation()
  const [hoverActive, setHoverActive] = useState(false)
  const [videoReady, setVideoReady] = useState(false)

  const activateHover = () => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    setHoverActive(true)
  }

  const deactivateHover = () => {
    setHoverActive(false)
    setVideoReady(false)
  }

  return (
    <Link
      to="/browse"
      className="km-brand"
      aria-label={t('nav.home')}
      aria-current={location.pathname === '/browse' ? 'page' : undefined}
      data-hover-playing={hoverActive && videoReady ? 'true' : undefined}
      onMouseEnter={activateHover}
      onMouseLeave={deactivateHover}
      onFocus={activateHover}
      onBlur={deactivateHover}
    >
      <img src={kokoLogoMark} alt="" className="km-brand-static" />
      {hoverActive && (
        <video
          src={kokoLogoHoverVideo}
          autoPlay
          muted
          playsInline
          loop
          aria-hidden="true"
          className="km-brand-hover-video"
          onPlaying={() => setVideoReady(true)}
          onCanPlay={() => setVideoReady(true)}
          onError={deactivateHover}
        />
      )}
    </Link>
  )
}

function AppShellFrame({ children, transparentNav, scrolled, onScrolledChange, scrollRef }: AppShellFrameProps) {
  const { t } = useTranslation()
  const location = useLocation()

  return (
    <div className="km-shell">
      <a
        href="#km-scroll-area"
        className="km-skip-link"
        onClick={(event) => {
          event.preventDefault()
          scrollRef.current?.focus()
        }}
      >
        {t('ui.skipContent')}
      </a>
      <header className="km-topbar" data-transparent={transparentNav && !scrolled} data-scrolled={scrolled || undefined}>
        <BrandHomeLink />
        <Navigation />
        <div className="km-header-actions">
          <HeaderSearch key={location.key} />
          <LibraryMenu />
        </div>
      </header>
      <main
        ref={scrollRef}
        id="km-scroll-area"
        tabIndex={-1}
        className="km-main"
        data-overlay={transparentNav}
        onScroll={(event) => onScrolledChange(event.currentTarget.scrollTop > 24)}
      >
        {children}
      </main>
    </div>
  )
}

/** Persistent desktop shell layout shared across non-player routes. */
export function AppShellLayout() {
  const location = useLocation()
  const scrollRef = useRef<HTMLElement>(null)
  const [transparentNav, setTransparentNav] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    setScrolled(false)
  }, [location.pathname])

  const shellContext = useMemo(() => ({ setTransparentNav }), [])

  return (
    <AppShellContext.Provider value={shellContext}>
      <AppShellFrame
        transparentNav={transparentNav}
        scrolled={scrolled}
        onScrolledChange={setScrolled}
        scrollRef={scrollRef}
      >
        <Suspense fallback={null}>
          <div key={location.pathname} className="km-route-content">
            <Outlet />
          </div>
        </Suspense>
      </AppShellFrame>
    </AppShellContext.Provider>
  )
}

interface Props { children: ReactNode; transparentNav?: boolean }
export function AppLayout({ children, transparentNav = false }: Props) {
  const shell = useContext(AppShellContext)
  const location = useLocation()
  const scrollRef = useRef<HTMLElement>(null)
  const [scrolled, setScrolled] = useState(false)

  useLayoutEffect(() => {
    shell?.setTransparentNav(transparentNav)
  }, [shell, transparentNav])

  useEffect(() => {
    if (shell) return
    setScrolled((scrollRef.current?.scrollTop ?? 0) > 24)
  }, [location.pathname, shell])

  if (shell) return <>{children}</>

  return (
    <AppShellFrame
      transparentNav={transparentNav}
      scrolled={scrolled}
      onScrolledChange={setScrolled}
      scrollRef={scrollRef}
    >
      <div key={location.pathname} className="km-route-content">{children}</div>
    </AppShellFrame>
  )
}
