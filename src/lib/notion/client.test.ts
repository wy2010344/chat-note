import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTION_REQUEST_TIMEOUT_MS, notion } from './client'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.useRealTimers()
})

function request(data: any = { path: '/test' }): Promise<any> {
  return (notion.request as any)(data)
}

function mockResponse(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as Response
}

describe('Notion 代理请求', () => {
  it('成功时返回解析后的 JSON', async () => {
    globalThis.fetch = vi.fn(async () =>
      mockResponse(JSON.stringify({ object: 'page', id: 'page-1' })),
    ) as any
    await expect(request()).resolves.toEqual({ object: 'page', id: 'page-1' })
  })

  it('HTTP 错误或 Notion error 响应必须抛错，不能被当成成功', async () => {
    globalThis.fetch = vi.fn(async () =>
      mockResponse(JSON.stringify({ object: 'error', message: 'Invalid token' }), 401),
    ) as any
    await expect(request()).rejects.toThrow('Invalid token')

    globalThis.fetch = vi.fn(async () =>
      mockResponse(JSON.stringify({ object: 'error', message: 'rate limited' }), 200),
    ) as any
    await expect(request()).rejects.toThrow('rate limited')
  })

  it('非 JSON 或空响应给出可读错误', async () => {
    globalThis.fetch = vi.fn(async () => mockResponse('<html>bad gateway</html>', 502)) as any
    await expect(request()).rejects.toThrow('异常响应')

    globalThis.fetch = vi.fn(async () => mockResponse('', 204)) as any
    await expect(request()).rejects.toThrow('空响应')
  })

  it('网络错误与超时都会抛错，不会无限卡在同步中', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as any
    await expect(request()).rejects.toThrow('无法连接 Notion 代理')

    vi.useFakeTimers()
    globalThis.fetch = vi.fn((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
    }) as any
    const assertion = expect(request()).rejects.toThrow('超时')
    await vi.advanceTimersByTimeAsync(NOTION_REQUEST_TIMEOUT_MS + 1)
    await assertion
  })
})
