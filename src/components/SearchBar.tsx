import { Search, X } from 'lucide-react'

type SearchBarProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function SearchBar({ value, onChange, placeholder = '搜索笔记内容…' }: SearchBarProps) {
  return (
    <label className="flex items-center gap-2 rounded-2xl border border-stone-200/80 bg-white px-3.5 py-2.5 shadow-sm transition focus-within:border-orange-400 focus-within:ring-2 focus-within:ring-orange-500/15 dark:border-stone-800 dark:bg-stone-900">
      <Search className="h-4 w-4 shrink-0 text-stone-400" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        enterKeyHint="search"
        className="min-w-0 flex-1 bg-transparent text-base text-stone-800 outline-none placeholder:text-stone-400 sm:text-[15px] dark:text-stone-100"
      />
      {value && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onChange('')}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 active:scale-95 dark:hover:bg-stone-800 dark:hover:text-stone-200"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </label>
  )
}
