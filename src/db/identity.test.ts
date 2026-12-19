import { describe, expect, it } from 'vitest'
import { createUid, deterministicUid, isValidUid, sha256Hex } from './identity'

describe('稳定身份生成', () => {
  it('SHA-256 与标准测试向量一致', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
    // 超过 64 字节的输入（多块处理）
    expect(sha256Hex('a'.repeat(100))).toBe(
      '2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e',
    )
  })

  it('确定性 UID 稳定且区分命名空间/种子，格式为 UUID', () => {
    const a = deterministicUid('row', 'seed-1')
    const b = deterministicUid('row', 'seed-1')
    const c = deterministicUid('note', 'seed-1')
    const d = deterministicUid('row', 'seed-2')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(isValidUid(a)).toBe(true)
  })

  it('随机 UID 每次不同且通过校验', () => {
    const first = createUid()
    const second = createUid()
    expect(first).not.toBe(second)
    expect(isValidUid(first)).toBe(true)
    expect(isValidUid(second)).toBe(true)
    expect(isValidUid('')).toBe(false)
    expect(isValidUid('has space')).toBe(false)
    expect(isValidUid(null)).toBe(false)
    expect(isValidUid('x'.repeat(129))).toBe(false)
  })
})
