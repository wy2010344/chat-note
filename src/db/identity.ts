import type { Comment, CommentContent } from './db'

/** SHA-256 常量表 */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

/** 纯 TS 同步 SHA-256（不依赖 WebCrypto 的异步接口，便于在合并事务中同步推导稳定 ID） */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const bitLength = bytes.length * 8
  const paddedLength = ((bytes.length + 9 + 63) >> 6) << 6
  const data = new Uint8Array(paddedLength)
  data.set(bytes)
  data[bytes.length] = 0x80
  const view = new DataView(data.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000))
  view.setUint32(paddedLength - 4, bitLength >>> 0)

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4)
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = hash[0]
    let b = hash[1]
    let c = hash[2]
    let d = hash[3]
    let e = hash[4]
    let f = hash[5]
    let g = hash[6]
    let h = hash[7]
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + ch + K[i] + w[i]) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    hash[0] = (hash[0] + a) >>> 0
    hash[1] = (hash[1] + b) >>> 0
    hash[2] = (hash[2] + c) >>> 0
    hash[3] = (hash[3] + d) >>> 0
    hash[4] = (hash[4] + e) >>> 0
    hash[5] = (hash[5] + f) >>> 0
    hash[6] = (hash[6] + g) >>> 0
    hash[7] = (hash[7] + h) >>> 0
  }
  return Array.from(hash)
    .map((value) => value.toString(16).padStart(8, '0'))
    .join('')
}

function formatUid(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** 随机 UUIDv4，用于本机新建的笔记与历史行（离线也无需与服务器协调） */
export function createUid(): string {
  const cryptoObj = globalThis.crypto
  if (cryptoObj?.randomUUID) {
    return cryptoObj.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return formatUid(hex)
}

/**
 * 确定性 UID：同一命名空间 + 同一段文本在所有设备上得到完全相同的 ID。
 * 用于给旧版本（没有 uid 字段）的历史行推导稳定身份，保证多设备对同一份旧数据得出相同结果。
 */
export function deterministicUid(namespace: string, seed: string): string {
  return formatUid(sha256Hex(`${namespace}\u0000${seed}`).slice(0, 32))
}

/** 校验来自远程的 uid 字段，避免脏数据/超长字符串污染本地索引 */
export function isValidUid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9_-]+$/.test(value)
  )
}

/**
 * 计算一条历史记录在远程同步库中的稳定签名（不包含 uid 字段，旧版本推送的行与本机行可直接比较）。
 */
export function buildRowSignature(row: {
  id: number
  commentId: number
  beforeId: number
  createTime: Date
  content: CommentContent
  deleted?: boolean | string
  deviceId: string
}): string {
  const content = row.content
  return JSON.stringify([
    row.id,
    row.commentId,
    row.beforeId,
    row.createTime.toISOString(),
    content.content,
    content.tags,
    content.referCommentIds,
    content.step ?? '',
    content.stepReason ?? '',
    row.deleted ?? null,
    row.deviceId,
  ])
}

/** 本地行的原始同步签名：导入行保留远程原始签名，本机行按当前字段计算 */
export function signatureOfRow(row: Comment): string {
  return row.remoteKey ?? buildRowSignature(row)
}

export type RowIdentity = {
  noteUid: string
  rowUid: string
  prevUid?: string
}

export type LocalIdentities = {
  byRowId: Map<number, RowIdentity>
  noteUidByCommentId: Map<number, string>
}

/**
 * 为本地历史记录解析稳定身份：
 * - 已有显式 uid 的沿用（新版本创建时写入）
 * - 旧版本没有 uid 的行按原始签名确定性推导，保证不同设备对同一份旧数据得到相同 uid
 * - 笔记的 noteUid 取根行推导（或行上已有的显式值），因此同一篇旧笔记在各设备上身份一致
 */
export function resolveLocalIdentities(rows: readonly Comment[]): LocalIdentities {
  const byRowId = new Map<number, RowIdentity>()
  const noteUidByCommentId = new Map<number, string>()
  const rowById = new Map<number, Comment>()
  const groups = new Map<number, Comment[]>()
  for (const row of rows) {
    rowById.set(row.id, row)
    const group = groups.get(row.commentId)
    if (group) {
      group.push(row)
    } else {
      groups.set(row.commentId, [row])
    }
  }

  for (const [commentId, group] of groups) {
    const resolvedRowUid = new Map<number, string>()
    for (const row of group) {
      resolvedRowUid.set(
        row.id,
        isValidUid(row.rowUid) ? row.rowUid : deterministicUid('row', signatureOfRow(row)),
      )
    }
    // 根行：beforeId 指向本笔记之外/不存在的行；找不到时退回时间最早的一行
    const roots = group.filter((row) => {
      const parent = row.beforeId === -1 ? undefined : rowById.get(row.beforeId)
      return !parent || parent.commentId !== commentId
    })
    let root = (roots.length > 0 ? roots : group).reduce((min, row) =>
      row.createTime.getTime() < min.createTime.getTime() ||
      (row.createTime.getTime() === min.createTime.getTime() && row.id < min.id)
        ? row
        : min,
    )
    let noteUid: string | undefined
    for (const row of group) {
      if (isValidUid(row.noteUid)) {
        noteUid = row.noteUid
        break
      }
    }
    if (isValidUid(root.noteUid)) {
      noteUid = root.noteUid
    }
    if (!noteUid) {
      noteUid = deterministicUid('note', resolvedRowUid.get(root.id)!)
    }
    noteUidByCommentId.set(commentId, noteUid)

    for (const row of group) {
      const rowUid = resolvedRowUid.get(row.id)!
      let prevUid: string | undefined
      if (isValidUid(row.prevUid)) {
        prevUid = row.prevUid
      } else if (row.beforeId !== -1) {
        const parent = rowById.get(row.beforeId)
        if (parent) {
          prevUid =
            resolvedRowUid.get(parent.id) ??
            (isValidUid(parent.rowUid)
              ? parent.rowUid
              : deterministicUid('row', signatureOfRow(parent)))
        }
      }
      byRowId.set(row.id, {
        noteUid,
        rowUid,
        ...(prevUid ? { prevUid } : {}),
      })
    }
  }
  return { byRowId, noteUidByCommentId }
}
