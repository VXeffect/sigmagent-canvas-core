/**
 * 粘贴事件协调：Canvas.tsx 的 paste handler 与 useCanvasShortcuts 的 keydown
 * setTimeout 之间的握手标志。
 *
 * 时序：Ctrl+V keydown → setTimeout(10ms) 调度节点粘贴 → paste 事件先触发 →
 * 有图片时 markPasteHandledImage() → setTimeout 回调 consumePasteHandledImage()
 * 检测到后跳过节点粘贴。
 *
 * 之前用 window.__pasteHandledImage 全局变量传递，依赖不可追踪；本模块使其显式。
 * consume 原子地读+重置，消除「检查后单独重置」的两步窗口。
 */
let pasteHandledImage = false

export function markPasteHandledImage(): void {
  pasteHandledImage = true
}

export function consumePasteHandledImage(): boolean {
  const handled = pasteHandledImage
  pasteHandledImage = false
  return handled
}
