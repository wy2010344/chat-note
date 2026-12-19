import { Client } from '@notionhq/client'

/**
 * 沿用原 chat-note 的代理方案：
 * Notion SDK 的请求统一 POST 到自建代理，Notion Token 由代理服务端注入，前端不持有密钥。
 */
export const NOTION_PROXY_URL = 'https://vercel.wangyang2010344.space/api/notion'

/** 单次 Notion 请求超时时间：避免弱网或代理挂起时同步一直卡在「同步中」 */
export const NOTION_REQUEST_TIMEOUT_MS = 30_000

export const notion = new Client({})

notion.request = async function (data: any) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NOTION_REQUEST_TIMEOUT_MS)
  try {
    let response: Response
    try {
      response = await fetch(NOTION_PROXY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      })
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        throw new Error('Notion 请求超时，请检查网络后重试')
      }
      throw new Error(
        `无法连接 Notion 代理：${err instanceof Error ? err.message : String(err)}`,
      )
    }

    const text = await response.text()
    let body: any
    try {
      body = text ? JSON.parse(text) : undefined
    } catch {
      throw new Error(`Notion 代理返回异常响应（HTTP ${response.status}）`)
    }

    // 必须校验错误，否则失败响应会被当成成功，导致同步游标被错误推进而漏同步
    if (!response.ok || (body && typeof body === 'object' && body.object === 'error')) {
      const message =
        typeof body?.message === 'string' && body.message
          ? body.message
          : `HTTP ${response.status}`
      throw new Error(`Notion 请求失败：${message}`)
    }
    if (body === undefined) {
      throw new Error('Notion 代理返回了空响应')
    }
    return body
  } finally {
    clearTimeout(timer)
  }
}

export function notionReadRichText(n: any): string {
  return (n?.rich_text ?? []).map((v: any) => v?.plain_text ?? '').join('')
}

export function notionWriteTitle(text: string) {
  return {
    title: sliceLen(text, 2000).map((content) => ({
      type: 'text' as const,
      text: { content },
    })),
  }
}

export function notionWriteRichText(text: string) {
  return {
    rich_text: sliceLen(text, 2000).map((content) => ({
      type: 'text' as const,
      text: { content },
    })),
  }
}

function sliceLen(text: string, n: number): string[] {
  const array: string[] = []
  const len = Math.ceil(text.length / n)
  let begin = 0
  for (let i = 0; i < len; i++) {
    const end = begin + n
    array.push(text.slice(begin, end))
    begin = end
  }
  return array
}
