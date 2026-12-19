import { useMemo, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ChevronLeft,
  Clock,
  Flag,
  History,
  Link2,
  Pencil,
  Plus,
  Smartphone,
} from 'lucide-react'
import { ComposeSheet } from '~/components/ComposeSheet'
import { EmptyState } from '~/components/EmptyState'
import { NoteCard } from '~/components/NoteCard'
import { useCommentStore } from '~/hooks/useComments'
import { useComposeModal } from '~/hooks/useComposeModal'
import { cn } from '~/lib/cn'
import { getShortDeviceId } from '~/lib/deviceId'
import { formatDateTime, fromNow } from '~/lib/time'

export function CommentDetailPage() {
  const routeParams = useParams()
  const commentId = Number(routeParams.commentId)
  const navigate = useNavigate()
  const { comments, loaded } = useCommentStore()
  const { query, openCreate, openEdit, close } = useComposeModal()

  const goBack = () => {
    const state = window.history.state as { idx?: number } | null
    if ((state?.idx ?? 0) > 0) {
      navigate(-1)
    } else {
      navigate('/comment')
    }
  }

  const comment = useMemo(
    () => comments.find((item) => item.commentId === commentId),
    [comments, commentId],
  )
  const editedTarget =
    query.mode === 'edit' ? comments.find((item) => item.commentId === query.editId) : undefined

  const outgoing = useMemo(() => {
    if (!comment) {
      return []
    }
    return comment.content.referCommentIds.map((id) => ({
      id,
      target: comments.find((item) => item.commentId === id),
    }))
  }, [comment, comments])

  const backlinks = useMemo(
    () =>
      comments.filter(
        (item) =>
          !item.deleted &&
          item.commentId !== commentId &&
          item.content.referCommentIds.includes(commentId),
      ),
    [comments, commentId],
  )

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-stone-200 border-t-orange-500" />
      </div>
    )
  }

  if (!comment) {
    return (
      <div className="flex h-full flex-col">
        <DetailHeader onBack={goBack} title={`笔记 #${routeParams.commentId ?? ''}`} />
        <EmptyState
          title="笔记不存在"
          description="这条笔记可能从未创建，或链接有误。"
          action={
            <button
              type="button"
              onClick={() => navigate('/comment')}
              className="rounded-full bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-orange-500 active:scale-95"
            >
              返回笔记列表
            </button>
          }
        />
      </div>
    )
  }

  const { content, tags, referCommentIds, step, stepReason } = comment.content
  const deleted = Boolean(comment.deleted)

  return (
    <div className="flex h-full flex-col">
      <DetailHeader
        onBack={goBack}
        title={`笔记 #${comment.commentId}`}
        actions={
          <>
            <button
              type="button"
              aria-label="历史记录"
              onClick={() => navigate(`/comment/${comment.commentId}/history`)}
              className="grid h-9 w-9 place-items-center rounded-full text-stone-500 transition hover:bg-stone-200/70 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <History className="h-[18px] w-[18px]" />
            </button>
            {!deleted && (
              <button
                type="button"
                aria-label="编辑"
                onClick={() => openEdit(comment.commentId)}
                className="grid h-9 w-9 place-items-center rounded-full text-stone-500 transition hover:bg-stone-200/70 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
              >
                <Pencil className="h-[18px] w-[18px]" />
              </button>
            )}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-4 md:px-6">
          {deleted && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              此笔记已删除
              {typeof comment.deleted === 'string' ? `：${comment.deleted}` : ''}
            </div>
          )}

          <article className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] md:p-5 dark:border-stone-800 dark:bg-stone-900">
            {referCommentIds.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {referCommentIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigate(`/comment/${id}`)}
                    className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 transition hover:bg-sky-100 active:scale-95 dark:bg-sky-950/50 dark:text-sky-300"
                  >
                    <Link2 className="h-3 w-3" />#{id}
                  </button>
                ))}
              </div>
            )}

            <p className="whitespace-pre-wrap break-words text-[15px] leading-7 text-stone-800 dark:text-stone-200">
              {content}
            </p>

            {tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => navigate(`/comment?tag=${encodeURIComponent(tag)}`)}
                    className="rounded-full bg-orange-50 px-2.5 py-0.5 text-xs font-medium text-orange-700 transition hover:bg-orange-100 active:scale-95 dark:bg-orange-950/40 dark:text-orange-300"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            {step && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <Flag className="h-3.5 w-3.5" />
                  {step}
                </span>
                {stepReason && (
                  <span className="text-xs text-stone-500 dark:text-stone-400">{stepReason}</span>
                )}
              </div>
            )}

            <dl className="mt-4 grid grid-cols-1 gap-1.5 border-t border-stone-100 pt-3 text-xs text-stone-500 sm:grid-cols-3 dark:border-stone-800 dark:text-stone-400">
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <dt>创建</dt>
                <dd>{formatDateTime(comment.createTime)}</dd>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <dt>更新</dt>
                <dd>
                  {fromNow(comment.updateTime)}（{formatDateTime(comment.updateTime)}）
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                <dt>设备</dt>
                <dd className="font-mono">{getShortDeviceId(comment.deviceId)}</dd>
              </div>
            </dl>
          </article>

          {outgoing.length > 0 && (
            <section>
              <h2 className="mb-2 px-1 text-sm font-semibold text-stone-700 dark:text-stone-300">
                引用的笔记
              </h2>
              <div className="flex flex-col gap-2">
                {outgoing.map(({ id, target }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!target}
                    onClick={() => navigate(`/comment/${id}`)}
                    className={cn(
                      'flex items-start gap-3 rounded-2xl border px-4 py-3 text-left transition active:scale-[0.99]',
                      target
                        ? 'border-stone-200/80 bg-white hover:border-sky-300 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-sky-800'
                        : 'cursor-default border-dashed border-stone-200 bg-stone-50 opacity-70 dark:border-stone-800 dark:bg-stone-900/50',
                    )}
                  >
                    <span className="mt-0.5 shrink-0 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                      #{id}
                    </span>
                    <span className="min-w-0 flex-1">
                      {target ? (
                        <>
                          <span className="line-clamp-2 block text-sm leading-6 text-stone-700 dark:text-stone-300">
                            {target.content.content}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-stone-400">
                            {target.deleted ? '已删除 · ' : ''}
                            {fromNow(target.updateTime)}
                          </span>
                        </>
                      ) : (
                        <span className="text-sm text-stone-400">该笔记已不存在</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="mb-2 px-1 text-sm font-semibold text-stone-700 dark:text-stone-300">
              引用此笔记的{backlinks.length > 0 ? `（${backlinks.length}）` : ''}
            </h2>
            {backlinks.length > 0 ? (
              <div className="flex flex-col gap-3">
                {backlinks.map((item) => (
                  <NoteCard key={item.commentId} comment={item} showActions={false} />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-stone-200 px-4 py-5 text-center text-xs text-stone-400 dark:border-stone-800 dark:text-stone-500">
                还没有其他笔记引用它
              </p>
            )}
          </section>

          <div className="h-20 md:h-4" />
        </div>
      </div>

      {!deleted && (
        <button
          type="button"
          aria-label="新建引用此笔记的笔记"
          onClick={() => openCreate(comment.commentId)}
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 grid h-14 w-14 place-items-center rounded-full bg-orange-600 text-white shadow-lg shadow-orange-600/30 transition hover:bg-orange-500 active:scale-95 md:bottom-8 md:right-8"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {query.mode === 'create' && <ComposeSheet onClose={close} initialReferId={query.referId} />}
      {query.mode === 'edit' && editedTarget && (
        <ComposeSheet comment={editedTarget} onClose={close} />
      )}
    </div>
  )
}

function DetailHeader({
  onBack,
  title,
  actions,
}: {
  onBack: () => void
  title: string
  actions?: ReactNode
}) {
  return (
    <header className="flex shrink-0 items-center gap-2 border-b border-stone-200/70 bg-stone-50/85 px-3 pb-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl md:px-6 md:pt-5 dark:border-stone-800/80 dark:bg-stone-950/85">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-2">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-stone-600 transition hover:bg-stone-200/70 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight md:text-lg">
          {title}
        </h1>
        {actions}
      </div>
    </header>
  )
}
