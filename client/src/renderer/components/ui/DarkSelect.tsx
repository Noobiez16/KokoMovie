import { useEffect, useId, useRef, useState } from 'react'

export interface DarkSelectOption {
  value: string
  label: string
  badge?: string
}

export interface DarkSelectProps {
  id?: string
  value: string
  options: DarkSelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  ariaLabelledBy?: string
  className?: string
  disabled?: boolean
}

export function DarkSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  className = '',
  disabled = false,
}: DarkSelectProps) {
  const listboxId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  const matchedIndex = options.findIndex((option) => option.value === value)
  const selectedIndex = matchedIndex >= 0 ? matchedIndex : 0
  const [activeIndex, setActiveIndex] = useState(selectedIndex)
  const selectedOption = options[matchedIndex] ?? options[0]

  useEffect(() => {
    setActiveIndex(selectedIndex)
  }, [selectedIndex])

  useEffect(() => {
    if (!open) return
    const handleOutsidePointer = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    document.addEventListener('mousedown', handleOutsidePointer)
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer)
      document.removeEventListener('mousedown', handleOutsidePointer)
    }
  }, [open])

  const choose = (index: number) => {
    const option = options[index]
    if (!option) return
    setOpen(false)
    setActiveIndex(index)
    if (option.value !== value) {
      onChange(option.value)
    }
    triggerRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return

    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(selectedIndex)
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) => (current + delta + options.length) % options.length)
      return
    }

    if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveIndex(0)
      return
    }

    if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveIndex(options.length - 1)
      return
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(selectedIndex)
      } else {
        choose(activeIndex)
      }
    }
  }

  const activeOptionId = open && options[activeIndex]
    ? `${listboxId}-option-${activeIndex}`
    : undefined

  return (
    <div ref={rootRef} className={`relative ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        onClick={() => {
          if (disabled) return
          setOpen((current) => !current)
          setActiveIndex(selectedIndex)
        }}
        onKeyDown={handleKeyDown}
        className="flex w-full items-center justify-between gap-3 rounded-xl border-0 bg-white/[0.07] px-3.5 py-2 text-left text-sm text-white backdrop-blur-md transition-[background-color,box-shadow,color] duration-150 hover:bg-white/[0.11] hover:shadow-[0_0_16px_-6px_var(--km-glow-violet)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <span className="truncate">{selectedOption?.label ?? value}</span>
          {selectedOption?.badge && (
            <span className="km-badge-violet shrink-0">{selectedOption.badge}</span>
          )}
        </span>
        <svg
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-violet-300/75 transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180 text-teal-300' : ''}`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M5.22 7.22a.75.75 0 011.06 0L10 10.94l3.72-3.72a.75.75 0 111.06 1.06l-4.25 4.25a.75.75 0 01-1.06 0L5.22 8.28a.75.75 0 010-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className="km-surface-glass km-dropdown-enter km-scrollbar-thin absolute right-0 z-50 mt-2 max-h-64 min-w-full w-full overflow-y-auto rounded-xl p-1.5"
        >
          {options.map((option, index) => {
            const isSelected = option.value === value
            const isActive = index === activeIndex
            return (
              <button
                key={option.value}
                id={`${listboxId}-option-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                onPointerMove={() => setActiveIndex(index)}
                onClick={() => choose(index)}
                className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-sm outline-none transition-colors duration-150 ${
                  isActive
                    ? 'bg-violet-500/24 text-white'
                    : 'text-violet-100/75 hover:bg-white/[0.07] hover:text-white'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  <span className="truncate">{option.label}</span>
                  {option.badge && (
                    <span className="km-badge-cyan shrink-0">{option.badge}</span>
                  )}
                </span>
                {isSelected && (
                  <svg
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-teal-300"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 5.29a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.296-7.296a1 1 0 011.408 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
