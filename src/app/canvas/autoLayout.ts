/**
 * 画布自动布局算法 — 抽离自 Canvas.tsx
 * 纯函数：输入节点/边，返回新位置映射
 */
import type { Node, Edge } from '@xyflow/react'

export type LayoutStrategy = 'linear' | 'dagre' | 'circular' | 'force'

// force 布局参数（可被 localStorage 覆盖）
interface ForceParams {
  repulsion: number
  attraction: number
  damping: number
}

const DEFAULT_FORCE_PARAMS: ForceParams = { repulsion: 50000, attraction: 0.01, damping: 0.85 }

/** 逐字段校验 localStorage 保存的力导向参数，损坏值回退默认值而不污染节点坐标。 */
export function parseForceParams(raw: string | null): ForceParams {
  if (!raw) return { ...DEFAULT_FORCE_PARAMS }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    console.warn('[autoLayout] force-layout-params JSON 解析失败，回退默认参数', err)
    return { ...DEFAULT_FORCE_PARAMS }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.warn('[autoLayout] force-layout-params 不是对象，回退默认参数')
    return { ...DEFAULT_FORCE_PARAMS }
  }
  const saved = parsed as Record<string, unknown>
  const finiteOrDefault = (key: keyof ForceParams): number => {
    const value = saved[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_FORCE_PARAMS[key]
  }
  return {
    repulsion: finiteOrDefault('repulsion'),
    attraction: finiteOrDefault('attraction'),
    damping: finiteOrDefault('damping'),
  }
}

function loadForceParams(): ForceParams {
  try {
    return parseForceParams(localStorage.getItem('force-layout-params'))
  } catch (err) {
    console.warn('[autoLayout] 读取 force-layout-params 失败，回退默认参数', err)
    return { ...DEFAULT_FORCE_PARAMS }
  }
}

/**
 * 计算自动布局后的节点新位置
 * @returns { [nodeId]: { x, y } }
 */
export function computeAutoLayout(
  allNodes: Node[],
  allEdges: Edge[],
  strategy: LayoutStrategy,
): Record<string, { x: number; y: number }> {
  const newPositions: Record<string, { x: number; y: number }> = {}
  if (allNodes.length === 0) return newPositions

  if (strategy === 'linear') {
    // 紧凑装箱：同一行/列不再被最大的节点撑开，小节点优先填充邻近空闲区域。
    const packed = computeCompactPackLayout(allNodes.map(node => ({
      id: node.id,
      width: Number(node.measured?.width) || Number(node.width) || 260,
      height: Number(node.measured?.height) || Number(node.height) || 180,
    })))
    for (const [id, position] of Object.entries(packed)) {
      newPositions[id] = { x: Math.round(80 + position.x), y: Math.round(100 + position.y) }
    }
  } else if (strategy === 'circular') {
    // 环形布局
    const centerX = 600, centerY = 400, radius = 300
    const angleStep = (2 * Math.PI) / allNodes.length
    allNodes.forEach((n, i) => {
      const angle = i * angleStep
      newPositions[n.id] = {
        x: centerX + radius * Math.cos(angle),
        y: centerY + radius * Math.sin(angle),
      }
    })
  } else if (strategy === 'dagre') {
    // 层次布局（简化版：按入度分层，每层从左到右排列）
    const inDegree = new Map<string, number>()
    allNodes.forEach(n => inDegree.set(n.id, 0))
    allEdges.forEach(e => inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1))
    const layers: Node[][] = []
    const placed = new Set<string>()
    // 简化分层：按入度分层
    while (placed.size < allNodes.length) {
      const layer = allNodes.filter(n => !placed.has(n.id) && (inDegree.get(n.id) || 0) === 0)
      if (layer.length === 0) break
      layers.push(layer)
      layer.forEach(n => {
        placed.add(n.id)
        allEdges.filter(e => e.source === n.id).forEach(e => {
          inDegree.set(e.target, (inDegree.get(e.target) || 0) - 1)
        })
      })
    }
    // 环或悬空边使部分节点入度永不为 0；追加兜底层给所有未分层节点分配唯一坐标，
    // 避免返回部分位置映射导致残留节点重叠。
    const unlayered = allNodes.filter(n => !placed.has(n.id))
    if (unlayered.length > 0) layers.push(unlayered)
    layers.forEach((layer, layerIdx) => {
      layer.forEach((n, nodeIdx) => {
        newPositions[n.id] = { x: 80 + nodeIdx * 340, y: 100 + layerIdx * 280 }
      })
    })
  } else if (strategy === 'force') {
    // 力导向布局（简化的力学模拟：排斥力 + 连线吸引力）
    const centerX = 600, centerY = 400
    const nodeMap = new Map(allNodes.map(n => [n.id, { x: centerX + (Math.random() - 0.5) * 400, y: centerY + (Math.random() - 0.5) * 400, vx: 0, vy: 0 }]))
    const iterations = 50
    const forceParams = loadForceParams()
    const repulsion = forceParams.repulsion
    const attraction = forceParams.attraction
    const damping = forceParams.damping
    let converged = false
    for (let iter = 0; iter < iterations && !converged; iter++) {
      // 排斥力（节点间互相排斥）
      for (let i = 0; i < allNodes.length; i++) {
        const a = nodeMap.get(allNodes[i].id)!
        for (let j = i + 1; j < allNodes.length; j++) {
          const b = nodeMap.get(allNodes[j].id)!
          const dx = a.x - b.x, dy = a.y - b.y
          const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
          const force = repulsion / (dist * dist)
          const fx = (dx / dist) * force, fy = (dy / dist) * force
          a.vx += fx; a.vy += fy
          b.vx -= fx; b.vy -= fy
        }
      }
      // 连线吸引力
      for (const e of allEdges) {
        const a = nodeMap.get(e.source), b = nodeMap.get(e.target)
        if (!a || !b) continue
        const dx = b.x - a.x, dy = b.y - a.y
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
        const force = dist * attraction
        const fx = (dx / dist) * force, fy = (dy / dist) * force
        a.vx += fx; a.vy += fy
        b.vx -= fx; b.vy -= fy
      }
      // 更新位置
      let maxVelocity = 0
      for (const n of allNodes) {
        const p = nodeMap.get(n.id)!
        p.vx *= damping; p.vy *= damping
        p.x += p.vx; p.y += p.vy
        // 限制范围
        p.x = Math.max(50, Math.min(2000, p.x))
        p.y = Math.max(50, Math.min(1500, p.y))
        // 追踪最大速度用于收敛检测
        const speed = Math.abs(p.vx) + Math.abs(p.vy)
        if (speed > maxVelocity) maxVelocity = speed
      }
      // 收敛检测 — 最大速度小于阈值时提前终止
      if (maxVelocity < 0.5 && iter > 10) converged = true
    }
    allNodes.forEach(n => {
      const p = nodeMap.get(n.id)!
      newPositions[n.id] = { x: p.x, y: p.y }
    })
  }

  return newPositions
}

/**
 * 紧凑矩形装箱：把异构节点放进递归分割的空闲区域，避免规则网格因某个大节点把整行/列撑出大片空白。
 * 输出坐标保留固定间距，且所有位置仍贴合可读的水平/垂直边界。
 *
 * 2026-08-04 修复：之前候选点只取已放置节点的右缘/下缘，当所有节点尺寸相同时会形成单列竖排。
 * 现在新增"按选中节点原始顺序"的排序方案，并对相同尺寸节点优先选正方形网格而非单行/列。
 */
export function computeCompactPackLayout(
  items: Array<{ id: string; width: number; height: number }>,
  gap = 40,
): Record<string, { x: number; y: number }> {
  if (items.length === 0) return {}
  // ── 快速路径：所有节点尺寸相同（最常见场景：多选同类节点自动排列）──
  // 直接按最接近正方形的行列网格排列，避免装箱算法把相同尺寸排成单列。
  // 高度容差放宽到 8px：AssetInput 节点异步加载媒体时实测尺寸可能在 ±8px 内跳动，
  // 仍按同尺寸走快速路径，避免误判为异尺寸而触发更长的单列回退。
  const allSameSize = items.every(item =>
    Math.abs(item.width - items[0].width) < 2 && Math.abs(item.height - items[0].height) < 8
  )
  if (allSameSize && items.length >= 2) {
    const n = items.length
    // 选最接近正方形的列数：cols = round(sqrt(n))，行数 = ceil(n/cols)
    const cols = Math.max(1, Math.round(Math.sqrt(n)))
        const cellW = items[0].width + gap
    const cellH = items[0].height + gap
    const positions: Record<string, { x: number; y: number }> = {}
    items.forEach((item, index) => {
      const col = index % cols
      const row = Math.floor(index / cols)
      positions[item.id] = { x: col * cellW, y: row * cellH }
    })
    return positions
  }

  type Rect = { x: number; y: number; width: number; height: number }
  type PackedItem = { id: string; width: number; height: number; boxWidth: number; boxHeight: number }
  const baseItems: PackedItem[] = items
    .map(item => ({ ...item, boxWidth: Math.ceil(item.width + gap), boxHeight: Math.ceil(item.height + gap) }))
  const totalArea = baseItems.reduce((sum, item) => sum + item.boxWidth * item.boxHeight, 0)
  const actualArea = baseItems.reduce((sum, item) => sum + item.width * item.height, 0)
  const maxWidth = Math.max(...baseItems.map(item => item.boxWidth))
  const sumWidth = baseItems.reduce((sum, item) => sum + item.boxWidth, 0)
  const targetWidth = Math.max(maxWidth, Math.sqrt(totalArea))
  const candidateWidths = new Set<number>()
  // 以更密集的候选宽度搜索接近最小外包框的方案；不能只试少量规则列数。
  for (let scale = 0.56; scale <= 2.45; scale += 0.05) candidateWidths.add(Math.ceil(Math.max(maxWidth, targetWidth * scale)))
  for (let columns = 1; columns <= Math.min(baseItems.length, 10); columns++) candidateWidths.add(Math.ceil(Math.max(maxWidth, sumWidth / columns)))
  const stableTie = (a: PackedItem, b: PackedItem) => a.id.localeCompare(b.id)
  const orders: PackedItem[][] = [
    // 新增：保持原始顺序（按 items 输入顺序）—— 让用户多选时的排列结果与视觉直觉一致。
    [...baseItems],
    [...baseItems].sort((a, b) => b.boxWidth * b.boxHeight - a.boxWidth * a.boxHeight || b.boxHeight - a.boxHeight || b.boxWidth - a.boxWidth || stableTie(a, b)),
    [...baseItems].sort((a, b) => b.boxHeight - a.boxHeight || b.boxWidth - a.boxWidth || b.boxHeight * b.boxWidth - a.boxHeight * a.boxWidth || stableTie(a, b)),
    [...baseItems].sort((a, b) => b.boxWidth - a.boxWidth || b.boxHeight - a.boxHeight || b.boxWidth * b.boxHeight - a.boxWidth * a.boxHeight || stableTie(a, b)),
    [...baseItems].sort((a, b) => Math.max(b.boxWidth, b.boxHeight) - Math.max(a.boxWidth, a.boxHeight) || b.boxWidth * b.boxHeight - a.boxWidth * a.boxHeight || stableTie(a, b)),
  ]

  const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  const compareRank = (a: number[], b: number[]) => {
    for (let index = 0; index < a.length; index++) {
      if (a[index] !== b[index]) return a[index] - b[index]
    }
    return 0
  }

  const tryPack = (containerWidth: number, order: PackedItem[]) => {
    const placed: Array<{ item: PackedItem; x: number; y: number }> = []
    let boundsWidth = 0
    let boundsHeight = 0
    for (const item of order) {
      // 候选点来自所有已放节点的右缘/下缘交叉点。它能把后来的小节点回填到内部空洞，
      // 而不是受碎片化 free-rect 限制只能追加到底部。
      const xEdges = [0, ...placed.map(entry => entry.x + entry.item.boxWidth)]
      const yEdges = [0, ...placed.map(entry => entry.y + entry.item.boxHeight)]
      let best: { x: number; y: number; rank: number[] } | null = null
      for (const x of xEdges) {
        for (const y of yEdges) {
          const box: Rect = { x, y, width: item.boxWidth, height: item.boxHeight }
          if (box.x + box.width > containerWidth || placed.some(entry => overlaps(box, { x: entry.x, y: entry.y, width: entry.item.boxWidth, height: entry.item.boxHeight }))) continue
          const nextWidth = Math.max(boundsWidth, box.x + box.width)
          const nextHeight = Math.max(boundsHeight, box.y + box.height)
          // 字典序：先回填不扩大现有外包框的洞，再尽量不增加底边，最后才比较位置。
          const rank = [
            nextWidth * nextHeight - boundsWidth * boundsHeight,
            nextHeight - boundsHeight,
            nextWidth - boundsWidth,
            y,
            x,
          ]
          if (!best || compareRank(rank, best.rank) < 0) best = { x, y, rank }
        }
      }
      if (!best) return null
      placed.push({ item, x: best.x, y: best.y })
      boundsWidth = Math.max(boundsWidth, best.x + item.boxWidth)
      boundsHeight = Math.max(boundsHeight, best.y + item.boxHeight)
    }
    const usedWidth = Math.max(...placed.map(entry => entry.x + entry.item.width))
    const usedHeight = Math.max(...placed.map(entry => entry.y + entry.item.height))
    return { placed, usedWidth, usedHeight }
  }

  let best: ReturnType<typeof tryPack> = null
  let bestScore = Infinity
  for (const width of candidateWidths) {
    for (const order of orders) {
      const result = tryPack(width, order)
      if (!result) continue
      const area = result.usedWidth * result.usedHeight
      const unusedArea = Math.max(0, area - actualArea)
      const ratio = Math.max(result.usedWidth, result.usedHeight) / Math.max(1, Math.min(result.usedWidth, result.usedHeight))
      // 优先最小外包面积和最小空白面积，同时温和惩罚过度细长的布局。
      const score = area + unusedArea * 0.7 + area * 0.16 * (ratio - 1) * (ratio - 1)
      if (score < bestScore) { best = result; bestScore = score }
    }
  }
  // 理论上候选宽度均可装下；兜底保留横排，以避免返回重叠位置。
  if (!best) {
    let x = 0
    const positions: Record<string, { x: number; y: number }> = {}
    for (const item of orders[0]) { positions[item.id] = { x, y: 0 }; x += item.boxWidth }
    return positions
  }
  return Object.fromEntries(best.placed.map(entry => [entry.item.id, { x: entry.x, y: entry.y }]))
}

export interface SelectionLayoutItem {
  id: string
  /** 当前左上角坐标（与调用方坐标系一致；同组节点用组内相对坐标即可）。 */
  x: number
  y: number
  width: number
  height: number
}

export interface SelectionLayoutEdge {
  source: string
  target: string
}

export interface SelectionLayoutOptions {
  /** 节点外框之间的目标间距，默认 32。 */
  gap?: number
}

interface SelectionCenter { x: number; y: number }

function selectionCenterOf(item: SelectionLayoutItem): SelectionCenter {
  return { x: item.x + item.width / 2, y: item.y + item.height / 2 }
}

/** 轴对齐矩形在单位方向 u 上的支撑半径（用于按方向精确计算不重叠中心距）。 */
function supportRadius(item: SelectionLayoutItem, ux: number, uy: number): number {
  return Math.abs(ux) * item.width / 2 + Math.abs(uy) * item.height / 2
}

/** 两个矩形沿给定方向刚好不重叠（含 gap）时所需中心距。 */
function contactDistance(
  a: SelectionLayoutItem,
  b: SelectionLayoutItem,
  ux: number,
  uy: number,
  gap: number,
): number {
  return supportRadius(a, ux, uy) + supportRadius(b, ux, uy) + gap
}

/** 迭代消除选中节点之间的矩形重叠（pinnedId 节点保持不动，始终作为核心锚点）。 */
function resolveSelectionOverlaps(
  centers: Map<string, SelectionCenter>,
  ids: string[],
  items: Map<string, SelectionLayoutItem>,
  pinnedId: string | null,
  gap: number,
): void {
  const margin = gap + 2
  for (let iter = 0; iter < 80; iter += 1) {
    let moved = false
    for (let i = 0; i < ids.length; i += 1) {
      const a = ids[i]
      const ia = items.get(a)!
      const ca = centers.get(a)!
      for (let j = i + 1; j < ids.length; j += 1) {
        const b = ids[j]
        const ib = items.get(b)!
        const cb = centers.get(b)!
        let dx = cb.x - ca.x
        let dy = cb.y - ca.y
        const overlapX = (ia.width + ib.width) / 2 + margin - Math.abs(dx)
        const overlapY = (ia.height + ib.height) / 2 + margin - Math.abs(dy)
        if (overlapX <= 0 || overlapY <= 0) continue
        moved = true
        if (overlapX <= overlapY) {
          const sign = dx === 0 ? (a < b ? 1 : -1) : Math.sign(dx)
          const shift = overlapX * sign
          if (a === pinnedId) {
            cb.x += shift
          } else if (b === pinnedId) {
            ca.x -= shift
          } else {
            ca.x -= shift / 2
            cb.x += shift / 2
          }
        } else {
          const sign = dy === 0 ? (a < b ? 1 : -1) : Math.sign(dy)
          const shift = overlapY * sign
          if (a === pinnedId) {
            cb.y += shift
          } else if (b === pinnedId) {
            ca.y -= shift
          } else {
            ca.y -= shift / 2
            cb.y += shift / 2
          }
        }
        dx = cb.x - ca.x
        dy = cb.y - ca.y
      }
    }
    if (!moved) break
  }
}

/** 在候选核心中选中心节点：诱导度数最高 → 出度最高 → 最靠近原选区重心 → 输入顺序。 */
function chooseSelectionHub(
  ids: string[],
  adjacency: Map<string, Set<string>>,
  outDegree: Map<string, number>,
  origCenters: Map<string, SelectionCenter>,
): string {
  const centroid = ids.reduce((acc, id) => {
    const c = origCenters.get(id)!
    return { x: acc.x + c.x, y: acc.y + c.y }
  }, { x: 0, y: 0 })
  centroid.x /= ids.length
  centroid.y /= ids.length
  const order = new Map(ids.map((id, index) => [id, index]))
  let best = ids[0]
  let bestKey: number[] | null = null
  for (const id of ids) {
    const c = origCenters.get(id)!
    const key = [
      -(adjacency.get(id)?.size || 0),
      -(outDegree.get(id) || 0),
      Math.hypot(c.x - centroid.x, c.y - centroid.y),
      order.get(id) || 0,
    ]
    if (!bestKey) { best = id; bestKey = key; continue }
    for (let k = 0; k < key.length; k += 1) {
      if (key[k] !== bestKey[k]) {
        if (key[k] < bestKey[k]) { best = id; bestKey = key }
        break
      }
    }
  }
  return best
}

function isPathComponent(ids: string[], edgeList: Array<[string, string]>, adjacency: Map<string, Set<string>>): boolean {
  if (ids.length <= 1) return true
  if (edgeList.length !== ids.length - 1) return false
  let endpoints = 0
  for (const id of ids) {
    const degree = adjacency.get(id)?.size || 0
    if (degree > 2) return false
    if (degree === 1) endpoints += 1
  }
  return endpoints === 2
}

function isStarComponent(hubId: string, ids: string[], adjacency: Map<string, Set<string>>): boolean {
  if (ids.length < 3) return false
  const hubDegree = adjacency.get(hubId)?.size || 0
  if (hubDegree !== ids.length - 1) return false
  for (const id of ids) {
    if (id === hubId) continue
    const neighbors = adjacency.get(id)!
    if (neighbors.size !== 1 || !neighbors.has(hubId)) return false
  }
  return true
}

function layoutStarComponent(
  ids: string[],
  hubId: string,
  adjacency: Map<string, Set<string>>,
  items: Map<string, SelectionLayoutItem>,
  origCenters: Map<string, SelectionCenter>,
  gap: number,
): Map<string, SelectionCenter> {
  const hubCenter = origCenters.get(hubId)!
  const hubItem = items.get(hubId)!
  const centers = new Map<string, SelectionCenter>()
  centers.set(hubId, { ...hubCenter })
  const children = ids.filter(id => id !== hubId)
  const sorted = children
    .map((id, index) => {
      const c = origCenters.get(id)!
      const angle = adjacency.get(id)!.has(hubId)
        ? Math.atan2(c.y - hubCenter.y, c.x - hubCenter.x)
        : 0
      return { id, angle, index }
    })
    .sort((a, b) => a.angle - b.angle || a.index - b.index)
  const n = sorted.length
  const startAngle = n > 0 ? sorted[0].angle : 0
  sorted.forEach((entry, index) => {
    const angle = n === 1 ? entry.angle : startAngle + (Math.PI * 2 * index) / n
    const ux = Math.cos(angle)
    const uy = Math.sin(angle)
    const item = items.get(entry.id)!
    const dist = contactDistance(hubItem, item, ux, uy, gap)
    centers.set(entry.id, { x: hubCenter.x + ux * dist, y: hubCenter.y + uy * dist })
  })
  resolveSelectionOverlaps(centers, ids, items, hubId, gap)
  return centers
}

function layoutPathComponent(
  ids: string[],
  edgeList: Array<[string, string]>,
  adjacency: Map<string, Set<string>>,
  hubId: string,
  items: Map<string, SelectionLayoutItem>,
  origCenters: Map<string, SelectionCenter>,
  gap: number,
): Map<string, SelectionCenter> {
  const adjacencyList = new Map<string, string[]>()
  for (const id of ids) adjacencyList.set(id, [...(adjacency.get(id) || [])])
  if (ids.length === 1) return new Map([[ids[0], { ...origCenters.get(ids[0])! }]])
  // 从端点沿路径走一圈得到线性顺序
  const start = ids.find(id => adjacencyList.get(id)!.length <= 1) || ids[0]
  const order: string[] = []
  let prev: string | null = null
  let cursor: string | null = start
  while (cursor) {
    order.push(cursor)
    const next: string | null = adjacencyList.get(cursor)!.find(id => id !== prev) || null
    prev = cursor
    cursor = next
  }
  if (order.length < ids.length) {
    for (const id of ids) if (!order.includes(id)) order.push(id)
  }
  const firstCenter = origCenters.get(order[0])!
  const lastCenter = origCenters.get(order[order.length - 1])!
  let dirX = lastCenter.x - firstCenter.x
  let dirY = lastCenter.y - firstCenter.y
  const len = Math.hypot(dirX, dirY)
  if (len < 1e-3) { dirX = 1; dirY = 0 } else { dirX /= len; dirY /= len }
  const hubIndex = order.indexOf(hubId)
  const hubCenter = origCenters.get(hubId)!
  const centers = new Map<string, SelectionCenter>()
  centers.set(hubId, { ...hubCenter })
  // 从 hub 向两端铺设，保持物理间距（按方向支撑半径 + gap）
  let acc = 0
  for (let i = hubIndex + 1; i < order.length; i += 1) {
    const prevItem = items.get(order[i - 1])!
    const item = items.get(order[i])!
    acc += contactDistance(prevItem, item, dirX, dirY, gap)
    centers.set(order[i], { x: hubCenter.x + dirX * acc, y: hubCenter.y + dirY * acc })
  }
  acc = 0
  for (let i = hubIndex - 1; i >= 0; i -= 1) {
    const prevItem = items.get(order[i + 1])!
    const item = items.get(order[i])!
    acc += contactDistance(prevItem, item, dirX, dirY, gap)
    centers.set(order[i], { x: hubCenter.x - dirX * acc, y: hubCenter.y - dirY * acc })
  }
  // 链上的 contactDistance 已按方向投影保证不重叠；不能再做轴对齐补间否则会破坏共线性。
  return centers
}

function layoutRadialTreeComponent(
  ids: string[],
  hubId: string,
  adjacency: Map<string, Set<string>>,
  items: Map<string, SelectionLayoutItem>,
  origCenters: Map<string, SelectionCenter>,
  gap: number,
): Map<string, SelectionCenter> {
  const root = hubId
  const rootCenter = origCenters.get(root)!
  // BFS 建树，记录父子关系与深度
  const children = new Map<string, string[]>()
  const parent = new Map<string, string | null>()
  const depth = new Map<string, number>()
  const queue: string[] = [root]
  parent.set(root, null)
  depth.set(root, 0)
  for (const id of ids) children.set(id, [])
  while (queue.length > 0) {
    const id = queue.shift()!
    for (const neighbor of adjacency.get(id) || []) {
      if (parent.has(neighbor)) continue
      parent.set(neighbor, id)
      depth.set(neighbor, (depth.get(id) || 0) + 1)
      children.get(id)!.push(neighbor)
      queue.push(neighbor)
    }
  }
  for (const id of ids) {
    if (!parent.has(id)) { parent.set(id, root); depth.set(id, 1); children.get(root)!.push(id) }
  }
  // 子树叶子数（无子节点 = 1），用于按比例分配角度扇区
  const leafCount = new Map<string, number>()
  const calcLeaves = (id: string): number => {
    const kids = children.get(id) || []
    const value = kids.length === 0 ? 1 : kids.reduce((sum, kid) => sum + calcLeaves(kid), 0)
    leafCount.set(id, value)
    return value
  }
  calcLeaves(root)
  const sortedKids = (id: string) => {
    const parentOrig = origCenters.get(id)!
    return [...(children.get(id) || [])].sort((a, b) => {
      const ca = origCenters.get(a)!
      const cb = origCenters.get(b)!
      return Math.atan2(ca.y - parentOrig.y, ca.x - parentOrig.x)
        - Math.atan2(cb.y - parentOrig.y, cb.x - parentOrig.x)
    })
  }
  const angles = new Map<string, number>()
  const rootKids = sortedKids(root)
  const firstAngle = rootKids.length > 0
    ? Math.atan2(origCenters.get(rootKids[0])!.y - rootCenter.y, origCenters.get(rootKids[0])!.x - rootCenter.x)
    : 0
  const assignSectors = (kids: string[], start: number, span: number) => {
    const total = kids.reduce((sum, kid) => sum + (leafCount.get(kid) || 1), 0) || 1
    let cursor = start
    for (const kid of kids) {
      const kidSpan = span * ((leafCount.get(kid) || 1) / total)
      angles.set(kid, cursor + kidSpan / 2)
      assignSectors(sortedKids(kid), cursor, kidSpan)
      cursor += kidSpan
    }
  }
  assignSectors(rootKids, firstAngle, Math.PI * 2)
  // 每层环半径：按该层最大半尺寸递推，保证层间不挤在一起
  let maxDepth = 0
  for (const d of depth.values()) maxDepth = Math.max(maxDepth, d)
  const maxRadiusAtDepth = new Map<number, number>()
  for (const id of ids) {
    const d = depth.get(id) || 0
    const item = items.get(id)!
    const r = Math.max(item.width, item.height) / 2
    maxRadiusAtDepth.set(d, Math.max(maxRadiusAtDepth.get(d) || 0, r))
  }
  const ringRadius: number[] = [0]
  for (let d = 1; d <= maxDepth; d += 1) {
    const prev = maxRadiusAtDepth.get(d - 1) || maxRadiusAtDepth.get(d) || 0
    const curr = maxRadiusAtDepth.get(d) || prev
    ringRadius[d] = ringRadius[d - 1] + prev + curr + gap
  }
  const centers = new Map<string, SelectionCenter>()
  centers.set(root, { ...rootCenter })
  for (const id of ids) {
    if (id === root) continue
    const angle = angles.get(id) || 0
    const radius = ringRadius[depth.get(id) || 0]
    centers.set(id, {
      x: rootCenter.x + Math.cos(angle) * radius,
      y: rootCenter.y + Math.sin(angle) * radius,
    })
  }
  resolveSelectionOverlaps(centers, ids, items, root, gap)
  return centers
}

function layoutForceComponent(
  ids: string[],
  edgeList: Array<[string, string]>,
  hubId: string,
  items: Map<string, SelectionLayoutItem>,
  origCenters: Map<string, SelectionCenter>,
  gap: number,
): Map<string, SelectionCenter> {
  const hubCenter = origCenters.get(hubId)!
  const centers = new Map<string, SelectionCenter>()
  for (const id of ids) {
    const orig = origCenters.get(id)!
    centers.set(id, id === hubId
      ? { ...hubCenter }
      : { x: hubCenter.x + (orig.x - hubCenter.x), y: hubCenter.y + (orig.y - hubCenter.y) })
  }
  const forces = new Map<string, SelectionCenter>()
  for (const id of ids) forces.set(id, { x: 0, y: 0 })
  const iterations = 140
  for (let iter = 0; iter < iterations; iter += 1) {
    for (const f of forces.values()) { f.x = 0; f.y = 0 }
    // 所有节点对：过近时强排斥；非邻居保留温和排斥，防止不连通节点贴成一团
    for (let i = 0; i < ids.length; i += 1) {
      const a = ids[i]
      const ia = items.get(a)!
      const ca = centers.get(a)!
      for (let j = i + 1; j < ids.length; j += 1) {
        const b = ids[j]
        const ib = items.get(b)!
        const cb = centers.get(b)!
        let dx = cb.x - ca.x
        let dy = cb.y - ca.y
        let dist = Math.hypot(dx, dy)
        if (dist < 1e-3) {
          dx = (i % 2 === 0 ? 1 : -1) * (j + 1)
          dy = (j % 2 === 0 ? 1 : -1) * (i + 1)
          dist = Math.hypot(dx, dy)
        }
        const ux = dx / dist
        const uy = dy / dist
        const desired = contactDistance(ia, ib, ux, uy, gap) * 1.08
        if (dist < desired) {
          const push = (desired - dist) * 0.22
          forces.get(a)!.x -= ux * push
          forces.get(a)!.y -= uy * push
          forces.get(b)!.x += ux * push
          forces.get(b)!.y += uy * push
        } else if (dist < desired * 1.9) {
          const push = (desired * 1.9 - dist) * 0.012
          forces.get(a)!.x -= ux * push
          forces.get(a)!.y -= uy * push
          forces.get(b)!.x += ux * push
          forces.get(b)!.y += uy * push
        }
      }
    }
    // 连线弹簧：把相邻节点拉向“刚好不重叠”的目标距离（保持紧凑，非越远越好）
    for (const [a, b] of edgeList) {
      const ia = items.get(a)
      const ib = items.get(b)
      if (!ia || !ib) continue
      const ca = centers.get(a)!
      const cb = centers.get(b)!
      let dx = cb.x - ca.x
      let dy = cb.y - ca.y
      let dist = Math.hypot(dx, dy)
      if (dist < 1e-3) { dx = 1; dy = 0; dist = 1 }
      const ux = dx / dist
      const uy = dy / dist
      const desired = contactDistance(ia, ib, ux, uy, gap)
      const pull = (dist - desired) * 0.09
      forces.get(a)!.x += ux * pull
      forces.get(a)!.y += uy * pull
      forces.get(b)!.x -= ux * pull
      forces.get(b)!.y -= uy * pull
    }
    for (const id of ids) {
      if (id === hubId) continue
      const f = forces.get(id)!
      const c = centers.get(id)!
      const speed = Math.hypot(f.x, f.y)
      const maxStep = 40
      const scale = speed > maxStep ? maxStep / speed : 1
      c.x += f.x * scale
      c.y += f.y * scale
    }
    if (iter > 20) {
      let maxForce = 0
      for (const id of ids) {
        if (id === hubId) continue
        const f = forces.get(id)!
        maxForce = Math.max(maxForce, Math.hypot(f.x, f.y))
      }
      if (maxForce < 0.15) break
    }
  }
  resolveSelectionOverlaps(centers, ids, items, hubId, gap)
  return centers
}

function layoutConnectedComponent(
  ids: string[],
  edgeList: Array<[string, string]>,
  adjacency: Map<string, Set<string>>,
  items: Map<string, SelectionLayoutItem>,
  origCenters: Map<string, SelectionCenter>,
  gap: number,
  outDegree: Map<string, number>,
): Map<string, SelectionCenter> {
  if (ids.length === 1) return new Map([[ids[0], { ...origCenters.get(ids[0])! }]])
  const hubId = chooseSelectionHub(ids, adjacency, outDegree, origCenters)
  if (isStarComponent(hubId, ids, adjacency)) {
    return layoutStarComponent(ids, hubId, adjacency, items, origCenters, gap)
  }
  if (isPathComponent(ids, edgeList, adjacency)) {
    return layoutPathComponent(ids, edgeList, adjacency, hubId, items, origCenters, gap)
  }
  if (edgeList.length === ids.length - 1) {
    return layoutRadialTreeComponent(ids, hubId, adjacency, items, origCenters, gap)
  }
  return layoutForceComponent(ids, edgeList, hubId, items, origCenters, gap)
}

/**
 * 拓扑感知的选区整理：不再把节点当无关系方块排格子。
 * - 无连线：沿用紧凑装箱（保持旧行为）；
 * - 星型/一对多：核心节点固定，子节点围绕它环状紧贴排布；
 * - 链：沿原方向等距展开；
 * - 树：围绕核心节点做径向树，子树按叶子数分配角度扇区；
 * - 一般图：以原位置为初值的有锚点力导向 + 重叠消除；
 * - 多个连通分量：各分量围绕自身核心布局后整体推开重叠，不把相连节点拆散到网格远端。
 */
export function computeSelectionLayout(
  items: SelectionLayoutItem[],
  edges: SelectionLayoutEdge[],
  options: SelectionLayoutOptions = {},
): Record<string, { x: number; y: number }> {
  if (items.length === 0) return {}
  const itemMap = new Map(items.map(item => [item.id, item]))
  const gap = Math.max(8, options.gap ?? 32)
  const origCenters = new Map<string, SelectionCenter>(items.map(item => [item.id, selectionCenterOf(item)]))
  if (items.length === 1) {
    const only = items[0]
    return { [only.id]: { x: only.x, y: only.y } }
  }
  const adjacency = new Map<string, Set<string>>(items.map(item => [item.id, new Set<string>()]))
  const outDegree = new Map<string, number>()
  const edgeSet = new Set<string>()
  const uniqueEdges: Array<[string, string]> = []
  for (const edge of edges) {
    if (!itemMap.has(edge.source) || !itemMap.has(edge.target) || edge.source === edge.target) continue
    const key = edge.source < edge.target ? `${edge.source}\u0000${edge.target}` : `${edge.target}\u0000${edge.source}`
    if (edgeSet.has(key)) continue
    edgeSet.add(key)
    uniqueEdges.push([edge.source, edge.target])
    adjacency.get(edge.source)!.add(edge.target)
    adjacency.get(edge.target)!.add(edge.source)
    outDegree.set(edge.source, (outDegree.get(edge.source) || 0) + 1)
  }
  // 无连线（或选中节点之间没有边）：沿用旧的紧凑装箱，锚定原选区左上角
  if (uniqueEdges.length === 0) {
    const minX = Math.min(...items.map(item => item.x))
    const minY = Math.min(...items.map(item => item.y))
    const packed = computeCompactPackLayout(items.map(item => ({
      id: item.id, width: item.width, height: item.height,
    })))
    const positions: Record<string, { x: number; y: number }> = {}
    for (const item of items) {
      const p = packed[item.id] || { x: 0, y: 0 }
      positions[item.id] = { x: Math.round(minX + p.x), y: Math.round(minY + p.y) }
    }
    return positions
  }
  // 连通分量
  const visited = new Set<string>()
  const components: string[][] = []
  for (const item of items) {
    if (visited.has(item.id)) continue
    const comp: string[] = []
    const queue = [item.id]
    visited.add(item.id)
    while (queue.length > 0) {
      const id = queue.shift()!
      comp.push(id)
      for (const neighbor of adjacency.get(id) || []) {
        if (visited.has(neighbor)) continue
        visited.add(neighbor)
        queue.push(neighbor)
      }
    }
    components.push(comp)
  }
  const allCenters = new Map<string, SelectionCenter>()
  const componentEdgeLists: Array<Array<[string, string]>> = []
  for (const comp of components) {
    const compSet = new Set(comp)
    const compEdges = uniqueEdges.filter(([a, b]) => compSet.has(a) && compSet.has(b))
    componentEdgeLists.push(compEdges)
    const centers = layoutConnectedComponent(comp, compEdges, adjacency, itemMap, origCenters, gap, outDegree)
    for (const [id, center] of centers) allCenters.set(id, center)
  }
  // 多个连通分量：保持各自围绕核心的结果，仅当分量包围盒互相重叠时整体推开
  if (components.length > 1) {
    const bboxOf = (comp: string[]) => {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const id of comp) {
        const item = itemMap.get(id)!
        const c = allCenters.get(id)!
        minX = Math.min(minX, c.x - item.width / 2)
        minY = Math.min(minY, c.y - item.height / 2)
        maxX = Math.max(maxX, c.x + item.width / 2)
        maxY = Math.max(maxY, c.y + item.height / 2)
      }
      return { minX, minY, maxX, maxY }
    }
    const compGap = gap * 1.5
    for (let iter = 0; iter < 60; iter += 1) {
      let moved = false
      for (let i = 0; i < components.length; i += 1) {
        for (let j = i + 1; j < components.length; j += 1) {
          const a = bboxOf(components[i])
          const b = bboxOf(components[j])
          const overlapX = Math.min(a.maxX + compGap, b.maxX + compGap) - Math.max(a.minX, b.minX)
          const overlapY = Math.min(a.maxY + compGap, b.maxY + compGap) - Math.max(a.minY, b.minY)
          if (overlapX <= 0 || overlapY <= 0) continue
          moved = true
          const ca = { x: (a.minX + a.maxX) / 2, y: (a.minY + a.maxY) / 2 }
          const cb = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
          if (overlapX <= overlapY) {
            const sign = cb.x >= ca.x ? 1 : -1
            const shift = (overlapX / 2) * sign
            for (const id of components[i]) allCenters.get(id)!.x -= shift
            for (const id of components[j]) allCenters.get(id)!.x += shift
          } else {
            const sign = cb.y >= ca.y ? 1 : -1
            const shift = (overlapY / 2) * sign
            for (const id of components[i]) allCenters.get(id)!.y -= shift
            for (const id of components[j]) allCenters.get(id)!.y += shift
          }
        }
      }
      if (!moved) break
    }
  }
  const positions: Record<string, { x: number; y: number }> = {}
  for (const item of items) {
    const c = allCenters.get(item.id) || origCenters.get(item.id)!
    positions[item.id] = {
      x: Math.round(c.x - item.width / 2),
      y: Math.round(c.y - item.height / 2),
    }
  }
  return positions
}

type LayoutLabels = Partial<Record<LayoutStrategy, string>>

/**
 * Resolve a strategy label supplied by the active locale.
 * Keep the raw strategy as a compatibility fallback for callers without i18n context.
 */
export function getLayoutLabel(strategy: LayoutStrategy, labels?: LayoutLabels): string {
  return labels?.[strategy] || strategy
}
