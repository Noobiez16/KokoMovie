import { useEffect, useRef } from 'react'

interface ToggleSwitchProps {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label?: string
  id?: string
  role?: 'switch' | 'button'
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  id,
  role = 'switch',
}: ToggleSwitchProps) {
  const thumbRef = useRef<HTMLSpanElement>(null)
  const previousChecked = useRef(checked)

  useEffect(() => {
    if (previousChecked.current === checked) return
    previousChecked.current = checked
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const fromX = checked ? '0px' : '22px'
    const toX = checked ? '22px' : '0px'
    const animation = thumbRef.current?.animate?.(
      [
        { transform: `translate3d(${fromX}, 0, 0) scale(1)` },
        { transform: 'translate3d(11px, 0, 0) scale(1.22, 0.84)', offset: 0.45 },
        { transform: `translate3d(${toX}, 0, 0) scale(1)` },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1.18, 0.36, 1)' },
    )
    return () => animation?.cancel()
  }, [checked])

  return (
    <button
      type="button"
      role={role}
      id={id}
      aria-checked={role === 'switch' ? checked : undefined}
      aria-pressed={role === 'button' ? checked : undefined}
      aria-label={label}
      disabled={disabled}
      data-checked={checked}
      onClick={() => onChange(!checked)}
      className="km-switch focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-km-bg disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span ref={thumbRef} aria-hidden="true" className="km-switch-thumb" />
    </button>
  )
}
