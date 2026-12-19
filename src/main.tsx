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

// 启动时先拉取 Notion 远程新增记录增量合并到本机；推送保持原逻辑（距上次同步超过 12 小时才推送）
autoSync()
