import { useState } from 'react'
import { X } from 'lucide-react'

type TagInputProps = {
  tags: readonly string[]
  onChange: (next: string[]) => void
  suggestions: readonly string[]
}

/** 标签输入：回车/逗号确认，退格删除最后一个，聚焦时展示已有标签建议 */
export function TagInput({ tags, onChange, suggestions }: TagInputProps) {
  const [value, setValue] = useState('')
  const [focused, setFocused] = useState(false)

  const add = (raw: string) => {
    const tag = raw.trim().replace(/^#/, '')
    if (!tag) {
      return
    }
    if (!tags.includes(tag)) {
      onChange([...tags, tag])
    }
    setValue('')
  }

  const keyword = value.trim().toLocaleLowerCase()
  const filtered = suggestions
    .filter((item) => !tags.includes(item) && item.toLocaleLowerCase().includes(keyword))
    .slice(0, 12)

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-stone-200/80 bg-white px-3 py-2 transition focus-within:border-orange-400 focus-within:ring-2 focus-within:ring-orange-500/15 dark:border-stone-800 dark:bg-stone-900">
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-full bg-orange-50 py-1 pl-2.5 pr-1 text-xs font-medium text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
        >
          #{tag}
          <button
            type="button"
            aria-label={`移除标签 ${tag}`}
            onClick={() => onChange(tags.filter((item) => item !== tag))}
            className="grid h-4 w-4 place-items-center rounded-full transition hover:bg-orange-200/70 active:scale-90 dark:hover:bg-orange-900"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 150)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
            event.preventDefault()
            add(value)
          } else if (event.key === 'Backspace' && !value && tags.length) {
            onChange(tags.slice(0, -1))
          }
        }}
        placeholder={tags.length ? '继续添加…' : '添加标签，回车确认'}
        className="min-w-24 flex-1 bg-transparent py-1 text-base text-stone-800 outline-none placeholder:text-stone-400 sm:text-sm dark:text-stone-100"
      />
      {focused && filtered.length > 0 && (
        <div className="flex w-full flex-wrap gap-1.5 border-t border-stone-100 pt-2 dark:border-stone-800">
          {filtered.map((item) => (
            <button
              key={item}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => add(item)}
              className="rounded-full border border-stone-200 px-2.5 py-1 text-xs text-stone-600 transition hover:border-orange-300 hover:text-orange-700 active:scale-95 dark:border-stone-700 dark:text-stone-300"
            >
              #{item}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
