/**
 * CanvasDialogShell — 「回收站 / 历史版本」两个列表对话框共用的模态外壳。
 *
 * 标记、层级与焦点契约和 ConfirmDialog 逐项一致（admin-modal-backdrop / admin-dialog /
 * useModalFocusTrap：打开移焦、Tab 圈禁、Esc 关闭、关闭归还焦点、背景滚动锁），
 * 区别只在正文是可滚动列表而不是一句话。
 *
 * 注意：叠在上面的二级确认框（ConfirmDialog）要渲染成本组件的**兄弟**而不是 children——
 * React 合成事件沿组件树冒泡，塞进 children 会让 Esc 同时关掉两层。
 */
import { useId, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../contexts/I18nContext'
import { useModalFocusTrap } from '../lib/useModalFocusTrap'

interface CanvasDialogShellProps {
  open: boolean
  title: string
  /** 关闭请求（Esc / 点背景 / 关闭钮）；busy 期间一律忽略。 */
  onClose: () => void
  /** 有请求在途：禁止关闭，避免半途关掉后列表与服务器对不上。 */
  busy?: boolean
  /** 关闭时焦点归还目标；缺省归还打开前的活动元素（入口随菜单卸载时必须显式给，否则焦点丢到 body）。 */
  restoreFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}

export default function CanvasDialogShell({ open, title, onClose, busy = false, restoreFocusRef, children }: CanvasDialogShellProps) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  // 外层在 open=false 时不渲染本组件，这里仍保留 open 入参：焦点契约由 hook 按 open 判定。
  const handleKeyDown = useModalFocusTrap({
    open,
    dialogRef,
    initialFocusRef: closeButtonRef,
    restoreFocusRef,
    onEscape: () => { if (!busy) onClose() },
  })

  if (!open) return null

  return createPortal(
    <div className="admin-modal-backdrop overscroll-contain fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto p-4 safe-area-padding-top safe-area-padding-bottom" onClick={() => { if (!busy) onClose() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        tabIndex={-1}
        className="admin-dialog admin-dialog-enter my-auto flex max-h-[calc(var(--app-visual-viewport-height,100dvh)-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl"
        style={{ maxHeight: 'calc(var(--app-visual-viewport-height, 100dvh) - max(1rem, env(safe-area-inset-top)) - max(1rem, env(safe-area-inset-bottom)))' }}
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="border-subtle flex items-start justify-between gap-3 border-b px-6 pt-5 pb-3">
          <h3 id={titleId} className="text-1 text-lg font-semibold">{title}</h3>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t.common.close}
            title={t.common.close}
            className="admin-button text-muted min-h-10 min-w-10 shrink-0 rounded-lg px-2 text-xl leading-none"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
