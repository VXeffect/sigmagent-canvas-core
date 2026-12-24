/**
 * 触屏连线时「这一下按在哪个口上」的纯几何判定，不碰 DOM。
 *
 * 背景：移动端每个口都有一块 44px 的触摸热区。缩得很小时，相邻节点、乃至同一节点的
 * 相邻口，热区必然互相重叠。只认 DOM 最上层（后渲染的节点赢）会让用户按在 A 口看得见的
 * 小圆点上，却从被盖住的 B 口起线——2026-12-05 极简节点放大 4 倍后 E2E 抓到这一类：
 * 从「视频拆分」的 seg-0 拖到「音频合并」，起点被相邻的 PDF 素材节点接走，类型不符被拒。
 * 起点口与松手时的目标口自此共用一条规则：落在哪些热区里，就取其中口本身最近的那个。
 * 起点口若被别的口盖住，还需要把这次触摸转交给它（redirectTouchStart）。
 */

export type TouchRect = { left: number; top: number; right: number; bottom: number }

export type TouchHandleCandidate = {
  /** 口自身（用户看得见的那个点）的盒子；同时是量「最近」用的锚点。 */
  handle: TouchRect
  /** 热区（透明的放大代理）；没有代理时热区就是口自身的盒子。 */
  proxy?: TouchRect | null
}

/** 手指落在两口之间、不在任何热区里时，最远吸到多远的口上。 */
const TOUCH_HANDLE_SNAP_RADIUS = 44

const contains = (rect: TouchRect, x: number, y: number) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom

/**
 * 触摸点落在 candidates 里的哪个口上，返回下标；没有合适的返回 -1。
 * ① 先在「热区（口盒子 ∪ 代理盒子）包含触摸点」的候选里取口中心最近者——哪怕它被别的口盖住；
 * ② 一个都不包含时，在 snapRadius 内取口中心最近的；
 * ③ 距离相同取靠前的（与 DOM 顺序一致），再没有就是没按在口上。
 */
export function pickTouchHandleIndex(candidates: TouchHandleCandidate[], x: number, y: number, snapRadius = TOUCH_HANDLE_SNAP_RADIUS): number {
  const contained: Array<{ index: number; distance: number }> = []
  const near: Array<{ index: number; distance: number }> = []
  candidates.forEach((candidate, index) => {
    const distance = Math.hypot(x - (candidate.handle.left + candidate.handle.right) / 2, y - (candidate.handle.top + candidate.handle.bottom) / 2)
    const hit = contains(candidate.handle, x, y) || (candidate.proxy ? contains(candidate.proxy, x, y) : false)
    if (hit) contained.push({ index, distance })
    else if (distance <= snapRadius) near.push({ index, distance })
  })
  const pool = contained.length > 0 ? contained : near
  let best = -1
  let bestDistance = Number.POSITIVE_INFINITY
  for (const { index, distance } of pool) {
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

/**
 * 把一次触摸起步转交给另一个句柄：先拦下落在原处的这一次（React Flow 的句柄监听的是 touchstart，
 * 在目标阶段），再向 target 派发同坐标的一次 touchstart。React Flow 的连线手势靠 document 上的
 * touchmove / touchend 续接，之后真实的触摸事件照常接得上。
 * 环境构造不出 Touch / TouchEvent 时什么都不改并返回 false，调用方按原样处理。
 */
export function redirectTouchStart(source: { clientX: number; clientY: number; identifier: number; stopPropagation: () => void }, target: EventTarget): boolean {
  let press: TouchEvent
  try {
    const touch = new Touch({ identifier: source.identifier, target, clientX: source.clientX, clientY: source.clientY })
    press = new TouchEvent('touchstart', { bubbles: true, cancelable: true, composed: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] })
  } catch {
    return false
  }
  source.stopPropagation()
  return target.dispatchEvent(press)
}
