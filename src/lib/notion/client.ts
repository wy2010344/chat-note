import { Client } from '@notionhq/client'

/**
 * 沿用原 chat-note 的代理方案：
 * Notion SDK 的请求统一 POST 到自建代理，Notion Token 由代理服务端注入，前端不持有密钥。
 */
export const NOTION_PROXY_URL = 'https://vercel.wangyang2010344.space/api/notion'

export const notion = new Client({})

notion.request = async function (data: any) {
  const res = await fetch(NOTION_PROXY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(data),
  })
  return res.json()
}

export function notionReadTitle(n: any): string {
  return n.title.map((v: any) => v.plain_text).join('')
}

export function notionReadRichText(n: any): string {
  return n.rich_text.map((v: any) => v.plain_text).join('')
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
