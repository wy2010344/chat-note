import { lazy } from 'react'
import { createHashRouter, Link, Navigate, useRouteError } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { AppShell } from '~/components/AppShell'
import { EmptyState } from '~/components/EmptyState'
import { CommentsPage } from '~/pages/CommentsPage'

// 非首屏页面按路由懒加载；设置页（含 Notion SDK）不进入首屏主包
const CalendarPage = lazy(() =>
  import('~/pages/CalendarPage').then((module) => ({ default: module.CalendarPage })),
)
const CommentDetailPage = lazy(() =>
  import('~/pages/CommentDetailPage').then((module) => ({ default: module.CommentDetailPage })),
)
const HistoryPage = lazy(() =>
  import('~/pages/HistoryPage').then((module) => ({ default: module.HistoryPage })),
)
const SettingsPage = lazy(() =>
  import('~/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
)
const TagsPage = lazy(() =>
  import('~/pages/TagsPage').then((module) => ({ default: module.TagsPage })),
)

function RouteErrorPage() {
  const error = useRouteError()
  const message = error instanceof Error ? error.message : String(error)
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-stone-50 px-6 text-center dark:bg-stone-950">
      <h1 className="text-lg font-semibold">页面出错了</h1>
      <p
        role="alert"
        className="max-w-md break-words text-sm text-stone-500 dark:text-stone-400"
      >
        {message}
      </p>
      <Link
        to="/comment"
        className="rounded-full bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-500 active:scale-95"
      >
        返回笔记
      </Link>
    </div>
  )
}

function NotFoundPage() {
  return (
    <div className="flex h-full items-center justify-center">
      <EmptyState
        icon={<Compass className="h-6 w-6" />}
        title="页面不存在"
        description="你访问的地址可能已经变动。"
        action={
          <Link
            to="/comment"
            className="rounded-full bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-500 active:scale-95"
          >
            返回笔记列表
          </Link>
        }
      />
    </div>
  )
}

/**
 * Hash 路由：
 * GitHub Pages 没有服务端 rewrite，使用 hash 后所有深链形如
 * https://<user>.github.io/chat-note/#/comment/123 ，刷新与直达都可用。
 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <Navigate to="/comment" replace /> },
      { path: 'comment', element: <CommentsPage /> },
      { path: 'comment/tags', element: <TagsPage /> },
      { path: 'comment/calendar', element: <CalendarPage /> },
      { path: 'comment/:commentId', element: <CommentDetailPage /> },
      { path: 'comment/:commentId/history', element: <HistoryPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
