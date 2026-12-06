import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Icon } from '../ui/Icon'

export function GlobalSearch() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (location.pathname === '/search') setQuery(new URLSearchParams(location.search).get('q') ?? '')
  }, [location.pathname, location.search])
  useEffect(() => {
    if ((location.state as { focusSearch?: boolean } | null)?.focusSearch) ref.current?.focus()
  }, [location.state])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const normalized = query.trim()
    if (normalized.length < 2) return
    const onResultsPage = location.pathname === '/search'
    const params = new URLSearchParams(onResultsPage ? location.search : '')
    params.set('q', normalized)
    params.delete('page')
    const search = `?${params.toString()}`
    if (onResultsPage && search === location.search) return
    navigate({ pathname: '/search', search }, { replace: onResultsPage })
  }
  const change = (value: string) => {
    setQuery(value)
    if (location.pathname === '/search') {
      const params = new URLSearchParams(location.search)
      params.set('q', value)
      params.delete('page')
      navigate('/search?' + params, { replace: true })
    }
  }
  return <form role="search" onSubmit={submit} className="km-search">
    <span className="pointer-events-none absolute left-3.5 z-10 text-white/65"><Icon name="search" className="h-4 w-4" /></span>
    <input ref={ref} data-global-search type="search" aria-label={t('ui.searchLabel')} value={query} onChange={(event) => change(event.target.value)} placeholder={t('catalog.searchPlaceholder')} className="km-search-input" autoComplete="off" maxLength={200} />
  </form>
}
