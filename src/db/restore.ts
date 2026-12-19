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
  /** 原始行签名：本机与远程都可用同一算法计算，用于增量合并时幂等去重 */
  remoteKey: string
}

function coerceDate(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value
  }
  const date = new Date(value as string | number)
  return Number.isNaN(date.getTime()) ? new Date(0) : date
}

/**
 * 计算一条历史记录在远程同步库中的稳定签名。
 * 本机新建的行按自身字段计算，从远程合并进来的行直接保留原始签名（remoteKey），
 * 两者可以放在同一个集合里比较，从而保证重复拉取不会产生重复数据。
 */
export function buildRowSignature(row: {
  id: number
  commentId: number
  beforeId: number
  createTime: Date
  content: CommentContent
  deleted?: boolean | string
  deviceId: string
}): string {
  const content = row.content
  return JSON.stringify([
    row.id,
    row.commentId,
    row.beforeId,
    row.createTime.toISOString(),
    content.content,
    content.tags,
    content.referCommentIds,
    content.step ?? '',
    content.stepReason ?? '',
    row.deleted ?? null,
    row.deviceId,
  ])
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
    const remoteKey = buildRowSignature({
      id,
      commentId,
      beforeId,
      createTime,
      content,
      ...(deleted !== undefined ? { deleted } : {}),
      deviceId,
    })
    if (seen.has(remoteKey)) {
      continue
    }
    seen.add(remoteKey)
    rows.push({
      id,
      commentId,
      beforeId,
      createTime,
      content,
      ...(deleted !== undefined ? { deleted } : {}),
      deviceId,
      remoteKey,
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
        // 重新编号后的行来自远程：标记为 imported 避免再次推送，并保留原始签名/编号方便后续增量衔接
        imported: true,
        remoteKey: row.remoteKey,
        originId: row.id,
        originCommentId: row.commentId,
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

export type MergeResult = {
  /** 本次合并新增的历史记录行数 */
  addedRows: number
  /** 本次合并新建的笔记数量 */
  addedNotes: number
}

type Anchor = {
  localRowId: number
  localCommentId: number
  time: number
}

function originIdentity(row: Comment): { id: number; commentId: number } {
  return {
    id: row.originId ?? row.id,
    commentId: row.originCommentId ?? row.commentId,
  }
}

function anchorKey(deviceId: string, id: number, commentId: number): string {
  return `${deviceId}|${id}|${commentId}`
}

/**
 * 增量合并来自 Notion 的远程历史记录到本机：
 * - 只追加本机没有的行（按远程原始签名去重，可重复调用且幂等）
 * - 已存在的本机笔记不会被覆盖；远程新版本按 beforeId 链追加到对应笔记的历史末尾并更新快照
 * - 不同设备的自增 id 冲突时，按 deviceId + 原始 id + 原始 commentId 定位链，互不干扰
 * - 合并进来的行分配本机新的连续 id 并标记 imported，不会再次被推送回 Notion
 */
export async function mergeRemoteComments(
  rawRows: readonly unknown[],
): Promise<MergeResult> {
  const normalized = normalizeRemoteRows(rawRows)
  if (!normalized.length) {
    return { addedRows: 0, addedNotes: 0 }
  }
  const sorted = [...normalized].sort(
    (a, b) =>
      a.createTime.getTime() - b.createTime.getTime() ||
      a.id - b.id ||
      a.deviceId.localeCompare(b.deviceId),
  )

  return db.transaction('rw', db.comments, db.currentComments, async () => {
    const existingRows = await db.comments.toArray()
    const existingSnapshots = await db.currentComments.toArray()
    const snapshots = new Map<number, CurrentComment>()
    for (const snapshot of existingSnapshots) {
      snapshots.set(snapshot.commentId, snapshot)
    }

    const knownSigs = new Set<string>()
    const anchors = new Map<string, Anchor[]>()
    const refCandidates = new Map<string, Array<{ localCommentId: number; rootTime: number }>>()

    const registerAnchor = (
      deviceId: string,
      id: number,
      commentId: number,
      anchor: Anchor,
    ): void => {
      const key = anchorKey(deviceId, id, commentId)
      const list = anchors.get(key)
      if (list) {
        list.push(anchor)
      } else {
        anchors.set(key, [anchor])
      }
    }

    const registerRef = (
      deviceId: string,
      originCommentId: number,
      localCommentId: number,
      fallbackTime: number,
    ): void => {
      const key = `${deviceId}|${originCommentId}`
      const list = refCandidates.get(key) ?? []
      if (!list.some((item) => item.localCommentId === localCommentId)) {
        const snapshot = snapshots.get(localCommentId)
        list.push({
          localCommentId,
          rootTime: snapshot?.createTime.getTime() ?? fallbackTime,
        })
        refCandidates.set(key, list)
      }
    }

    const resolveRefs = (
      deviceId: string,
      refs: readonly number[],
      time: number,
    ): number[] => {
      const resolved: number[] = []
      for (const ref of refs) {
        const list = refCandidates.get(`${deviceId}|${ref}`)
        if (!list?.length) {
          continue
        }
        let best = list[0]
        for (const item of list) {
          if (item.rootTime <= time && item.rootTime >= best.rootTime) {
            best = item
          }
        }
        if (!resolved.includes(best.localCommentId)) {
          resolved.push(best.localCommentId)
        }
      }
      return resolved
    }

    let maxId = 0
    for (const row of existingRows) {
      maxId = Math.max(maxId, row.id)
      const sig = row.remoteKey ?? buildRowSignature(row)
      knownSigs.add(sig)
      const origin = originIdentity(row)
      registerAnchor(row.deviceId, origin.id, origin.commentId, {
        localRowId: row.id,
        localCommentId: row.commentId,
        time: row.createTime.getTime(),
      })
      registerRef(row.deviceId, origin.commentId, row.commentId, row.createTime.getTime())
    }

    let nextId = maxId + 1
    const pendingRows: Comment[] = []
    const changedSnapshotIds = new Set<number>()
    let addedNotes = 0

    for (const remote of sorted) {
      if (knownSigs.has(remote.remoteKey)) {
        continue
      }
      const remoteTime = remote.createTime.getTime()
      let anchor: Anchor | undefined
      if (remote.beforeId !== -1) {
        const candidates = anchors.get(
          anchorKey(remote.deviceId, remote.beforeId, remote.commentId),
        )
        if (candidates) {
          for (const candidate of candidates) {
            if (candidate.time > remoteTime) {
              continue
            }
            if (
              !anchor ||
              candidate.time > anchor.time ||
              (candidate.time === anchor.time && candidate.localRowId > anchor.localRowId)
            ) {
              anchor = candidate
            }
          }
        }
      }

      const content: CommentContent = {
        ...remote.content,
        referCommentIds: resolveRefs(
          remote.deviceId,
          remote.content.referCommentIds,
          remoteTime,
        ),
      }
      const rowId = nextId++
      const retainDeleted = (current?: CurrentComment): Pick<Comment, 'deleted'> => {
        if (remote.deleted !== undefined) {
          return { deleted: remote.deleted }
        }
        if (current?.deleted !== undefined) {
          return { deleted: current.deleted }
        }
        return {}
      }

      let commentId: number
      let beforeId: number
      const currentSnapshot = anchor ? snapshots.get(anchor.localCommentId) : undefined
      if (anchor) {
        commentId = anchor.localCommentId
        beforeId = anchor.localRowId
        if (!currentSnapshot || remoteTime >= currentSnapshot.updateTime.getTime()) {
          snapshots.set(commentId, {
            id: commentId,
            commentId,
            content,
            beforeId: rowId,
            createTime: currentSnapshot?.createTime ?? remote.createTime,
            updateTime: remote.createTime,
            ...retainDeleted(currentSnapshot),
            deviceId: remote.deviceId,
          })
          changedSnapshotIds.add(commentId)
        }
      } else {
        commentId = rowId
        beforeId = -1
        addedNotes++
        snapshots.set(commentId, {
          id: commentId,
          commentId,
          content,
          beforeId: rowId,
          createTime: remote.createTime,
          updateTime: remote.createTime,
          ...retainDeleted(),
          deviceId: remote.deviceId,
        })
        changedSnapshotIds.add(commentId)
      }

      pendingRows.push({
        id: rowId,
        commentId,
        content,
        createTime: remote.createTime,
        beforeId,
        ...retainDeleted(currentSnapshot),
        deviceId: remote.deviceId,
        imported: true,
        remoteKey: remote.remoteKey,
        originId: remote.id,
        originCommentId: remote.commentId,
      })
      knownSigs.add(remote.remoteKey)
      registerAnchor(remote.deviceId, remote.id, remote.commentId, {
        localRowId: rowId,
        localCommentId: commentId,
        time: remoteTime,
      })
      registerRef(remote.deviceId, remote.commentId, commentId, remoteTime)
    }

    if (pendingRows.length) {
      await db.comments.bulkAdd(pendingRows)
    }
    if (changedSnapshotIds.size) {
      const changed = [...changedSnapshotIds]
        .map((id) => snapshots.get(id))
        .filter((item): item is CurrentComment => item !== undefined)
      await db.currentComments.bulkPut(changed)
    }
    return { addedRows: pendingRows.length, addedNotes }
  })
}
