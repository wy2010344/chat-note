import { useEffect } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { X } from 'lucide-react'

/** 新版本提示与离线就绪提示（registerType: 'prompt' 时由用户确认后接管） */
export function PwaUpdateToast() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) {
        return
      }
      // 应用长时间驻留时每小时检查一次更新
      setInterval(() => {
        void registration.update()
      }, 60 * 60 * 1000)
    },
  })

  useEffect(() => {
    if (!offlineReady) {
      return
    }
    const timer = setTimeout(() => setOfflineReady(false), 3000)
    return () => clearTimeout(timer)
  }, [offlineReady, setOfflineReady])

  if (!offlineReady && !needRefresh) {
    return null
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex justify-center px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]">
      <div className="animate-toast-in pointer-events-auto flex items-center gap-3 rounded-2xl border border-stone-200 bg-white/95 px-4 py-2.5 text-sm shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95">
        {needRefresh ? (
          <>
            <span className="text-stone-700 dark:text-stone-200">发现新版本</span>
            <button
              type="button"
              onClick={() => void updateServiceWorker(true)}
              className="rounded-full bg-orange-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-orange-500 active:scale-95"
            >
              立即更新
            </button>
            <button
              type="button"
              aria-label="稍后"
              onClick={() => setNeedRefresh(false)}
              className="text-stone-400 transition hover:text-stone-700 dark:hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          </>
        ) : (
          <>
            <span className="text-stone-700 dark:text-stone-200">已可离线使用</span>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setOfflineReady(false)}
              className="text-stone-400 transition hover:text-stone-700 dark:hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
