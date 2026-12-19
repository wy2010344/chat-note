export type Segment = { text: string; match: boolean }

/**
 * 把文本按查询词切分为高亮片段。
 * 使用大小写不敏感的字面量匹配（修复旧版直接把输入当 RegExp 导致 `(` 等输入抛异常的问题）。
 */
export function splitByQuery(text: string, query: string): Segment[] {
  const q = query.trim()
  if (!q) {
    return [{ text, match: false }]
  }
  const lowerText = text.toLocaleLowerCase()
  const lowerQuery = q.toLocaleLowerCase()
  const segments: Segment[] = []
  let cursor = 0
  while (cursor < text.length) {
    const index = lowerText.indexOf(lowerQuery, cursor)
    if (index === -1) {
      segments.push({ text: text.slice(cursor), match: false })
      break
    }
    if (index > cursor) {
      segments.push({ text: text.slice(cursor, index), match: false })
    }
    segments.push({ text: text.slice(index, index + q.length), match: true })
    cursor = index + q.length
  }
  return segments.length ? segments : [{ text, match: false }]
}

export function matchesQuery(text: string, query: string): boolean {
  const q = query.trim().toLocaleLowerCase()
  if (!q) {
    return true
  }
  return text.toLocaleLowerCase().includes(q)
}

export type CommentFilter = {
  query: string
  tags: readonly string[]
}

export type FilterableComment = {
  content: {
    content: string
    tags: readonly string[]
  }
}

/**
 * 搜索词与标签为「与」关系：旧实现选中标签后会提前 return，导致搜索词被忽略。
 */
export function matchesFilter(comment: FilterableComment, filter: CommentFilter): boolean {
  if (filter.tags.length && !filter.tags.every((tag) => comment.content.tags.includes(tag))) {
    return false
  }
  return matchesQuery(comment.content.content, filter.query)
}
