import type { CommentContent, CurrentComment } from './db'
import {
  deleteComment as deleteCommentRow,
  getAllCurrent,
  saveComment as saveCommentRow,
  sortCurrentComments,
  updateComment as updateCommentRow,
} from './comments'

export type CommentStoreState = {
  loaded: boolean
  comments: readonly CurrentComment[]
  error?: string
}

let state: CommentStoreState = { loaded: false, comments: [] }
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()
const localChangeListeners = new Set<() => void>()

/** 订阅本机笔记的写入（新建 / 更新 / 删除），用于自动触发增量同步 */
export function onLocalChange(listener: () => void): () => void {
  localChangeListeners.add(listener)
  return () => {
    localChangeListeners.delete(listener)
  }
}

function notifyLocalChange(): void {
  localChangeListeners.forEach((listener) => listener())
}

function emit(): void {
  listeners.forEach((listener) => listener())
}

function setState(next: CommentStoreState): void {
  state = next
  emit()
}

export function subscribeComments(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getCommentsSnapshot(): CommentStoreState {
  return state
}

/**
 * 首次加载全部当前快照。
 * 所有写操作都会先等待加载完成，避免旧版「初始化未完成就写入导致状态被覆盖」的竞态。
 */
export function ensureLoaded(): Promise<void> {
  if (state.loaded) {
    return Promise.resolve()
  }
  if (!loading) {
    loading = getAllCurrent()
      .then((comments) => {
        setState({ loaded: true, comments })
      })
      .catch((err: unknown) => {
        loading = undefined
        setState({
          loaded: true,
          comments: state.comments,
          error: err instanceof Error ? err.message : String(err),
        })
      })
  }
  return loading
}

/** 强制重新读取（例如外部修改或测试清理后） */
export async function reloadComments(): Promise<void> {
  const comments = await getAllCurrent()
  setState({ loaded: true, comments })
}

function upsert(current: CurrentComment): void {
  const rest = state.comments.filter((c) => c.commentId !== current.commentId)
  setState({ loaded: true, comments: sortCurrentComments([current, ...rest]) })
}

export async function createComment(
  input: Partial<CommentContent> = {},
  deviceId?: string,
): Promise<CurrentComment> {
  await ensureLoaded()
  const current = await saveCommentRow(input, deviceId)
  upsert(current)
  notifyLocalChange()
  return current
}

export async function updateComment(
  commentId: number,
  patch: Partial<CommentContent>,
  deviceId?: string,
): Promise<CurrentComment | undefined> {
  await ensureLoaded()
  const updated = await updateCommentRow(commentId, patch, deviceId)
  if (updated) {
    upsert(updated)
    notifyLocalChange()
  }
  return updated
}

export async function deleteComment(
  commentId: number,
  reason: boolean | string,
  deviceId?: string,
): Promise<CurrentComment | undefined> {
  await ensureLoaded()
  const updated = await deleteCommentRow(commentId, reason, deviceId)
  if (updated) {
    upsert(updated)
    localChangeListeners.forEach((listener) => listener())
  }
  return updated
}

/** 仅测试使用：清空内存状态 */
export function resetCommentStore(): void {
  loading = undefined
  setState({ loaded: false, comments: [] })
}
