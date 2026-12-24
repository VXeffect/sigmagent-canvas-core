/**
 * Canvas.tsx 几何工具函数：纯函数，无副作用，可安全复用
 * 抽离自 Canvas.tsx 以减少主组件文件体积（P0-7 拆分）
 */

interface Pt { x: number; y: number }

/** 计算三点方向（counterclockwise） */
function ccw(a: Pt, b: Pt, c: Pt): boolean {
  return (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x)
}

/** 判断两条线段是否相交 */
function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d)
}

/** 将 ReactFlow 的贝塞尔 edge 路径采样为多段折线，用于精确的切割相交检测。
 *  ReactFlow default bezier: 控制点在源节点右侧和目标节点左侧水平偏移。
 *  这里用参数化贝塞尔公式取 N 个采样点，近似为折线。 */
export function edgePathPoints(src: Pt, tgt: Pt, samples = 12): Pt[] {
  const dx = tgt.x - src.x
  const dy = tgt.y - src.y
  const dist = Math.sqrt(dx * dx + dy * dy)
  const offset = Math.max(40, dist * 0.4)
  // 如果 source 在 target 右侧（反向连线），控制点方向反转
  const dir = dx >= 0 ? 1 : -1
  const c1 = { x: src.x + offset * dir, y: src.y }
  const c2 = { x: tgt.x - offset * dir, y: tgt.y }
  const pts: Pt[] = []
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const mt = 1 - t
    pts.push({
      x: mt * mt * mt * src.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * tgt.x,
      y: mt * mt * mt * src.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * tgt.y,
    })
  }
  return pts
}

/** 检查切割路径是否与 edge 路径相交（edge 用多段折线近似贝塞尔曲线） */
export function cutPathIntersectsEdge(cutPath: Pt[], edgePts: Pt[]): boolean {
  for (let i = 1; i < cutPath.length; i++) {
    for (let j = 1; j < edgePts.length; j++) {
      if (segmentsIntersect(cutPath[i - 1], cutPath[i], edgePts[j - 1], edgePts[j])) {
        return true
      }
    }
  }
  return false
}

/** 矩形区域 */
interface Rect { x: number; y: number; width: number; height: number }

/** 计算两个矩形的重叠面积 */
export function rectOverlapArea(a: Rect, b: Rect): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return xOverlap * yOverlap
}

/** 图片切片切割线 */
export interface SliceLine { id: string; direction: 'h' | 'v'; position: number }

/** 根据切割线计算切片单元格（行/列网格） */
export function computeSliceCells(lines: SliceLine[]) {
  const h = [0, ...lines.filter(l => l.direction === 'h').map(l => l.position).sort((a, b) => a - b), 1]
  const v = [0, ...lines.filter(l => l.direction === 'v').map(l => l.position).sort((a, b) => a - b), 1]
  const cells = []
  for (let row = 0; row < h.length - 1; row++) {
    for (let col = 0; col < v.length - 1; col++) {
      cells.push({ row, col, x: v[col], y: h[row], width: v[col + 1] - v[col], height: h[row + 1] - h[row] })
    }
  }
  return cells
}

export function sliceLinesToRegions(
  lines: SliceLine[],
  width: number,
  height: number,
  selectedCells?: Iterable<number>,
): Rect[] {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return []
  const cells = computeSliceCells(lines)
  const selected = selectedCells ? new Set(selectedCells) : null
  return cells
    .filter((_, index) => !selected || selected.has(index))
    .map(cell => ({
      x: Math.round(cell.x * width),
      y: Math.round(cell.y * height),
      width: Math.max(1, Math.round(cell.width * width)),
      height: Math.max(1, Math.round(cell.height * height)),
    }))
}
