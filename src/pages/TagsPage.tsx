import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Tags } from 'lucide-react'
import { EmptyState } from '~/components/EmptyState'
import { PageHeader } from '~/components/PageHeader'
import { useActiveComments } from '~/hooks/useComments'
import { collectTagCounts } from '~/lib/tags'

export function TagsPage() {
  const { active, loaded } = useActiveComments()
  const tags = useMemo(() => collectTagCounts(active), [active])

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="标签" subtitle={`${tags.length} 个标签 · ${active.length} 条笔记`} />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-4 py-4 md:px-6">
          {!loaded ? (
            <div className="flex justify-center py-16">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
            </div>
          ) : tags.length === 0 ? (
            <EmptyState
              icon={<Tags className="h-6 w-6" />}
              title="还没有标签"
              description="在新建或编辑笔记时添加标签，这里会自动汇总。"
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {tags.map(({ tag, count }) => (
                <Link
                  key={tag}
                  to={`/comment?tag=${encodeURIComponent(tag)}`}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-stone-200/80 bg-white px-4 py-3.5 transition hover:border-orange-300 hover:shadow-md active:scale-[0.98] dark:border-stone-800 dark:bg-stone-900 dark:hover:border-orange-700"
                >
                  <span className="min-w-0 truncate text-sm font-medium text-stone-800 dark:text-stone-200">
                    <span className="text-orange-500">#</span>
                    {tag}
                  </span>
                  <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                    {count}
                  </span>
                </Link>
              ))}
            </div>
          )}
          <div className="h-8" />
        </div>
      </div>
    </div>
  )
}
