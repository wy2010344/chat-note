import { useMemo, useState } from 'react'
import { Check, Link2 } from 'lucide-react'
import { useActiveComments } from '~/hooks/useComments'
import { cn } from '~/lib/cn'
import { matchesQuery } from '~/lib/search'
import { fromNow } from '~/lib/time'
import { EmptyState } from './EmptyState'
import { SearchBar } from './SearchBar'
import { Sheet } from './Sheet'

type ReferencePickerProps = {
  excludeIds: readonly number[]
  selected: readonly number[]
  onDone: (ids: number[]) => void
  onClose: () => void
}

/** 在多条笔记中选择引用对象（可多选） */
export function ReferencePicker({ excludeIds, selected, onDone, onClose }: ReferencePickerProps) {
  const { active } = useActiveComments()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<number[]>([...selected])

  const list = useMemo(() => {
    return active.filter(
      (comment) =>
        !excludeIds.includes(comment.commentId) &&
        matchesQuery(comment.content.content, query),
    )
  }, [active, excludeIds, query])

  const toggle = (commentId: number) => {
    setPicked((current) =>
      current.includes(commentId)
        ? current.filter((id) => id !== commentId)
        : [...current, commentId],
    )
  }

  return (
    <Sheet
      title="选择要引用的笔记"
      subtitle="可多选；已选择的不会被重复引用"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-stone-400">已选 {picked.length} 条</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full px-4 py-2 text-sm font-medium text-stone-600 transition hover:bg-stone-100 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => onDone(picked)}
              className="inline-flex items-center gap-1.5 rounded-full bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 active:scale-95"
            >
              <Link2 className="h-4 w-4" />
              完成
            </button>
          </div>
        </div>
      }
    >
      <div className="mb-3">
        <SearchBar value={query} onChange={setQuery} placeholder="搜索要引用的笔记…" />
      </div>
      {list.length === 0 ? (
        <EmptyState title="没有可引用的笔记" description="换一个关键词试试，或先创建更多笔记。" />
      ) : (
        <ul className="flex flex-col gap-2 pb-6">
          {list.map((comment) => {
            const activePick = picked.includes(comment.commentId)
            return (
              <li key={comment.commentId}>
                <button
                  type="button"
                  onClick={() => toggle(comment.commentId)}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.99]',
                    activePick
                      ? 'border-orange-400 bg-orange-50/60 dark:border-orange-700 dark:bg-orange-950/30'
                      : 'border-stone-200/80 bg-white hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition',
                      activePick
                        ? 'border-orange-600 bg-orange-600 text-white'
                        : 'border-stone-300 text-transparent dark:border-stone-600',
                    )}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-sm leading-6 text-stone-800 dark:text-stone-200">
                      {comment.content.content}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-400">
                      <span>#{comment.commentId}</span>
                      <span>·</span>
                      <span>{fromNow(comment.updateTime)}</span>
                      {comment.content.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-stone-100 px-1.5 py-0.5 text-stone-500 dark:bg-stone-800 dark:text-stone-400"
                        >
                          #{tag}
                        </span>
                      ))}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Sheet>
  )
}
