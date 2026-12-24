import { useState, useCallback, useRef, useEffect } from 'react'
import ConfirmDialog from '../components/ConfirmDialog'

interface ConfirmState {
  open: boolean
  title: string
  message: string
  resolve: ((v: boolean) => void) | null
  showDontAsk?: boolean
  dontAskChecked?: boolean
  onDontAskChange?: (checked: boolean) => void
}

export function useConfirm() {
  const [state, setState] = useState<ConfirmState>({ open: false, title: '', message: '', resolve: null })
  const [loading, setLoading] = useState(false)
  // 12-22 修复：并发 confirm() 时旧 Promise 被新 state 覆盖导致永久悬挂（调用方
  // await 永远不返回 = 删除操作静默失效）。统一由 ref 跟踪当前挂起请求，新请求到来
  // 或确认/取消时先把旧请求按取消(false)结算，任何分支都不留悬挂 Promise。
  const pendingRef = useRef<((v: boolean) => void) | null>(null)
  const settlePending = useCallback((value: boolean) => {
    const resolve = pendingRef.current
    pendingRef.current = null
    resolve?.(value)
  }, [])

  // 12-22：组件卸载时结算挂起请求，避免 await 永久悬挂（路由切换/父组件卸载场景）。
  useEffect(() => () => settlePending(false), [settlePending])

  const confirm = useCallback((title: string, message: string, opts?: { showDontAsk?: boolean }): Promise<boolean> => {
    return new Promise((resolve) => {
      settlePending(false)
      pendingRef.current = resolve
      setState({
        open: true, title, message, resolve,
        showDontAsk: opts?.showDontAsk,
        dontAskChecked: false,
        onDontAskChange: (checked: boolean) => {
          setState(prev => ({ ...prev, dontAskChecked: checked }))
        },
      })
    })
  }, [settlePending])

  const handleConfirm = useCallback(() => {
    setLoading(true)
    settlePending(true)
    setState(prev => ({ ...prev, open: false, resolve: null }))
    setLoading(false)
  }, [settlePending])

  const handleCancel = useCallback(() => {
    settlePending(false)
    setState(prev => ({ ...prev, open: false, resolve: null }))
  }, [settlePending])

  // 读取"不再提示"勾选状态（调用方在 confirm 返回后可读取）
  const dontAskAgainRef = useRef(false)

  const dialog = (
    <ConfirmDialog
      open={state.open}
      title={state.title}
      message={state.message}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
      loading={loading}
      showDontAsk={state.showDontAsk}
      onDontAskChange={(checked) => { dontAskAgainRef.current = checked; state.onDontAskChange?.(checked) }}
    />
  )

  return { confirm, dialog, dontAskAgainRef }
}
