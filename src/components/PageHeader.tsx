import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'

type PageHeaderProps = {
  title: string
  subtitle?: string
  onBack?: () => void
  actions?: ReactNode
}

export function PageHeader({ title, subtitle, onBack, actions }: PageHeaderProps) {
  return (
    <header className="shrink-0 border-b border-stone-200/70 bg-stone-50/85 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-xl md:px-6 md:pt-6 dark:border-stone-800/80 dark:bg-stone-950/85">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-2">
        {onBack && (
          <button
            type="button"
            aria-label="返回"
            onClick={onBack}
            className="-ml-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-stone-600 transition hover:bg-stone-200/70 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && (
            <p className="mt-0.5 truncate text-xs text-stone-500 dark:text-stone-400">{subtitle}</p>
          )}
        </div>
        {actions}
      </div>
    </header>
  )
}
