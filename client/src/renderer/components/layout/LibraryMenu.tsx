import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Icon } from '../ui/Icon'
import { isPrimaryDestinationActive, primaryDestinations, usePrefetchPrimaryDestination } from './Navigation'

const links = [
  ['catalog.continueWatching', '/continue-watching', 'play'],
  ['nav.downloads', '/downloads', 'download'],
  ['nav.providers', '/providers', 'providers'],
  ['nav.settings', '/settings', 'settings'],
] as const

export function LibraryMenu() {
  const { t } = useTranslation()
  const location = useLocation()
  const prefetch = usePrefetchPrimaryDestination()
  const id = useId()
  const container = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)

  const close = (restoreFocus = true) => {
    if (restoreFocus) toggle.current?.focus()
    setOpen(false)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    setClosing(!reduced)
    clearTimeout(timer.current)
    if (!reduced) timer.current = setTimeout(() => setClosing(false), 140)
  }

  useEffect(() => {
    clearTimeout(timer.current)
    setOpen(false)
    setClosing(false)
    return () => clearTimeout(timer.current)
  }, [location.key])

  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) close(false)
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
    }
  }, [open])

  const libraryActive = links.some(([, path]) => path === location.pathname)

  return (
    <div
      ref={container}
      className="km-library-menu"
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget as Node | null)) close(false)
      }}
    >
      <button
        ref={toggle}
        type="button"
        className={'km-icon-button km-menu-toggle ' + (libraryActive ? 'km-nav-active' : '')}
        aria-label={t('ui.libraryMenu')}
        aria-expanded={open}
        aria-controls={id}
        data-open={open || undefined}
        onClick={() => {
          if (open) close()
          else {
            clearTimeout(timer.current)
            setClosing(false)
            setOpen(true)
          }
        }}
      >
        <span className="km-menu-toggle-glyphs" aria-hidden="true">
          <span className="km-menu-toggle-closed">
            <Icon name="settings" className="km-tools-wide h-5 w-5" />
            <Icon name="menu" className="km-tools-compact h-5 w-5" />
          </span>
          <span className="km-menu-toggle-open"><Icon name="close" /></span>
        </span>
      </button>

      {(open || closing) && (
        <div
          id={id}
          className="km-menu-panel km-grid-pop-panel"
          data-closing={closing}
          aria-hidden={closing || undefined}
          inert={closing || undefined}
        >
          <nav className="km-compact-nav" aria-label={t('ui.mainNavigation')}>
            {primaryDestinations.map(([label, path, icon], index) => (
              <Link
                key={path}
                to={path}
                onPointerEnter={(event) => { if (event.pointerType === 'mouse' && location.pathname !== path) prefetch(path) }}
                onFocus={() => { if (location.pathname !== path) prefetch(path) }}
                onClick={() => close()}
                aria-current={isPrimaryDestinationActive(location, path) ? 'page' : undefined}
                className="km-grid-tile"
                style={{ '--km-tile-index': index } as CSSProperties}
              >
                <Icon name={icon} className="km-grid-tile-icon" />
                {t(label)}
              </Link>
            ))}
          </nav>
          <div className="km-grid-pop-grid">
            {links.map(([label, path, icon], index) => (
              <Link
                key={path}
                to={path}
                onClick={() => close()}
                aria-current={location.pathname === path ? 'page' : undefined}
                className="km-grid-tile"
                style={{ '--km-tile-index': index } as CSSProperties}
              >
                <Icon name={icon} className="km-grid-tile-icon" />
                {t(label)}
              </Link>
            ))}
            <button
              type="button"
              className="km-grid-tile"
              style={{ '--km-tile-index': links.length } as CSSProperties}
              onClick={() => {
                close()
                window.dispatchEvent(new Event('kokomovie:help'))
              }}
            >
              <Icon name="changelog" className="km-grid-tile-icon" />
              {t('ui.changelog')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
