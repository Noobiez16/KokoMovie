import { useEffect, useRef, type JSX, type ReactNode } from 'react'

export interface SpinSwapIconProps {
  iconKey: string
  children: ReactNode
  className?: string
}

export function SpinSwapIcon({ iconKey, children, className = '' }: SpinSwapIconProps): JSX.Element {
  const glyph = useRef<HTMLSpanElement>(null)
  const previousKey = useRef(iconKey)

  useEffect(() => {
    if (previousKey.current === iconKey) return
    previousKey.current = iconKey
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const animation = glyph.current?.animate?.(
      [
        { opacity: 0.25, transform: 'rotate(-105deg) scale(0.55)' },
        { opacity: 1, transform: 'rotate(8deg) scale(1.06)', offset: 0.72 },
        { opacity: 1, transform: 'rotate(0deg) scale(1)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1.18, 0.36, 1)' },
    )
    return () => animation?.cancel()
  }, [iconKey])

  return <span ref={glyph} className={`km-spin-swap ${className}`.trim()}>{children}</span>
}
