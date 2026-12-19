import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { getHistory, getIdLargerThan } from './comments'
import {
  createComment,
  getCommentsSnapshot,
  reloadComments,
  resetCommentStore,
  updateComment,
} from './commentStore'
import {
  mergeRemoteComments,
  normalizeRemoteRows,
  replaceLocalWithComments,
} from './restore'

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

const multiDeviceRows = [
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

describe('增量合并远程记录到本机', () => {
  it('多设备重复 id 按链拆分合并，重复合并不产生重复数据，导入行不回推', async () => {
    const first = await mergeRemoteComments(multiDeviceRows)
    expect(first).toEqual({ addedRows: 5, addedNotes: 3 })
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
    expect((await getHistory(noteA.commentId)).map((row) => row.content.content)).toEqual([
      '设备A 第二版',
      '设备A 第一版',
    ])
    expect((await getHistory(noteB.commentId)).map((row) => row.content.content)).toEqual([
      '设备B 第二版',
      '设备B 第一版',
    ])

    // 合并进来的行全部标记 imported，不会被再次推送
    const importedRows = await db.comments.toArray()
    expect(importedRows).toHaveLength(5)
    expect(importedRows.every((row) => row.imported === true && row.remoteKey)).toBe(true)
    expect(await getIdLargerThan(-1)).toEqual([])

    // 幂等：再次合并同一批远程记录不会有任何新增
    expect(await mergeRemoteComments(multiDeviceRows)).toEqual({ addedRows: 0, addedNotes: 0 })
    expect(await db.comments.count()).toBe(5)
    expect(await db.currentComments.count()).toBe(3)

    // 合并后本机新建的笔记正常递增 id 并且可以推送
    const created = await createComment({ content: '本机新笔记' }, 'device-local')
    expect(created.id).toBe(6)
    const pushable = await getIdLargerThan(-1)
    expect(pushable.map((row) => row.id)).toEqual([6])
    expect(pushable[0].imported).toBeUndefined()
  })

  it('保留本机已有笔记，并把远程新版本与墓碑追加到对应导入笔记', async () => {
    const local = await createComment({ content: '本机笔记' }, 'device-local')

    const baseRows = [
      {
        id: 1,
        commentId: 1,
        beforeId: -1,
        createTime: '2025-01-01T00:00:00.000Z',
        content: { content: '远程 v1', tags: [], referCommentIds: [] },
        deviceId: 'dev-a',
      },
      {
        id: 2,
        commentId: 1,
        beforeId: 1,
        createTime: '2025-01-02T00:00:00.000Z',
        content: { content: '远程 v2', tags: [], referCommentIds: [] },
        deviceId: 'dev-a',
      },
    ]
    expect(await mergeRemoteComments(baseRows)).toEqual({ addedRows: 2, addedNotes: 1 })
    await reloadComments()
    let snapshot = getCommentsSnapshot()
    // 本机原有笔记保留，远程笔记作为新笔记合并进来
    expect(snapshot.comments).toHaveLength(2)
    expect(snapshot.comments.find((item) => item.commentId === local.commentId)?.content.content).toBe(
      '本机笔记',
    )
    const remoteNote = snapshot.comments.find((item) => item.commentId !== local.commentId)!
    expect(remoteNote.content.content).toBe('远程 v2')
    expect(remoteNote.commentId).toBeGreaterThan(local.id)

    // 远程同一条笔记的新版本（含删除墓碑）：只追加历史并更新快照
    const newVersion = {
      id: 3,
      commentId: 1,
      beforeId: 2,
      createTime: '2025-01-03T00:00:00.000Z',
      content: { content: '远程 v3', tags: ['新'], referCommentIds: [] },
      deleted: '已完成',
      deviceId: 'dev-a',
    }
    expect(await mergeRemoteComments([...baseRows, newVersion])).toEqual({
      addedRows: 1,
      addedNotes: 0,
    })
    await reloadComments()
    snapshot = getCommentsSnapshot()
    const updated = snapshot.comments.find((item) => item.commentId === remoteNote.commentId)!
    expect(updated.content.content).toBe('远程 v3')
    expect(updated.deleted).toBe('已完成')
    expect(updated.updateTime.toISOString()).toBe('2025-01-03T00:00:00.000Z')
    const history = await getHistory(remoteNote.commentId)
    expect(history.map((row) => row.content.content)).toEqual(['远程 v3', '远程 v2', '远程 v1'])
    expect(history[0].deleted).toBe('已完成')
    expect(history[1].beforeId).toBe(history[2].id)
    expect(history[0].beforeId).toBe(history[1].id)

    // 迟到的旧版本只追加历史，不覆盖当前更新的快照
    const lateOldVersion = {
      id: 4,
      commentId: 1,
      beforeId: 2,
      createTime: '2025-01-02T12:00:00.000Z',
      content: { content: '远程 v2.5（迟到）', tags: [], referCommentIds: [] },
      deviceId: 'dev-a',
    }
    expect(await mergeRemoteComments([lateOldVersion])).toEqual({ addedRows: 1, addedNotes: 0 })
    await reloadComments()
    expect(
      getCommentsSnapshot().comments.find((item) => item.commentId === remoteNote.commentId)
        ?.content.content,
    ).toBe('远程 v3')
    expect((await getHistory(remoteNote.commentId)).map((row) => row.content.content)).toEqual([
      '远程 v3',
      '远程 v2.5（迟到）',
      '远程 v2',
      '远程 v1',
    ])

    // 在导入的笔记上继续编辑：产生本机可推送的新行，再次拉取不会重复导入
    const edited = await updateComment(remoteNote.commentId, { content: '本机修改远程笔记' }, 'device-local')
    expect(edited?.content.content).toBe('本机修改远程笔记')
    const pushable = await getIdLargerThan(-1)
    // 本机原有笔记 + 在导入笔记上新追加的修改行可以推送，导入行不会出现
    expect(pushable.map((row) => row.content.content)).toEqual([
      '本机笔记',
      '本机修改远程笔记',
    ])
    expect(pushable.every((row) => row.imported === undefined)).toBe(true)
    expect(await mergeRemoteComments([...baseRows, newVersion, lateOldVersion])).toEqual({
      addedRows: 0,
      addedNotes: 0,
    })
  })

  it('本机已推送的行拉回时按完整签名识别，不重复导入；不同设备冲突行正常导入', async () => {
    const created = await createComment(
      { content: '本机已推送', tags: ['t'], referCommentIds: [] },
      'dev-self',
    )
    const localRows = await db.comments.toArray()
    expect(localRows).toHaveLength(1)
    expect(localRows[0].id).toBe(created.id)

    // 模拟远程批次中包含本机刚推送上去的行
    expect(await mergeRemoteComments(localRows)).toEqual({ addedRows: 0, addedNotes: 0 })
    expect(await db.comments.count()).toBe(1)
    expect(await db.currentComments.count()).toBe(1)

    // 另一台设备复用了相同的 id/commentId，但内容/设备/时间不同，应作为独立笔记导入
    const collided = {
      id: created.id,
      commentId: created.commentId,
      beforeId: -1,
      createTime: '2025-01-01T00:00:00.000Z',
      content: { content: '另一台设备的同 id 笔记', tags: [], referCommentIds: [] },
      deviceId: 'dev-other',
    }
    expect(await mergeRemoteComments([collided])).toEqual({ addedRows: 1, addedNotes: 1 })
    await reloadComments()
    const { comments } = getCommentsSnapshot()
    expect(comments).toHaveLength(2)
    expect(comments.some((item) => item.content.content === '本机已推送')).toBe(true)
    expect(comments.some((item) => item.content.content === '另一台设备的同 id 笔记')).toBe(true)
  })

  it('远程引用（referCommentIds）合并时映射到本机重新编号后的 commentId', async () => {
    const local = await createComment({ content: '本机占位' }, 'device-local')
    const rows = [
      {
        id: 1,
        commentId: 1,
        beforeId: -1,
        createTime: '2025-01-01T00:00:00.000Z',
        content: { content: '远程 A', tags: [], referCommentIds: [] },
        deviceId: 'dev-a',
      },
      {
        id: 2,
        commentId: 2,
        beforeId: -1,
        createTime: '2025-01-02T00:00:00.000Z',
        content: { content: '远程 B', tags: [], referCommentIds: [1] },
        deviceId: 'dev-a',
      },
    ]
    expect(await mergeRemoteComments(rows)).toEqual({ addedRows: 2, addedNotes: 2 })
    await reloadComments()
    const { comments } = getCommentsSnapshot()
    const noteA = comments.find((item) => item.content.content === '远程 A')!
    const noteB = comments.find((item) => item.content.content === '远程 B')!
    expect(noteA.commentId).toBeGreaterThan(local.id)
    expect(noteB.commentId).toBeGreaterThan(local.id)
    expect(noteB.content.referCommentIds).toEqual([noteA.commentId])

    // 再次合并同一批（此时远程引用指向的不是本机 commentId 也没关系）保持幂等
    expect(await mergeRemoteComments(rows)).toEqual({ addedRows: 0, addedNotes: 0 })
  })
})
