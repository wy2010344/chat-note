import { splitByQuery } from '~/lib/search'

export function HighlightText({ text, query }: { text: string; query?: string }) {
  if (!query?.trim()) {
    return <>{text}</>
  }
  return (
    <>
      {splitByQuery(text, query).map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            className="rounded bg-amber-200/80 px-0.5 text-inherit dark:bg-amber-500/30"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}
