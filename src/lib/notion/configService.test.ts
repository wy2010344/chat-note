import { beforeEach, describe, expect, it, vi } from 'vitest'
import SuperJSON from 'superjson'
import type { Client } from '@notionhq/client'
import { NotionConfigService, type SyncTable } from './configService'

const DEVICE_ID = 'abcd1234-0000-4000-8000-000000000001'
const CONFIG_KEY = 'comments_notion'

type Row = { id: number; content: string }

function createFakeClient(overrides: Partial<Record<'query' | 'dbCreate' | 'dbUpdate' | 'pageCreate' | 'pageUpdate', any>> = {}) {
  const pagesCreate = vi.fn(async (args: any) => {
    if (args.parent?.database_id === 'config-db') {
      return { id: 'config-page' }
    }
    return { id: 'batch-page' }
  })
  const pagesUpdate = vi.fn(async (_args: any) => ({}))
  const dbCreate = vi.fn(async (_args: any) => ({
    id: 'sync-db',
    properties: {
      title: { id: 'title' },
      content: { id: 'content' },
      fromId: { id: 'fromId' },
      toId: { id: 'toId' },
      createTime: { id: 'createTime' },
      deviceId: { id: 'deviceId' },
    },
  }))
  const dbUpdate = vi.fn(async (_args: any) => ({}))
  const query = vi.fn(async (_args: any) => ({ results: [] as any[] }))
  const client = {
    databases: {
      query: overrides.query ?? query,
      create: overrides.dbCreate ?? dbCreate,
      update: overrides.dbUpdate ?? dbUpdate,
    },
    pages: {
      create: overrides.pageCreate ?? pagesCreate,
      update: overrides.pageUpdate ?? pagesUpdate,
    },
  }
  return { client: client as unknown as Client, dbCreate, dbUpdate, pagesCreate, pagesUpdate, query }
}

function readRichText(richText: any[]): string {
  return richText.map((item: any) => item.text.content).join('')
}

function createMerge(rows: Row[]) {
  return {
    getId: (row: Row) => row.id,
    getIdLargerThan: async (id: number) => rows.filter((row) => row.id > id),
  }
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('chat-note:device-id', DEVICE_ID)
})

describe('Notion 同步服务（保持原逻辑 + 设备 ID 追踪）', () => {
  it('首次同步创建配置与子库，并写入带设备 ID 的批次记录', async () => {
    const fake = createFakeClient()
    const rows: Row[] = [
      { id: 1, content: 'a' },
      { id: 2, content: 'b' },
    ]
    const service = new NotionConfigService(CONFIG_KEY, createMerge(rows), fake.client)

    expect(await service.syncToRemote()).toBe(true)

    // 配置流程：查询主库 -> 建配置页 -> 建同步子库 -> 回写配置值
    expect(fake.query).toHaveBeenCalledTimes(1)
    expect(fake.dbCreate).toHaveBeenCalledTimes(1)
    const dbCreateArgs = fake.dbCreate.mock.calls[0][0] as any
    expect(dbCreateArgs.properties.deviceId).toEqual({ rich_text: {} })
    expect(fake.pagesUpdate).toHaveBeenCalledTimes(1)

    // 批次写入：标题含短设备 ID，deviceId 字段为完整设备 ID，内容为 SuperJSON 原始行数组
    const batchArgs = fake.pagesCreate.mock.calls[1][0] as any
    expect(batchArgs.parent).toEqual({ type: 'database_id', database_id: 'sync-db' })
    expect(batchArgs.properties.deviceId.rich_text[0].text.content).toBe(DEVICE_ID)
    expect(batchArgs.properties.title.title[0].text.content).toContain('[abcd12]')
    expect(batchArgs.properties.fromId.number).toBe(1)
    expect(batchArgs.properties.toId.number).toBe(2)
    const parsed = SuperJSON.parse<Row[]>(readRichText(batchArgs.properties.content.rich_text))
    expect(parsed).toEqual(rows)
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBe('2')

    // 没有新增记录时不重复写入
    expect(await service.syncToRemote()).toBe(false)
    expect(fake.pagesCreate).toHaveBeenCalledTimes(2)

    // 新增记录后只同步增量
    rows.push({ id: 3, content: 'c' })
    expect(await service.syncToRemote()).toBe(true)
    const nextBatch = fake.pagesCreate.mock.calls[2][0] as any
    expect(nextBatch.properties.fromId.number).toBe(3)
    expect(nextBatch.properties.toId.number).toBe(3)
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBe('3')
  })

  it('旧配置库缺少 deviceId 字段时自动补字段后再写入', async () => {
    const oldTable: SyncTable = {
      notionDBId: 'legacy-db',
      properties: {
        title: { id: 'title' },
        content: { id: 'content' },
        fromId: { id: 'fromId' },
        toId: { id: 'toId' },
        createTime: { id: 'createTime' },
      },
    }
    localStorage.setItem(CONFIG_KEY, SuperJSON.stringify(oldTable))
    const fake = createFakeClient()
    const service = new NotionConfigService(CONFIG_KEY, createMerge([{ id: 5, content: 'x' }]), fake.client)

    expect(await service.syncToRemote()).toBe(true)

    expect(fake.dbUpdate).toHaveBeenCalledTimes(1)
    expect(fake.dbUpdate.mock.calls[0][0]).toEqual({
      database_id: 'legacy-db',
      properties: { deviceId: { rich_text: {} } },
    })
    const batchArgs = fake.pagesCreate.mock.calls[0][0] as any
    expect(batchArgs.parent).toEqual({ type: 'database_id', database_id: 'legacy-db' })
    expect(batchArgs.properties.deviceId.rich_text[0].text.content).toBe(DEVICE_ID)
    const cached = SuperJSON.parse<SyncTable>(localStorage.getItem(CONFIG_KEY)!)
    expect('deviceId' in cached.properties).toBe(true)

    // 已补过字段后不再重复调用 databases.update
    localStorage.removeItem('comments_notion_lastSyncId')
    expect(await service.syncToRemote()).toBe(true)
    expect(fake.dbUpdate).toHaveBeenCalledTimes(1)
  })

  it('配置加载失败后下一次同步可以重试（不缓存 rejected Promise）', async () => {
    const query = vi
      .fn()
      .mockRejectedValueOnce(new Error('proxy down'))
      .mockResolvedValueOnce({ results: [] })
    const fake = createFakeClient({ query })
    const service = new NotionConfigService(CONFIG_KEY, createMerge([{ id: 1, content: 'a' }]), fake.client)

    await expect(service.syncToRemote()).rejects.toThrow('proxy down')
    expect(await service.syncToRemote()).toBe(true)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('离线时直接返回 false，不发起请求', async () => {
    const fake = createFakeClient()
    const service = new NotionConfigService(CONFIG_KEY, createMerge([{ id: 1, content: 'a' }]), fake.client)
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      expect(await service.syncToRemote()).toBe(false)
      expect(fake.query).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('fetchRemoteBatches 按游标拉取全部批次并保留页面 id 与原始行，且不改写本地同步游标', async () => {
    const table: SyncTable = {
      notionDBId: 'sync-db',
      properties: { deviceId: { id: 'deviceId' } },
    }
    localStorage.setItem(CONFIG_KEY, SuperJSON.stringify(table))
    const page = (id: string, rows: any[], extra: Record<string, any> = {}) => ({
      id,
      properties: {
        content: {
          rich_text: [{ plain_text: SuperJSON.stringify(rows) }],
        },
        ...extra,
      },
    })
    const firstResponse = {
      results: [
        page(
          'batch-1',
          [
            { id: 1, content: { content: 'a' }, deviceId: 'dev-a' },
            { id: 2, content: { content: 'b' }, deviceId: 'dev-a' },
          ],
          {
            fromId: { number: 1 },
            toId: { number: 2 },
            createTime: { number: 100 },
            deviceId: { rich_text: [{ plain_text: 'dev-a' }] },
          },
        ),
      ],
      has_more: true,
      next_cursor: 'cursor-2',
    }
    const secondResponse = {
      results: [
        page('batch-2', [
          // 不同设备复用相同 id 的不同内容，不能被按 id 合并掉
          { id: 1, content: { content: 'a-from-b' }, deviceId: 'dev-b' },
          { id: 2, content: { content: 'b' }, deviceId: 'dev-a' },
          { id: 3, content: { content: 'c' }, deviceId: 'dev-a' },
        ]),
        // 无法解析或缺少 page id 的脏数据直接跳过
        { properties: { content: { rich_text: [{ plain_text: 'not-json' }] } } },
        { id: 'no-content', properties: {} },
      ],
      has_more: false,
    }
    const query = vi.fn(async (args: any) =>
      args.start_cursor === 'cursor-2' ? secondResponse : firstResponse,
    )
    const fake = createFakeClient({ query })
    const service = new NotionConfigService(CONFIG_KEY, createMerge([]), fake.client)

    const batches = await service.fetchRemoteBatches()
    expect(batches.map((batch) => batch.pageId)).toEqual(['batch-1', 'batch-2'])
    expect(batches[0].toId).toBe(2)
    expect(batches[0].createTime).toBe(100)
    expect(batches[0].deviceId).toBe('dev-a')
    expect(batches[0].rows).toHaveLength(2)

    const rows = await service.fetchRemoteRecords()
    expect(rows).toHaveLength(5)
    expect(rows.filter((row) => row.id === 1).map((row) => row.content.content)).toEqual([
      'a',
      'a-from-b',
    ])
    expect(query).toHaveBeenCalledTimes(4)
    expect(query.mock.calls[1][0].start_cursor).toBe('cursor-2')
    // 只读拉取不应推进同步游标
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBeNull()
  })

  it('传入水位时按 created_time 增量查询，并在批次中保留 createdAt', async () => {
    const table: SyncTable = {
      notionDBId: 'sync-db',
      properties: { deviceId: { id: 'deviceId' } },
    }
    localStorage.setItem(CONFIG_KEY, SuperJSON.stringify(table))
    const query = vi.fn(async (_args: any) => ({
      results: [
        {
          id: 'batch-new',
          created_time: '2025-02-01T00:00:00.000Z',
          properties: {
            content: {
              rich_text: [{ plain_text: SuperJSON.stringify([{ id: 1 }]) }],
            },
          },
        },
      ],
      has_more: false,
    }))
    const fake = createFakeClient({ query })
    const service = new NotionConfigService(CONFIG_KEY, createMerge([]), fake.client)

    const batches = await service.fetchRemoteBatches('2025-01-01T00:00:00.000Z')
    expect(query.mock.calls[0][0].filter).toEqual({
      and: [
        { property: 'toId', number: { greater_than: 0 } },
        {
          timestamp: 'created_time',
          created_time: { on_or_after: '2025-01-01T00:00:00.000Z' },
        },
      ],
    })
    expect(batches[0].createdAt).toBe('2025-02-01T00:00:00.000Z')
    expect(batches[0].pageId).toBe('batch-new')
  })

  it('写入未返回有效页面 id 时抛错且不推进同步游标，避免漏同步', async () => {
    const table: SyncTable = {
      notionDBId: 'sync-db',
      properties: { deviceId: { id: 'deviceId' } },
    }
    localStorage.setItem(CONFIG_KEY, SuperJSON.stringify(table))
    const pageCreate = vi.fn(async () => ({ object: 'error', message: 'boom' }))
    const fake = createFakeClient({ pageCreate })
    const service = new NotionConfigService(
      CONFIG_KEY,
      createMerge([{ id: 1, content: 'a' }]),
      fake.client,
    )

    await expect(service.syncToRemote()).rejects.toThrow('未确认写入')
    expect(localStorage.getItem('comments_notion_lastSyncId')).toBeNull()
  })
})
