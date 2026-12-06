// With the controls below the grid, changing page would otherwise leave the viewport at the
// bottom of a freshly loaded page. Returning to the top of the scroll container keeps the new
// results where the eye already is.
import { useTranslation } from 'react-i18next'
export function scrollCatalogToTop() {
  document.getElementById('km-scroll-area')?.scrollTo({ top: 0, behavior: 'smooth' })
}

interface CategoryPaginationProps {
  page: number
  totalPages: number
  onPageChange: (page: number) => void
}

// Category pagination sits below the grid so it lands where reading finishes, instead of forcing a
// scroll back to the header. The same markup previously appeared inline in Movies, Series, and
// Browse; the styling is unchanged.
export function CategoryPagination({ page, totalPages, onPageChange }: CategoryPaginationProps) {
  const { t } = useTranslation()
  if (totalPages <= 1) return null

  const button = 'km-button-secondary rounded-full border-0 px-4 py-1.5 text-xs font-semibold disabled:opacity-35 disabled:cursor-not-allowed'

  return (
    <nav aria-label={t('catalog.categoryPages')} className="flex items-center justify-center gap-3 text-sm text-purple-300/65 mt-12 pt-4">
      <button
        disabled={page === 1}
        onClick={() => onPageChange(page - 1)}
        className={button}
      >
        {t('catalog.previousPage')}
      </button>
      <span className="font-medium px-3 py-1 rounded-full bg-purple-500/10 text-purple-100/90 text-xs" aria-live="polite">{t('catalog.pageOf', { page, total: totalPages })}</span>
      <button
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        className={button}
      >
        {t('catalog.nextPage')}
      </button>
    </nav>
  )
}
