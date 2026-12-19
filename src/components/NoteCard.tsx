import type { MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Flag, History, Link2, Pencil } from 'lucide-react'
import type { CurrentComment } from '~/db/db'
import { useComposeModal } from '~/hooks/useComposeModal'
import { fromNow } from '~/lib/time'
import { HighlightText } from './HighlightText'

type NoteCardProps = {
  comment: CurrentComment
  query?: string
  onTagClick?: (tag: string) => void
  showActions?: boolean
}

export function NoteCard({ comment, query, onTagClick, showActions = true }: NoteCardProps) {
  const navigate = useNavigate()
  const { openEdit } = useComposeModal()
  const { content, tags, referCommentIds, step } = comment.content
  const detailPath = `/comment/${comment.commentId}`

  const stop = (event: MouseEvent) => event.stopPropagation()

  return (
    <article
      role="link"
      tabIndex={0}
      aria-label={`查看笔记 #${comment.commentId}`}
      onClick={() => navigate(detailPath)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          navigate(detailPath)
        }
      }}
      className="group cursor-pointer rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition hover:border-stone-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40 active:scale-[0.99] dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-700"
    >
      {referCommentIds.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {referCommentIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={(event) => {
                stop(event)
                navigate(`/comment/${id}`)
              }}
              className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 transition hover:bg-sky-100 active:scale-95 dark:bg-sky-950/50 dark:text-sky-300"
            >
              <Link2 className="h-3 w-3" />#{id}
            </button>
          ))}
        </div>
      )}

      <p className="line-clamp-8 whitespace-pre-wrap break-words text-[15px] leading-7 text-stone-800 dark:text-stone-200">
        <HighlightText text={content} query={query} />
      </p>

      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={(event) => {
                stop(event)
                if (onTagClick) {
                  onTagClick(tag)
                } else {
                  navigate(`/comment?tag=${encodeURIComponent(tag)}`)
                }
              }}
              className="rounded-full bg-orange-50 px-2.5 py-0.5 text-xs font-medium text-orange-700 transition hover:bg-orange-100 active:scale-95 dark:bg-orange-950/40 dark:text-orange-300 dark:hover:bg-orange-950/70"
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      <footer className="mt-3 flex items-center justify-between gap-2 border-t border-stone-100 pt-2.5 dark:border-stone-800">
        <div className="flex min-w-0 items-center gap-2 text-xs text-stone-400 dark:text-stone-500">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{fromNow(comment.updateTime)}</span>
          {step && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Flag className="h-3 w-3" />
              {step}
            </span>
          )}
        </div>
        {showActions && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label="历史记录"
              onClick={(event) => {
                stop(event)
                navigate(`${detailPath}/history`)
              }}
              className="grid h-8 w-8 place-items-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 active:scale-95 dark:hover:bg-stone-800 dark:hover:text-stone-200"
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="编辑"
              onClick={(event) => {
                stop(event)
                openEdit(comment.commentId)
              }}
              className="grid h-8 w-8 place-items-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 active:scale-95 dark:hover:bg-stone-800 dark:hover:text-stone-200"
            >
              <Pencil className="h-4 w-4" />
            </button>
          </div>
        )}
      </footer>
    </article>
  )
}
