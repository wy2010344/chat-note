import type { ReactNode } from 'react'

type EmptyStateProps = {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      {icon && (
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-orange-50 text-orange-500 dark:bg-orange-950/40 dark:text-orange-400">
          {icon}
        </div>
      )}
      <h3 className="text-base font-medium text-stone-800 dark:text-stone-200">{title}</h3>
      {description && (
        <p className="max-w-xs text-sm leading-6 text-stone-500 dark:text-stone-400">{description}</p>
      )}
      {action}
    </div>
  )
}
