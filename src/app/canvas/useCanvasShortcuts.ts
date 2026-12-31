import { useEffect, type Dispatch, type SetStateAction, type MutableRefObject } from 'react'
import { consumePasteHandledImage } from './pasteCoordination'

interface CtxMenuState {
  x: number
  y: number
  show: boolean
  openCat?: string
  connectingFrom?: { nodeId: string; handleId: string | null; handleType: string | null } | null
  dHeld?: boolean
}

interface UseCanvasShortcutsParams {
  fitView: (options?: { padding?: number; duration?: number }) => void
  paneRef: MutableRefObject<HTMLDivElement | null>
  mouseRef: MutableRefObject<{ x: number; y: number }>
  dHeldRef: MutableRefObject<boolean>
  setCtxMenu: Dispatch<SetStateAction<CtxMenuState>>
  showToast: (msg: string) => void
  groupShortcutHint: string
  saveProject: () => void
  deleteSelected?: () => void
  groupSelected?: () => void
  copySelected?: () => void
  pasteClipboard?: () => void
  undo?: () => void
  redo?: () => void
  toggleCollapseSelected?: () => void
  enabled?: boolean
}

/** 导演台拥有独立的编辑域；鼠标/焦点位于其中时不触发外层画布快捷键。 */
/** 模态作用域选择器：aria-modal 对话框根以及显式 dialog 角色。 */
const MODAL_SCOPE_SELECTOR = '[aria-modal="true"], [role="dialog"], dialog'

/**
 * 模态门禁：任一 modal 打开、事件目标或当前焦点在 dialog 内时，画布全局快捷键一律让路。
 * useModalFocusTrap 打开期间都会渲染 aria-modal="true" 的对话框根，DOM 查询等价覆盖
 * openModalStack（包括焦点失守落在 body、键盘事件目标不在对话框内的情形）。
 */
export function isCanvasShortcutBlockedByModal(target: EventTarget | null = null) {
  const targetElement = target instanceof Element ? target : null
  if (targetElement?.closest(MODAL_SCOPE_SELECTOR)) return true
  const active = document.activeElement
  if (active instanceof Element && active.closest(MODAL_SCOPE_SELECTOR)) return true
  return Boolean(document.querySelector('[aria-modal="true"]'))
}

/** 鼠标或焦点位于导演台时，外层 React Flow / 画布快捷键一律让路。
 *  两仓单一真源：替代 app/pages/Canvas.tsx 的本地 isDirectorDeskKeyboardScope。 */
export function isDirectorDeskShortcutScope(target: EventTarget | null) {
  const element = target instanceof HTMLElement ? target : null
  return Boolean(element?.closest('[data-sig-director-desk]') || document.querySelector('[data-sig-director-desk]:hover'))
}

function isTextEditingTarget(target: EventTarget | null) {
  const element = target instanceof HTMLElement ? target : null
  return Boolean(
    element && (
      element instanceof HTMLInputElement
      || element instanceof HTMLTextAreaElement
      || element instanceof HTMLSelectElement
      || element.isContentEditable
      || element.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')
    ),
  )
}

function isEmptyCanvasTarget(target: EventTarget | null, paneRef: MutableRefObject<HTMLDivElement | null>) {
  const element = target instanceof Element ? target : null
  const pane = paneRef.current
  if (!element || !pane || !pane.contains(element)) return false
  return Boolean(
    element.closest('.react-flow__pane')
      && !element.closest('.react-flow__node, .react-flow__edge, [data-context-menu], button, input, textarea, select, [contenteditable="true"], [role="button"]'),
  )
}

export function useCanvasShortcuts(params: UseCanvasShortcutsParams) {
  const { fitView, paneRef, mouseRef, dHeldRef, setCtxMenu, showToast, groupShortcutHint, saveProject, deleteSelected, groupSelected, copySelected, pasteClipboard, undo, redo, toggleCollapseSelected, enabled = true } = params

  // Ctrl+S / Cmd+S 保存 + Ctrl+G 打组 + Ctrl+C/V 复制粘贴 + Ctrl+Z/Y 撤销重做
  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || isDirectorDeskShortcutScope(e.target) || isCanvasShortcutBlockedByModal(e.target)) return
      const t = e.target as HTMLElement
      const isInput = isTextEditingTarget(e.target)

      if (e.key === 's' || e.key === 'S') {
        if (isInput) return
        e.preventDefault(); saveProject()
      } else if (e.key === 'g' || e.key === 'G') {
        if (isInput) return
        e.preventDefault(); groupSelected?.()
      } else if (e.key === 'c' || e.key === 'C') {
        if (isInput) return
        e.preventDefault(); copySelected?.()
      } else if (e.key === 'v' || e.key === 'V') {
        if (isInput) return
        // 长按 Ctrl+V 的 auto-repeat 每次都调度节点粘贴并触发原生 paste：
        // 节点剪贴板被复制出几十份副本，图片剪贴板被并发上传几十份。repeat 一律吞掉，
        // preventDefault 连原生 paste 事件一起拦。
        if (e.repeat) { e.preventDefault(); return }
        // 不 preventDefault，让 paste 事件自然触发
        // paste handler 会判断：有图片文件 → 处理图片上传；无图片 → 节点粘贴由 setTimeout 触发
        // 用 setTimeout 延迟执行节点粘贴，paste 事件会先触发并设置标志
        setTimeout(() => {
          if (!consumePasteHandledImage()) {
            pasteClipboard?.()
          }
        }, 10)
      } else if (e.key === 'z' || e.key === 'Z') {
        // 节点参数输入框属于画布编辑事务；Agent 对话框等普通输入框保留浏览器原生文本撤销。
        if (isInput && !t.closest('.react-flow__node')) return
        e.preventDefault()
        if (e.shiftKey) { redo?.() } else { undo?.() }
      } else if (e.key === 'y' || e.key === 'Y') {
        if (isInput && !t.closest('.react-flow__node')) return
        e.preventDefault(); redo?.()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [enabled, saveProject, groupSelected, copySelected, pasteClipboard, undo, redo])

  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      const isInput = isTextEditingTarget(e.target)
      if (isDirectorDeskShortcutScope(e.target) || isCanvasShortcutBlockedByModal(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return

      // 导演视口优先接管 W/E/R；本监听器在 capture 阶段运行，必须在此处避让，
      // 否则 E 会先触发画布节点收缩，无法送达 3D 变换控制器。
      const overDirectorViewport = document.elementFromPoint(mouseRef.current.x, mouseRef.current.y)
        ?.closest('[data-sig-director-viewport]')

      // E 键：切换选中节点的展开/收缩（资产视图 ↔ 编辑参数）
      if (e.key === 'e' || e.key === 'E') {
        if (isInput || overDirectorViewport) return
        e.preventDefault()
        toggleCollapseSelected?.()
        return
      }
      if (e.key === 'g' || e.key === 'G') {
        if (isInput) return
        e.preventDefault(); showToast(groupShortcutHint)
      }
      if (e.key === 'q' || e.key === 'Q') {
        if (isInput) return
        e.preventDefault()
        const rect = paneRef.current?.getBoundingClientRect()
        const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
        const cy = rect ? rect.top + rect.height / 3 : 150
        setCtxMenu({ x: cx, y: cy, show: true })
      }
      // D 只在英文键盘状态下、鼠标位于空白画布时打开节点菜单。
      // 输入框/文本节点/按钮内按 D 必须完全交给原生文本输入，不能抢走按键。
      if ((e.key === 'd' || e.key === 'D') && !isInput && isEmptyCanvasTarget(e.target, paneRef)) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) {
          dHeldRef.current = true
          const pos = mouseRef.current
          setCtxMenu({ x: pos.x, y: pos.y, show: true, dHeld: true })
        }
        return false
      }
    }
    const upHandler = (e: KeyboardEvent) => {
      if (e.key === 'd' || e.key === 'D') {
        if (dHeldRef.current) {
          dHeldRef.current = false
          setTimeout(() => {
            if (!dHeldRef.current) setCtxMenu(p => p.dHeld ? ({ ...p, show: false }) : p)
          }, 100)
        }
      }
    }
    window.addEventListener('keydown', handler, true)
    window.addEventListener('keyup', upHandler)
    return () => {
      window.removeEventListener('keydown', handler, true)
      window.removeEventListener('keyup', upHandler)
    }
  }, [enabled, fitView, showToast, groupShortcutHint, dHeldRef, mouseRef, paneRef, setCtxMenu, toggleCollapseSelected])

  // Delete/Backspace 删除选中节点（输入框中不触发）
  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      if (isDirectorDeskShortcutScope(e.target) || isCanvasShortcutBlockedByModal(e.target)) return
      // 与上方 mod 处理器同用 isTextEditingTarget：手写 input/textarea 守卫会漏掉
      // <select>（焦点在下拉框按 Backspace 曾静默删掉画布节点）
      if (isTextEditingTarget(e.target)) return
      deleteSelected?.()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [deleteSelected, enabled])
}
