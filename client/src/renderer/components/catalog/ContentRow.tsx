import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ContentCard } from './ContentCard'
import type { ContentSummary } from '../../api/catalog'
import { useTranslation } from 'react-i18next'

interface Props {
  title: string
  description?: string
  items: ContentSummary[]
  size?: 'sm' | 'md' | 'lg'
  variant?: 'poster' | 'landscape'
  accent?: 'resume' | 'trending'
  onViewAll?: () => void
  /** When set, each card shows a hover "remove" (×) button calling this with the item id. */
  onRemove?: (id: string) => void
}

const arrowClass =
  'km-icon-button km-row-arrow absolute top-[42%] -mt-5 z-20 w-10 h-10 rounded-full bg-km-surface/[0.92] backdrop-blur-md shadow-lg hover:bg-km-accent/25 disabled:invisible'

export function ContentRow({ title, description, items, size = 'md', variant = 'poster', accent, onViewAll, onRemove }: Props) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const targetScrollRef = useRef<number | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [edges, setEdges] = useState({ previous: false, next: false })

  const updateEdges = useCallback(() => {
    const track = ref.current
    if (!track) return
    const previous = track.scrollLeft > 1
    const next = track.scrollWidth - track.clientWidth - track.scrollLeft > 1
    setEdges(current => current.previous === previous && current.next === next ? current : { previous, next })
  }, [])

  const resetTarget = useCallback(() => {
    targetScrollRef.current = null
    if (settleTimerRef.current !== undefined) {
      clearTimeout(settleTimerRef.current)
      settleTimerRef.current = undefined
    }
    updateEdges()
  }, [updateEdges])

  useLayoutEffect(() => {
    updateEdges()
    const track = ref.current
    if (!track) return
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(updateEdges) : 0
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateEdges)
      observer.observe(track)
      if (track.firstElementChild) observer.observe(track.firstElementChild)
    }
    window.addEventListener('resize', updateEdges)
    return () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      window.removeEventListener('resize', updateEdges)
      observer?.disconnect()
    }
  }, [items.length, size, variant, updateEdges])

  useEffect(() => {
    const track = ref.current
    if (!track) return
    track.addEventListener('scrollend', resetTarget)
    return () => {
      track.removeEventListener('scrollend', resetTarget)
    }
  }, [items.length, resetTarget])

  useEffect(() => () => {
    clearTimeout(settleTimerRef.current)
  }, [])

  const scroll = (dir: 'left' | 'right') => {
    const track = ref.current
    if (!track) return
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth)
    const base = targetScrollRef.current ?? track.scrollLeft
    const delta = (dir === 'right' ? 1 : -1) * Math.max(track.clientWidth * 0.85, 1)
    const nextTarget = Math.min(maxScroll, Math.max(0, Math.round(base + delta)))
    targetScrollRef.current = nextTarget

    const reduced = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth'
    if (typeof track.scrollTo === 'function') {
      track.scrollTo({ left: nextTarget, behavior })
    } else if (typeof track.scrollBy === 'function') {
      track.scrollBy({ left: nextTarget - track.scrollLeft, behavior })
    } else {
      track.scrollLeft = nextTarget
    }

    if (settleTimerRef.current !== undefined) {
      clearTimeout(settleTimerRef.current)
      settleTimerRef.current = undefined
    }
    if (reduced && Math.abs(track.scrollLeft - nextTarget) <= 1) {
      targetScrollRef.current = null
      updateEdges()
      return
    }
    settleTimerRef.current = setTimeout(resetTarget, 450)
  }

  if (!items.length) return null

  return (
    <section className="catalog-row km-content-row mb-10" data-accent={accent}>
      <div className="km-row-header flex items-center justify-between gap-3 mb-3 km-catalog-gutter">
        <div>
          <h2 className="font-semibold text-xl tracking-tight">{title}</h2>
          {description && <p className="mt-1 text-sm text-purple-200/60">{description}</p>}
        </div>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="km-btn-ghost shrink-0 rounded-lg px-2.5 py-1 text-sm font-medium"
          >
            {t('catalog.seeAll')}
          </button>
        )}
      </div>

      <div className="relative">
        {/* Left arrow */}
        <button
          type="button"
          aria-label={`${title}: ${t('common.previous')}`}
          onClick={() => scroll('left')}
          disabled={!edges.previous}
          className={`${arrowClass} left-2`}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>

        <div
          ref={ref}
          onScroll={updateEdges}
          onWheel={resetTarget}
          onPointerDown={resetTarget}
          onTouchStart={resetTarget}
          className="km-row-track km-scrollbar-none flex overflow-x-auto km-catalog-gutter"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {items.map((item) => (
            <ContentCard key={item.id} content={item} size={size} variant={variant} onRemove={onRemove} />
          ))}
        </div>

        {/* Right arrow */}
        <button
          type="button"
          aria-label={`${title}: ${t('common.next')}`}
          onClick={() => scroll('right')}
          disabled={!edges.next}
          className={`${arrowClass} right-2`}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>
    </section>
  )
}
