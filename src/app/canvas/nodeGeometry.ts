import type { Node } from '@xyflow/react'

export interface NodeSize {
  width: number
  height: number
}

interface NodeRect extends NodeSize {
  x: number
  y: number
}

interface CanvasRect {
  left: number
  top: number
  width: number
  height: number
}

type NodeSizeResolver = (node: Node) => NodeSize | null | undefined

export function normalizeNodeSize(size: NodeSize | null | undefined, fallback: NodeSize = { width: 320, height: 220 }): NodeSize {
  const width = Number(size?.width)
  const height = Number(size?.height)
  return {
    width: Number.isFinite(width) && width > 0 ? width : fallback.width,
    height: Number.isFinite(height) && height > 0 ? height : fallback.height,
  }
}

export function getNodeRect(node: Node, resolveSize?: NodeSizeResolver, fallback?: NodeSize): NodeRect {
  const position = (node as Node & { positionAbsolute?: { x?: number; y?: number } }).positionAbsolute || node.position
  const size = normalizeNodeSize(resolveSize?.(node) || {
    width: Number(node.measured?.width) || Number(node.width) || Number((node.style as { width?: number } | undefined)?.width),
    height: Number(node.measured?.height) || Number(node.height) || Number((node.style as { height?: number } | undefined)?.height),
  }, fallback)
  return {
    x: Number.isFinite(position?.x) ? Number(position.x) : 0,
    y: Number.isFinite(position?.y) ? Number(position.y) : 0,
    ...size,
  }
}

export function rectanglesOverlap(a: NodeRect, b: NodeRect, gap = 0): boolean {
  return a.x < b.x + b.width + gap
    && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap
    && a.y + a.height + gap > b.y
}

export function findNonOverlappingPosition(
  requested: { x: number; y: number },
  size: NodeSize,
  nodes: Node[],
  resolveSize?: NodeSizeResolver,
  options: { gap?: number; maxAttempts?: number; step?: number } = {},
): { x: number; y: number } {
  const gap = Math.max(0, options.gap ?? 24)
  const step = Math.max(1, options.step ?? 48)
  const maxAttempts = Math.max(1, options.maxAttempts ?? 100)
  const occupied = nodes.map(node => getNodeRect(node, resolveSize))
  const candidate = (index: number) => {
    if (index === 0) return requested
    const ring = Math.ceil((Math.sqrt(index) - 1) / 2)
    const side = ring * 2
    const offset = index - (2 * ring - 1) ** 2
    const edge = Math.floor(offset / Math.max(1, side))
    const along = offset % Math.max(1, side)
    const offsets = [
      { x: -ring + along, y: -ring },
      { x: ring, y: -ring + along },
      { x: ring - along, y: ring },
      { x: -ring, y: ring - along },
    ]
    const selected = offsets[Math.min(3, edge)]
    return { x: requested.x + selected.x * step, y: requested.y + selected.y * step }
  }
  for (let index = 0; index < maxAttempts; index += 1) {
    const position = candidate(index)
    const rect = { ...position, ...size }
    if (occupied.every(item => !rectanglesOverlap(rect, item, gap))) return position
  }
  return requested
}

export function getInsertPositionAtScreenPoint({
  screenX,
  screenY,
  offset = 0,
  canvasRect,
  nodeSize,
  zoom,
  screenToFlowPosition,
  bottomReserve = 0,
  padding = 8,
}: {
  screenX: number
  screenY: number
  offset?: number
  canvasRect: CanvasRect
  nodeSize: NodeSize
  zoom: number
  screenToFlowPosition: (point: { x: number; y: number }) => { x: number; y: number }
  bottomReserve?: number
  padding?: number
}): { x: number; y: number } {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const halfWidth = nodeSize.width * safeZoom / 2
  const halfHeight = nodeSize.height * safeZoom / 2
  const right = canvasRect.left + canvasRect.width
  const bottom = canvasRect.top + canvasRect.height
  const availableBottom = Math.max(canvasRect.top + padding, bottom - Math.max(0, bottomReserve) - padding)
  const usableLeft = canvasRect.left + padding
  const usableTop = canvasRect.top + padding
  const usableRight = right - padding
  const usableBottom = Math.max(usableTop, availableBottom)
  const requestedX = screenX + offset
  const requestedY = screenY + offset
  const centerX = halfWidth * 2 > usableRight - usableLeft
    ? (usableLeft + usableRight) / 2
    : Math.min(Math.max(requestedX, usableLeft + halfWidth), usableRight - halfWidth)
  const centerY = halfHeight * 2 > usableBottom - usableTop
    ? (usableTop + usableBottom) / 2
    : Math.min(Math.max(requestedY, usableTop + halfHeight), usableBottom - halfHeight)
  const flowCenter = screenToFlowPosition({ x: centerX, y: centerY })
  return { x: flowCenter.x - nodeSize.width / 2, y: flowCenter.y - nodeSize.height / 2 }
}
