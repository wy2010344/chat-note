import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { getHistory, getIdLargerThan } from './comments'
import {
  createComment,
  deleteComment,
  ensureLoaded,
  getCommentsSnapshot,
  onLocalChange,
  resetCommentStore,
  updateComment,
} from './commentStore'

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  resetCommentStore()
})

describe('笔记数据层完整生命周期', () => {
  it('创建、部分更新保留字段、历史链、删除墓碑、恢复版本、增量同步均正确', async () => {
    const a = await createComment({ content: '第一条笔记', tags: ['想法'] }, 'device-a')
    expect(a.id).toBe(a.commentId)
    expect(a.deviceId).toBe('device-a')
    expect(a.beforeId).toBe(-1)
    expect(a.createTime.valueOf()).toBe(a.updateTime.valueOf())

    await sleep(5)
    const b = await createComment({ content: '第二条笔记', tags: ['工作'], referCommentIds: [a.commentId] }, 'device-b')
    expect(b.commentId).not.toBe(a.commentId)

    await sleep(5)
    // 第一次编辑：只更新 step 字段
    const withStep = await updateComment(a.commentId, { step: '进行中', stepReason: '先记录' }, 'device-a')
    expect(withStep?.content).toEqual({
      content: '第一条笔记',
      tags: ['想法'],
      referCommentIds: [],
      step: '进行中',
      stepReason: '先记录',
    })

    await sleep(5)
    // 第二次编辑：只更新正文，旧实现在这里会丢失 step（取到了第一条历史记录）
    const edited = await updateComment(a.commentId, { content: '第一条笔记（已修改）' }, 'device-b')
    expect(edited?.content).toEqual({
      content: '第一条笔记（已修改）',
      tags: ['想法'],
      referCommentIds: [],
      step: '进行中',
      stepReason: '先记录',
    })
    expect(edited?.deviceId).toBe('device-b')
    expect(edited?.beforeId).toBeGreaterThan(withStep!.beforeId)
    expect(edited?.updateTime.valueOf()).toBeGreaterThan(a.createTime.valueOf())

    // 历史链：最新在前，beforeId 依次指向上一个版本
    const history = await getHistory(a.commentId)
    expect(history.map((h) => h.id)).toEqual([edited!.beforeId, withStep!.beforeId, a.id])
    expect(history[0].beforeId).toBe(withStep!.beforeId)
    expect(history[1].beforeId).toBe(a.id)
    expect(history[2].beforeId).toBe(-1)
    expect(history.map((h) => h.deviceId)).toEqual(['device-b', 'device-a', 'device-a'])
    expect(history.map((h) => h.content.content)).toEqual([
      '第一条笔记（已修改）',
      '第一条笔记',
      '第一条笔记',
    ])

    // 内存状态按最近修改时间倒序：刚被更新的 a 排在 b 前面
    expect(getCommentsSnapshot().comments.map((c) => c.commentId)).toEqual([a.commentId, b.commentId])
    expect(getCommentsSnapshot().comments[0].content.content).toBe('第一条笔记（已修改）')

    await sleep(5)
    // 删除：墓碑保留最新内容、原因与设备
    const deleted = await deleteComment(a.commentId, '不需要了', 'device-c')
    expect(deleted?.deleted).toBe('不需要了')
    expect(deleted?.content.content).toBe('第一条笔记（已修改）')
    expect(deleted?.content.step).toBe('进行中')
    expect(deleted?.deviceId).toBe('device-c')

    const historyAfterDelete = await getHistory(a.commentId)
    expect(historyAfterDelete).toHaveLength(4)
    expect(historyAfterDelete[0].deleted).toBe('不需要了')
    expect(historyAfterDelete[0].beforeId).toBe(edited!.beforeId)
    expect(historyAfterDelete[0].content.content).toBe('第一条笔记（已修改）')
    expect(historyAfterDelete[0].deviceId).toBe('device-c')

    // 增量同步：id 大于 -1 的全部历史，按 id 升序
    const incremental = await getIdLargerThan(-1)
    expect(incremental.map((r) => r.id)).toEqual(
      [...incremental.map((r) => r.id)].sort((x, y) => x - y),
    )
    expect(incremental).toHaveLength(5)
    expect(incremental.at(-1)?.deviceId).toBe('device-c')
    expect(await getIdLargerThan(incremental.at(-1)!.id)).toHaveLength(0)

    await sleep(5)
    // 恢复历史版本：以旧版本内容追加一条新版本
    const original = history.at(-1)!
    const restored = await updateComment(a.commentId, original.content, 'device-d')
    expect(restored?.content.content).toBe('第一条笔记')
    expect(restored?.content.tags).toEqual(['想法'])
    // 删除状态在新版本中保留
    expect(restored?.deleted).toBe('不需要了')
    expect(restored?.deviceId).toBe('device-d')
    const historyAfterRestore = await getHistory(a.commentId)
    expect(historyAfterRestore).toHaveLength(5)
    expect(historyAfterRestore[0].id).toBe(restored!.beforeId)
    expect(historyAfterRestore[0].beforeId).toBe(historyAfterDelete[0].id)
  })

  it('创建时未传字段使用默认值，空值可以清空 step 与 tags', async () => {
    const created = await createComment({ content: '只有正文' }, 'device-x')
    expect(created.content).toEqual({
      content: '只有正文',
      tags: [],
      referCommentIds: [],
    })

    const updated = await updateComment(
      created.commentId,
      { tags: ['新标签'], step: '', stepReason: '', referCommentIds: [1, 2] },
      'device-x',
    )
    expect(updated?.content).toEqual({
      content: '只有正文',
      tags: ['新标签'],
      referCommentIds: [1, 2],
    })
    expect('step' in (updated?.content ?? {})).toBe(false)
  })

  it('对不存在的笔记更新或删除返回 undefined，不产生脏数据', async () => {
    expect(await updateComment(999, { content: 'x' }, 'device-x')).toBeUndefined()
    expect(await deleteComment(999, true, 'device-x')).toBeUndefined()
    expect(await getHistory(999)).toEqual([])
    expect(await getIdLargerThan(-1)).toEqual([])
  })

  it('本地写入（新建/更新/删除）会通知变更订阅，用于自动增量同步', async () => {
    const events: string[] = []
    const unsubscribe = onLocalChange(() => events.push('changed'))
    try {
      const created = await createComment({ content: '监听测试' }, 'device-z')
      await updateComment(created.commentId, { content: '监听测试（改）' }, 'device-z')
      await deleteComment(created.commentId, '删掉', 'device-z')
      expect(events).toHaveLength(3)

      // 更新不存在的笔记不触发通知
      await updateComment(999, { content: 'x' }, 'device-z')
      expect(events).toHaveLength(3)
    } finally {
      unsubscribe()
    }
  })

  it('写入前自动等待初始化完成，不会覆盖已有数据', async () => {
    const loaded = await db.currentComments.toArray()
    expect(loaded).toHaveLength(0)
    // 模拟初始化尚未完成时立即写入
    resetCommentStore()
    const first = await createComment({ content: '并发写入' }, 'device-y')
    await ensureLoaded()
    expect(getCommentsSnapshot().comments.map((c) => c.commentId)).toEqual([first.commentId])
  })
})
