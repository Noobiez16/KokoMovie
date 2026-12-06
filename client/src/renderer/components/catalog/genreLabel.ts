import type { TFunction } from 'i18next'

const genreKeys: Record<string, string> = {
  action: 'action', comedy: 'comedy', drama: 'drama', 'sci-fi': 'sciFi',
  horror: 'horror', thriller: 'thriller', romance: 'romance', animation: 'animation',
  documentary: 'documentary', fantasy: 'fantasy', mystery: 'mystery', crime: 'crime',
}

/** Translate our known catalog genres without inventing labels for custom slugs. */
export function genreLabel(slug: string, suppliedName: string, t: TFunction): string {
  const key = genreKeys[slug]
  return key ? t(`catalog.genres.${key}`) : suppliedName
}

/** Resolve the heading for a category or trending collection view. */
export function categoryTitle(genre: string | undefined, collection: string | undefined, t: TFunction): string {
  if (collection) return t('catalog.trending')
  const slug = genre ?? ''
  return genreLabel(slug, slug.charAt(0).toUpperCase() + slug.slice(1).replace('-', ' '), t)
}
