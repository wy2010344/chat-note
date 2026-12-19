import { Suspense } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { CalendarDays, NotebookPen, Settings, Tags } from 'lucide-react'
import { cn } from '~/lib/cn'
import { ToastHost } from './ToastHost'
import { PwaUpdateToast } from './PwaUpdateToast'

const navItems = [
  { key: 'notes', to: '/comment', label: '笔记', icon: NotebookPen },
  { key: 'calendar', to: '/comment/calendar', label: '日历', icon: CalendarDays },
  { key: 'tags', to: '/comment/tags', label: '标签', icon: Tags },
  { key: 'settings', to: '/settings', label: '设置', icon: Settings },
] as const

type NavKey = (typeof navItems)[number]['key']

function activeKey(pathname: string): NavKey | null {
  if (pathname === '/comment' || /^\/comment\/\d+/.test(pathname)) {
    return 'notes'
  }
  if (pathname === '/comment/calendar') {
    return 'calendar'
  }
  if (pathname === '/comment/tags') {
    return 'tags'
  }
  if (pathname === '/settings') {
    return 'settings'
  }
  return null
}

export function AppShell() {
  const { pathname } = useLocation()
  const active = activeKey(pathname)

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      {/* 桌面端侧边栏 */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-stone-200/80 bg-white/60 px-4 py-6 md:flex dark:border-stone-800 dark:bg-stone-900/40">
        <Link to="/comment" className="flex items-center gap-3 px-2">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-orange-500 to-orange-700 text-white shadow-md shadow-orange-600/20">
            <NotebookPen className="h-5 w-5" />
          </span>
          <span>
            <span className="block text-lg font-semibold tracking-tight">ChatNote</span>
            <span className="block text-xs text-stone-500 dark:text-stone-400">离线笔记</span>
          </span>
        </Link>
        <nav className="mt-8 flex flex-col gap-1">
          {navItems.map((item) => {
            const isActive = active === item.key
            return (
              <Link
                key={item.key}
                to={item.to}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  isActive
                    ? 'bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100',
                )}
              >
                <item.icon className="h-[18px] w-[18px]" />
                {item.label}
              </Link>
            )
          })}
        </nav>
        <p className="mt-auto px-2 text-xs leading-5 text-stone-400 dark:text-stone-500">
          数据保存在本机 IndexedDB，可离线使用；历史记录会同步到 Notion。
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="relative min-h-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <span className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>

        {/* 移动端底部导航 */}
        <nav className="shrink-0 border-t border-stone-200/80 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-stone-800 dark:bg-stone-950/90">
          <div className="grid grid-cols-4">
            {navItems.map((item) => {
              const isActive = active === item.key
              return (
                <Link
                  key={item.key}
                  to={item.to}
                  className={cn(
                    'flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium transition active:scale-95',
                    isActive
                      ? 'text-orange-600 dark:text-orange-400'
                      : 'text-stone-500 dark:text-stone-400',
                  )}
                >
                  <item.icon className={cn('h-5 w-5', isActive && 'stroke-[2.4]')} />
                  {item.label}
                </Link>
              )
            })}
          </div>
        </nav>
      </div>

      <ToastHost />
      <PwaUpdateToast />
    </div>
  )
}
