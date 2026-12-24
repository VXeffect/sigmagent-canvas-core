/**
 * useModalFocusTrap.ts — 模态对话框焦点管理单一真源。
 *
 * 背景（2026-11-11 实测）：全仓 `role="dialog" aria-modal="true"` 共 20 处。
 * 逐处核对属性区后确认两类问题：
 *  1. 9 处**完全没有 Tab 圈禁**——键盘 Tab 直接跳出对话框进到背景，
 *     WCAG 2.4.3 Focus Order（Level A）失败；其中「声明了 aria-modal 却不兑现」
 *     比不声明更糟：辅助技术会把它当模态播报，用户按键却无响应。
 *  2. 7 处把同一段 Tab 圈禁逻辑**逐字复制**（5 处字节完全相同），
 *     无单一真源——改一处漏六处的典型温床。
 *
 * 本模块提供两个层次，共享同一份圈禁实现：
 * - `useModalTabTrap`：只做 Tab/Shift+Tab 圈禁（对话框已有自己的焦点进入与
 *   Escape 处理时用它；也可挂在 window 级监听上）。
 * - `useModalFocusTrap`：完整契约——打开时把焦点移入对话框、Tab 圈禁、
 *   Escape 关闭（可选）、关闭时把焦点还给触发元素、背景滚动锁定。
 *
 * 放在 app/lib 而非 app/components：`app/lib` 是画布与组件共同可依赖的底层
 * （app/lib 不得值依赖 app/canvas，见 scripts/check-module-layering.mjs），
 * 画布节点的全屏预览也要用同一份实现。
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** 可聚焦元素选择器（与既有各实现一致：排除 disabled 与 tabindex="-1"）。 */
const MODAL_FOCUSABLE_SELECTOR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

function getVisibleFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR)).filter(element => {
    let current: HTMLElement | null = element
    while (current) {
      if (current.hidden) return false
      const style = window.getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
      current = current.parentElement
    }
    return true
  })
}

/**
 * Tab 圈禁事件契约：同时兼容 React 合成事件与原生 DOM KeyboardEvent，
 * 因此同一份实现既能挂 `onKeyDown`，也能挂 `window.addEventListener`。
 */
type ModalTabTrapEvent = {
  key: string
  shiftKey: boolean
  preventDefault: () => void
}

let modalLockCount = 0
let previousBodyOverflow: string | null = null
/** 打开中的模态栈（按打开顺序）。焦点失守兜底只由栈顶接管：叠在上面的二级确认框打开时，
 *  底下那层不得抢它的 Esc。 */
const openModalStack: symbol[] = []

function lockModalScroll() {
  if (modalLockCount === 0) previousBodyOverflow = document.body.style.overflow
  modalLockCount += 1
  document.body.style.overflow = 'hidden'
}

function unlockModalScroll() {
  modalLockCount = Math.max(0, modalLockCount - 1)
  if (modalLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow || ''
    previousBodyOverflow = null
  }
}

/**
 * Tab/Shift+Tab 圈禁：焦点不会离开对话框。
 *
 * 三种边界情形都拉回容器内：
 *  - 焦点在首个可聚焦元素时按 Shift+Tab → 跳到末个
 *  - 焦点在末个可聚焦元素时按 Tab → 跳回首个
 *  - 焦点落在容器自身（tabIndex="-1" 的对话框根）或容器之外 → 拉回首/末个
 *    （第三种是既有各处「只判 first/last」的共同缺口：对话框根拿到焦点后，
 *     按 Tab 会按文档顺序走进背景元素。）
 */
export function useModalTabTrap(dialogRef: RefObject<HTMLElement | null>) {
  return useCallback((event: ModalTabTrapEvent) => {
    if (event.key !== 'Tab') return
    const root = dialogRef.current
    if (!root) return
    const focusable = getVisibleFocusableElements(root)
    if (focusable.length === 0) {
      // 容器内无可聚焦元素：把焦点钉在容器上，不放行到背景。
      event.preventDefault()
      root.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    const inside = active instanceof HTMLElement && root.contains(active)
    if (!inside || active === root) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
      return
    }
    if (event.shiftKey && active === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }, [dialogRef])
}

type ModalFocusTrapOptions = {
  /** 对话框是否处于打开态（关闭时不移焦、不锁滚动）。 */
  open: boolean
  /** 对话框根元素引用——圈禁范围由它界定。 */
  dialogRef: RefObject<HTMLElement | null>
  /** 打开时优先聚焦的元素（如关闭钮）；缺省聚焦首个可聚焦元素。 */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** 关闭时焦点归还目标；缺省归还打开前的活动元素。 */
  restoreFocusRef?: RefObject<HTMLElement | null>
  /** Escape 关闭回调。 */
  onEscape?: () => void
}

/**
 * 完整 modal 焦点契约：进入 → 圈禁 → Escape → 归还 → 焦点失守兜底。
 *
 * 归还时校验目标仍在文档内：若触发按钮随对话框一起卸载（常见于
 * 「入口在菜单里，打开时菜单关闭」），则不强行聚焦已分离的节点。
 *
 * 焦点失守兜底：对话框里的按钮在 loading 态被 disabled 时，Chromium 会把焦点丢到 body
 * （2026-12-06 回收站对话框 e2e 实测：点完“恢复”后按 Esc 关不掉）——此后 keydown 不再
 * 经过对话框元素，Esc 与 Tab 圈禁一起失效，键盘用户被困在关不掉的模态里。打开期间在
 * document 捕获阶段接管，但只限「焦点确实落在 body」这一种情形：焦点在别的浮层
 * （菜单/下拉）里时保持原行为，不和它们自己的 Esc 处理抢事件。
 */
export function useModalFocusTrap({ open, dialogRef, initialFocusRef, restoreFocusRef, onEscape }: ModalFocusTrapOptions) {
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const tabTrap = useModalTabTrap(dialogRef)
  // onEscape 多为内联箭头函数：进依赖数组会让 effect 每次渲染重跑（反复移焦/归还焦点），经 ref 取最新值。
  const onEscapeRef = useRef(onEscape)
  useEffect(() => { onEscapeRef.current = onEscape })

  useEffect(() => {
    if (!open) return
    const restoreFocusTarget = restoreFocusRef?.current
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    lockModalScroll()
    const token = Symbol('modal-focus-trap')
    openModalStack.push(token)
    const onOrphanedKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return
      if (openModalStack[openModalStack.length - 1] !== token || document.activeElement !== document.body) return
      event.preventDefault()
      if (event.key === 'Escape') { onEscapeRef.current?.(); return }
      tabTrap({ key: 'Tab', shiftKey: event.shiftKey, preventDefault: () => { /* 已 preventDefault */ } })
    }
    document.addEventListener('keydown', onOrphanedKeyDown, true)
    const frame = window.requestAnimationFrame(() => {
      const target = initialFocusRef?.current
        || (dialogRef.current && getVisibleFocusableElements(dialogRef.current)[0])
        || dialogRef.current
      target?.focus()
    })
    return () => {
      document.removeEventListener('keydown', onOrphanedKeyDown, true)
      const stackIndex = openModalStack.lastIndexOf(token)
      if (stackIndex >= 0) openModalStack.splice(stackIndex, 1)
      window.cancelAnimationFrame(frame)
      unlockModalScroll()
      const target = restoreFocusTarget || previousFocusRef.current
      if (target && document.contains(target)) target.focus()
      previousFocusRef.current = null
    }
  }, [dialogRef, initialFocusRef, open, restoreFocusRef, tabTrap])

  return useCallback((event: ModalTabTrapEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onEscape?.()
      return
    }
    tabTrap(event)
  }, [onEscape, tabTrap])
}
