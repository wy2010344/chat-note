import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { getHistory } from './comments'
import {
  createComment,
  getCommentsSnapshot,
  reloadComments,
  resetCommentStore,
} from './commentStore'
import { normalizeRemoteRows, replaceLocalWithComments } from './restore'

const legacyRows = [
  {
    id: 1,
    commentId: 1,
    content: { content: '旧笔记', tags: ['旧'], referCommentIds: [] },
    beforeId: -1,
    createTime: '2025-01-01T00:00:00.000Z',
  },
  {
    id: 2,
    commentId: 1,
    content: { content: '旧笔记（改）', tags: ['旧'], referCommentIds: [], step: '完成' },
    beforeId: 1,
    createTime: '2025-01-02T00:00:00.000Z',
  },
  {
    id: 3,
    commentId: 3,
    content: { content: '被删除的笔记', tags: [], referCommentIds: [] },
    beforeId: -1,
    createTime: '2025-01-03T00:00:00.000Z',
  },
  {
    id: 4,
    commentId: 3,
    content: { content: '被删除的笔记', tags: [], referCommentIds: [] },
    beforeId: 3,
    createTime: '2025-01-04T00:00:00.000Z',
    deleted: '手滑',
  },
  // 历史重复同步产生的相同行
  {
    id: 2,
    commentId: 1,
    content: { content: '旧笔记（改）', tags: ['旧'], referCommentIds: [], step: '完成' },
    beforeId: 1,
    createTime: '2025-01-02T00:00:00.000Z',
  },
]

beforeEach(async () => {
  await db.delete()
  await db.open()
  resetCommentStore()
})

describe('从 Notion 恢复笔记数据', () => {
  it('归一化旧格式行：缺失 deviceId 记为 legacy、去重并过滤非法行', () => {
    const rows = normalizeRemoteRows([...legacyRows, null, 'bad', { id: 'x' }, { id: 0 }])
    expect(rows.map((row) => row.id)).toEqual([1, 2, 3, 4])
    expect(rows.every((row) => row.deviceId === 'legacy')).toBe(true)
    expect(rows.every((row) => row.createTime instanceof Date)).toBe(true)
    expect(rows[0].createTime.toISOString()).toBe('2025-01-01T00:00:00.000Z')
    expect(rows[1].content).toEqual({
      content: '旧笔记（改）',
      tags: ['旧'],
      referCommentIds: [],
      step: '完成',
    })
    expect(rows[1].beforeId).toBe(1)
    expect(rows[3].deleted).toBe('手滑')
  })

  it('覆盖恢复：重建当前快照、保留历史版本，恢复后新增记录 id 从最大 id 继续', async () => {
    // 本机已有一条临时笔记，恢复后应被覆盖
    const local = await createComment({ content: '本机临时笔记' }, 'device-local')
    expect(local.id).toBe(1)

    const result = await replaceLocalWithComments(legacyRows)
    expect(result).toEqual({ notes: 2, rows: 4, maxRowId: 4 })

    // 历史版本保留且最新在前
    const history = await getHistory(1)
    expect(history.map((row) => row.id)).toEqual([2, 1])
    expect(history[0].content.content).toBe('旧笔记（改）')
    expect(history[0].content.step).toBe('完成')
    expect(history[0].deviceId).toBe('legacy')
    expect(history[0].beforeId).toBe(1)
    expect(history[1].content.content).toBe('旧笔记')

    // 当前快照：活跃笔记取最新版本，已删除笔记保留墓碑信息
    await reloadComments()
    const { comments } = getCommentsSnapshot()
    expect(comments).toHaveLength(2)
    const active = comments.find((item) => item.commentId === 1)!
    expect(active.content.content).toBe('旧笔记（改）')
    expect(active.createTime.toISOString()).toBe('2025-01-01T00:00:00.000Z')
    expect(active.updateTime.toISOString()).toBe('2025-01-02T00:00:00.000Z')
    expect(active.beforeId).toBe(2)
    expect(active.deviceId).toBe('legacy')
    const deleted = comments.find((item) => item.commentId === 3)!
    expect(deleted.deleted).toBe('手滑')
    expect(deleted.content.content).toBe('被删除的笔记')
    expect(deleted.beforeId).toBe(4)

    // 恢复后继续写笔记不会与旧 id 冲突
    const created = await createComment({ content: '恢复后新增' }, 'device-new')
    expect(created.id).toBeGreaterThan(4)
    expect(getCommentsSnapshot().comments[0].commentId).toBe(created.commentId)
  })

  it('多设备复用自增 id 时按 beforeId 链拆分，不互相覆盖', async () => {
    const rows = [
      // 设备 A 的笔记：id 1、2
      {
        id: 1,
        commentId: 1,
        beforeId: -1,
        createTime: '2025-01-01T00:00:00.000Z',
        content: { content: '设备A 第一版', tags: [], referCommentIds: [] },
        deviceId: 'dev-a',
      },
      {
        id: 2,
        commentId: 1,
        beforeId: 1,
        createTime: '2025-01-02T00:00:00.000Z',
        content: { content: '设备A 第二版', tags: [], referCommentIds: [] },
        deviceId: 'dev-a',
      },
      // 设备 B 独立从 1 自增，id 与设备 A 冲突
      {
        id: 1,
        commentId: 1,
        beforeId: -1,
        createTime: '2025-02-01T00:00:00.000Z',
        content: { content: '设备B 第一版', tags: [], referCommentIds: [] },
        deviceId: 'dev-b',
      },
      {
        id: 2,
        commentId: 1,
        beforeId: 1,
        createTime: '2025-02-02T00:00:00.000Z',
        content: { content: '设备B 第二版', tags: [], referCommentIds: [] },
        deviceId: 'dev-b',
      },
      // 完全相同的重复批次行
      {
        id: 1,
        commentId: 1,
        beforeId: -1,
        createTime: '2025-02-01T00:00:00.000Z',
        content: { content: '设备B 第一版', tags: [], referCommentIds: [] },
        deviceId: 'dev-b',
      },
      // 找不到前一行的孤立行，独立成篇
      {
        id: 7,
        commentId: 7,
        beforeId: 6,
        createTime: '2025-03-01T00:00:00.000Z',
        content: { content: '孤立行', tags: [], referCommentIds: [] },
      },
    ]

    const result = await replaceLocalWithComments(rows)
    expect(result).toEqual({ notes: 3, rows: 5, maxRowId: 5 })
    await reloadComments()
    const { comments } = getCommentsSnapshot()
    expect(comments.map((item) => item.content.content).sort()).toEqual(
      ['孤立行', '设备A 第二版', '设备B 第二版'].sort(),
    )
    const noteA = comments.find((item) => item.content.content === '设备A 第二版')!
    const noteB = comments.find((item) => item.content.content === '设备B 第二版')!
    expect(noteA.commentId).not.toBe(noteB.commentId)
    expect(noteA.deviceId).toBe('dev-a')
    expect(noteB.deviceId).toBe('dev-b')

    const historyA = await getHistory(noteA.commentId)
    expect(historyA.map((row) => row.content.content)).toEqual(['设备A 第二版', '设备A 第一版'])
    expect(historyA[0].beforeId).toBe(historyA[1].id)
    const historyB = await getHistory(noteB.commentId)
    expect(historyB.map((row) => row.content.content)).toEqual(['设备B 第二版', '设备B 第一版'])
    expect(historyB[0].beforeId).toBe(historyB[1].id)
  })

  it('拉取结果为空或全部非法时抛错，且不清空本机数据', async () => {
    await createComment({ content: '本机数据' }, 'device-local')
    await expect(replaceLocalWithComments([])).rejects.toThrow('没有可恢复')
    await expect(replaceLocalWithComments([{ id: 'bad' }])).rejects.toThrow('没有可恢复')
    expect(await db.comments.count()).toBe(1)
    expect(await db.currentComments.count()).toBe(1)
  })
})
