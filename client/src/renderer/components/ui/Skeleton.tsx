import type { JSX } from 'react'

export function SkeletonBox({ className = '' }: { className?: string }): JSX.Element {
  return <div aria-hidden="true" className={`km-skeleton rounded-lg ${className}`.trim()} />
}

export function CatalogHeroSkeleton(): JSX.Element {
  return (
    <section
      role="status"
      aria-busy="true"
      className="relative flex min-h-[max(360px,min(64dvh,56.25vw))] w-full items-end overflow-hidden bg-km-bg px-6 pb-12 pt-24 sm:px-12"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_75%_35%,rgba(139,92,246,0.16),transparent_55%),radial-gradient(circle_at_20%_80%,rgba(45,212,191,0.08),transparent_45%)]"
      />
      <div aria-hidden="true" className="relative z-10 max-w-xl space-y-4">
        <div className="flex items-center gap-2.5">
          <SkeletonBox className="h-5 w-20 rounded-full" />
          <SkeletonBox className="h-5 w-16 rounded-full" />
        </div>
        <SkeletonBox className="h-10 w-72 rounded-xl sm:h-12 sm:w-96" />
        <div className="space-y-2.5 pt-1">
          <SkeletonBox className="h-4 w-full max-w-md" />
          <SkeletonBox className="h-4 w-4/5 max-w-sm" />
        </div>
        <div className="flex items-center gap-3 pt-3">
          <SkeletonBox className="h-11 w-32 rounded-xl" />
          <SkeletonBox className="h-11 w-32 rounded-xl" />
        </div>
      </div>
    </section>
  )
}

export function CatalogRowSkeleton({ count = 6 }: { count?: number }): JSX.Element {
  return (
    <section role="status" aria-busy="true" className="mb-8 px-4 sm:px-10">
      <div aria-hidden="true" className="mb-4 flex items-center justify-between">
        <SkeletonBox className="h-6 w-44 rounded-lg" />
        <SkeletonBox className="h-5 w-20 rounded-full" />
      </div>
      <div aria-hidden="true" className="flex gap-5 overflow-hidden py-2">
        {Array.from({ length: count }, (_, idx) => (
          <div key={idx} className="w-36 shrink-0 space-y-2.5 sm:w-44">
            <SkeletonBox className="aspect-[2/3] w-full rounded-xl" />
            <SkeletonBox className="h-4 w-4/5" />
            <SkeletonBox className="h-3 w-2/5" />
          </div>
        ))}
      </div>
    </section>
  )
}

export function CatalogGridSkeleton({
  count = 12,
  ariaLabel,
}: {
  count?: number
  ariaLabel?: string
}): JSX.Element {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={ariaLabel}
      className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
    >
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} aria-hidden="true" className="space-y-2.5">
          <SkeletonBox className="aspect-[2/3] w-full rounded-xl" />
          <SkeletonBox className="h-4 w-4/5" />
          <SkeletonBox className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}

export function ListRowSkeleton({
  count = 4,
  ariaLabel,
}: {
  count?: number
  ariaLabel?: string
}): JSX.Element {
  return (
    <div role="status" aria-busy="true" aria-label={ariaLabel} className="space-y-3">
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className="flex items-center justify-between gap-4 rounded-2xl border border-violet-300/10 bg-km-surface/75 px-5 py-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <SkeletonBox className="h-12 w-12 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <SkeletonBox className="h-4 w-48 max-w-full" />
              <SkeletonBox className="h-3 w-72 max-w-full" />
            </div>
          </div>
          <SkeletonBox className="h-6 w-11 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  )
}

export function CardGridSkeleton({
  count = 8,
  ariaLabel,
}: {
  count?: number
  ariaLabel?: string
}): JSX.Element {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={ariaLabel}
      className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
    >
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className="space-y-3 rounded-2xl border border-violet-300/10 bg-km-surface/65 p-3"
        >
          <SkeletonBox className="aspect-video w-full rounded-xl" />
          <SkeletonBox className="h-4 w-3/4" />
          <SkeletonBox className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}
