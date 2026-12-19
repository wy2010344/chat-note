export type TagCount = {
  tag: string
  count: number
}

type HasTags = {
  content: {
    tags: readonly string[]
  }
}

/**
 * 从当前所有有效笔记中实时汇总标签及数量，避免旧版仅依赖 localStorage 字典导致的数据不同步。
 */
export function collectTagCounts(comments: readonly HasTags[]): TagCount[] {
  const map = new Map<string, number>()
  for (const comment of comments) {
    for (const tag of comment.content.tags) {
      map.set(tag, (map.get(tag) ?? 0) + 1)
    }
  }
  return Array.from(map, ([tag, count]) => ({ tag, count })).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'),
  )
}
