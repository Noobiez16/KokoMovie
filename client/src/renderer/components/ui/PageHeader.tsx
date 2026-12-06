export function PageHeader({ title }: { title: string }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 pb-1">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight text-[var(--km-text)] lg:text-4xl">
          {title}
        </h1>
      </div>
    </header>
  )
}
