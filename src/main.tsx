import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import '~/styles/index.css'
import { router } from '~/App'
import { ensureLoaded } from '~/db/commentStore'

void ensureLoaded()

// 请求持久化存储，降低浏览器在存储紧张时清理 IndexedDB 导致未同步数据丢失的风险
if (navigator.storage?.persist) {
  navigator.storage.persist().catch(() => undefined)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

// 启动时异步加载同步模块并触发增量同步（拆包，避免 Notion SDK 阻塞首屏）
void import('~/lib/notion/sync')
  .then(({ autoSync }) => autoSync())
  .catch(() => undefined)
