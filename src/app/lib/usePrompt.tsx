import { useCallback, useEffect, useRef, useState } from 'react'
import PromptDialog from '../components/PromptDialog'

interface PromptState {
  open: boolean
  title: string
  message?: string
  placeholder?: string
  defaultValue?: string
  multiline?: boolean
  confirmLabel?: string
  resolve: ((value: string | null) => void) | null
}

export interface PromptOptions {
  placeholder?: string
  defaultValue?: string
  multiline?: boolean
  confirmLabel?: string
}

/** 系统体系输入弹窗 hook（替代 window.prompt）：确认返回输入值，取消/ESC/点遮罩返回 null。 */
export function usePrompt() {
  const [state, setState] = useState<PromptState>({ open: false, title: '', resolve: null })
  // 12-22：与 useConfirm 同型修复——并发 prompt() 时旧 Promise 被新 state 覆盖会
  // 永久悬挂（调用方 await 永不返回）。由 ref 跟踪挂起请求，新请求/确认/取消先结算旧请求。
  const pendingRef = useRef<((value: string | null) => void) | null>(null)
  const settlePending = useCallback((value: string | null) => {
    const resolve = pendingRef.current
    pendingRef.current = null
    resolve?.(value)
  }, [])

  // 12-22：组件卸载时结算挂起请求，避免 await 永久悬挂（路由切换/父组件卸载场景）。
  useEffect(() => () => settlePending(null), [settlePending])

  const prompt = useCallback((title: string, message?: string, opts?: PromptOptions): Promise<string | null> => {
    return new Promise((resolve) => {
      settlePending(null)
      pendingRef.current = resolve
      setState({
        open: true,
        title,
        message,
        placeholder: opts?.placeholder,
        defaultValue: opts?.defaultValue,
        multiline: opts?.multiline,
        confirmLabel: opts?.confirmLabel,
        resolve,
      })
    })
  }, [settlePending])

  const handleConfirm = useCallback((value: string) => {
    setState(prev => ({ ...prev, open: false, resolve: null }))
    settlePending(value)
  }, [settlePending])

  const handleCancel = useCallback(() => {
    setState(prev => ({ ...prev, open: false, resolve: null }))
    settlePending(null)
  }, [settlePending])

  const dialog = (
    <PromptDialog
      open={state.open}
      title={state.title}
      message={state.message}
      placeholder={state.placeholder}
      defaultValue={state.defaultValue}
      multiline={state.multiline}
      confirmLabel={state.confirmLabel}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  )

  return { prompt, dialog }
}
