import { db, type Comment, type CommentContent, type CurrentComment } from './db'

export type RestoreResult = {
  /** 恢复后的笔记数量 */
  notes: number
  /** 恢复的历史记录行数 */
  rows: number
  /** 恢复后的最大行 id，用于更新 Notion 同步游标 */
  maxRowId: number
}

/**
 * 归一化后的远程历史行。
 * 注意：不同设备各自从 1 开始自增，所以远程行的 id / commentId 可能在不同设备之间重复，
 * 不能直接按 id 作为唯一键；后续会按 beforeId 链重建成独立的笔记再重新编号。
 */
export type NormalizedRemoteRow = {
  id: number
  commentId: number
  beforeId: number
  createTime: Date
  content: CommentContent
  deleted?: boolean | string
  deviceId: string
}

function coerceDate(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value
  }
  const date = new Date(value as string | number)
  return Number.isNaN(date.getTime()) ? new Date(0) : date
}

/**
 * 归一化来自 Notion 的历史记录行，并去掉完全相同的重复行（重复同步的批次）：
 * - 缺少 deviceId 的行标记为 'legacy'
 * - createTime 统一转成 Date
 * - 仅当 id、commentId、beforeId、时间、内容、删除标记完全一致时才视为重复
 */
export function normalizeRemoteRows(rawRows: readonly unknown[]): NormalizedRemoteRow[] {
  const seen = new Set<string>()
  const rows: NormalizedRemoteRow[] = []
  for (const raw of rawRows) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const row = raw as Record<string, unknown>
    const id = Number(row.id)
    if (!Number.isFinite(id) || id <= 0) {
      continue
    }
    const rawContent = (row.content ?? {}) as Record<string, unknown>
    const rawCommentId = Number(row.commentId)
    const commentId = Number.isFinite(rawCommentId) && rawCommentId > 0 ? rawCommentId : id
    const tags = Array.isArray(rawContent.tags)
      ? rawContent.tags.filter((tag): tag is string => typeof tag === 'string')
      : []
    const referCommentIds = Array.isArray(rawContent.referCommentIds)
      ? rawContent.referCommentIds.filter(
          (value): value is number => typeof value === 'number' && Number.isFinite(value),
        )
      : []
    const step = typeof rawContent.step === 'string' && rawContent.step ? rawContent.step : undefined
    const stepReason =
      typeof rawContent.stepReason === 'string' && rawContent.stepReason
        ? rawContent.stepReason
        : undefined
    const content: CommentContent = {
      content: typeof rawContent.content === 'string' ? rawContent.content : '',
      tags,
      referCommentIds,
      ...(step ? { step } : {}),
      ...(stepReason ? { stepReason } : {}),
    }
    const rawBeforeId = Number(row.beforeId)
    const beforeId = Number.isFinite(rawBeforeId) ? rawBeforeId : -1
    const deleted =
      row.deleted === undefined || row.deleted === null || row.deleted === false
        ? undefined
        : typeof row.deleted === 'string'
          ? row.deleted
          : true
    const createTime = coerceDate(row.createTime)
    const deviceId = typeof row.deviceId === 'string' && row.deviceId ? row.deviceId : 'legacy'
    const signature = JSON.stringify([
      id,
      commentId,
      beforeId,
      createTime.toISOString(),
      content,
      deleted ?? null,
      deviceId,
    ])
    if (seen.has(signature)) {
      continue
    }
    seen.add(signature)
    rows.push({
      id,
      commentId,
      beforeId,
      createTime,
      content,
      ...(deleted !== undefined ? { deleted } : {}),
      deviceId,
    })
  }
  return rows.sort((a, b) => a.id - b.id)
}

type Chain = {
  origCommentId: number
  versions: NormalizedRemoteRow[]
}

/**
 * 把多设备混合的远程历史行按 `beforeId` 链重建成一篇篇笔记：
 * - beforeId === -1 或者找不到可衔接的前一行时，作为一篇新笔记的起点
 * - 同 commentId、同 beforeId 有多个候选时，取时间上最近且早于当前行的版本继续
 * 这样即使不同设备复用相同的自增 id，也不会互相覆盖。
 */
function buildChains(rows: readonly NormalizedRemoteRow[]): Chain[] {
  const sorted = [...rows].sort(
    (a, b) => a.createTime.getTime() - b.createTime.getTime() || a.id - b.id,
  )
  const chains: Chain[] = []
  for (const row of sorted) {
    let attached = false
    if (row.beforeId !== -1) {
      let best: Chain | undefined
      for (const chain of chains) {
        const last = chain.versions[chain.versions.length - 1]
        if (last.id !== row.beforeId) {
          continue
        }
        if (last.commentId !== row.commentId) {
          continue
        }
        if (last.createTime.getTime() > row.createTime.getTime()) {
          continue
        }
        if (
          !best ||
          last.createTime.getTime() >
            best.versions[best.versions.length - 1].createTime.getTime()
        ) {
          best = chain
        }
      }
      if (best) {
        best.versions.push(row)
        attached = true
      }
    }
    if (!attached) {
      chains.push({ origCommentId: row.commentId, versions: [row] })
    }
  }
  return chains.sort(
    (a, b) =>
      a.versions[0].createTime.getTime() - b.versions[0].createTime.getTime() ||
      a.versions[0].id - b.versions[0].id,
  )
}

/** 由历史记录重建当前快照：每条笔记取最新一行作为当前内容 */
export function buildCurrentSnapshots(rows: readonly Comment[]): CurrentComment[] {
  const groups = new Map<number, Comment[]>()
  for (const row of rows) {
    const list = groups.get(row.commentId)
    if (list) {
      list.push(row)
    } else {
      groups.set(row.commentId, [row])
    }
  }
  const snapshots: CurrentComment[] = []
  for (const [commentId, group] of groups) {
    const first = group.reduce((min, row) => (row.id < min.id ? row : min), group[0])
    const last = group.reduce((max, row) => (row.id > max.id ? row : max), group[0])
    snapshots.push({
      id: commentId,
      commentId,
      content: last.content,
      beforeId: last.id,
      createTime: first.createTime,
      updateTime: last.createTime,
      ...(last.deleted !== undefined ? { deleted: last.deleted } : {}),
      deviceId: last.deviceId,
    })
  }
  return snapshots.sort(
    (a, b) => b.updateTime.valueOf() - a.updateTime.valueOf() || b.commentId - a.commentId,
  )
}

/** 重新编号：按链生成新的 commentId 与行 id，并修复 beforeId 与引用的 commentId */
function rebuildFromChains(chains: readonly Chain[]): Comment[] {
  let nextId = 1
  const allocated = chains.map((chain) => {
    const newCommentId = nextId
    const newIds = chain.versions.map(() => nextId++)
    return {
      chain,
      newCommentId,
      newIds,
      rootTime: chain.versions[0].createTime.getTime(),
    }
  })

  // 原 commentId -> 新笔记列表（用于重映射 referCommentIds；存在同名冲突时按时间就近选择）
  const candidates = new Map<number, Array<{ newCommentId: number; rootTime: number }>>()
  for (const item of allocated) {
    const list = candidates.get(item.chain.origCommentId) ?? []
    list.push({ newCommentId: item.newCommentId, rootTime: item.rootTime })
    candidates.set(item.chain.origCommentId, list)
  }

  const resolveRef = (ref: number, rootTime: number): number | undefined => {
    const list = candidates.get(ref)
    if (!list?.length) {
      return undefined
    }
    let best = list[0]
    for (const item of list) {
      if (item.rootTime <= rootTime && item.rootTime >= best.rootTime) {
        best = item
      }
    }
    return best.newCommentId
  }

  const result: Comment[] = []
  for (const item of allocated) {
    item.chain.versions.forEach((row, index) => {
      const id = item.newIds[index]
      const referCommentIds = row.content.referCommentIds
        .map((ref) => resolveRef(ref, item.rootTime))
        .filter((ref): ref is number => ref !== undefined)
      result.push({
        id,
        commentId: item.newCommentId,
        content: { ...row.content, referCommentIds },
        createTime: row.createTime,
        beforeId: index === 0 ? -1 : item.newIds[index - 1],
        ...(row.deleted !== undefined ? { deleted: row.deleted } : {}),
        deviceId: row.deviceId,
      })
    })
  }
  return result
}

/**
 * 用 Notion 中的历史记录覆盖本机数据，并重建当前快照。
 * 多设备同步导致原始 id 重复时，会按 beforeId 链拆分回独立笔记并重新编号；
 * 恢复后本机新增记录的 id 从最大 id 继续递增。
 */
export async function replaceLocalWithComments(
  rawRows: readonly unknown[],
): Promise<RestoreResult> {
  const normalized = normalizeRemoteRows(rawRows)
  if (!normalized.length) {
    throw new Error('Notion 中没有可恢复的笔记记录')
  }
  const rows = rebuildFromChains(buildChains(normalized))
  const snapshots = buildCurrentSnapshots(rows)
  await db.transaction('rw', db.comments, db.currentComments, async () => {
    await db.comments.clear()
    await db.currentComments.clear()
    await db.comments.bulkAdd(rows)
    await db.currentComments.bulkAdd(snapshots)
  })
  return {
    notes: snapshots.length,
    rows: rows.length,
    maxRowId: rows.reduce((max, row) => Math.max(max, row.id), 0),
  }
}
