import Dexie, { type Table } from 'dexie'

export type CommentContent = Readonly<{
  content: string
  tags: readonly string[]
  referCommentIds: readonly number[]
  stepReason?: string
  step?: string
}>

/** 只追加的历史记录（含最新版本），用于历史回溯与 Notion 增量同步 */
export type Comment = Readonly<{
  id: number
  commentId: number
  content: CommentContent
  createTime: Date
  beforeId: number
  deleted?: boolean | string
  /** 产生这条记录的设备 / 安装 ID */
  deviceId: string
  /** 从 Notion 合并进来的记录：只追加到本机，不再回推 Notion */
  imported?: boolean
  /** 远程原始行签名，用于增量拉取幂等去重 */
  remoteKey?: string
  /** 远程原始行 id / commentId（本机重新编号后仍保留，用于衔接后续远程版本） */
  originId?: number
  originCommentId?: number
  /** 跨设备稳定的笔记标识（同一篇笔记在所有设备上一致） */
  noteUid?: string
  /** 本条历史行的全局唯一标识 */
  rowUid?: string
  /** 上一条历史行的 rowUid（用于跨设备衔接版本链，根行为空） */
  prevUid?: string
}>

/** 当前生效的快照 */
export type CurrentComment = Readonly<{
  id: number
  commentId: number
  content: CommentContent
  beforeId: number
  createTime: Date
  updateTime: Date
  deleted?: boolean | string
  /** 最后一次修改该笔记的设备 / 安装 ID */
  deviceId: string
  /** 笔记的跨设备稳定标识 */
  noteUid?: string
  /** 最新一条历史行的全局唯一标识 */
  rowUid?: string
}>

export class ChatNoteDB extends Dexie {
  comments!: Table<Comment, number, Omit<Comment, 'id'>>
  currentComments!: Table<CurrentComment, number, Omit<CurrentComment, 'id'>>

  constructor() {
    super('chat-note')
    // 沿用旧库名与版本线：新环境直接建表；若同源存在旧版 v3 数据则原地升级并新增 deviceId 索引
    this.version(4).stores({
      comments: '++id, commentId, createTime, beforeId, deleted, deviceId',
      currentComments: '&id, commentId, createTime, beforeId, deleted, deviceId',
    })
  }
}

export const db = new ChatNoteDB()
