import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../contexts/I18nContext'
import { useModalFocusTrap } from '../lib/useModalFocusTrap'

interface PromptDialogProps {
  open: boolean
  title: string
  message?: string
  placeholder?: string
  defaultValue?: string
  multiline?: boolean
  confirmLabel?: string
  onConfirm: (value: string) => void
  onCancel: () => void
  loading?: boolean
}

/** 系统体系输入弹窗（替代 window.prompt）：与 ConfirmDialog 同视觉/焦点陷阱/无障碍契约。 */
export default function PromptDialog({ open, title, message, placeholder, defaultValue = '', multiline = false, confirmLabel, onConfirm, onCancel, loading }: PromptDialogProps) {
  const { t } = useI18n()
  const [value, setValue] = useState(defaultValue)
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => {
    if (!open) return
    setValue(defaultValue)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [open, defaultValue])

  const handleKeyDown = useModalFocusTrap({
    open,
    dialogRef,
    onEscape: () => { if (!loading) onCancel() },
  })

  if (!open) return null

  return createPortal(
    <div className="admin-modal-backdrop overscroll-contain fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto p-4 safe-area-padding-top safe-area-padding-bottom" onClick={() => { if (!loading) onCancel() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? messageId : undefined}
        aria-busy={loading || undefined}
        tabIndex={-1}
        className="admin-dialog admin-dialog-enter my-auto max-h-[calc(var(--app-visual-viewport-height,100dvh)-2rem)] w-full max-w-sm overflow-y-auto overscroll-contain rounded-2xl p-6"
        style={{ maxHeight: 'calc(var(--app-visual-viewport-height, 100dvh) - max(1rem, env(safe-area-inset-top)) - max(1rem, env(safe-area-inset-bottom)))' }}
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <h3 id={titleId} className="text-1 mb-2 text-lg font-semibold">{title}</h3>
        {message && <p id={messageId} className="text-2 mb-4 text-sm">{message}</p>}
        {multiline ? (
          <textarea
            ref={element => { inputRef.current = element }}
            aria-labelledby={titleId}
            rows={3}
            value={value}
            placeholder={placeholder}
            onChange={e => setValue(e.target.value)}
            className="admin-control mb-5 w-full resize-y rounded-xl px-3 py-2 text-sm"
          />
        ) : (
          <input
            ref={element => { inputRef.current = element }}
            aria-labelledby={titleId}
            type="text"
            value={value}
            placeholder={placeholder}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter' && !loading) { e.preventDefault(); onConfirm(value) } }}
            className="admin-control mb-5 h-11 w-full rounded-xl px-3 text-sm"
          />
        )}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onCancel} disabled={loading}
            className="admin-button min-h-11 rounded-xl px-4 py-2 text-sm font-medium">
            {t.common.cancel}
          </button>
          <button type="button" onClick={() => onConfirm(value)} disabled={loading}
            className="admin-button admin-button-accent flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-50">
            {loading && <span className="ui-spinner h-3.5 w-3.5 animate-spin" />}
            {confirmLabel || t.common.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
