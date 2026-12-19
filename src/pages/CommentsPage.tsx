import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, SearchX } from 'lucide-react'
import { ComposeSheet } from '~/components/ComposeSheet'
import { EmptyState } from '~/components/EmptyState'
import { NoteList } from '~/components/NoteList'
import { SearchBar } from '~/components/SearchBar'
import { TagChips } from '~/components/TagChips'
import { useCommentStore, useActiveComments } from '~/hooks/useComments'
import { useComposeModal } from '~/hooks/useComposeModal'
import { matchesFilter } from '~/lib/search'
import { collectTagCounts } from '~/lib/tags'

export function CommentsPage() {
  const { active, loaded, error } = useActiveComments()
  const { comments } = useCommentStore()
  const [params, setParams] = useSearchParams()
  const { query, openCreate, close } = useComposeModal()

  const queryText = params.get('q') ?? ''
  const selectedTags = params.getAll('tag')
  const selectedTagsKey = selectedTags.join('\u0000')

  const tagCounts = useMemo(() => {
    const counts = collectTagCounts(active)
    const missing = selectedTags
      .filter((tag) => !counts.some((item) => item.tag === tag))
      .map((tag) => ({ tag, count: 0 }))
    return [...counts, ...missing]
  }, [active, selectedTagsKey])

  const filtered = useMemo(
    () => active.filter((comment) => matchesFilter(comment, { query: queryText, tags: selectedTags })),
    [active, queryText, selectedTagsKey],
  )

  const hasFilter = Boolean(queryText.trim()) || selectedTags.length > 0

  const updateParams = (mutate: (next: URLSearchParams) => void) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        mutate(next)
        return next
      },
      { replace: true },
    )
  }

  const setQueryText = (value: string) => {
    updateParams((next) => {
      if (value) {
        next.set('q', value)
      } else {
        next.delete('q')
      }
    })
  }

  const toggleTag = (tag: string) => {
    updateParams((next) => {
      const current = next.getAll('tag')
      next.delete('tag')
      const nextTags = current.includes(tag)
        ? current.filter((item) => item !== tag)
        : [...current, tag]
      nextTags.forEach((item) => next.append('tag', item))
    })
  }

  const clearFilters = () => {
    updateParams((next) => {
      next.delete('q')
      next.delete('tag')
    })
  }

  const editingComment =
    query.mode === 'edit' ? comments.find((item) => item.commentId === query.editId) : undefined

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-stone-200/70 bg-stone-50/85 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-xl md:px-6 md:pt-6 dark:border-stone-800/80 dark:bg-stone-950/85">
        <div className="mx-auto w-full max-w-2xl">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">笔记</h1>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                {hasFilter
                  ? `筛选出 ${filtered.length} 条 / 共 ${active.length} 条`
                  : `共 ${active.length} 条笔记`}
              </p>
            </div>
            {hasFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-full px-3 py-1.5 text-xs font-medium text-orange-600 transition hover:bg-orange-50 active:scale-95 dark:text-orange-400 dark:hover:bg-orange-950/40"
              >
                清除筛选
              </button>
            )}
          </div>
          <div className="mt-3">
            <SearchBar value={queryText} onChange={setQueryText} />
          </div>
          <div className="mt-2">
            <TagChips tags={tagCounts} selected={selectedTags} onToggle={toggleTag} />
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl pt-4">
          {error && (
            <p
              role="alert"
              className="mx-4 mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 md:mx-6 dark:bg-red-950/40 dark:text-red-300"
            >
              读取本地数据失败：{error}
            </p>
          )}
          {!loaded ? (
            <div className="flex justify-center py-16">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
            </div>
          ) : (
            <NoteList
              comments={filtered}
              query={queryText}
              resetKey={`${queryText}|${selectedTagsKey}`}
              onTagClick={toggleTag}
              empty={
                <EmptyState
                  icon={hasFilter ? <SearchX className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
                  title={hasFilter ? '没有匹配的笔记' : '还没有笔记'}
                  description={
                    hasFilter
                      ? '试试调整搜索词，或取消部分标签筛选。'
                      : '点击右下角的 + 记下第一条想法。'
                  }
                />
              }
            />
          )}
          <div className="h-24 md:h-8" />
        </div>
      </div>

      <button
        type="button"
        aria-label="新建笔记"
        onClick={() => openCreate()}
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 grid h-14 w-14 place-items-center rounded-full bg-orange-600 text-white shadow-lg shadow-orange-600/30 transition hover:bg-orange-500 active:scale-95 md:bottom-8 md:right-8"
      >
        <Plus className="h-6 w-6" />
      </button>

      {query.mode === 'create' && <ComposeSheet onClose={close} initialReferId={query.referId} />}
      {query.mode === 'edit' && editingComment && (
        <ComposeSheet comment={editingComment} onClose={close} />
      )}
    </div>
  )
}
