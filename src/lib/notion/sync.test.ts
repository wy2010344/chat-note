import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '~/db/db'
import { getHistory } from '~/db/comments'
import {
  createComment,
  getCommentsSnapshot,
  reloadComments,
  resetCommentStore,
} from '~/db/commentStore'
import {
  getNotionSyncSnapshot,
  readAppliedBatches,
  readPullWatermark,
  restoreFromNotion,
  syncNow,
} from './sync'

const mocks = vi.hoisted(() => ({
  fetchRemoteBatches: vi.fn(),
  syncToRemote: vi.fn(),
}))

vi.mock('./configService', () => {
  class MockNotionConfigService {
    readonly lastSyncIdKey = 'comments_notion_lastSyncId'
    fetchRemoteBatches = mocks.fetchRemoteBatches
    syncToRemote = mocks.syncToRemote
  }
  return { NotionConfigService: MockNotionConfigService }
})

function remoteRow(overrides: Record<string, unknown>) {
  return {
    commentId: 1,
    beforeId: -1,
    content: { content: '', tags: [], referCommentIds: [] },
    deviceId: 'dev-remote',
    ...overrides,
  }
}

beforeEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
  await db.open()
  resetCommentStore()
  localStorage.clear()
  mocks.fetchRemoteBatches.mockReset()
  mocks.syncToRemote.mockReset()
  mocks.syncToRemote.mockResolvedValue(false)
})

describe('Notion 拉取 + 推送同步流程', () => {
  it('首次同步拉取新批次增量合并入本机，已合并批次不重复拉取', async () => {
    mocks.fetchRemoteBatches.mockResolvedValue([
      {
        pageId: 'page-1',
        rows: [
          remoteRow({
            id: 1,
            createTime: '2025-01-01T00:00:00.000Z',
            content: { content: '远程笔记 v1', tags: [], referCommentIds: [] },
          }),
          remoteRow({
            id: 2,
            commentId: 1,
            beforeId: 1,
            createTime: '2025-01-02T00:00:00.000Z',
            content: { content: '远程笔记 v2', tags: [], referCommentIds: [] },
          }),
        ],
      },
    ])

    const outcome = await syncNow()
    expect(outcome).toEqual({ pushed: false, addedRows: 2, addedNotes: 1, pulledBatches: 1 })
    expect(mocks.syncToRemote).toHaveBeenCalledTimes(1)
    expect(readAppliedBatches()).toEqual(['page-1'])
    expect(getNotionSyncSnapshot().status).toBe('success')
    expect(getNotionSyncSnapshot().lastPullAt).toBeGreaterThan(0)
    expect(getNotionSyncSnapshot().lastSyncAt).toBeGreaterThan(0)

    let { comments } = getCommentsSnapshot()
    expect(comments).toHaveLength(1)
    expect(comments[0].content.content).toBe('远程笔记 v2')
    expect(comments[0].deviceId).toBe('dev-remote')

    // 再次同步：同一批次已经合并过，不会重复导入
    const second = await syncNow()
    expect(second).toEqual({ pushed: false, addedRows: 0, addedNotes: 0, pulledBatches: 0 })
    expect(readAppliedBatches()).toEqual(['page-1'])
    expect(await db.comments.count()).toBe(2)
    expect(await db.currentComments.count()).toBe(1)
    ;({ comments } = getCommentsSnapshot())
    expect(comments[0].content.content).toBe('远程笔记 v2')
  })

  it('后续批次里的新版本能衔接已导入笔记，只追加历史并更新快照', async () => {
    const batch1 = {
      pageId: 'page-1',
      rows: [
        remoteRow({
          id: 1,
          createTime: '2025-01-01T00:00:00.000Z',
          content: { content: '远程 v1', tags: [], referCommentIds: [] },
        }),
      ],
    }
    mocks.fetchRemoteBatches.mockResolvedValue([batch1])
    expect(await syncNow()).toEqual({ pushed: false, addedRows: 1, addedNotes: 1, pulledBatches: 1 })
    await reloadComments()
    const note = getCommentsSnapshot().comments[0]

    const batch2 = {
      pageId: 'page-2',
      rows: [
        remoteRow({
          id: 2,
          beforeId: 1,
          createTime: '2025-01-03T00:00:00.000Z',
          content: { content: '远程 v2', tags: [], referCommentIds: [] },
          deleted: '完成',
        }),
      ],
    }
    mocks.fetchRemoteBatches.mockResolvedValue([batch1, batch2])
    expect(await syncNow()).toEqual({ pushed: false, addedRows: 1, addedNotes: 0, pulledBatches: 1 })
    expect(readAppliedBatches()).toEqual(['page-1', 'page-2'])
    const { comments } = getCommentsSnapshot()
    expect(comments).toHaveLength(1)
    expect(comments[0].commentId).toBe(note.commentId)
    expect(comments[0].content.content).toBe('远程 v2')
    expect(comments[0].deleted).toBe('完成')
    const history = await getHistory(note.commentId)
    expect(history.map((row) => row.content.content)).toEqual(['远程 v2', '远程 v1'])
    expect(history[0].imported).toBe(true)
    expect(history[1].imported).toBe(true)
  })

  it('每次同步都会推送本机新增并更新推送游标与状态', async () => {
    mocks.fetchRemoteBatches.mockResolvedValue([])
    mocks.syncToRemote.mockImplementation(async () => {
      localStorage.setItem('comments_notion_lastSyncId', '7')
      return true
    })

    const manual = await syncNow()
    expect(manual).toEqual({ pushed: true, addedRows: 0, addedNotes: 0, pulledBatches: 0 })
    expect(getNotionSyncSnapshot().lastRecordId).toBe(7)
    expect(mocks.syncToRemote).toHaveBeenCalledTimes(1)

    // 再次同步仍然执行推送检查，保证刚产生的本地记录不会被长时间节流挡住
    mocks.fetchRemoteBatches.mockResolvedValue([])
    mocks.syncToRemote.mockResolvedValueOnce(false)
    const next = await syncNow()
    expect(next.pushed).toBe(false)
    expect(mocks.syncToRemote).toHaveBeenCalledTimes(2)
  })

  it('离线时直接返回离线结果，不发起拉取也不报错', async () => {
    const onlineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      const outcome = await syncNow()
      expect(outcome).toEqual({
        pushed: false,
        addedRows: 0,
        addedNotes: 0,
        pulledBatches: 0,
        offline: true,
      })
      expect(mocks.fetchRemoteBatches).not.toHaveBeenCalled()
      expect(mocks.syncToRemote).not.toHaveBeenCalled()
      expect(getNotionSyncSnapshot().status).toBe('idle')
    } finally {
      onlineSpy.mockRestore()
    }
  })

  it('拉取失败时状态变为 error，但仍会尝试推送本机未同步数据；下次重试成功后恢复', async () => {
    mocks.fetchRemoteBatches.mockRejectedValueOnce(new Error('proxy down'))
    mocks.syncToRemote.mockResolvedValueOnce(true)
    const failed = await syncNow()
    expect(failed).toEqual({ pushed: true, addedRows: 0, addedNotes: 0, pulledBatches: 0 })
    expect(getNotionSyncSnapshot().status).toBe('error')
    expect(getNotionSyncSnapshot().error).toContain('拉取失败：proxy down')
    // 拉取失败不能阻塞本机数据推送
    expect(mocks.syncToRemote).toHaveBeenCalledTimes(1)

    mocks.fetchRemoteBatches.mockResolvedValue([])
    await syncNow()
    expect(getNotionSyncSnapshot().status).toBe('success')
    expect(getNotionSyncSnapshot().error).toBeUndefined()
  })

  it('覆盖恢复后记录已合并批次与推送游标，后续增量同步不会重复导入', async () => {
    const batches = [
      {
        pageId: 'page-old-1',
        rows: [
          remoteRow({
            id: 1,
            createTime: '2025-01-01T00:00:00.000Z',
            content: { content: '旧远程 v1', tags: [], referCommentIds: [] },
          }),
          remoteRow({
            id: 2,
            beforeId: 1,
            createTime: '2025-01-02T00:00:00.000Z',
            content: { content: '旧远程 v2', tags: [], referCommentIds: [] },
          }),
        ],
      },
    ]
    mocks.fetchRemoteBatches.mockResolvedValue(batches)
    const restored = await restoreFromNotion()
    expect(restored).toEqual({ notes: 1, rows: 2 })
    expect(readAppliedBatches()).toEqual(['page-old-1'])
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBe('2')
    expect(getNotionSyncSnapshot().appliedBatches).toBe(1)
    expect(getNotionSyncSnapshot().lastRecordId).toBe(2)

    // 已经覆盖恢复过的批次，下一次增量同步不会重复导入
    const next = await syncNow()
    expect(next).toEqual({ pushed: false, addedRows: 0, addedNotes: 0, pulledBatches: 0 })
    expect(await db.comments.count()).toBe(2)
    expect(await db.currentComments.count()).toBe(1)
  })

  it('按 created_time 水位做服务端增量拉取，并随新批次推进水位', async () => {
    mocks.fetchRemoteBatches.mockResolvedValue([
      {
        pageId: 'page-1',
        createdAt: '2025-01-01T00:00:00.000Z',
        rows: [
          remoteRow({
            id: 1,
            createTime: '2025-01-01T00:00:00.000Z',
            content: { content: '远程 v1', tags: [], referCommentIds: [] },
          }),
        ],
      },
    ])
    await syncNow()
    expect(mocks.fetchRemoteBatches).toHaveBeenLastCalledWith(undefined)
    expect(readPullWatermark()).toBe('2025-01-01T00:00:00.000Z')

    mocks.fetchRemoteBatches.mockResolvedValue([
      {
        pageId: 'page-2',
        createdAt: '2025-01-02T00:00:00.000Z',
        rows: [
          remoteRow({
            id: 2,
            beforeId: 1,
            createTime: '2025-01-02T00:00:00.000Z',
            content: { content: '远程 v2', tags: [], referCommentIds: [] },
          }),
        ],
      },
    ])
    const incremental = await syncNow()
    expect(mocks.fetchRemoteBatches).toHaveBeenLastCalledWith('2025-01-01T00:00:00.000Z')
    expect(incremental).toEqual({ pushed: false, addedRows: 1, addedNotes: 0, pulledBatches: 1 })
    expect(readPullWatermark()).toBe('2025-01-02T00:00:00.000Z')

    // 没有新批次时只发一次增量查询，水位保持不变
    mocks.fetchRemoteBatches.mockResolvedValue([])
    const empty = await syncNow()
    expect(empty).toEqual({ pushed: false, addedRows: 0, addedNotes: 0, pulledBatches: 0 })
    expect(mocks.fetchRemoteBatches).toHaveBeenLastCalledWith('2025-01-02T00:00:00.000Z')
    expect(readPullWatermark()).toBe('2025-01-02T00:00:00.000Z')
  })

  it('本地数据库为空但同步游标还在时自愈重置，重新拉取远程数据', async () => {
    localStorage.setItem('comments_notion_applied_batches', JSON.stringify(['page-old']))
    localStorage.setItem('comments_notion_pull_watermark', '2025-01-01T00:00:00.000Z')
    localStorage.setItem('comments_notion_lastSyncId', '42')
    mocks.fetchRemoteBatches.mockResolvedValue([
      {
        pageId: 'page-old',
        createdAt: '2025-01-01T00:00:00.000Z',
        rows: [
          remoteRow({
            id: 1,
            createTime: '2025-01-01T00:00:00.000Z',
            content: { content: '被清空前的远程笔记', tags: [], referCommentIds: [] },
          }),
        ],
      },
    ])

    const outcome = await syncNow()
    expect(mocks.fetchRemoteBatches).toHaveBeenLastCalledWith(undefined)
    expect(outcome).toEqual({ pushed: false, addedRows: 1, addedNotes: 1, pulledBatches: 1 })
    expect(await db.comments.count()).toBe(1)
    expect(await db.currentComments.count()).toBe(1)
    expect(readAppliedBatches()).toEqual(['page-old'])
    expect(readPullWatermark()).toBe('2025-01-01T00:00:00.000Z')
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBeNull()
  })

  it('推送游标超出本地最大行 id 时自愈重置，避免新记录一直小于游标而漏推', async () => {
    const created = await createComment({ content: '本地笔记' }, 'device-local')
    expect(created.id).toBe(1)
    localStorage.setItem('comments_notion_lastSyncId', '99')
    mocks.fetchRemoteBatches.mockResolvedValue([])
    let cursorAtPush: string | null = 'not-called'
    mocks.syncToRemote.mockImplementation(async () => {
      cursorAtPush = localStorage.getItem('comments_notion_lastSyncId')
      localStorage.setItem('comments_notion_lastSyncId', '1')
      return true
    })

    await syncNow()
    expect(cursorAtPush).toBeNull()
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBe('1')
  })
})
