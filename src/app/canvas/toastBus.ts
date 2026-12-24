/**
 * 轻量全局 toast 事件总线
 * 抽离自 Canvas.tsx 以减少主组件文件体积（P0-7 拆分）
 * 避免节点组件依赖 CanvasInner 的 showToast
 */
const _toastListeners = new Set<(msg: string) => void>()

export function emitToast(msg: string): void {
  _toastListeners.forEach(fn => fn(msg))
}

export function onToast(fn: (msg: string) => void): () => void {
  _toastListeners.add(fn)
  return () => { _toastListeners.delete(fn) }
}
