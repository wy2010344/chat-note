import { beforeEach, describe, expect, it } from 'vitest'
import { getDeviceId, getShortDeviceId } from './deviceId'

beforeEach(() => {
  localStorage.clear()
})

describe('设备唯一 ID', () => {
  it('首次调用生成并持久化，后续调用保持稳定', () => {
    const first = getDeviceId()
    expect(first).toMatch(/^[0-9a-f-]{36}$/i)
    expect(localStorage.getItem('chat-note:device-id')).toBe(first)
    expect(getDeviceId()).toBe(first)
  })

  it('清除站点数据后生成新的安装 ID', () => {
    const first = getDeviceId()
    localStorage.clear()
    const second = getDeviceId()
    expect(second).not.toBe(first)
  })

  it('短 ID 为去横线后的前 6 位', () => {
    expect(getShortDeviceId('abcd1234-0000-4000-8000-000000000001')).toBe('abcd12')
  })
})
