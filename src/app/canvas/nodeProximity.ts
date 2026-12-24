/**
 * nodeProximity.ts — 画布节点引脚「靠近感知」控制器（零 React 重渲染）
 *
 * 设计原理（Fitts's Law 预判与空间感知反馈）：
 * - 鼠标远离节点（> PROXIMITY_RADIUS_PX）时：普通引脚隐藏（opacity: 0），保持画布视觉纯净。
 * - 鼠标快靠近节点（进入节点外围 1..PROXIMITY_RADIUS_PX 感知环）时：
 *   给节点根元素打上 `data-proximity="near"`，CSS 驱动引脚平滑渐显至半透明（opacity: 0.56）。
 * - 鼠标进入节点本体或直接悬停引脚（`:hover`）时：引脚平滑过渡至完全清晰（opacity: 1）。
 * - 鼠标离开感知圈时：移除 `data-proximity`，引脚平滑渐隐消失。
 *
 * 性能保障：
 * 全画布共享单一被动 `pointermove` + `requestAnimationFrame` 节流，直接操作 DOM dataset，
 * 不触发任何 React state 更新或组件重渲染。
 */

export const PROXIMITY_RADIUS_PX = 52

export interface RectLike {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

/**
 * 计算指针坐标 (x, y) 到矩形外框的最短欧氏距离（矩形内部返回 0）。
 */
export function distanceToRect(x: number, y: number, rect: RectLike): number {
  if (rect.width <= 0 || rect.height <= 0) return Number.POSITIVE_INFINITY
  const dx = Math.max(rect.left - x, 0, x - rect.right)
  const dy = Math.max(rect.top - y, 0, y - rect.bottom)
  return Math.hypot(dx, dy)
}

/**
 * 判定指针是否处于节点的「外围靠近感知圈」内（0 < dist <= radius）。
 * 注意：dist === 0 时指针已在节点内部，由原生 `:hover` 接管完全显影（opacity: 1）。
 */
export function isPointerNearNode(x: number, y: number, rect: RectLike, radius = PROXIMITY_RADIUS_PX): boolean {
  const dist = distanceToRect(x, y, rect)
  return dist > 0 && dist <= radius
}

/**
 * 根据指针位置批量更新一组节点 DOM 的 `data-proximity` 属性。
 */
export function applyProximityToNodes(
  nodes: Iterable<HTMLElement>,
  clientX: number,
  clientY: number,
  radius = PROXIMITY_RADIUS_PX,
): void {
  for (const node of nodes) {
    if (node.classList.contains('node-folded')) {
      if (node.dataset.proximity) delete node.dataset.proximity
      continue
    }
    const rect = node.getBoundingClientRect()
    if (isPointerNearNode(clientX, clientY, rect, radius)) {
      if (node.dataset.proximity !== 'near') node.dataset.proximity = 'near'
    } else if (node.dataset.proximity) {
      delete node.dataset.proximity
    }
  }
}

export function clearProximityOnNodes(nodes: Iterable<HTMLElement>): void {
  for (const node of nodes) {
    if (node.dataset.proximity) delete node.dataset.proximity
  }
}

let refCount = 0
let rafId = 0
let lastX = -9999
let lastY = -9999
let boundCleanup: (() => void) | null = null

function flushProximity(): void {
  rafId = 0
  if (typeof document === 'undefined') return
  const nodes = document.querySelectorAll<HTMLElement>('.react-flow__node')
  applyProximityToNodes(nodes, lastX, lastY)
}

/**
 * 引用计数挂载全画布单例靠近感知监听（仅桌面精细指针设备启用）。
 */
export function acquireNodeProximitySensor(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }
  refCount += 1
  if (refCount === 1 && !boundCleanup) {
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
      lastX = event.clientX
      lastY = event.clientY
      if (!rafId) {
        rafId = window.requestAnimationFrame(flushProximity)
      }
    }
    const onPointerLeaveWindow = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      clearProximityOnNodes(document.querySelectorAll<HTMLElement>('.react-flow__node'))
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', onPointerLeaveWindow)
    document.addEventListener('mouseleave', onPointerLeaveWindow)
    boundCleanup = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('blur', onPointerLeaveWindow)
      document.removeEventListener('mouseleave', onPointerLeaveWindow)
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      clearProximityOnNodes(document.querySelectorAll<HTMLElement>('.react-flow__node'))
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    refCount = Math.max(0, refCount - 1)
    if (refCount === 0 && boundCleanup) {
      boundCleanup()
      boundCleanup = null
    }
  }
}
