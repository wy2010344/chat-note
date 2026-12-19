const DEVICE_ID_KEY = 'chat-note:device-id'

let memoryFallback: string | undefined

function createUuid(): string {
  const cryptoObj = globalThis.crypto
  if (cryptoObj?.randomUUID) {
    return cryptoObj.randomUUID()
  }
  const bytes = new Uint8Array(16)
  cryptoObj.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 设备 / 安装唯一 ID。
 *
 * 保存在当前站点的 localStorage 中：同一浏览器中长期稳定；PWA 安装后若平台与浏览器
 * 共享站点存储则沿用，否则视为一次新的安装并生成新 ID（符合「每个设备或者每次安装」语义）。
 */
export function getDeviceId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(DEVICE_ID_KEY)
    if (existing) {
      return existing
    }
    const id = createUuid()
    globalThis.localStorage?.setItem(DEVICE_ID_KEY, id)
    return id
  } catch {
    // 极端环境（隐私模式禁用存储）下降级为进程内 ID，保证记录仍可写入
    if (!memoryFallback) {
      memoryFallback = createUuid()
    }
    return memoryFallback
  }
}

export function getShortDeviceId(deviceId: string = getDeviceId()): string {
  return deviceId.replace(/-/g, '').slice(0, 6)
}
