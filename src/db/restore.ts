import { db, type Comment, type CommentContent, type CurrentComment } from './db'
import {
  buildRowSignature,
  deterministicUid,
  isValidUid,
  resolveLocalIdentities,
  signatureOfRow,
} from './identity'

export { buildRowSignature } from './identity'

export type RestoreResult = {
  /** 恢复后的笔记数量 */
  notes: number
  /** 恢复后的历史记录行数 */
  rows: number
  /** 恢复后的最大行 id，用于更新 Notion 同步游标 */
  maxRowId: number
}

/**
 * 归一化后的远程历史行。
 * 注意：不同设备各自从 1 开始自增，所以远程行的 id / commentId 可能在不同设备之间重复，
 * 不能直接按 id 作为唯一键；后续按 uid / beforeId 链重建成独立的笔记再重新编号。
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
  /** 跨设备稳定身份（旧版本推送的行没有这些字段） */
  noteUid?: string
  rowUid?: string
  prevUid?: string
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
    const noteUid = isValidUid(row.noteUid) ? row.noteUid : undefined
    const rowUid = isValidUid(row.rowUid) ? row.rowUid : undefined
    const prevUid = isValidUid(row.prevUid) ? row.prevUid : undefined
    rows.push({
      id,
      commentId,
      beforeId,
      createTime,
      content,
      ...(deleted !== undefined ? { deleted } : {}),
      deviceId,
      remoteKey,
      ...(noteUid ? { noteUid } : {}),
      ...(rowUid ? { rowUid } : {}),
      ...(prevUid ? { prevUid } : {}),
    })
  }
  return rows.sort((a, b) => a.id - b.id)
}

function legacyRowKey(deviceId: string, id: number, commentId: number): string {
  return `${deviceId}|${id}|${commentId}`
}

function compareRemote(a: NormalizedRemoteRow, b: NormalizedRemoteRow): number {
  return (
    a.createTime.getTime() - b.createTime.getTime() ||
    a.id - b.id ||
    a.deviceId.localeCompare(b.deviceId) ||
    a.remoteKey.localeCompare(b.remoteKey)
  )
}

type PreparedRemoteRow = {
  raw: NormalizedRemoteRow
  /** 最终确定的行 uid（发生冲突时会被确定性重命名） */
  rowUid: string
  /** 上一条历史行的 uid（旧数据按 beforeId 链推导） */
  prevUid?: string
  noteUid?: string
}

/**
 * 为远程行补全 uid：
 * - 没有 rowUid 的旧行按原始签名确定性推导（所有设备结果一致）
 * - 没有 prevUid 的旧行按 beforeId 链找到同批次父行的 uid
 */
function prepareRemoteRows(normalized: readonly NormalizedRemoteRow[]): PreparedRemoteRow[] {
  const sorted = [...normalized].sort(compareRemote)
  const desiredUid = new Map<NormalizedRemoteRow, string>()
  const uidByLegacyKey = new Map<string, string>()
  for (const row of sorted) {
    const uid = row.rowUid ?? deterministicUid('row', row.remoteKey)
    desiredUid.set(row, uid)
    const key = legacyRowKey(row.deviceId, row.id, row.commentId)
    if (!uidByLegacyKey.has(key)) {
      uidByLegacyKey.set(key, uid)
    }
  }
  return sorted.map((row) => {
    let prevUid = row.prevUid
    if (!prevUid && row.beforeId !== -1) {
      prevUid = uidByLegacyKey.get(legacyRowKey(row.deviceId, row.beforeId, row.commentId))
    }
    return {
      raw: row,
      rowUid: desiredUid.get(row)!,
      ...(prevUid ? { prevUid } : {}),
      ...(row.noteUid ? { noteUid: row.noteUid } : {}),
    }
  })
}

/** 冲突时确定性地生成新 uid：同一份冲突数据在所有设备上得到同一个新 uid */
function uniqueDeterministic(
  namespace: string,
  base: string,
  seed: string,
  taken: { has(uid: string): boolean },
): string {
  let candidate = deterministicUid(namespace, `${base}|${seed}`)
  let counter = 1
  while (taken.has(candidate)) {
    candidate = deterministicUid(namespace, `${base}|${seed}|${counter++}`)
  }
  return candidate
}

type Chain = {
  origCommentId: number
  versions: PreparedRemoteRow[]
  noteUid?: string
}

function lastTime(chain: Chain): number {
  return chain.versions[chain.versions.length - 1].raw.createTime.getTime()
}

function registerChainLastKey(map: Map<string, Chain[]>, key: string, chain: Chain): void {
  const list = map.get(key)
  if (!list) {
    map.set(key, [chain])
  } else if (!list.includes(chain)) {
    list.push(chain)
  }
}

function pickChain(
  candidates: Chain[] | undefined,
  remote: NormalizedRemoteRow,
  noteUid: string | undefined,
): Chain | undefined {
  if (!candidates?.length) {
    return undefined
  }
  const remoteTime = remote.createTime.getTime()
  let pool = candidates.filter((chain) => lastTime(chain) <= remoteTime)
  if (!pool.length) {
    return undefined
  }
  if (noteUid) {
    const matching = pool.filter((chain) => !chain.noteUid || chain.noteUid === noteUid)
    if (matching.length) {
      pool = matching
    }
  }
  let best = pool[0]
  for (const chain of pool) {
    if (lastTime(chain) > lastTime(best)) {
      best = chain
    }
  }
  return best
}

/**
 * 全量重建：把多设备混合的远程历史行按 uid / beforeId 链重建成一篇篇笔记。
 * 优先使用 prevUid 精准衔接；旧数据没有 uid 时退回 beforeId + commentId + 时间匹配；
 * 同一 noteUid 的分支会合并到同一篇笔记。行 uid 冲突时确定性重命名，绝不覆盖数据。
 */
function buildChainsFromPrepared(prepared: readonly PreparedRemoteRow[]): Chain[] {
  const claimedRowUid = new Map<string, string>()
  const finalUidByLegacyKey = new Map<string, string>()
  const withFinalUid = prepared.map((item) => {
    let uid = item.rowUid
    const existing = claimedRowUid.get(uid)
    if (existing && existing !== item.raw.remoteKey) {
      uid = uniqueDeterministic('row-collision', item.rowUid, item.raw.remoteKey, claimedRowUid)
    }
    claimedRowUid.set(uid, item.raw.remoteKey)
    const next: PreparedRemoteRow = { ...item, rowUid: uid }
    const key = legacyRowKey(item.raw.deviceId, item.raw.id, item.raw.commentId)
    if (!finalUidByLegacyKey.has(key)) {
      finalUidByLegacyKey.set(key, uid)
    }
    return next
  })
  // 父行可能刚被重命名，重新按 beforeId 推导 prevUid
  const rows = withFinalUid.map((item) => {
    if (item.raw.prevUid || item.raw.beforeId === -1) {
      return item
    }
    const predicted = finalUidByLegacyKey.get(
      legacyRowKey(item.raw.deviceId, item.raw.beforeId, item.raw.commentId),
    )
    return predicted ? { ...item, prevUid: predicted } : item
  })

  const chains: Chain[] = []
  const chainsByRowUid = new Map<string, Chain[]>()
  const chainsByLegacyKey = new Map<string, Chain[]>()
  const chainsByNoteUid = new Map<string, Chain>()

  for (const row of rows) {
    const remote = row.raw
    let target: Chain | undefined

    if (row.prevUid) {
      const candidates = (chainsByRowUid.get(row.prevUid) ?? []).filter((chain) => {
        const last = chain.versions[chain.versions.length - 1]
        return last.rowUid === row.prevUid
      })
      target = pickChain(candidates, remote, row.noteUid)
    }
    if (!target && remote.beforeId !== -1) {
      const candidates = (
        chainsByLegacyKey.get(legacyRowKey(remote.deviceId, remote.beforeId, remote.commentId)) ?? []
      ).filter((chain) => {
        const last = chain.versions[chain.versions.length - 1]
        return (
          last.raw.id === remote.beforeId &&
          last.raw.commentId === remote.commentId &&
          last.raw.deviceId === remote.deviceId
        )
      })
      target = pickChain(candidates, remote, row.noteUid)
    }
    if (!target && row.noteUid && (row.prevUid || remote.beforeId !== -1)) {
      // 同一 noteUid 的分支（例如离线并行编辑）：归入同一篇笔记，历史只追加不覆盖
      target = chainsByNoteUid.get(row.noteUid)
    }

    if (target) {
      if (!target.noteUid && row.noteUid && !chainsByNoteUid.has(row.noteUid)) {
        target.noteUid = row.noteUid
        chainsByNoteUid.set(row.noteUid, target)
      }
      target.versions.push(row)
    } else {
      let noteUid: string | undefined
      if (row.noteUid) {
        noteUid = chainsByNoteUid.has(row.noteUid)
          ? uniqueDeterministic('note-collision', row.noteUid, remote.remoteKey, chainsByNoteUid)
          : row.noteUid
      }
      target = {
        origCommentId: remote.commentId,
        versions: [row],
        ...(noteUid ? { noteUid } : {}),
      }
      chains.push(target)
      if (noteUid) {
        chainsByNoteUid.set(noteUid, target)
      }
    }

    const uidList = chainsByRowUid.get(row.rowUid)
    if (uidList) {
      uidList.push(target)
    } else {
      chainsByRowUid.set(row.rowUid, [target])
    }
    registerChainLastKey(
      chainsByLegacyKey,
      legacyRowKey(remote.deviceId, remote.id, remote.commentId),
      target,
    )
  }

  const usedNoteUids = new Set(chains.map((chain) => chain.noteUid).filter(Boolean) as string[])
  for (const chain of chains) {
    if (chain.noteUid) {
      continue
    }
    const root = chain.versions[0]
    let noteUid = deterministicUid('note', root.rowUid)
    if (usedNoteUids.has(noteUid)) {
      noteUid = uniqueDeterministic('note-collision', noteUid, root.raw.remoteKey, usedNoteUids)
    }
    chain.noteUid = noteUid
    usedNoteUids.add(noteUid)
  }

  return chains.sort(
    (a, b) =>
      a.versions[0].raw.createTime.getTime() - b.versions[0].raw.createTime.getTime() ||
      a.versions[0].raw.id - b.versions[0].raw.id,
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
      ...(last.noteUid ?? first.noteUid
        ? { noteUid: (last.noteUid ?? first.noteUid)! }
        : {}),
      ...(last.rowUid ? { rowUid: last.rowUid } : {}),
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
      rootTime: chain.versions[0].raw.createTime.getTime(),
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
      const raw = row.raw
      const referCommentIds = raw.content.referCommentIds
        .map((ref) => resolveRef(ref, item.rootTime))
        .filter((ref): ref is number => ref !== undefined)
      const prevUid =
        row.prevUid ??
        (index > 0 ? item.chain.versions[index - 1].rowUid : undefined)
      result.push({
        id,
        commentId: item.newCommentId,
        content: { ...raw.content, referCommentIds },
        createTime: raw.createTime,
        beforeId: index === 0 ? -1 : item.newIds[index - 1],
        ...(raw.deleted !== undefined ? { deleted: raw.deleted } : {}),
        deviceId: raw.deviceId,
        // 重新编号后的行来自远程：标记为 imported 避免再次推送，并保留原始签名/编号方便后续增量衔接
        imported: true,
        remoteKey: raw.remoteKey,
        originId: raw.id,
        originCommentId: raw.commentId,
        ...(item.chain.noteUid ? { noteUid: item.chain.noteUid } : {}),
        rowUid: row.rowUid,
        ...(prevUid ? { prevUid } : {}),
      })
    })
  }
  return result
}

/**
 * 用 Notion 中的历史记录覆盖本机数据，并重建当前快照。
 * 多设备同步导致原始 id 重复时，会按 uid / beforeId 链拆分回独立笔记并重新编号；
 * 恢复后本机新增记录的 id 从最大 id 继续递增。
 */
export async function replaceLocalWithComments(
  rawRows: readonly unknown[],
): Promise<RestoreResult> {
  const normalized = normalizeRemoteRows(rawRows)
  if (!normalized.length) {
    throw new Error('Notion 中没有可恢复的笔记记录')
  }
  const rows = rebuildFromChains(buildChainsFromPrepared(prepareRemoteRows(normalized)))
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

type AnchorEntry = {
  localRowId: number
  localCommentId: number
  time: number
  remoteKey: string
  rowUid: string
}

function pushToMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) {
    list.push(value)
  } else {
    map.set(key, [value])
  }
}

function addNoteUidOwner(
  notesByUid: Map<string, Set<number>>,
  noteUid: string,
  commentId: number,
): void {
  const set = notesByUid.get(noteUid)
  if (set) {
    set.add(commentId)
  } else {
    notesByUid.set(noteUid, new Set([commentId]))
  }
}

/**
 * 增量合并来自 Notion 的远程历史记录到本机：
 * - 只追加本机没有的行（按远程原始签名去重，可重复调用且幂等）
 * - 已存在的本机笔记不会被覆盖；远程新版本按 prevUid / noteUid 精准衔接，旧数据退回 beforeId 链
 * - uid 冲突（不同内容却复用了同一 uid）时确定性重命名，绝不覆盖或丢弃任何一方的数据
 * - 合并进来的行保留稳定 uid 并标记 imported，不会再次被推送回 Notion
 */
export async function mergeRemoteComments(
  rawRows: readonly unknown[],
): Promise<MergeResult> {
  const normalized = normalizeRemoteRows(rawRows)
  if (!normalized.length) {
    return { addedRows: 0, addedNotes: 0 }
  }
  const preparedRows = prepareRemoteRows(normalized)

  return db.transaction('rw', db.comments, db.currentComments, async () => {
    const existingRows = await db.comments.toArray()
    const existingSnapshots = await db.currentComments.toArray()
    const snapshots = new Map<number, CurrentComment>()
    for (const snapshot of existingSnapshots) {
      snapshots.set(snapshot.commentId, snapshot)
    }

    const knownSigs = new Set<string>()
    const anchorsByUid = new Map<string, AnchorEntry[]>()
    const anchorsByLegacy = new Map<string, AnchorEntry[]>()
    const rowUidOwner = new Map<string, { remoteKey: string }>()
    const notesByUid = new Map<string, Set<number>>()
    const noteUidByCommentId = new Map<number, string>()
    const refCandidates = new Map<string, Array<{ localCommentId: number; rootTime: number }>>()

    const identities = resolveLocalIdentities(existingRows)
    for (const [commentId, noteUid] of identities.noteUidByCommentId) {
      noteUidByCommentId.set(commentId, noteUid)
      addNoteUidOwner(notesByUid, noteUid, commentId)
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
      const sig = signatureOfRow(row)
      knownSigs.add(sig)
      const identity = identities.byRowId.get(row.id)
      const rowUid = identity?.rowUid ?? row.rowUid
      const noteUid = identity?.noteUid ?? noteUidByCommentId.get(row.commentId)
      if (!rowUid || !noteUid) {
        continue
      }
      const entry: AnchorEntry = {
        localRowId: row.id,
        localCommentId: row.commentId,
        time: row.createTime.getTime(),
        remoteKey: sig,
        rowUid,
      }
      pushToMap(anchorsByUid, rowUid, entry)
      const originId = row.originId ?? row.id
      const originCommentId = row.originCommentId ?? row.commentId
      pushToMap(anchorsByLegacy, legacyRowKey(row.deviceId, originId, originCommentId), entry)
      if (!rowUidOwner.has(rowUid)) {
        rowUidOwner.set(rowUid, { remoteKey: sig })
      }
      registerRef(row.deviceId, originCommentId, row.commentId, row.createTime.getTime())
    }

    const pickAnchor = (
      list: AnchorEntry[] | undefined,
      remoteTime: number,
      preferNoteUid: string | undefined,
    ): AnchorEntry | undefined => {
      if (!list?.length) {
        return undefined
      }
      const eligible = list.filter((entry) => entry.time <= remoteTime)
      if (!eligible.length) {
        return undefined
      }
      let pool = eligible
      if (preferNoteUid) {
        const matching = eligible.filter(
          (entry) => noteUidByCommentId.get(entry.localCommentId) === preferNoteUid,
        )
        if (matching.length) {
          pool = matching
        }
      }
      let best = pool[0]
      for (const entry of pool) {
        if (
          entry.time > best.time ||
          (entry.time === best.time && entry.localRowId > best.localRowId)
        ) {
          best = entry
        }
      }
      return best
    }

    const reserveRowUid = (desired: string, remoteKey: string): string => {
      let uid = desired
      const owner = rowUidOwner.get(uid)
      if (owner && owner.remoteKey !== remoteKey) {
        uid = uniqueDeterministic('row-collision', desired, remoteKey, rowUidOwner)
      }
      if (!rowUidOwner.has(uid)) {
        rowUidOwner.set(uid, { remoteKey })
      }
      return uid
    }

    const backfillNoteUid = new Map<number, string>()
    const adoptNoteUid = (commentId: number, oldUid: string, newUid: string): void => {
      const oldOwners = notesByUid.get(oldUid)
      if (oldOwners) {
        oldOwners.delete(commentId)
        if (!oldOwners.size) {
          notesByUid.delete(oldUid)
        }
      }
      addNoteUidOwner(notesByUid, newUid, commentId)
      noteUidByCommentId.set(commentId, newUid)
      backfillNoteUid.set(commentId, newUid)
    }

    let nextId = maxId + 1
    const pendingRows: Comment[] = []
    const changedSnapshotIds = new Set<number>()
    let addedNotes = 0

    for (const prepared of preparedRows) {
      const remote = prepared.raw
      if (knownSigs.has(remote.remoteKey)) {
        continue
      }
      const remoteTime = remote.createTime.getTime()

      // 1. 定位所属笔记：prevUid 精准衔接 > 旧数据 beforeId 链 > 同 noteUid 分支
      let anchor: AnchorEntry | undefined
      if (prepared.prevUid) {
        anchor = pickAnchor(anchorsByUid.get(prepared.prevUid), remoteTime, prepared.noteUid)
      }
      if (!anchor && remote.beforeId !== -1) {
        anchor = pickAnchor(
          anchorsByLegacy.get(
            legacyRowKey(remote.deviceId, remote.beforeId, remote.commentId),
          ),
          remoteTime,
          prepared.noteUid,
        )
      }
      let branchNoteId: number | undefined
      if (!anchor && prepared.noteUid && (prepared.prevUid || remote.beforeId !== -1)) {
        const owners = notesByUid.get(prepared.noteUid)
        if (owners?.size === 1) {
          branchNoteId = [...owners][0]
        }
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
      let targetNoteUid: string
      const currentSnapshot = anchor
        ? snapshots.get(anchor.localCommentId)
        : branchNoteId !== undefined
          ? snapshots.get(branchNoteId)
          : undefined

      if (anchor || branchNoteId !== undefined) {
        commentId = anchor ? anchor.localCommentId : branchNoteId!
        beforeId = anchor ? anchor.localRowId : -1
        const localNoteUid =
          noteUidByCommentId.get(commentId) ??
          deterministicUid('note', anchor?.rowUid ?? prepared.rowUid)
        targetNoteUid = localNoteUid
        if (prepared.noteUid && prepared.noteUid !== localNoteUid) {
          const owners = notesByUid.get(prepared.noteUid)
          if (!owners || owners.size === 0) {
            // 旧笔记首次收到带稳定 noteUid 的新版本：采纳并回填到已有行
            adoptNoteUid(commentId, localNoteUid, prepared.noteUid)
            targetNoteUid = prepared.noteUid
          } else if (owners.has(commentId)) {
            targetNoteUid = prepared.noteUid
          }
          // 否则 noteUid 与另一篇笔记冲突：以版本链锚点所在笔记为准，忽略冲突字段
        }
      } else {
        commentId = rowId
        beforeId = -1
        if (prepared.noteUid && !notesByUid.has(prepared.noteUid)) {
          targetNoteUid = prepared.noteUid
        } else if (prepared.noteUid) {
          targetNoteUid = uniqueDeterministic(
            'note-collision',
            prepared.noteUid,
            remote.remoteKey,
            notesByUid,
          )
        } else {
          const derived = deterministicUid('note', prepared.rowUid)
          targetNoteUid = notesByUid.has(derived)
            ? uniqueDeterministic('note-collision', derived, remote.remoteKey, notesByUid)
            : derived
        }
        addedNotes++
      }

      const rowUid = reserveRowUid(prepared.rowUid, remote.remoteKey)
      const storedPrevUid = prepared.prevUid ?? anchor?.rowUid
      const content: CommentContent = {
        ...remote.content,
        referCommentIds: resolveRefs(
          remote.deviceId,
          remote.content.referCommentIds,
          remoteTime,
        ),
      }

      const updatedSnapshot =
        !currentSnapshot || remoteTime >= currentSnapshot.updateTime.getTime()
      if (updatedSnapshot) {
        snapshots.set(commentId, {
          id: commentId,
          commentId,
          content,
          beforeId: rowId,
          createTime: currentSnapshot?.createTime ?? remote.createTime,
          updateTime: remote.createTime,
          ...retainDeleted(currentSnapshot),
          deviceId: remote.deviceId,
          noteUid: targetNoteUid,
          rowUid,
        })
        changedSnapshotIds.add(commentId)
      } else if (currentSnapshot && currentSnapshot.noteUid !== targetNoteUid) {
        // 只补充稳定身份，不覆盖更新的本地快照内容
        snapshots.set(commentId, { ...currentSnapshot, noteUid: targetNoteUid })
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
        noteUid: targetNoteUid,
        rowUid,
        ...(storedPrevUid ? { prevUid: storedPrevUid } : {}),
      })
      knownSigs.add(remote.remoteKey)

      addNoteUidOwner(notesByUid, targetNoteUid, commentId)
      noteUidByCommentId.set(commentId, targetNoteUid)
      const entry: AnchorEntry = {
        localRowId: rowId,
        localCommentId: commentId,
        time: remoteTime,
        remoteKey: remote.remoteKey,
        rowUid,
      }
      pushToMap(anchorsByUid, rowUid, entry)
      if (rowUid !== prepared.rowUid) {
        // 冲突重命名后仍保留原始 uid 作为候选锚点，按时间匹配后续版本
        pushToMap(anchorsByUid, prepared.rowUid, entry)
      }
      pushToMap(anchorsByLegacy, legacyRowKey(remote.deviceId, remote.id, remote.commentId), entry)
      registerRef(remote.deviceId, remote.commentId, commentId, remoteTime)
    }

    if (pendingRows.length) {
      await db.comments.bulkAdd(pendingRows)
    }
    for (const [commentId, noteUid] of backfillNoteUid) {
      await db.comments.where('commentId').equals(commentId).modify({ noteUid })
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
