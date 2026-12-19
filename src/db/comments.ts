import { db, type Comment, type CommentContent, type CurrentComment } from './db'
import { getDeviceId } from '~/lib/deviceId'

export type SaveCommentInput = Partial<CommentContent>
export type UpdateCommentPatch = Partial<CommentContent>

function normalizeContent(
  input: Partial<CommentContent>,
  base?: CommentContent,
): CommentContent {
  const content = input.content ?? base?.content ?? ''
  const tags = input.tags ?? base?.tags ?? []
  const referCommentIds = input.referCommentIds ?? base?.referCommentIds ?? []
  // 允许通过传入空字符串清空 step / stepReason
  const step = input.step ?? base?.step
  const stepReason = input.stepReason ?? base?.stepReason
  return {
    content,
    tags: [...tags],
    referCommentIds: [...referCommentIds],
    ...(step ? { step } : {}),
    ...(stepReason ? { stepReason } : {}),
  }
}

/**
 * 历史记录按时间排序（时间相同再按 id）。
 * 增量合并远程记录时会给较早的远程版本分配更大的本机 id，因此不能只按 id 判断新旧。
 */
function compareChronology(a: Comment, b: Comment): number {
  return a.createTime.getTime() - b.createTime.getTime() || a.id - b.id
}

/**
 * 取某条笔记最新的一条历史记录。
 * 旧实现使用 tableComments.get(commentId) 取到的是「第一条」历史记录而不是最新版本，
 * 导致部分更新丢失后续字段、beforeId 链断裂，这里修正为按时间/ id 取最新。
 */
async function getLatestHistoryRow(commentId: number): Promise<Comment | undefined> {
  const rows = await db.comments.where('commentId').equals(commentId).toArray()
  let latest: Comment | undefined
  for (const row of rows) {
    if (!latest || compareChronology(row, latest) > 0) {
      latest = row
    }
  }
  return latest
}

/** 当前快照按最近修改时间倒序排列 */
export function sortCurrentComments(list: readonly CurrentComment[]): CurrentComment[] {
  return [...list].sort(
    (a, b) =>
      b.updateTime.valueOf() - a.updateTime.valueOf() || b.commentId - a.commentId,
  )
}

export async function getAllCurrent(): Promise<CurrentComment[]> {
  const rows = await db.currentComments.toArray()
  return sortCurrentComments(rows)
}

/**
 * 增量同步使用：获取 id 大于 n 的历史记录（按 id 升序）。
 * 从 Notion 拉取合并进来的行（imported）不回推，避免多设备之间来回搬运。
 */
export async function getIdLargerThan(n: number): Promise<Comment[]> {
  const rows = await db.comments.where('id').above(n).sortBy('id')
  return rows.filter((row) => !row.imported)
}

/** 某条笔记的完整历史，按时间倒序（最新在前；时间相同再按 id） */
export async function getHistory(commentId: number): Promise<Comment[]> {
  const rows = await db.comments.where('commentId').equals(commentId).toArray()
  return rows.sort(
    (a, b) =>
      b.createTime.getTime() - a.createTime.getTime() || b.id - a.id,
  )
}

/**
 * 新建笔记：同时写入历史表与当前快照表。
 * @returns 新笔记的当前快照（commentId 等于自增 id）
 */
export async function saveComment(
  input: SaveCommentInput = {},
  deviceId: string = getDeviceId(),
): Promise<CurrentComment> {
  const now = new Date()
  const content = normalizeContent(input)
  return db.transaction('rw', db.comments, db.currentComments, async () => {
    const id = await db.comments.add({
      commentId: -1,
      content,
      beforeId: -1,
      createTime: now,
      deviceId,
    })
    await db.comments.update(id, { commentId: id })
    const current: CurrentComment = {
      id,
      commentId: id,
      content,
      beforeId: -1,
      createTime: now,
      updateTime: now,
      deviceId,
    }
    await db.currentComments.add(current)
    return current
  })
}

/**
 * 更新笔记：基于「最新版本」合并字段，追加一条历史记录并更新当前快照。
 * beforeId 指向更新前的最新历史记录 id，保证链式可追溯。
 */
export async function updateComment(
  commentId: number,
  patch: UpdateCommentPatch,
  deviceId: string = getDeviceId(),
): Promise<CurrentComment | undefined> {
  return db.transaction('rw', db.comments, db.currentComments, async () => {
    const current = await db.currentComments.get(commentId)
    if (!current) {
      return undefined
    }
    const latest = await getLatestHistoryRow(commentId)
    const base = latest?.content ?? current.content
    const now = new Date()
    const content = normalizeContent(patch, base)
    const historyId = await db.comments.add({
      commentId,
      content,
      beforeId: latest?.id ?? current.beforeId,
      createTime: now,
      deviceId,
      ...(current.deleted ? { deleted: current.deleted } : {}),
    })
    const updated: CurrentComment = {
      ...current,
      content,
      beforeId: historyId,
      updateTime: now,
      deviceId,
    }
    await db.currentComments.put(updated)
    return updated
  })
}

/**
 * 逻辑删除：追加一条带 deleted 墓碑的历史记录（保留最新内容），更新当前快照。
 */
export async function deleteComment(
  commentId: number,
  reason: boolean | string,
  deviceId: string = getDeviceId(),
): Promise<CurrentComment | undefined> {
  return db.transaction('rw', db.comments, db.currentComments, async () => {
    const current = await db.currentComments.get(commentId)
    if (!current) {
      return undefined
    }
    const latest = await getLatestHistoryRow(commentId)
    const now = new Date()
    const content = latest?.content ?? current.content
    const historyId = await db.comments.add({
      commentId,
      content,
      beforeId: latest?.id ?? current.beforeId,
      createTime: now,
      deleted: reason,
      deviceId,
    })
    const updated: CurrentComment = {
      ...current,
      content,
      beforeId: historyId,
      updateTime: now,
      deleted: reason,
      deviceId,
    }
    await db.currentComments.put(updated)
    return updated
  })
}
