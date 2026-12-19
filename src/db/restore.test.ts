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
import { createUid, deterministicUid } from './identity'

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

const uidRows = [
  {
    id: 1,
    commentId: 1,
    beforeId: -1,
    createTime: '2025-04-01T00:00:00.000Z',
    content: { content: '旧笔记 v1', tags: [], referCommentIds: [] },
    deviceId: 'dev-old',
  },
  {
    id: 2,
    commentId: 1,
    beforeId: 1,
    createTime: '2025-04-02T00:00:00.000Z',
    content: { content: '旧笔记 v2', tags: [], referCommentIds: [] },
    deviceId: 'dev-old',
  },
]

describe('跨设备稳定身份（UUID + 确定性推导 + 冲突处理）', () => {
  it('新建与编辑笔记生成稳定 uid：noteUid 沿链一致、prevUid 指向上一版本', async () => {
    const created = await createComment({ content: 'v1' }, 'dev-a')
    expect(created.noteUid).toMatch(/^[0-9a-f-]{36}$/i)
    expect(created.rowUid).toMatch(/^[0-9a-f-]{36}$/i)
    expect(created.rowUid).not.toBe(created.noteUid)

    const edited = await updateComment(created.commentId, { content: 'v2' }, 'dev-a')
    expect(edited?.noteUid).toBe(created.noteUid)
    expect(edited?.rowUid).not.toBe(created.rowUid)

    const pushable = await getIdLargerThan(-1)
    expect(pushable).toHaveLength(2)
    expect(pushable[0].noteUid).toBe(created.noteUid)
    expect(pushable[0].rowUid).toBe(created.rowUid)
    expect(pushable[0].prevUid).toBeUndefined()
    expect(pushable[1].noteUid).toBe(created.noteUid)
    expect(pushable[1].rowUid).toBe(edited!.rowUid)
    expect(pushable[1].prevUid).toBe(created.rowUid)
  })

  it('升级前本机旧数据（无 uid）在编辑/推送时确定性补全身份', async () => {
    const firstId = await db.comments.add({
      commentId: -1,
      content: { content: '升级前 v1', tags: [], referCommentIds: [] },
      beforeId: -1,
      createTime: new Date('2025-03-01T00:00:00.000Z'),
      deviceId: 'dev-local',
    })
    await db.comments.update(firstId, { commentId: firstId })
    const secondContent = { content: '升级前 v2', tags: [], referCommentIds: [] }
    const secondId = await db.comments.add({
      commentId: firstId,
      content: secondContent,
      beforeId: firstId,
      createTime: new Date('2025-03-02T00:00:00.000Z'),
      deviceId: 'dev-local',
    })
    const legacySnapshot = {
      id: firstId,
      commentId: firstId,
      content: secondContent,
      beforeId: secondId,
      createTime: new Date('2025-03-01T00:00:00.000Z'),
      updateTime: new Date('2025-03-02T00:00:00.000Z'),
      deviceId: 'dev-local',
    }
    await db.currentComments.add(legacySnapshot)
    const edited = await updateComment(firstId, { content: '升级后修改' }, 'dev-local')
    expect(edited?.noteUid).toBeTruthy()
    expect(edited?.rowUid).toBeTruthy()

    const pushable = await getIdLargerThan(-1)
    expect(pushable).toHaveLength(3)
    expect(pushable[0].rowUid).toBeTruthy()
    expect(pushable[1].prevUid).toBe(pushable[0].rowUid)
    expect(pushable[2].prevUid).toBe(pushable[1].rowUid)
    expect(pushable[2].noteUid).toBe(pushable[0].noteUid)
    expect(pushable[2].noteUid).toBe(edited?.noteUid)
    expect(pushable[2].rowUid).toBe(edited?.rowUid)
  })

  it('设备 A 编辑从 Notion 导入的笔记并推送后，设备 B 合并到同一篇笔记而不是新建', async () => {
    // 设备 A：导入旧数据并编辑
    await mergeRemoteComments(uidRows)
    await reloadComments()
    const noteA = getCommentsSnapshot().comments[0]
    expect(noteA.content.content).toBe('旧笔记 v2')
    const editedA = await updateComment(noteA.commentId, { content: 'A 设备修改' }, 'dev-a')
    expect(editedA?.noteUid).toBe(noteA.noteUid)
    const [pushedRow] = await getIdLargerThan(-1)
    expect(pushedRow.content.content).toBe('A 设备修改')
    expect(pushedRow.noteUid).toBe(noteA.noteUid)
    expect(pushedRow.prevUid).toBeTruthy()

    // 模拟设备 B：本机已有其他笔记（本地 id 偏移不同），先导入旧数据
    await db.delete()
    await db.open()
    resetCommentStore()
    const localB = await createComment({ content: 'B 自己本机笔记' }, 'dev-b')
    expect(await mergeRemoteComments(uidRows)).toEqual({ addedRows: 2, addedNotes: 1 })
    await reloadComments()
    const noteB = getCommentsSnapshot().comments.find((item) => item.content.content === '旧笔记 v2')!
    expect(noteB.commentId).not.toBe(localB.commentId)
    // 同一份旧数据在不同设备上推导出相同的稳定 noteUid
    expect(noteB.noteUid).toBe(noteA.noteUid)

    // 设备 B 拉取到设备 A 推送的新版本：应追加到已有笔记，而不是新建
    expect(await mergeRemoteComments([...uidRows, pushedRow])).toEqual({
      addedRows: 1,
      addedNotes: 0,
    })
    await reloadComments()
    const comments = getCommentsSnapshot().comments
    expect(comments).toHaveLength(2)
    const updatedB = comments.find((item) => item.commentId === noteB.commentId)!
    expect(updatedB.content.content).toBe('A 设备修改')
    expect(updatedB.noteUid).toBe(noteA.noteUid)
    expect(updatedB.rowUid).toBe(pushedRow.rowUid)
    // B 原有笔记不受影响
    expect(comments.some((item) => item.content.content === 'B 自己本机笔记')).toBe(true)
    const history = await getHistory(noteB.commentId)
    expect(history.map((row) => row.content.content)).toEqual([
      'A 设备修改',
      '旧笔记 v2',
      '旧笔记 v1',
    ])
    expect(history[0].noteUid).toBe(noteA.noteUid)
    expect(history[0].prevUid).toBeTruthy()
    expect(history[0].rowUid).toBe(pushedRow.rowUid)

    // 设备 B 继续编辑并推送：新行沿用同一 noteUid，prevUid 指向 A 推送的版本
    const editedB = await updateComment(noteB.commentId, { content: 'B 设备再修改' }, 'dev-b')
    expect(editedB?.noteUid).toBe(noteA.noteUid)
    const pushableB = (await getIdLargerThan(-1)).filter(
      (row) => row.content.content === 'B 设备再修改',
    )
    expect(pushableB).toHaveLength(1)
    expect(pushableB[0].prevUid).toBe(pushedRow.rowUid)
    expect(pushableB[0].rowUid).toBe(editedB?.rowUid)
  })

  it('离线并行编辑同一笔记（同 noteUid 的不同分支）合并到同一篇且不丢失任何版本', async () => {
    await mergeRemoteComments(uidRows)
    await reloadComments()
    const note = getCommentsSnapshot().comments[0]
    const baseRowUid = note.rowUid!
    const baseTime = note.updateTime.getTime()
    const branchA = {
      id: 10,
      commentId: note.commentId,
      beforeId: 2,
      createTime: new Date(baseTime + 1000).toISOString(),
      content: { content: 'A 分支', tags: [], referCommentIds: [] },
      deviceId: 'dev-a',
      noteUid: note.noteUid,
      rowUid: createUid(),
      prevUid: baseRowUid,
    }
    const branchB = {
      ...branchA,
      id: 11,
      createTime: new Date(baseTime + 2000).toISOString(),
      content: { content: 'B 分支', tags: [], referCommentIds: [] },
      deviceId: 'dev-b',
      rowUid: createUid(),
    }
    const result = await mergeRemoteComments([branchA, branchB])
    expect(result).toEqual({ addedRows: 2, addedNotes: 0 })
    await reloadComments()
    expect(getCommentsSnapshot().comments).toHaveLength(1)
    const history = await getHistory(note.commentId)
    expect(history.map((row) => row.content.content)).toEqual([
      'B 分支',
      'A 分支',
      '旧笔记 v2',
      '旧笔记 v1',
    ])
    // 当前快照取时间更新的分支，旧分支仍完整保留在历史中
    expect(getCommentsSnapshot().comments[0].content.content).toBe('B 分支')
    expect(history[0].rowUid).toBe(branchB.rowUid)
    expect(history[1].rowUid).toBe(branchA.rowUid)
    expect(history[0].prevUid).toBe(baseRowUid)
    expect(history[1].prevUid).toBe(baseRowUid)
  })

  it('旧数据覆盖恢复与增量合并推导出的 uid 完全一致', async () => {
    await mergeRemoteComments(uidRows)
    await reloadComments()
    const mergedNote = getCommentsSnapshot().comments[0]
    const mergedRowUids = (await db.comments.toArray())
      .map((row) => `${row.originId}:${row.rowUid}`)
      .sort()
    const mergedNoteUid = mergedNote.noteUid

    await db.delete()
    await db.open()
    resetCommentStore()
    await replaceLocalWithComments(uidRows)
    await reloadComments()
    const rebuiltNote = getCommentsSnapshot().comments[0]
    expect(rebuiltNote.noteUid).toBe(mergedNoteUid)
    const rebuiltRowUids = (await db.comments.toArray())
      .map((row) => `${row.originId}:${row.rowUid}`)
      .sort()
    expect(rebuiltRowUids).toEqual(mergedRowUids)
  })

  it('rowUid 冲突（不同内容复用同一 rowUid）确定性重命名，不覆盖本机数据且幂等', async () => {
    const local = await createComment({ content: '本机笔记', tags: ['本机'] }, 'dev-local')
    const remote = {
      id: 500,
      commentId: 500,
      beforeId: -1,
      createTime: '2025-06-01T00:00:00.000Z',
      content: { content: '远程冲突行', tags: [], referCommentIds: [] },
      deviceId: 'dev-x',
      rowUid: local.rowUid,
      noteUid: createUid(),
    }
    const [normalized] = normalizeRemoteRows([remote])
    const expectedRowUid = deterministicUid('row-collision', `${local.rowUid}|${normalized.remoteKey}`)

    expect(await mergeRemoteComments([remote])).toEqual({ addedRows: 1, addedNotes: 1 })
    await reloadComments()
    const comments = getCommentsSnapshot().comments
    expect(comments).toHaveLength(2)
    const localNote = comments.find((item) => item.commentId === local.commentId)!
    expect(localNote.content.content).toBe('本机笔记')
    expect(localNote.rowUid).toBe(local.rowUid)
    const importedRows = await db.comments.toArray()
    const localRow = importedRows.find((row) => row.id === local.id)!
    expect(localRow.content.content).toBe('本机笔记')
    const remoteRow = importedRows.find((row) => row.originId === 500)!
    expect(remoteRow.rowUid).toBe(expectedRowUid)
    expect(remoteRow.rowUid).not.toBe(local.rowUid)

    // 重复合并幂等，不产生新笔记也不改变已确定的重命名结果
    expect(await mergeRemoteComments([remote])).toEqual({ addedRows: 0, addedNotes: 0 })
    expect(await db.comments.count()).toBe(2)
  })

  it('noteUid 冲突（不同根行复用同一 noteUid）确定性重命名并拆成独立笔记', async () => {
    const local = await createComment({ content: '本机笔记' }, 'dev-local')
    const remote = {
      id: 600,
      commentId: 600,
      beforeId: -1,
      createTime: '2025-06-02T00:00:00.000Z',
      content: { content: '远程同 noteUid 根行', tags: [], referCommentIds: [] },
      deviceId: 'dev-y',
      rowUid: createUid(),
      noteUid: local.noteUid,
    }
    const [normalized] = normalizeRemoteRows([remote])
    const expectedNoteUid = deterministicUid(
      'note-collision',
      `${local.noteUid}|${normalized.remoteKey}`,
    )

    expect(await mergeRemoteComments([remote])).toEqual({ addedRows: 1, addedNotes: 1 })
    await reloadComments()
    const comments = getCommentsSnapshot().comments
    expect(comments).toHaveLength(2)
    const localNote = comments.find((item) => item.commentId === local.commentId)!
    expect(localNote.content.content).toBe('本机笔记')
    expect(localNote.noteUid).toBe(local.noteUid)
    const remoteNote = comments.find((item) => item.commentId !== local.commentId)!
    expect(remoteNote.content.content).toBe('远程同 noteUid 根行')
    expect(remoteNote.noteUid).toBe(expectedNoteUid)
    expect(remoteNote.noteUid).not.toBe(local.noteUid)

    expect(await mergeRemoteComments([remote])).toEqual({ addedRows: 0, addedNotes: 0 })
  })
})
