import { useState, useSyncExternalStore } from 'react'
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Smartphone,
} from 'lucide-react'
import { ConfirmDialog } from '~/components/ConfirmDialog'
import { PageHeader } from '~/components/PageHeader'
import { useCommentStore } from '~/hooks/useComments'
import { useInstallPrompt } from '~/hooks/useInstallPrompt'
import { cn } from '~/lib/cn'
import { getDeviceId, getShortDeviceId } from '~/lib/deviceId'
import {
  getNotionSyncSnapshot,
  restoreFromNotion,
  subscribeNotionSync,
  syncNow,
} from '~/lib/notion/sync'
import { formatDateTime, fromNow } from '~/lib/time'
import { toast } from '~/lib/toast'

export function SettingsPage() {
  const syncState = useSyncExternalStore(subscribeNotionSync, getNotionSyncSnapshot)
  const { comments } = useCommentStore()
  const [deviceId] = useState(getDeviceId)
  const shortId = getShortDeviceId(deviceId)
  const [copied, setCopied] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const { canInstall, installed, isIos, install } = useInstallPrompt()

  const syncing = syncState.status === 'syncing'
  const envMode = import.meta.env.MODE || 'production'
  const envLabel = envMode === 'development' ? '开发' : '生产'

  const copyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(deviceId)
      setCopied(true)
      toast('已复制设备 ID', 'success')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('复制失败，请手动长按选择复制', 'error')
    }
  }

  const handleSync = async () => {
    const outcome = await syncNow()
    const next = getNotionSyncSnapshot()
    if (next.status === 'error') {
      toast(`同步失败：${next.error ?? '未知错误'}`, 'error')
      return
    }
    if (outcome.offline) {
      toast('当前离线，无法同步', 'error')
      return
    }
    const parts: string[] = []
    if (outcome.addedRows > 0) {
      parts.push(`拉取合并 ${outcome.addedNotes} 条笔记（${outcome.addedRows} 条历史）`)
    }
    if (outcome.pushed) {
      parts.push('已推送本机新增记录')
    }
    if (parts.length) {
      toast(parts.join('，'), 'success')
    } else {
      toast('已是最新，没有需要同步的记录')
    }
  }

  const handleInstall = async () => {
    const accepted = await install()
    if (accepted) {
      toast('正在安装到桌面', 'success')
    }
  }

  const handleRestore = async () => {
    if (restoring) {
      return
    }
    setRestoring(true)
    try {
      const result = await restoreFromNotion()
      setRestoreOpen(false)
      toast(`已从 Notion 恢复 ${result.notes} 条笔记（${result.rows} 条历史记录）`, 'success')
    } catch (err: unknown) {
      toast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="设置" subtitle="设备追踪、Notion 同步与安装" />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-4 md:px-6">
          {/* 设备 ID */}
          <section className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] dark:border-stone-800 dark:bg-stone-900">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600 dark:bg-orange-950/40 dark:text-orange-400">
                <Smartphone className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    此设备 ID
                  </h2>
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                    {shortId}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">
                  每个设备或每次安装单独生成。每条历史记录与 Notion 同步记录都会带上它，用来追踪是哪些设备更新上去的。
                </p>
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-stone-50 px-3 py-2 dark:bg-stone-950/70">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs text-stone-600 dark:text-stone-300">
                    {deviceId}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyDeviceId()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-orange-600 transition hover:bg-orange-50 active:scale-95 dark:text-orange-400 dark:hover:bg-orange-950/40"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Notion 同步 */}
          <section className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] dark:border-stone-800 dark:bg-stone-900">
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
                  syncState.status === 'error'
                    ? 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400'
                    : 'bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-400',
                )}
              >
                {syncState.status === 'error' ? (
                  <CloudOff className="h-5 w-5" />
                ) : (
                  <Cloud className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    Notion 同步
                  </h2>
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                    {envMode} · {envLabel}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-medium',
                      syncState.status === 'syncing' &&
                        'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
                      syncState.status === 'success' &&
                        'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
                      syncState.status === 'error' &&
                        'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
                      syncState.status === 'idle' &&
                        'bg-stone-100 text-stone-500 dark:bg-stone-800 dark:text-stone-400',
                    )}
                  >
                    {syncState.status === 'syncing' && '同步中'}
                    {syncState.status === 'success' && '刚刚同步'}
                    {syncState.status === 'error' && '同步失败'}
                    {syncState.status === 'idle' && '空闲'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">
                  应用启动、恢复联网、切回前台、本地编辑或点击同步时都会自动执行增量同步：先按远程创建时间水位只拉取
                  Notion 中的新批次，按历史链幂等合并到本机（只追加，不覆盖本机已有笔记），再推送本机新增记录。同步失败不会推进游标，并会每
                  5 分钟自动重试，确保未同步数据不会丢失。开发模式（vite dev）连接的是 Notion 中
                  environment=development 的同步库，与原开发环境一致。
                </p>

                <dl className="mt-3 grid grid-cols-1 gap-1.5 rounded-xl bg-stone-50 px-3 py-2.5 text-xs sm:grid-cols-2 dark:bg-stone-950/70">
                  <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-1.5">
                    <dt className="text-stone-400">上次拉取</dt>
                    <dd className="text-stone-600 dark:text-stone-300">
                      {syncState.lastPullAt
                        ? `${formatDateTime(syncState.lastPullAt)}（${fromNow(syncState.lastPullAt)}）`
                        : '尚未拉取'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-1.5">
                    <dt className="text-stone-400">已合并批次</dt>
                    <dd className="font-mono text-stone-600 dark:text-stone-300">
                      {syncState.appliedBatches}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-1.5">
                    <dt className="text-stone-400">上次同步完成</dt>
                    <dd className="text-stone-600 dark:text-stone-300">
                      {syncState.lastSyncAt
                        ? `${formatDateTime(syncState.lastSyncAt)}（${fromNow(syncState.lastSyncAt)}）`
                        : '尚未同步'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-1.5">
                    <dt className="text-stone-400">推送游标（行 id）</dt>
                    <dd className="font-mono text-stone-600 dark:text-stone-300">
                      {syncState.lastRecordId ?? '—'}
                    </dd>
                  </div>
                </dl>

                {syncState.error && (
                  <p
                    role="alert"
                    className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs leading-5 text-red-600 dark:bg-red-950/40 dark:text-red-300"
                  >
                    {syncState.error}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={syncing || restoring}
                    onClick={() => void handleSync()}
                    className="inline-flex items-center gap-2 rounded-full bg-orange-600 px-4 py-2 text-sm font-medium text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 active:scale-95 disabled:opacity-60"
                  >
                    {syncing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    {syncing ? '正在同步…' : '立即同步（拉取 + 推送）'}
                  </button>
                  <button
                    type="button"
                    disabled={syncing || restoring}
                    onClick={() => setRestoreOpen(true)}
                    className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-600 transition hover:border-sky-300 hover:text-sky-700 active:scale-95 disabled:opacity-60 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                  >
                    {restoring ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    {restoring ? '正在恢复…' : '从 Notion 恢复数据'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* 安装到手机 */}
          <section className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.04)] dark:border-stone-800 dark:bg-stone-900">
            <h2 className="text-sm font-semibold text-stone-800 dark:text-stone-200">
              安装到手机（PWA）
            </h2>
            {installed ? (
              <p className="mt-2 flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
                <Check className="h-4 w-4" />
                正在以独立应用方式运行，可离线使用。
              </p>
            ) : canInstall ? (
              <div className="mt-2">
                <p className="text-xs leading-5 text-stone-500 dark:text-stone-400">
                  安装后可从桌面直接打开，离线也能查看和编辑笔记。
                </p>
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="mt-3 inline-flex items-center gap-2 rounded-full border border-orange-200 bg-orange-50 px-4 py-2 text-sm font-medium text-orange-700 transition hover:bg-orange-100 active:scale-95 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300"
                >
                  <Download className="h-4 w-4" />
                  安装应用
                </button>
              </div>
            ) : isIos ? (
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-stone-500 dark:text-stone-400">
                <li>用 Safari 打开本页面</li>
                <li>点击底部工具栏的「分享」按钮</li>
                <li>选择「添加到主屏幕」并确认</li>
              </ol>
            ) : (
              <p className="mt-2 text-xs leading-5 text-stone-500 dark:text-stone-400">
                在浏览器菜单中点击「安装应用」或「添加到主屏幕」即可。安装后可从桌面直接打开，离线也能使用。
              </p>
            )}
          </section>

          {/* 数据说明 */}
          <section className="rounded-2xl border border-stone-200/80 bg-white p-4 text-xs leading-5 text-stone-500 shadow-[0_1px_2px_rgba(28,25,23,0.04)] dark:border-stone-800 dark:bg-stone-900 dark:text-stone-400">
            <h2 className="mb-1 text-sm font-semibold text-stone-800 dark:text-stone-200">
              数据与隐私
            </h2>
            <p>
              笔记保存在当前设备的 IndexedDB 中，离线可用；清除站点数据或卸载应用会丢失本机数据。Notion
              同步只上传追加的历史记录并在同步时拉取合并到本机，不包含设备上的其他信息。
            </p>
          </section>

          <p className="pb-6 text-center text-[11px] text-stone-400 dark:text-stone-600">
            ChatNote PWA · v0.1.0
          </p>
        </div>
      </div>

      {restoreOpen && (
        <ConfirmDialog
          title="从 Notion 恢复数据？"
          description={`将拉取当前环境（${envMode} · ${envLabel}）Notion 同步库里的全部历史记录，并覆盖本机现有的 ${comments.length} 条笔记。若本机有需要保留的数据，请先取消备份。`}
          confirmText={restoring ? '恢复中…' : '覆盖并恢复'}
          danger
          busy={restoring}
          onConfirm={() => void handleRestore()}
          onCancel={() => {
            if (!restoring) {
              setRestoreOpen(false)
            }
          }}
        />
      )}
    </div>
  )
}
