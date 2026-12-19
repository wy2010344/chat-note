import { getIdLargerThan } from '~/db/comments'
import { onLocalChange, reloadComments } from '~/db/commentStore'
import { db, type Comment } from '~/db/db'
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
/** 已合并过的 Notion 批次页面 id 列表（本地幂等去重） */
const AppliedBatchesKey = 'comments_notion_applied_batches'
/** 服务端增量拉取水位：已拉取到的最大 Notion 页面 created_time（ISO 字符串） */
const PullWatermarkKey = 'comments_notion_pull_watermark'

/** 应用停留前台时的定期增量同步间隔 */
const RefreshInterval = 30 * 60 * 1000
/** 同步失败后的重试间隔（短退避，尽快把未同步数据补上） */
const RetryInterval = 5 * 60 * 1000
/** 离线时的检查间隔（联网事件会立即触发，不依赖这个定时器） */
const OfflineRetryInterval = 5 * 60 * 1000
/** 本地写入后触发自动同步的防抖时间 */
const MutationSyncDelay = 1500

export type NotionSyncStatus = 'idle' | 'syncing' | 'success' | 'error'

export type NotionSyncState = {
  status: NotionSyncStatus
  error?: string
  /** 上次成功完成同步的时间 */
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

/** 服务端增量拉取水位（Notion 页面 created_time） */
export function readPullWatermark(): string | undefined {
  const value = localStorage.getItem(PullWatermarkKey)
  return value ? value : undefined
}

function pickLaterIso(
  current: string | undefined,
  candidate: string | undefined,
): string | undefined {
  if (!candidate) {
    return current
  }
  if (!current) {
    return candidate
  }
  const currentTime = Date.parse(current)
  const candidateTime = Date.parse(candidate)
  if (Number.isNaN(currentTime) || Number.isNaN(candidateTime)) {
    return candidate > current ? candidate : current
  }
  return candidateTime >= currentTime ? candidate : current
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
let timer: ReturnType<typeof setTimeout> | undefined
let mutationTimer: ReturnType<typeof setTimeout> | undefined
let triggersReady = false

function scheduleNextSync(delay: number): void {
  if (timer !== undefined) {
    clearTimeout(timer)
  }
  timer = setTimeout(() => {
    timer = undefined
    autoSync()
  }, Math.max(0, delay))
}

function scheduleAfterSync(): void {
  scheduleNextSync(state.status === 'error' ? RetryInterval : RefreshInterval)
}

/**
 * 游标自愈：
 * - 本机笔记库为空但同步游标还在（例如本地数据库被清理/重建）：重置拉取与推送游标，
 *   让远程记录重新拉回本机，本地后续新建也不会被旧游标挡住
 * - 推送游标大于本机最大行 id：本机数据库被重建过，重置推送游标，把现有记录重新推送
 */
async function repairCursorsIfNeeded(): Promise<void> {
  const count = await db.comments.count()
  if (count === 0) {
    const hasSyncState =
      readAppliedBatches().length > 0 ||
      readRecordId() !== undefined ||
      Boolean(readPullWatermark())
    if (hasSyncState) {
      writeAppliedBatches([])
      localStorage.removeItem(commentsNotion.lastSyncIdKey)
      localStorage.removeItem(PullWatermarkKey)
    }
    return
  }
  const lastRow = await db.comments.orderBy('id').last()
  const pushCursor = readRecordId()
  if (pushCursor !== undefined && lastRow && pushCursor > lastRow.id) {
    localStorage.removeItem(commentsNotion.lastSyncIdKey)
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function runSync(): Promise<SyncOutcome> {
  setState({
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
  let addedRows = 0
  let addedNotes = 0
  let pulledBatches = 0
  let pushed = false
  let pullError: unknown
  let pushError: unknown

  // 1. 服务端增量拉取远程新批次（created_time 水位），按完整行签名幂等合并到本机
  try {
    await repairCursorsIfNeeded()
    const watermark = readPullWatermark()
    const batches = await commentsNotion.fetchRemoteBatches(watermark)
    const applied = readAppliedBatches()
    const appliedSet = new Set(applied)
    const fresh = batches.filter((batch) => !appliedSet.has(batch.pageId))
    pulledBatches = fresh.length
    if (fresh.length) {
      const merged = await mergeRemoteComments(fresh.flatMap((batch) => batch.rows))
      addedRows = merged.addedRows
      addedNotes = merged.addedNotes
      if (addedRows > 0) {
        await reloadComments()
      }
      // 先记录已合并批次，再推进水位；任何一步崩溃后重试都会因幂等去重而安全
      writeAppliedBatches([...applied, ...fresh.map((batch) => batch.pageId)])
    }
    let nextWatermark = watermark
    for (const batch of batches) {
      nextWatermark = pickLaterIso(nextWatermark, batch.createdAt)
    }
    if (nextWatermark) {
      localStorage.setItem(PullWatermarkKey, nextWatermark)
    }
    localStorage.setItem(PullTimeKey, String(Date.now()))
  } catch (err: unknown) {
    pullError = err
  }

  // 2. 无论拉取是否成功，都尝试推送本机新增（没有新增时只读本地 IndexedDB，不产生网络请求）
  // 拉取失败不能阻塞推送，优先保证本机未同步的数据尽快备份到 Notion
  try {
    pushed = await commentsNotion.syncToRemote()
    localStorage.setItem(SyncTimeKey, String(Date.now()))
  } catch (err: unknown) {
    pushError = err
  }

  if (pullError || pushError) {
    // 后台同步失败不打断使用，错误状态交给设置页展示；游标只会在确认成功后推进，稍后自动重试
    const message = [
      pullError ? `拉取失败：${errorMessage(pullError)}` : '',
      pushError ? `推送失败：${errorMessage(pushError)}` : '',
    ]
      .filter(Boolean)
      .join('；')
    setState({
      status: 'error',
      error: message,
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
    return { pushed, addedRows, addedNotes, pulledBatches }
  }

  setState({
    status: 'success',
    lastSyncAt: readTimestamp(SyncTimeKey),
    lastPullAt: readTimestamp(PullTimeKey),
    lastRecordId: readRecordId(),
    appliedBatches: readAppliedBatches().length,
  })
  return { pushed, addedRows, addedNotes, pulledBatches }
}

/** 立即同步（手动点击 / 后台触发共用）：始终执行增量拉取 + 推送，进行中的请求会复用 */
export function syncNow(): Promise<SyncOutcome> {
  if (!running) {
    running = runSync().finally(() => {
      running = null
    })
  }
  return running
}

/**
 * 从 Notion 同步子库拉取全部历史记录并恢复本机数据（覆盖本机现有笔记）。
 * 恢复后把推送游标推进到最大行 id，并记录全部批次与拉取水位，后续增量同步不会重复导入。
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
    let watermark: string | undefined
    for (const batch of batches) {
      watermark = pickLaterIso(watermark, batch.createdAt)
    }
    if (watermark) {
      localStorage.setItem(PullWatermarkKey, watermark)
    } else {
      localStorage.removeItem(PullWatermarkKey)
    }
    await reloadComments()
    setState({
      status: 'success',
      lastSyncAt: readTimestamp(SyncTimeKey),
      lastPullAt: readTimestamp(PullTimeKey),
      lastRecordId: readRecordId(),
      appliedBatches: readAppliedBatches().length,
    })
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

async function runScheduledSync(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // 离线时不发请求，等 online 事件或下一个定时器再试
    scheduleNextSync(OfflineRetryInterval)
    return
  }
  await syncNow()
  scheduleAfterSync()
}

function ensureBackgroundTriggers(): void {
  if (triggersReady || typeof window === 'undefined') {
    return
  }
  triggersReady = true
  // 恢复联网 / PWA 从后台切回前台时立即做一次增量同步
  window.addEventListener('online', () => {
    autoSync()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      autoSync()
    }
  })
  // 本地写入（新建 / 编辑 / 删除 / 恢复版本）后防抖推送，尽量缩短未同步窗口
  onLocalChange(() => {
    if (mutationTimer !== undefined) {
      clearTimeout(mutationTimer)
    }
    mutationTimer = setTimeout(() => {
      mutationTimer = undefined
      autoSync()
    }, MutationSyncDelay)
  })
}

/**
 * 自动增量同步：
 * - 应用启动、恢复联网、切回前台、本地写入后都会执行「先增量拉取合并，再推送本机新增」
 * - 推送不再被 12 小时节流：没有本机新增时只读本地数据库，不产生请求
 * - 成功后 30 分钟再次检查；失败后 5 分钟短退避重试，确保未同步数据尽快补上
 */
export function autoSync(): void {
  ensureBackgroundTriggers()
  void runScheduledSync()
}
