import { useSyncExternalStore } from 'react'
import { getToastsSnapshot, subscribeToasts } from '~/lib/toast'
import { cn } from '~/lib/cn'

export function ToastHost() {
  const toasts = useSyncExternalStore(subscribeToasts, getToastsSnapshot)

  if (!toasts.length) {
    return null
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex flex-col items-center gap-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]">
      {toasts.map((item) => (
        <div
          key={item.id}
          role="status"
          className={cn(
            'animate-toast-in rounded-full px-4 py-2 text-sm font-medium shadow-lg',
            item.tone === 'error' && 'bg-red-600 text-white',
            item.tone === 'success' && 'bg-emerald-600 text-white',
            item.tone === 'default' && 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900',
          )}
        >
          {item.message}
        </div>
      ))}
    </div>
  )
}
