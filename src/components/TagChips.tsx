import type { TagCount } from '~/lib/tags'
import { cn } from '~/lib/cn'

type TagChipsProps = {
  tags: readonly TagCount[]
  selected: readonly string[]
  onToggle: (tag: string) => void
}

/** 横向滚动的标签筛选条（多选为「与」关系） */
export function TagChips({ tags, selected, onToggle }: TagChipsProps) {
  if (!tags.length) {
    return null
  }

  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:px-0">
      {tags.map(({ tag, count }) => {
        const active = selected.includes(tag)
        return (
          <button
            key={tag}
            type="button"
            onClick={() => onToggle(tag)}
            className={cn(
              'shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-95',
              active
                ? 'border-orange-600 bg-orange-600 text-white shadow-sm shadow-orange-600/20'
                : 'border-stone-200 bg-white text-stone-600 hover:border-orange-300 hover:text-orange-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300 dark:hover:border-orange-700 dark:hover:text-orange-300',
            )}
          >
            #{tag}
            <span className={cn('ml-1', active ? 'text-orange-100' : 'text-stone-400 dark:text-stone-500')}>
              {count}
            </span>
          </button>
        )
      })}
    </div>
  )
}
