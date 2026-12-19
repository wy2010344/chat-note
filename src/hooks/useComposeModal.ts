import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

export type ComposeQuery = {
  mode: 'create' | 'edit' | null
  editId?: number
  referId?: number
}

/** 新建 / 编辑弹窗状态由 URL 查询参数驱动，浏览器返回键可直接关闭弹窗 */
export function readComposeQuery(params: URLSearchParams): ComposeQuery {
  const edit = params.get('edit')
  if (edit) {
    const id = Number(edit)
    if (Number.isFinite(id) && id > 0) {
      return { mode: 'edit', editId: id }
    }
  }
  if (params.get('new') === '1') {
    const refer = Number(params.get('refer') || '0')
    return { mode: 'create', referId: refer > 0 ? refer : undefined }
  }
  return { mode: null }
}

export function useComposeModal() {
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const query = readComposeQuery(params)

  const buildSearch = (mutate: (next: URLSearchParams) => void): string => {
    const next = new URLSearchParams(params)
    mutate(next)
    const text = next.toString()
    return text ? `?${text}` : ''
  }

  const openCreate = (referId?: number) => {
    navigate(
      {
        pathname: location.pathname,
        search: buildSearch((next) => {
          next.delete('edit')
          next.set('new', '1')
          if (referId) {
            next.set('refer', String(referId))
          } else {
            next.delete('refer')
          }
        }),
      },
      { state: { modalFrom: true } },
    )
  }

  const openEdit = (commentId: number) => {
    navigate(
      {
        pathname: location.pathname,
        search: buildSearch((next) => {
          next.delete('new')
          next.delete('refer')
          next.set('edit', String(commentId))
        }),
      },
      { state: { modalFrom: true } },
    )
  }

  const close = () => {
    const state = location.state as { modalFrom?: boolean } | null
    if (state?.modalFrom) {
      navigate(-1)
      return
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('edit')
        next.delete('new')
        next.delete('refer')
        return next
      },
      { replace: true },
    )
  }

  return { query, openCreate, openEdit, close }
}
