import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useVisualViewportInset } from '~/hooks/useVisualViewportInset'
import { cn } from '~/lib/cn'

/** 弹层栈：嵌套弹层时 Esc 只关闭最上层 */
const sheetStack: symbol[] = []

type SheetProps = {
  title?: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
  /** 桌面端宽度限制 */
  size?: 'md' | 'sm'
}

/**
 * 移动端底部弹层 / 桌面端居中对话框。
 * 支持点击遮罩、Esc 关闭，并跟随软键盘上移。
 */
export function Sheet({ title, subtitle, onClose, children, footer, className, size = 'md' }: SheetProps) {
  const inset = useVisualViewportInset()

  useEffect(() => {
    const id = Symbol('sheet')
    sheetStack.push(id)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && sheetStack[sheetStack.length - 1] === id) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const index = sheetStack.indexOf(id)
      if (index >= 0) {
        sheetStack.splice(index, 1)
      }
    }
  }, [onClose])

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:items-center md:justify-center md:p-6"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="关闭"
        tabIndex={-1}
        className="animate-fade-in absolute inset-0 cursor-default bg-stone-950/45 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        style={{ marginBottom: inset > 0 ? inset : undefined }}
        className={cn(
          'animate-sheet-up relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-stone-200/70 bg-white shadow-2xl dark:border-stone-800 dark:bg-stone-900',
          size === 'md' ? 'md:max-w-lg md:rounded-[28px]' : 'md:max-w-sm md:rounded-[28px]',
          className,
        )}
      >
        <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-stone-200 md:hidden dark:bg-stone-700" />
        {(title || subtitle) && (
          <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3">
            <div className="min-w-0">
              {title && (
                <h2 className="truncate text-lg font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 active:scale-95 dark:hover:bg-stone-800 dark:hover:text-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-stone-100 bg-white/95 px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:border-stone-800 dark:bg-stone-900/95 md:pb-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
