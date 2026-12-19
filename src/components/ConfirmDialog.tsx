import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Sheet } from './Sheet'
import { cn } from '~/lib/cn'

type ConfirmDialogProps = {
  title: string
  description?: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
  busy?: boolean
  input?: {
    value: string
    onChange: (value: string) => void
    placeholder?: string
  }
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  busy = false,
  input,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Sheet
      title={title}
      size="sm"
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-full px-4 py-2 text-sm font-medium text-stone-600 transition hover:bg-stone-100 active:scale-95 disabled:opacity-50 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium text-white shadow-sm transition active:scale-95 disabled:opacity-60',
              danger
                ? 'bg-red-600 shadow-red-600/20 hover:bg-red-500'
                : 'bg-orange-600 shadow-orange-600/20 hover:bg-orange-500',
            )}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmText}
          </button>
        </div>
      }
    >
      {description && (
        <div className="text-sm leading-6 text-stone-600 dark:text-stone-300">{description}</div>
      )}
      {input && (
        <input
          value={input.value}
          onChange={(event) => input.onChange(event.target.value)}
          placeholder={input.placeholder}
          className="mt-4 w-full rounded-2xl border border-stone-200/80 bg-white px-3.5 py-2.5 text-base text-stone-800 outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-500/15 sm:text-sm dark:border-stone-800 dark:bg-stone-950 dark:text-stone-100"
        />
      )}
    </Sheet>
  )
}
