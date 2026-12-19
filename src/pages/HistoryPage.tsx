import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { RotateCcw, Smartphone } from 'lucide-react'
import type { Comment } from '~/db/db'
import { getHistory } from '~/db/comments'
import { updateComment } from '~/db/commentStore'
import { ConfirmDialog } from '~/components/ConfirmDialog'
import { EmptyState } from '~/components/EmptyState'
import { PageHeader } from '~/components/PageHeader'
import { getShortDeviceId } from '~/lib/deviceId'
import { cn } from '~/lib/cn'
import { toast } from '~/lib/toast'
import { formatDateTime, fromNow } from '~/lib/time'

export function HistoryPage() {
  const routeParams = useParams()
  const navigate = useNavigate()
  const commentId = Number(routeParams.commentId)
  const [history, setHistory] = useState<Comment[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<Comment | null>(null)
  const [busy, setBusy] = useState(false)

  const goBack = () => {
    const state = window.history.state as { idx?: number } | null
    if ((state?.idx ?? 0) > 0) {
      navigate(-1)
    } else {
      navigate('/comment')
    }
  }

  const load = useCallback(async () => {
    if (!Number.isFinite(commentId)) {
      setHistory([])
      return
    }
    setError(null)
    try {
      setHistory(await getHistory(commentId))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [commentId])

  useEffect(() => {
    void load()
  }, [load])

  const handleRestore = async () => {
    if (!restoreTarget || busy) {
      return
    }
    setBusy(true)
    try {
      // 传入空字符串以清空旧版本中不存在的 step / stepReason 字段
      const updated = await updateComment(commentId, {
        ...restoreTarget.content,
        step: restoreTarget.content.step ?? '',
        stepReason: restoreTarget.content.stepReason ?? '',
      })
      if (!updated) {
        throw new Error('笔记不存在，无法恢复')
      }
      toast('已恢复该版本，并追加了一条新的历史记录', 'success')
      setRestoreTarget(null)
      await load()
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const currentDeleted = history?.[0]?.deleted

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={`历史记录 · #${Number.isFinite(commentId) ? commentId : ''}`}
        subtitle={history ? `共 ${history.length} 个版本，最新在前` : '加载中…'}
        onBack={goBack}
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-4 py-4 md:px-6">
          {error && (
            <p
              role="alert"
              className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-300"
            >
              加载失败：{error}
            </p>
          )}

          {history === null ? (
            <div className="flex justify-center py-16">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
            </div>
          ) : history.length === 0 ? (
            <EmptyState title="没有历史记录" description="这条笔记可能不存在。" />
          ) : (
            <ol className="relative ml-1.5 border-l border-stone-200 pl-5 dark:border-stone-800">
              {history.map((row, index) => {
                const isCurrent = index === 0
                return (
                  <li key={row.id} className="relative pb-5 last:pb-2">
                    <span
                      className={cn(
                        'absolute -left-[26px] top-1.5 h-3 w-3 rounded-full border-2 border-stone-50 dark:border-stone-950',
                        isCurrent ? 'bg-orange-500' : 'bg-stone-300 dark:bg-stone-600',
                      )}
                    />
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-400 dark:text-stone-500">
                      <span className="font-medium text-stone-600 dark:text-stone-300">
                        {formatDateTime(row.createTime)}
                      </span>
                      <span>· {fromNow(row.createTime)}</span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                        <Smartphone className="h-3 w-3" />
                        {getShortDeviceId(row.deviceId)}
                      </span>
                      {isCurrent && (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-medium text-orange-700 dark:bg-orange-950/60 dark:text-orange-300">
                          当前版本
                        </span>
                      )}
                      {row.deleted && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          已删除{typeof row.deleted === 'string' ? `：${row.deleted}` : ''}
                        </span>
                      )}
                    </div>

                    <div
                      className={cn(
                        'rounded-2xl border p-4',
                        isCurrent
                          ? 'border-orange-200 bg-white dark:border-orange-900/60 dark:bg-stone-900'
                          : 'border-stone-200/80 bg-white/70 dark:border-stone-800 dark:bg-stone-900/50',
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-stone-700 dark:text-stone-300">
                        {row.content.content}
                      </p>

                      {(row.content.tags.length > 0 ||
                        row.content.step ||
                        row.content.stepReason) && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {row.content.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
                            >
                              #{tag}
                            </span>
                          ))}
                          {row.content.step && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                              状态：{row.content.step}
                            </span>
                          )}
                          {row.content.stepReason && (
                            <span className="text-[11px] text-stone-400 dark:text-stone-500">
                              {row.content.stepReason}
                            </span>
                          )}
                        </div>
                      )}

                      {!isCurrent && !currentDeleted && !row.deleted && (
                        <div className="mt-3 flex justify-end border-t border-stone-100 pt-2.5 dark:border-stone-800">
                          <button
                            type="button"
                            onClick={() => setRestoreTarget(row)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-700 transition hover:bg-orange-100 active:scale-95 dark:bg-orange-950/40 dark:text-orange-300"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            恢复此版本
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
          <div className="h-8" />
        </div>
      </div>

      {restoreTarget && (
        <ConfirmDialog
          title="恢复到此版本？"
          description="会把当前内容替换为该版本内容，并追加一条新的历史记录（旧记录不会丢失）。"
          confirmText="恢复"
          busy={busy}
          onConfirm={() => void handleRestore()}
          onCancel={() => {
            if (!busy) {
              setRestoreTarget(null)
            }
          }}
        />
      )}
    </div>
  )
}
