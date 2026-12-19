import type { Client } from '@notionhq/client'
import SuperJSON from 'superjson'
import { getDeviceId, getShortDeviceId } from '~/lib/deviceId'
import {
  notion,
  notionReadRichText,
  notionWriteRichText,
  notionWriteTitle,
} from './client'

/** 配置文件所在的主数据库（与原 chat-note 一致） */
const NOTION_CONFIG_DATABASE_ID = 'e598cda29c3b4ac39f71c806cacb687c'
const PAGE_SIZE = 10
/** 单个同步批次的最大字符数（沿用原值：10kb * 10） */
const MAX_BATCH_CHARS = 5120 * 10

export type SyncTable = {
  notionDBId: string
  properties: Record<string, unknown>
}

/** Notion 同步子库中的一条批次记录 */
export type RemoteBatch = {
  pageId: string
  rows: any[]
  fromId?: number
  toId?: number
  createTime?: number
  /** Notion 页面创建时间（ISO 字符串），用于服务端增量拉取水位 */
  createdAt?: string
  deviceId?: string
}

export type MergeType<T> = {
  getIdLargerThan(n: number): Promise<T[]>
  getId(n: T): number
}

/**
 * Notion 同步配置服务（保持原逻辑）：
 * - 在主数据库里按 environment + key 找到配置记录，记录里保存同步子库的 id
 * - 首次使用会在主数据库创建记录并创建子库
 * - 同步时把本地 id 大于 lastSyncId 的历史记录分批写入子库
 *
 * 本次新增：每条同步记录写入 deviceId 字段与带短 ID 的标题，用于追踪来源设备。
 */
export class NotionConfigService {
  readonly lastSyncIdKey: string
  private readonly client: Client
  private configPromise: Promise<SyncTable> | null = null
  private inFlight: Promise<boolean> | null = null

  constructor(
    readonly key: string,
    private readonly merge: MergeType<any>,
    client?: Client,
  ) {
    this.client = client ?? notion
    this.lastSyncIdKey = key + '_lastSyncId'
  }

  getConfig(): Promise<SyncTable> {
    if (!this.configPromise) {
      this.configPromise = this.loadConfig().catch((err: unknown) => {
        // 失败后清空缓存，下一次同步可以重试；旧实现会把 rejected Promise 缓存整个会话
        this.configPromise = null
        throw err
      })
    }
    return this.configPromise
  }

  private async loadConfig(): Promise<SyncTable> {
    const cache = localStorage.getItem(this.key)
    if (cache) {
      return this.ensureDeviceIdProperty(SuperJSON.parse<SyncTable>(cache))
    }

    const mode = import.meta.env.MODE || 'production'
    const out = await this.client.databases.query({
      database_id: NOTION_CONFIG_DATABASE_ID,
      filter: {
        and: [
          { property: 'environment', rich_text: { equals: mode } },
          { property: 'key', title: { equals: this.key } },
        ],
      },
    })
    const configs = (out.results ?? []).map((item: any) => ({
      id: item.id,
      key: this.key,
      value: notionReadRichText(item.properties.value),
    }))

    // 销毁没用的空记录（与原逻辑一致）
    configs.forEach((config) => {
      if (!config.value) {
        void this.client.pages
          .update({ page_id: config.id, archived: true })
          .catch(() => undefined)
      }
    })

    const value = configs.find((c) => c.value)
    if (value) {
      const parsed = SuperJSON.parse<SyncTable>(value.value)
      const ensured = await this.ensureDeviceIdProperty(parsed)
      localStorage.setItem(this.key, SuperJSON.stringify(ensured))
      return ensured
    }

    // 创建配置记录
    const page = (await this.client.pages.create({
      parent: { type: 'database_id', database_id: NOTION_CONFIG_DATABASE_ID },
      properties: {
        environment: notionWriteRichText(mode),
        title: notionWriteTitle(this.key),
        value: notionWriteRichText('{}'),
      },
    } as any)) as any
    if (!page?.id || page.object === 'error') {
      throw new Error('Notion 未返回配置记录 id，请稍后重试')
    }

    // 创建同步子库（新增 deviceId 字段）
    const created = (await this.client.databases.create({
      parent: { type: 'page_id', page_id: page.id },
      title: [{ type: 'text', text: { content: this.key } }],
      properties: {
        title: { title: {} },
        content: { rich_text: {} },
        fromId: { number: {} },
        toId: { number: {} },
        createTime: { number: {} },
        deviceId: { rich_text: {} },
      },
    } as any)) as any
    if (!created?.id || created.object === 'error') {
      throw new Error('Notion 未返回同步子库 id，请稍后重试')
    }

    const table: SyncTable = {
      notionDBId: created.id,
      properties: created.properties ?? {},
    }
    await this.client.pages.update({
      page_id: page.id,
      properties: {
        title: notionWriteTitle(this.key),
        value: notionWriteRichText(SuperJSON.stringify(table)),
      },
    } as any)
    localStorage.setItem(this.key, SuperJSON.stringify(table))
    return table
  }

  /** 兼容旧配置库：缺少 deviceId 字段时自动追加，保证新同步记录可写入设备 ID */
  private async ensureDeviceIdProperty(info: SyncTable): Promise<SyncTable> {
    if (info.properties && 'deviceId' in info.properties) {
      return info
    }
    await this.client.databases.update({
      database_id: info.notionDBId,
      properties: { deviceId: { rich_text: {} } },
    } as any)
    const next: SyncTable = {
      ...info,
      properties: { ...(info.properties ?? {}), deviceId: { id: 'deviceId' } },
    }
    localStorage.setItem(this.key, SuperJSON.stringify(next))
    return next
  }

  /**
   * 把本地新增的历史记录同步到 Notion。
   * @returns 是否有新记录被同步
   */
  async syncToRemote(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return false
    }
    // 防止并发触发产生重复批次
    if (this.inFlight) {
      return this.inFlight
    }
    this.inFlight = this.push().finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private async push(): Promise<boolean> {
    const lastSaveId = Number(localStorage.getItem(this.lastSyncIdKey) || '-1')
    const list = await this.merge.getIdLargerThan(lastSaveId)
    if (!list.length) {
      return false
    }
    let tempList: any[] = []
    let count = 0
    while (list.length) {
      const row = list.shift()!
      count += SuperJSON.stringify(row).length
      tempList.push(row)
      if (count > MAX_BATCH_CHARS) {
        await this.save(tempList)
        count = 0
        tempList = []
      }
    }
    if (tempList.length) {
      await this.save(tempList)
    }
    return true
  }

  private async save(list: any[]): Promise<void> {
    const fromId = this.merge.getId(list[0])
    const toId = this.merge.getId(list.at(-1))
    const table = await this.getConfig()
    const deviceId = getDeviceId()
    const createTime = Date.now()
    const created = (await this.client.pages.create({
      parent: { type: 'database_id', database_id: table.notionDBId },
      properties: {
        title: notionWriteTitle(
          `${this.key} ${new Date(createTime).toISOString()} [${getShortDeviceId(deviceId)}]`,
        ),
        content: notionWriteRichText(SuperJSON.stringify(list)),
        fromId: { number: fromId },
        toId: { number: toId },
        createTime: { number: createTime },
        deviceId: notionWriteRichText(deviceId),
      },
    } as any)) as any
    // 只有 Notion 明确返回了新页面 id 才算写入成功；失败时抛错并保持游标不变，下次会继续推送这批记录
    if (!created?.id || created.object === 'error') {
      throw new Error('Notion 未确认写入同步记录，本地同步游标保持不变，稍后会自动重试')
    }
    localStorage.setItem(this.lastSyncIdKey, toId + '')
  }

  /**
   * 拉取 Notion 同步子库中的批次（只读，不修改 lastSyncId）。
   * @param since 可选的服务端增量水位（Notion 页面 created_time，ISO 字符串）：
   *   传入后只查询该时间及之后创建的批次，避免每次启动都全量扫描所有历史批次。
   * 每个批次保留 Notion 页面 id 与 created_time，用于本地幂等去重和推进水位。
   */
  async fetchRemoteBatches(since?: string): Promise<RemoteBatch[]> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('当前离线，无法从 Notion 拉取数据')
    }
    const info = await this.getConfig()
    const batches: RemoteBatch[] = []
    const filter = since
      ? {
          and: [
            { property: 'toId', number: { greater_than: 0 } },
            { timestamp: 'created_time', created_time: { on_or_after: since } },
          ],
        }
      : {
          property: 'toId',
          number: { greater_than: 0 },
        }
    let cursor: string | undefined
    for (;;) {
      let resp: any
      try {
        resp = (await this.client.databases.query({
          database_id: info.notionDBId,
          sorts: [{ property: 'toId', direction: 'ascending' }],
          filter,
          page_size: PAGE_SIZE,
          ...(cursor ? { start_cursor: cursor } : {}),
        } as any)) as any
      } catch (err: unknown) {
        // 兼容性兜底：若服务端/代理不支持 created_time 过滤导致增量查询失败，退回全量查询（本地仍按签名幂等去重）
        if (since) {
          return this.fetchRemoteBatches()
        }
        throw err
      }
      for (const result of resp.results ?? []) {
        const pageId = typeof result?.id === 'string' && result.id ? result.id : undefined
        if (!pageId) {
          continue
        }
        const rawContent = result?.properties?.content
        const raw = rawContent ? notionReadRichText(rawContent) : ''
        if (!raw) {
          continue
        }
        let parsed: unknown
        try {
          parsed = SuperJSON.parse(raw)
        } catch {
          continue
        }
        if (!Array.isArray(parsed)) {
          continue
        }
        const fromId = Number(result.properties?.fromId?.number)
        const toId = Number(result.properties?.toId?.number)
        const createTime = Number(result.properties?.createTime?.number)
        const createdAt =
          typeof result.created_time === 'string' && result.created_time
            ? result.created_time
            : undefined
        batches.push({
          pageId,
          rows: parsed,
          ...(Number.isFinite(fromId) ? { fromId } : {}),
          ...(Number.isFinite(toId) ? { toId } : {}),
          ...(Number.isFinite(createTime) ? { createTime } : {}),
          ...(createdAt ? { createdAt } : {}),
          deviceId: result.properties?.deviceId
            ? notionReadRichText(result.properties.deviceId)
            : '',
        })
      }
      if (!resp.has_more || !resp.next_cursor) {
        break
      }
      cursor = resp.next_cursor
    }
    return batches
  }

  /**
   * 拉取全部远程历史记录（不做按 id 去重：
   * 不同设备从 1 开始自增会出现相同 id 的不同记录，去重交给完整的行签名逻辑处理）。
   */
  async fetchRemoteRecords(): Promise<any[]> {
    const batches = await this.fetchRemoteBatches()
    return batches.flatMap((batch) => batch.rows)
  }
}
