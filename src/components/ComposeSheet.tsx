import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Flag, Link2, Loader2, Trash2, X } from 'lucide-react'
import type { CommentContent, CurrentComment } from '~/db/db'
import { createComment, deleteComment, updateComment } from '~/db/commentStore'
import { useActiveComments } from '~/hooks/useComments'
import { collectTagCounts } from '~/lib/tags'
import { formatDateTime } from '~/lib/time'
import { ConfirmDialog } from './ConfirmDialog'
import { ReferencePicker } from './ReferencePicker'
import { Sheet } from './Sheet'
import { TagInput } from './TagInput'

const DRAFT_KEY = 'chat-note:compose-draft'

const fieldClassName =
  'w-full rounded-2xl border border-stone-200/80 bg-stone-50/60 px-3.5 py-2.5 text-base text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-500/15 sm:text-sm dark:border-stone-800 dark:bg-stone-950/60 dark:text-stone-100 dark:focus:bg-stone-950'

type Draft = {
  key: string
  content: string
  tags: string[]
  referCommentIds: number[]
  step: string
  stepReason: string
}

type ComposeSheetProps = {
  comment?: CurrentComment
  initialReferId?: number
  onClose: () => void
}

function draftKeyFor(comment?: CurrentComment, initialReferId?: number): string {
  if (comment) {
    return `edit:${comment.commentId}`
  }
  return initialReferId ? `new:${initialReferId}` : 'new'
}

/** 草稿写入/清除做异常保护：存储不可用或配额满时不影响编辑与保存 */
function saveDraft(draft: Draft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // 忽略：本地数据库仍然是主存储
  }
}

function clearDraftStorage(): void {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // 忽略
  }
}

/** 读取未提交草稿（仅当草稿属于当前编辑对象时恢复）或编辑对象本身的内容 */
function readInitialState(
  comment: CurrentComment | undefined,
  initialReferId: number | undefined,
): Draft {
  const key = draftKeyFor(comment, initialReferId)
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) {
      const draft = JSON.parse(raw) as Partial<Draft>
      if (draft.key === key && typeof draft.content === 'string') {
        return {
          key,
          content: draft.content,
          tags: Array.isArray(draft.tags)
            ? draft.tags.filter((tag): tag is string => typeof tag === 'string')
            : [],
          referCommentIds: Array.isArray(draft.referCommentIds)
            ? draft.referCommentIds.filter((id): id is number => typeof id === 'number')
            : [],
          step: typeof draft.step === 'string' ? draft.step : '',
          stepReason: typeof draft.stepReason === 'string' ? draft.stepReason : '',
        }
      }
    }
  } catch {
    // 草稿损坏时直接忽略
  }
  if (comment) {
    return {
      key,
      content: comment.content.content,
      tags: [...comment.content.tags],
      referCommentIds: [...comment.content.referCommentIds],
      step: comment.content.step ?? '',
      stepReason: comment.content.stepReason ?? '',
    }
  }
  return {
    key,
    content: '',
    tags: [],
    referCommentIds: initialReferId ? [initialReferId] : [],
    step: '',
    stepReason: '',
  }
}

/** 新建 / 编辑笔记的底部弹层 */
export function ComposeSheet({ comment, initialReferId, onClose }: ComposeSheetProps) {
  const [initial] = useState(() => readInitialState(comment, initialReferId))
  const [content, setContent] = useState(initial.content)
  const [tags, setTags] = useState<string[]>(initial.tags)
  const [referCommentIds, setReferCommentIds] = useState<number[]>(initial.referCommentIds)
  const [step, setStep] = useState(initial.step)
  const [stepReason, setStepReason] = useState(initial.stepReason)
  const [showStep, setShowStep] = useState(Boolean(initial.step || initial.stepReason))
  const [pickerOpen, setPickerOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteReason, setDeleteReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const { active } = useActiveComments()
  const suggestions = useMemo(
    () => collectTagCounts(active).map((item) => item.tag),
    [active],
  )

  // 草稿持久化：刷新或意外退出后可恢复，提交 / 删除时清除
  useEffect(() => {
    const empty = !content && !tags.length && !referCommentIds.length && !step && !stepReason
    if (empty) {
      clearDraftStorage()
      return
    }
    const draft: Draft = {
      key: initial.key,
      content,
      tags,
      referCommentIds,
      step,
      stepReason,
    }
    saveDraft(draft)
  }, [initial.key, content, tags, referCommentIds, step, stepReason])

  useEffect(() => {
    const element = textareaRef.current
    if (!element) {
      return
    }
    element.style.height = 'auto'
    element.style.height = `${Math.max(150, element.scrollHeight)}px`
  }, [content])

  const clearDraft = () => clearDraftStorage()

  // 通过浏览器返回键 / 路由变化关闭弹窗（组件卸载）时同样丢弃草稿；
  // 页面刷新不会触发 React 卸载清理，因此草稿仍可在刷新后恢复
  useEffect(() => {
    return () => {
      clearDraftStorage()
    }
  }, [])

  // 取消 / 关闭弹窗时丢弃草稿；只有页面刷新或意外退出时才会从草稿恢复
  const handleClose = () => {
    clearDraft()
    onClose()
  }

  const handleSave = async () => {
    if (busy) {
      return
    }
    const text = content.trim()
    if (!text) {
      setError('内容不能为空')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const payload: Partial<CommentContent> = {
        content: text,
        tags,
        referCommentIds,
        step: step.trim(),
        stepReason: stepReason.trim(),
      }
      if (comment) {
        await updateComment(comment.commentId, payload)
      } else {
        await createComment(payload)
      }
      clearDraft()
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!comment || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteComment(comment.commentId, deleteReason.trim() || true)
      clearDraft()
      setConfirmDelete(false)
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const title = comment ? `编辑笔记 #${comment.commentId}` : '新建笔记'
  const subtitle = comment
    ? `创建于 ${formatDateTime(comment.createTime)}，保存后生成新版本`
    : initialReferId
      ? `将引用笔记 #${initialReferId}`
      : '支持标签、引用与可选状态'

  return (
    <>
      <Sheet
        title={title}
        subtitle={subtitle}
        onClose={handleClose}
        footer={
          <div className="flex items-center justify-between gap-2">
            {comment ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50 active:scale-95 disabled:opacity-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="h-4 w-4" />
                删除
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-full px-4 py-2 text-sm font-medium text-stone-600 transition hover:bg-stone-100 active:scale-95 dark:text-stone-300 dark:hover:bg-stone-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={busy || !content.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-orange-600 px-5 py-2 text-sm font-medium text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 active:scale-95 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                {comment ? '保存' : '发布'}
              </button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4 pb-2">
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="记下此刻的想法…"
            rows={6}
            autoFocus
            className={`${fieldClassName} resize-none text-base leading-7 sm:text-[15px]`}
          />

          <div>
            <p className="mb-1.5 text-xs font-medium text-stone-500 dark:text-stone-400">标签</p>
            <TagInput tags={tags} onChange={setTags} suggestions={suggestions} />
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-stone-500 dark:text-stone-400">引用</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {referCommentIds.map((id) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-1 pl-2.5 pr-1 text-xs font-medium text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                >
                  <Link2 className="h-3 w-3" />#{id}
                  <button
                    type="button"
                    aria-label={`移除引用 ${id}`}
                    onClick={() => setReferCommentIds(referCommentIds.filter((item) => item !== id))}
                    className="grid h-4 w-4 place-items-center rounded-full transition hover:bg-sky-200/70 active:scale-90 dark:hover:bg-sky-900"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="rounded-full border border-dashed border-stone-300 px-3 py-1 text-xs font-medium text-stone-500 transition hover:border-sky-400 hover:text-sky-600 active:scale-95 dark:border-stone-700 dark:text-stone-400"
              >
                + 添加引用
              </button>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowStep(!showStep)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 transition hover:text-orange-600 dark:text-stone-400"
            >
              <Flag className="h-3.5 w-3.5" />
              {showStep ? '收起状态' : '状态与说明（可选）'}
            </button>
            {showStep && (
              <div className="mt-2 flex flex-col gap-2">
                <input
                  value={step}
                  onChange={(event) => setStep(event.target.value)}
                  placeholder="状态，例如：进行中 / 已完成"
                  className={fieldClassName}
                />
                <textarea
                  value={stepReason}
                  onChange={(event) => setStepReason(event.target.value)}
                  placeholder="状态说明（可选）"
                  rows={2}
                  className={`${fieldClassName} resize-none`}
                />
              </div>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </p>
          )}
        </div>
      </Sheet>

      {pickerOpen && (
        <ReferencePicker
          excludeIds={comment ? [comment.commentId] : []}
          selected={referCommentIds}
          onDone={(ids) => {
            setReferCommentIds(ids)
            setPickerOpen(false)
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {confirmDelete && comment && (
        <ConfirmDialog
          title={`删除笔记 #${comment.commentId}？`}
          description="删除会追加一条带「已删除」标记的历史记录，历史仍可在历史记录页查看。"
          confirmText="确认删除"
          danger
          busy={busy}
          input={{
            value: deleteReason,
            onChange: setDeleteReason,
            placeholder: '删除原因（可选）',
          }}
          onConfirm={() => void handleDelete()}
          onCancel={() => {
            if (!busy) {
              setConfirmDelete(false)
            }
          }}
        />
      )}
    </>
  )
}
