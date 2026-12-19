import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  ensureLoaded,
  getCommentsSnapshot,
  subscribeComments,
  type CommentStoreState,
} from '~/db/commentStore'

export function useCommentStore(): CommentStoreState {
  const state = useSyncExternalStore(subscribeComments, getCommentsSnapshot)
  useEffect(() => {
    if (!state.loaded) {
      void ensureLoaded()
    }
  }, [state.loaded])
  return state
}

/** 未删除的笔记（列表、搜索、日历、标签使用） */
export function useActiveComments() {
  const state = useCommentStore()
  const active = useMemo(
    () => state.comments.filter((comment) => !comment.deleted),
    [state.comments],
  )
  return { ...state, active }
}
