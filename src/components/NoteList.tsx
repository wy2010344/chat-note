import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CurrentComment } from '~/db/db'
import { NoteCard } from './NoteCard'

const PAGE_SIZE = 30

type NoteListProps = {
  comments: readonly CurrentComment[]
  query?: string
  /** 筛选条件变化时重置分页 */
  resetKey?: string
  onTagClick?: (tag: string) => void
  empty?: ReactNode
}

/** 卡片列表 + 滚动到底自动加载更多 */
export function NoteList({ comments, query, resetKey = '', onTagClick, empty }: NoteListProps) {
  const [visible, setVisible] = useState(PAGE_SIZE)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setVisible(PAGE_SIZE)
  }, [resetKey])

  const hasMore = visible < comments.length

  useEffect(() => {
    if (!hasMore) {
      return
    }
    const element = sentinelRef.current
    if (!element) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible((value) => value + PAGE_SIZE)
        }
      },
      { rootMargin: '320px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasMore, resetKey, comments.length])

  if (!comments.length) {
    return <>{empty}</>
  }

  const shown = comments.slice(0, visible)

  return (
    <div>
      <div className="flex flex-col gap-3 px-4 md:px-6">
        {shown.map((comment) => (
          <NoteCard
            key={comment.commentId}
            comment={comment}
            query={query}
            onTagClick={onTagClick}
          />
        ))}
      </div>
      {hasMore ? (
        <div
          ref={sentinelRef}
          className="flex items-center justify-center gap-2 py-6 text-xs text-stone-400"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
          加载中…
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-stone-400 dark:text-stone-600">
          共 {comments.length} 条笔记
        </p>
      )}
    </div>
  )
}
