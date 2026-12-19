import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import '~/styles/index.css'
import { router } from '~/App'
import { ensureLoaded } from '~/db/commentStore'
import { autoSync } from '~/lib/notion/sync'

void ensureLoaded()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

// 与原项目一致：启动时触发一次 Notion 同步检查（距上次同步超过 12 小时才真正请求）
autoSync()
