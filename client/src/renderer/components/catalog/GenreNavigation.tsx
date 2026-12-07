import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { catalogApi } from '../../api/catalog'
import { genreLabel } from './genreLabel'
import { useSlidingNavIndicator } from '../layout/SlidingNavIndicator'

export function GenreNavigation({ type }: { type: 'movie' | 'series' }) {
  const { t, i18n } = useTranslation()
  const [params] = useSearchParams()
  const base = type === 'movie' ? '/movies' : '/series'
  const trending = params.get('collection') === 'trending' || params.get('genre') === 'trending'
  const genre = trending ? null : params.get('genre')
  const { trackRef, markerRef } = useSlidingNavIndicator(type, trending ? 'trending' : genre ?? 'featured')
  const { data } = useQuery({ queryKey: ['catalog-genres', 'local', i18n?.language], queryFn: () => catalogApi.getGenres('local'), staleTime: 300000 })
  const link = (label: string, to: string, active: boolean) => <Link key={to} to={to} className="km-primary-link km-genre-link" aria-current={active ? 'page' : undefined}>{label}</Link>
  return <nav ref={trackRef} aria-label={t('catalog.genreNavigation')} className="km-genre-navigation km-catalog-gutter">
    <span ref={markerRef} hidden aria-hidden="true" className="km-navigation-indicator" />
    {link(t('catalog.featured'), base, !genre && !trending)}
    {link(t('catalog.trending'), `${base}?collection=trending`, trending)}
    {data?.data.filter(g => g.slug && g.slug !== 'trending').map(g => link(genreLabel(g.slug, g.name, t), `${base}?genre=${encodeURIComponent(g.slug)}`, genre === g.slug))}
  </nav>
}
