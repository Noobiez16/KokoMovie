import { useEffect, useLayoutEffect, useRef, type JSX, type KeyboardEvent, type ReactNode } from 'react'

export interface FloatingNotchTabItem {
  id: string
  label: string
  icon?: ReactNode
  ariaControls?: string
  elementId?: string
}

export interface FloatingNotchTabBarProps {
  items: FloatingNotchTabItem[]
  activeId: string
  onSelect: (id: string) => void
  semantics?: 'buttons' | 'tablist'
  ariaLabel?: string
  className?: string
}

export function FloatingNotchTabBar({
  items,
  activeId,
  onSelect,
  semantics = 'buttons',
  ariaLabel,
  className = '',
}: FloatingNotchTabBarProps): JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeIndex = items.findIndex((item) => item.id === activeId)
  const previousIndicator = useRef<{ left: number; width: number } | null>(null)
  const indicatorAnimation = useRef<Animation | undefined>(undefined)
  const isTabList = semantics === 'tablist'

  useLayoutEffect(() => {
    const track = trackRef.current
    const pill = indicatorRef.current
    const active = itemRefs.current[activeIndex]
    if (!track || !pill) return

    const sync = () => {
      if (!active) {
        indicatorAnimation.current?.cancel()
        previousIndicator.current = null
        pill.style.width = '0px'
        pill.style.opacity = '0'
        return
      }

      const next = { left: active.offsetLeft, width: active.offsetWidth }
      const prev = previousIndicator.current
      if (prev && prev.left === next.left && prev.width === next.width) return

      let fromLeft = prev?.left ?? next.left
      let fromWidth = prev?.width ?? next.width
      if (indicatorAnimation.current?.playState === 'running') {
        const pillRect = pill.getBoundingClientRect()
        if (pillRect.width > 0) {
          const trackRect = track.getBoundingClientRect()
          fromLeft = pillRect.left - trackRect.left + track.scrollLeft - track.clientLeft
          fromWidth = pillRect.width
        }
      }

      indicatorAnimation.current?.cancel()
      pill.style.width = `${next.width}px`
      pill.style.opacity = next.width ? '1' : '0'
      pill.style.transform = `translate3d(${next.left}px, 0, 0)`
      previousIndicator.current = next

      if (!prev || !next.width || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

      const avgWidth = (fromWidth + next.width) / 2
      const travel = Math.abs(next.left - fromLeft)
      const stretchWidth = Math.max(fromWidth, next.width) + Math.min(20, travel * 0.14)
      const midLeft = (fromLeft + next.left) / 2 - (stretchWidth - avgWidth) / 2

      indicatorAnimation.current = pill.animate?.(
        [
          { width: `${fromWidth}px`, transform: `translate3d(${fromLeft}px, 0, 0) scaleY(1)` },
          { width: `${stretchWidth}px`, transform: `translate3d(${midLeft}px, 0, 0) scaleY(0.95)`, offset: 0.45 },
          { width: `${next.width}px`, transform: `translate3d(${next.left}px, 0, 0) scaleY(1)` },
        ],
        { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      )
    }

    sync()
    window.addEventListener('resize', sync)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(sync)
    observer?.observe(track)
    for (const button of itemRefs.current) {
      if (button) observer?.observe(button)
    }
    return () => {
      window.removeEventListener('resize', sync)
      observer?.disconnect()
    }
  }, [activeIndex, items])

  useEffect(() => () => {
    indicatorAnimation.current?.cancel()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!isTabList) return

    let nextIndex: number
    switch (event.key) {
      case 'ArrowRight': nextIndex = (index + 1) % items.length; break
      case 'ArrowLeft': nextIndex = (index - 1 + items.length) % items.length; break
      case 'Home': nextIndex = 0; break
      case 'End': nextIndex = items.length - 1; break
      default: return
    }

    const target = items[nextIndex]
    if (!target) return
    event.preventDefault()
    onSelect(target.id)
    itemRefs.current[nextIndex]?.focus()
  }

  return (
    <div className={`km-notch-bar ${className}`.trim()}>
      <div
        ref={trackRef}
        role={isTabList ? 'tablist' : (ariaLabel ? 'group' : undefined)}
        aria-label={ariaLabel}
        className="km-notch-track km-scrollbar-none"
      >
        <div
          ref={indicatorRef}
          aria-hidden="true"
          className="km-notch-indicator"
          style={{ width: 0, opacity: 0, transform: 'translate3d(0px, 0, 0)' }}
        />
        {items.map((item, index) => {
          const isActive = item.id === activeId
          return (
            <button
              key={item.id}
              ref={(element) => { itemRefs.current[index] = element }}
              id={item.elementId}
              type="button"
              role={isTabList ? 'tab' : undefined}
              aria-selected={isTabList ? isActive : undefined}
              aria-controls={isTabList ? item.ariaControls : undefined}
              aria-pressed={isTabList ? undefined : isActive}
              tabIndex={isTabList ? (isActive || (activeIndex === -1 && index === 0) ? 0 : -1) : undefined}
              className="km-notch-option"
              onClick={() => onSelect(item.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
