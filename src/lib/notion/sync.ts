import { getIdLargerThan } from '~/db/comments'
import { reloadComments } from '~/db/commentStore'
import type { Comment } from '~/db/db'
import { mergeRemoteComments, replaceLocalWithComments } from '~/db/restore'
import { NotionConfigService } from './configService'

export const commentsNotion = new NotionConfigService('comments_notion', {
  getId(n: Comment) {
    return n.id
  },
  getIdLargerThan,
})

const SyncTimeKey = 'notion_sync_time'
const PullTimeKey = 'notion_pull_time'
const SyncTime = 12 * 60 * 60 * 1000
/** 已合并过的 Notion 批次页面 id 列表（增量拉取游标） */
const AppliedBatchesKey = 'comments_notion_applied_batches'

export type NotionSyncStatus = 'idle' | 'syncing' | 'success' | 'error'

export type NotionSyncState = {
  status: NotionSyncStatus
  error?: string
  /** 上次成功完成同步检查的时间 */
  lastSyncAt?: number
  /** 上次成功拉取检查远程批次的时间 */
  lastPullAt?: number
  /** 推送游标：已推送到 Notion 的最大本机行 id */
  lastRecordId?: number
  /** 拉取游标：已合并过的远程批次数 */
  appliedBatches: number
}

export type SyncOutcome = {
  /** 本次是否有本机新增记录被推送到 Notion */
  pushed: boolean
  /** 本次从远程合并进来的历史行数 */
  addedRows: number
  /** 本次新建的笔记数量 */
  addedNotes: number
  /** 本次处理的远程批次数 */
  pulledBatches: number
  /** 当前离线，未发起请求 */
  offline?: boolean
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

/** 读取已合并的远程批次页面 id 列表 */
export function readAppliedBatches(): string[] {
  try {
    const raw = localStorage.getItem(AppliedBatchesKey)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
  } catch {
    return []
  }
}

function writeAppliedBatches(ids: readonly string[]): void {
  localStorage.setItem(AppliedBatchesKey, JSON.stringify([...new Set(ids)]))
}

function createIdleState(): NotionSyncState {
  return {
    status: 'idle',
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastPullAt: readTimestamp(PullTimeKey),
    lastRecordId: readRecordId(),
    appliedBatches: readAppliedBatches().length,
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

let running: Promise<SyncOutcome> | null = null
let runningPush = false
let timer: ReturnType<typeof setTimeout> | undefined
let onlineListening = false

function scheduleNextSync(delay: number): void {
  if (timer !== undefined) {
    clearTimeout(timer)
  }
  timer = setTimeout(() => {
    timer = undefined
    autoSync()
  }, Math.max(0, delay))
}

/** 按上次推送检查时间安排下一次 12 小时检查（失败或未同步过则延迟一个周期再试，避免死循环） */
function scheduleFromLastPush(): void {
  const lastSyncTime = Number(localStorage.getItem(SyncTimeKey) || '0')
  const elapsed = Date.now() - lastSyncTime
  if (lastSyncTime > 0 && elapsed < SyncTime) {
    scheduleNextSync(Math.max(1000, SyncTime - elapsed))
  } else {
    scheduleNextSync(SyncTime)
  }
}

async function runSync(push: boolean): Promise<SyncOutcome> {
  setState({
    ...state,
    status: 'syncing',
    error: undefined,
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastPullAt: readTimestamp(PullTimeKey),
    lastRecordId: readRecordId(),
    appliedBatches: readAppliedBatches().length,
  })
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setState(createIdleState())
    return { pushed: false, addedRows: 0, addedNotes: 0, pulledBatches: 0, offline: true }
  }
  try {
    // 1. 先拉取远程新增批次并增量合并到本机（只追加，不覆盖本机笔记）
    const batches = await commentsNotion.fetchRemoteBatches()
    const applied = readAppliedBatches()
    const appliedSet = new Set(applied)
    const fresh = batches.filter((batch) => !appliedSet.has(batch.pageId))
    let addedRows = 0
    let addedNotes = 0
    if (fresh.length) {
      const merged = await mergeRemoteComments(fresh.flatMap((batch) => batch.rows))
      addedRows = merged.addedRows
      addedNotes = merged.addedNotes
      if (addedRows > 0) {
        await reloadComments()
      }
      // 记录已合并的批次，下次只拉取新批次
      writeAppliedBatches([...applied, ...fresh.map((batch) => batch.pageId)])
    }
    localStorage.setItem(PullTimeKey, String(Date.now()))

    // 2. 再把本机新增（非远程合并）的记录推送到 Notion
    let pushed = false
    if (push) {
      pushed = await commentsNotion.syncToRemote()
      // 推送检查成功即记录时间，保持 12 小时节流
      localStorage.setItem(SyncTimeKey, String(Date.now()))
    }
    setState({
      status: 'success',
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
    return { pushed, addedRows, addedNotes, pulledBatches: fresh.length }
  } catch (err: unknown) {
    // 后台同步失败不打断使用，错误状态交给设置页展示
    setState({
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
    return { pushed: false, addedRows: 0, addedNotes: 0, pulledBatches: 0 }
  }
}

/**
 * 立即同步（用户手动触发）：先拉取远程新增记录并增量合并，再推送本机新增记录。
 * @param options.push 是否同时推送本机新增记录（默认 true；自动启动同步未到 12 小时时只拉取）
 */
export function syncNow(options: { push?: boolean } = {}): Promise<SyncOutcome> {
  const push = options.push ?? true
  if (!running) {
    runningPush = push
    running = runSync(push).finally(() => {
      running = null
      runningPush = false
    })
    return running
  }
  if (!push || runningPush) {
    return running
  }
  // 正在进行的流程不包含推送：等它完成后补一次带推送的同步
  return running.then(() => syncNow({ push: true }))
}

/**
 * 从 Notion 同步子库拉取全部历史记录并恢复本机数据（覆盖本机现有笔记）。
 * 恢复后把推送游标推进到最大行 id，避免把这些来自 Notion 的记录再次推送回去；
 * 同时把已拉取的批次记为已合并，避免下次启动重复合并。
 */
export async function restoreFromNotion(): Promise<{ notes: number; rows: number }> {
  if (running) {
    await running
  }
  setState({
    ...state,
    status: 'syncing',
    error: undefined,
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastPullAt: readTimestamp(PullTimeKey),
    lastRecordId: readRecordId(),
    appliedBatches: readAppliedBatches().length,
  })
  try {
    const batches = await commentsNotion.fetchRemoteBatches()
    const rows = batches.flatMap((batch) => batch.rows)
    const result = await replaceLocalWithComments(rows)
    const now = Date.now()
    localStorage.setItem(commentsNotion.lastSyncIdKey, String(result.maxRowId))
    localStorage.setItem(SyncTimeKey, String(now))
    localStorage.setItem(PullTimeKey, String(now))
    writeAppliedBatches(batches.map((batch) => batch.pageId))
    await reloadComments()
    setState({
      status: 'success',
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
    scheduleFromLastPush()
    return { notes: result.notes, rows: result.rows }
  } catch (err: unknown) {
    setState({
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
    throw err
  }
}

function ensureOnlineListener(): void {
  if (onlineListening || typeof window === 'undefined') {
    return
  }
  onlineListening = true
  window.addEventListener('online', () => {
    autoSync()
  })
}

/**
 * 自动同步：
 * - 应用启动 / 恢复联网时：总是先拉取远程新增批次并增量合并到本机
 * - 推送保持原逻辑：距上次推送检查超过 12 小时才推送，并按 12 小时安排下一次检查
 */
export function autoSync(): void {
  ensureOnlineListener()
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // 离线时不发请求，等 online 事件或下一个定时器再试
    scheduleNextSync(SyncTime)
    return
  }
  const lastSyncTime = Number(localStorage.getItem(SyncTimeKey) || '0')
  const needPush = Date.now() - lastSyncTime > SyncTime
  void syncNow({ push: needPush }).then(() => {
    scheduleFromLastPush()
  })
}
