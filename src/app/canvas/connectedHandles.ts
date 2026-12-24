/**
 * 已连线引脚常驻标注（2026-11-27 用户令）：
 * 有边连接的引脚不再跟随鼠标渐隐——指针移开后仍保持全显。
 *
 * 实现：集中标注器订阅 React Flow 的边与视口变换，按 data-nodeid/data-handleid
 * 精确给连线端点引脚加 .canvas-handle--connected（CSS 接管常显）；
 * 断开时移除标记恢复渐隐。视口订阅覆盖 onlyRenderVisibleElements 的
 * 滚动重挂载（引脚 DOM 重建后随下一帧重打标记）。
 */
import { useLayoutEffect, useRef } from 'react'
import { useStore, type Edge } from '@xyflow/react'

export const CONNECTED_HANDLE_CLASS = 'canvas-handle--connected'

type EdgeEnd = { id: string; handle: string | null | undefined }

/** 选择器字面量转义（jsdom 无 CSS.escape，节点/引脚 id 为应用自产标识符）。 */
function esc(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

function handleSelector(end: EdgeEnd): string {
  const node = `[data-nodeid="${esc(end.id)}"]`
  return end.handle
    ? `${node}[data-handleid="${esc(end.handle)}"]`
    : `${node}.react-flow__handle:not([data-handleid]), ${node}.react-flow__handle[data-handleid=""]`
}

/** 纯函数：按边集打/撤引脚连线标记（导出供单测）。 */
export function markConnectedHandles(edges: Array<Pick<Edge, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>>): void {
  const connected = new Set<Element>()
  for (const edge of edges) {
    const ends: EdgeEnd[] = [
      { id: edge.source, handle: edge.sourceHandle },
      { id: edge.target, handle: edge.targetHandle },
    ]
    for (const end of ends) {
      if (!end.id) continue
      for (const el of document.querySelectorAll(handleSelector(end))) {
        el.classList.add(CONNECTED_HANDLE_CLASS)
        connected.add(el)
      }
    }
  }
  for (const el of document.querySelectorAll(`.${CONNECTED_HANDLE_CLASS}`)) {
    if (!connected.has(el)) el.classList.remove(CONNECTED_HANDLE_CLASS)
  }
}

/** 挂在 ReactFlow 子树内即可，无需触碰各节点的 Handle 调用点。 */
export function ConnectedHandleAnnotator(): null {
  const edges = useStore((s) => s.edges)
  // 视口变换（平移/缩放）会触发可视区裁剪重挂载，量化到 1px/0.01 倍粒度避免逐帧空转。
  const viewportKey = useStore((s) => `${Math.round(s.transform[0])}|${Math.round(s.transform[1])}|${s.transform[2].toFixed(2)}`)
  const edgesRef = useRef(edges)
  edgesRef.current = edges

  useLayoutEffect(() => {
    const run = () => markConnectedHandles(edgesRef.current)
    run()
    // 变换后 rAF 合帧：等重挂载的引脚 DOM 落位再打标记
    const raf = requestAnimationFrame(run)
    return () => cancelAnimationFrame(raf)
  }, [edges, viewportKey])

  return null
}
