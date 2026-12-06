import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react'

type Track = 'primary' | 'movie' | 'series'
type Bounds = { left: number; top: number; width: number; height: number }
type Position = Bounds & { key: string }

const PositionsContext = createContext<Map<Track, Position> | null>(null)

function renderedBounds(navigation: HTMLElement, marker: HTMLElement): Bounds | undefined {
  const bounds = marker.getBoundingClientRect()
  if (!bounds.width) return
  const origin = navigation.getBoundingClientRect()
  return {
    left: bounds.left - origin.left + navigation.scrollLeft - navigation.clientLeft,
    top: bounds.top - origin.top + navigation.scrollTop - navigation.clientTop,
    width: bounds.width,
    height: bounds.height,
  }
}

function markerPosition(bounds: Bounds): string {
  return `translate3d(${bounds.left}px, ${bounds.top}px, 0)`
}

function slideDurationMs(track: Track, distance: number): number {
  if (track === 'primary') return 240
  return Math.min(380, Math.max(280, Math.round(250 + distance * 0.14)))
}

export function NavigationMotionProvider({ children }: { children: ReactNode }) {
  const positions = useRef(new Map<Track, Position>())
  return <PositionsContext.Provider value={positions.current}>{children}</PositionsContext.Provider>
}

export function useSlidingNavIndicator(track: Track, activeKey: string | undefined) {
  const sharedPositions = useContext(PositionsContext)
  const localPositions = useRef(new Map<Track, Position>())
  const positions = sharedPositions ?? localPositions.current
  const trackRef = useRef<HTMLElement>(null)
  const markerRef = useRef<HTMLSpanElement>(null)
  const animation = useRef<Animation | undefined>(undefined)
  const destination = useRef<Position | undefined>(undefined)

  useLayoutEffect(() => {
    const navigation = trackRef.current
    const marker = markerRef.current
    if (!navigation || !marker) return
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')

    const measure = () => {
      const active = navigation.querySelector<HTMLAnchorElement>('a[aria-current="page"]')
      if (!activeKey || !active || !active.offsetWidth) {
        marker.hidden = true
        animation.current?.cancel()
        destination.current = undefined
        if (!activeKey) positions.delete(track)
        return
      }

      const next = { key: activeKey, left: active.offsetLeft, top: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight }
      const previous = positions.get(track)
      const target = destination.current
      if (!marker.hidden && target?.key === next.key && target.left === next.left && target.top === next.top && target.width === next.width && target.height === next.height) return

      const current = animation.current?.playState === 'running' ? renderedBounds(navigation, marker) : undefined
      const from = current ?? previous

      animation.current?.cancel()
      marker.style.width = `${next.width}px`
      marker.style.height = `${next.height}px`
      marker.style.transform = markerPosition(next)
      marker.hidden = false
      destination.current = next
      positions.set(track, next)

      if (track !== 'primary' && previous?.key !== next.key) {
        active.scrollIntoView?.({
          behavior: reducedMotion?.matches ? 'auto' : 'smooth',
          block: 'nearest',
          inline: 'nearest',
        })
      }

      if (from && previous?.key !== next.key && !reducedMotion?.matches) {
        animation.current = marker.animate?.([
          { width: `${from.width}px`, height: `${from.height}px`, transform: markerPosition(from) },
          { width: `${next.width}px`, height: `${next.height}px`, transform: markerPosition(next) },
        ], {
          duration: slideDurationMs(track, Math.abs(next.left - from.left)),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        })
      }
    }

    measure()
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    resize?.observe(navigation)
    const observeLinks = () => navigation.querySelectorAll('a').forEach(link => resize?.observe(link))
    observeLinks()
    const linksChanged = new MutationObserver(() => {
      observeLinks()
      measure()
    })
    linksChanged.observe(navigation, { childList: true, subtree: true })
    window.addEventListener('resize', measure)
    const cancelMotion = () => { if (reducedMotion?.matches) animation.current?.cancel() }
    reducedMotion?.addEventListener?.('change', cancelMotion)
    return () => {
      const target = destination.current
      if (target && !marker.hidden) {
        const current = animation.current?.playState === 'running' ? renderedBounds(navigation, marker) : undefined
        positions.set(track, { ...target, ...current })
      }
      animation.current?.cancel()
      animation.current = undefined
      resize?.disconnect()
      linksChanged.disconnect()
      window.removeEventListener('resize', measure)
      reducedMotion?.removeEventListener?.('change', cancelMotion)
    }
  }, [activeKey, positions, track, trackRef])

  return { trackRef, markerRef }
}
