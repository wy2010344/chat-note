export type ToastTone = 'default' | 'success' | 'error'

export type ToastItem = {
  id: number
  message: string
  tone: ToastTone
}

let toasts: ToastItem[] = []
let seed = 0
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

export function toast(message: string, tone: ToastTone = 'default'): void {
  const id = ++seed
  toasts = [...toasts, { id, message, tone }]
  emit()
  setTimeout(() => {
    toasts = toasts.filter((item) => item.id !== id)
    emit()
  }, 3000)
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getToastsSnapshot(): ToastItem[] {
  return toasts
}
