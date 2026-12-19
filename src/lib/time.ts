import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/zh-cn'

dayjs.extend(relativeTime)
dayjs.locale('zh-cn')

export { dayjs }

export type DateLike = Date | number | string

export function fromNow(value: DateLike): string {
  return dayjs(value).fromNow()
}

export function formatDateTime(value: DateLike): string {
  return dayjs(value).format('YYYY-MM-DD HH:mm')
}

export function formatTime(value: DateLike): string {
  return dayjs(value).format('HH:mm')
}

/** 本地日期键，例如 2026-12-19 */
export function dayKey(value: DateLike): string {
  return dayjs(value).format('YYYY-MM-DD')
}
