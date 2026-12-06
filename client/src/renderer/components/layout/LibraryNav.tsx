import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

const destinations = [
  ['nav.downloads', '/downloads'],
] as const

export function LibraryNav() {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const location = pathname === '/history'
    ? `/history?tab=${new URLSearchParams(search).get('tab') === 'list' ? 'list' : 'history'}`
    : pathname

  return <nav className="km-library-nav km-scrollbar-none" aria-label={t('ui.myLibrary')}>
    {destinations.map(([label, to]) => (
      <Link key={to} to={to} aria-current={location === to ? 'page' : undefined}>{t(label)}</Link>
    ))}
  </nav>
}
