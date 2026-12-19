import { useEffect, useState } from 'react'

/**
 * 软键盘弹出时 visualViewport 高度变小，返回底部被遮挡的高度（px）。
 * 用于让底部弹层跟随键盘上移。
 */
export function useVisualViewportInset(): number {
  const [inset, setInset] = useState(0)

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) {
      return
    }
    const update = () => {
      const value = window.innerHeight - viewport.height - viewport.offsetTop
      setInset(Math.max(0, Math.round(value)))
    }
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    update()
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])

  return inset
}
