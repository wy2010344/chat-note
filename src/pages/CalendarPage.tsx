import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { CurrentComment } from '~/db/db'
import { EmptyState } from '~/components/EmptyState'
import { NoteCard } from '~/components/NoteCard'
import { PageHeader } from '~/components/PageHeader'
import { useActiveComments } from '~/hooks/useComments'
import { cn } from '~/lib/cn'
import { dayKey, dayjs } from '~/lib/time'

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

export function CalendarPage() {
  const { active, loaded } = useActiveComments()
  const today = dayjs()
  const [month, setMonth] = useState(() => today.startOf('month'))
  const [selected, setSelected] = useState(() => today.format('YYYY-MM-DD'))

  const byDay = useMemo(() => {
    const map = new Map<string, CurrentComment[]>()
    for (const comment of active) {
      const key = dayKey(comment.updateTime)
      const list = map.get(key)
      if (list) {
        list.push(comment)
      } else {
        map.set(key, [comment])
      }
    }
    return map
  }, [active])

  const days = useMemo(() => {
    const start = month.startOf('month')
    const offset = (start.day() + 6) % 7 // 周一为每周第一天
    const gridStart = start.subtract(offset, 'day')
    return Array.from({ length: 42 }, (_, index) => gridStart.add(index, 'day'))
  }, [month])

  const selectedList = byDay.get(selected) ?? []
  const selectedDay = dayjs(selected)
  const todayKey = today.format('YYYY-MM-DD')

  const goToday = () => {
    const now = dayjs()
    setMonth(now.startOf('month'))
    setSelected(now.format('YYYY-MM-DD'))
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="日历"
        subtitle={`${month.format('YYYY年M月')} · 按最近更新时间归档`}
        actions={
          <button
            type="button"
            onClick={goToday}
            className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 transition hover:border-orange-300 hover:text-orange-700 active:scale-95 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
          >
            今天
          </button>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-4 md:px-6">
          <section className="rounded-2xl border border-stone-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(28,25,23,0.04)] md:p-4 dark:border-stone-800 dark:bg-stone-900">
            <div className="mb-2 flex items-center justify-between px-1">
              <button
                type="button"
                aria-label="上个月"
                onClick={() => setMonth((current) => current.subtract(1, 'month'))}
                className="grid h-8 w-8 place-items-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95 dark:text-stone-400 dark:hover:bg-stone-800"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-semibold tracking-tight">
                {month.format('YYYY年M月')}
              </span>
              <button
                type="button"
                aria-label="下个月"
                onClick={() => setMonth((current) => current.add(1, 'month'))}
                className="grid h-8 w-8 place-items-center rounded-full text-stone-500 transition hover:bg-stone-100 active:scale-95 dark:text-stone-400 dark:hover:bg-stone-800"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-stone-400">
              {WEEK_LABELS.map((label) => (
                <div key={label} className="py-1">
                  {label}
                </div>
              ))}
            </div>

            <div className="mt-1 grid grid-cols-7 gap-1">
              {days.map((day) => {
                const key = day.format('YYYY-MM-DD')
                const inMonth = day.isSame(month, 'month')
                const isToday = key === todayKey
                const isSelected = key === selected
                const count = byDay.get(key)?.length ?? 0
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSelected(key)
                      if (!inMonth) {
                        setMonth(day.startOf('month'))
                      }
                    }}
                    className={cn(
                      'flex h-11 flex-col items-center justify-center rounded-xl text-sm transition active:scale-95 md:h-12',
                      isSelected
                        ? 'bg-orange-600 font-semibold text-white shadow-sm shadow-orange-600/25'
                        : inMonth
                          ? 'text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800'
                          : 'text-stone-300 hover:bg-stone-50 dark:text-stone-600 dark:hover:bg-stone-800/50',
                      !isSelected && isToday && 'ring-1 ring-orange-400 dark:ring-orange-600',
                    )}
                  >
                    <span>{day.date()}</span>
                    <span
                      className={cn(
                        'mt-0.5 h-3 text-[10px] leading-none',
                        count ? '' : 'opacity-0',
                        isSelected ? 'text-orange-100' : 'text-orange-500',
                      )}
                    >
                      {count > 0 ? `● ${count > 9 ? '9+' : count}` : '·'}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          <section>
            <h2 className="mb-2 px-1 text-sm font-semibold text-stone-700 dark:text-stone-300">
              {selectedDay.format('M月D日 dddd')}
              {selectedList.length > 0 ? ` · ${selectedList.length} 条` : ''}
            </h2>
            {!loaded ? (
              <div className="flex justify-center py-10">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
              </div>
            ) : selectedList.length > 0 ? (
              <div className="flex flex-col gap-3">
                {selectedList.map((comment) => (
                  <NoteCard key={comment.commentId} comment={comment} />
                ))}
              </div>
            ) : (
              <EmptyState
                title="这一天没有笔记"
                description="选择其他日期，或回到笔记列表记录新想法。"
              />
            )}
          </section>
          <div className="h-8" />
        </div>
      </div>
    </div>
  )
}
