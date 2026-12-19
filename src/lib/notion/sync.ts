import { getIdLargerThan } from '~/db/comments'
import { reloadComments } from '~/db/commentStore'
import type { Comment } from '~/db/db'
import { replaceLocalWithComments } from '~/db/restore'
import { NotionConfigService } from './configService'

export const commentsNotion = new NotionConfigService('comments_notion', {
  getId(n: Comment) {
    return n.id
  },
  getIdLargerThan,
})

const SyncTimeKey = 'notion_sync_time'
const SyncTime = 12 * 60 * 60 * 1000

export type NotionSyncStatus = 'idle' | 'syncing' | 'success' | 'error'

export type NotionSyncState = {
  status: NotionSyncStatus
  error?: string
  lastSyncAt?: number
  lastRecordId?: number
}

function readTimestamp(key: string): number | undefined {
  const value = Number(localStorage.getItem(key) || '0')
  return value > 0 ? value : undefined
}

function readRecordId(): number | undefined {
  const raw = localStorage.getItem(commentsNotion.lastSyncIdKey)
  if (raw === null) {
    return undefined
  }
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function createIdleState(): NotionSyncState {
  return {
    status: 'idle',
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastRecordId: readRecordId(),
  }
}

let state: NotionSyncState = createIdleState()
const listeners = new Set<() => void>()

function setState(next: NotionSyncState): void {
  state = next
  listeners.forEach((listener) => listener())
}

export function subscribeNotionSync(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getNotionSyncSnapshot(): NotionSyncState {
  return state
}

let syncing: Promise<boolean> | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function scheduleNextSync(delay: number): void {
  if (timer !== undefined) {
    clearTimeout(timer)
  }
  timer = setTimeout(() => {
    timer = undefined
    autoSync()
  }, Math.max(0, delay))
}

async function runSync(): Promise<boolean> {
  setState({
    ...state,
    status: 'syncing',
    error: undefined,
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastRecordId: readRecordId(),
  })
  try {
    const synced = await commentsNotion.syncToRemote()
    if (synced) {
      const now = Date.now()
      localStorage.setItem(SyncTimeKey, String(now))
      setState({
        status: 'success',
        lastSyncAt: now,
        lastRecordId: readRecordId(),
      })
      scheduleNextSync(SyncTime)
    } else {
      setState({
        status: 'idle',
        lastSyncAt: readTimestamp(SyncTimeKey),
        lastRecordId: readRecordId(),
      })
    }
    return synced
  } catch (err: unknown) {
    // 后台同步失败不打断使用，错误状态交给设置页展示
    setState({
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastRecordId: readRecordId(),
    })
    return false
  }
}

/** 立即同步（用户手动触发） */
export function syncNow(): Promise<boolean> {
  if (!syncing) {
    syncing = runSync().finally(() => {
      syncing = null
    })
  }
  return syncing
}

/**
 * 从 Notion 同步子库拉取全部历史记录并恢复本机数据（覆盖本机现有笔记）。
 * 恢复后把同步游标推进到最大行 id，避免把这些来自 Notion 的记录再次推送回去。
 */
export async function restoreFromNotion(): Promise<{ notes: number; rows: number }> {
  if (syncing) {
    await syncing
  }
  setState({
    ...state,
    status: 'syncing',
    error: undefined,
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastRecordId: readRecordId(),
  })
  try {
    const rows = await commentsNotion.fetchRemoteRecords()
    const result = await replaceLocalWithComments(rows)
    const now = Date.now()
    localStorage.setItem(commentsNotion.lastSyncIdKey, String(result.maxRowId))
    localStorage.setItem(SyncTimeKey, String(now))
    await reloadComments()
    setState({ status: 'success', lastSyncAt: now, lastRecordId: result.maxRowId })
    scheduleNextSync(SyncTime)
    return { notes: result.notes, rows: result.rows }
  } catch (err: unknown) {
    setState({
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastRecordId: readRecordId(),
    })
    throw err
  }
}

/**
 * 自动同步（保持原逻辑：应用启动时若距离上次同步超过半天则同步一次，
 * 成功后安排下一次；这里补上了「未到时间也安排下一次」的定时器，避免必须刷新页面才能触发）。
 */
export function autoSync(): void {
  const lastSyncTime = Number(localStorage.getItem(SyncTimeKey) || '0')
  const elapsed = Date.now() - lastSyncTime
  if (elapsed > SyncTime) {
    void syncNow().then((synced) => {
      if (!synced && state.status === 'idle') {
        // 没有新数据也算一次成功检查，安排下次
        scheduleNextSync(SyncTime)
      }
    })
  } else {
    scheduleNextSync(SyncTime - elapsed)
  }
}
