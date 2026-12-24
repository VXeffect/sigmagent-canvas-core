import { createContext, useContext, useRef, useLayoutEffect, type CSSProperties, type ReactNode } from 'react'
import { Handle, Position, useNodeId, useStore, useUpdateNodeInternals } from '@xyflow/react'
import { Icon, type IconName } from '../components/Icon'
import { useMobileLayout } from '../lib/responsive'
import { safeHandlePositionPercent, smallInputHandleClass, smallOutputHandleClass } from './handleStyles'
import { resolveNodeVisualState } from './nodeVisualState'

const MOBILE_LOD_MIN_SCREEN_PORT_GAP = 44
const MOBILE_LOD_ZOOM_STEP = 0.05

export function quantizeMobileLodZoom(value: number): number {
  const zoom = Number.isFinite(value) ? Math.max(0.05, value) : 0.05
  return Math.max(0.05, Math.round(zoom / MOBILE_LOD_ZOOM_STEP) * MOBILE_LOD_ZOOM_STEP)
}

/** 极简节点在最小缩放下仍保留约 10px 屏幕尺寸；只在 0.05 档切换时变化。 */
export function minimalLodScaleForZoom(value: number): number {
  const zoom = quantizeMobileLodZoom(value)
  return zoom < 0.08 ? 4 : 2
}

export function getMobileLodRailHeightForPositions(positionPercents: number[], zoom: number, baseHeight: number): number {
  const positions = positionPercents
    .filter(Number.isFinite)
    .map(position => Math.max(0, Math.min(100, position)))
    .sort((a, b) => a - b)
  if (positions.length <= 1) return baseHeight
  const minimumGap = Math.min(...positions.slice(1).map((position, index) => position - positions[index]))
  if (minimumGap <= 0) return baseHeight
  const safeZoom = quantizeMobileLodZoom(zoom)
  return Math.max(baseHeight, Math.ceil(((MOBILE_LOD_MIN_SCREEN_PORT_GAP * 100) / minimumGap + 16) / safeZoom))
}

export function getMobileLodRailHeight(portCount: number, zoom: number, baseHeight: number): number {
  const count = Math.max(1, Math.floor(portCount))
  if (count <= 1) return baseHeight
  const positions = Array.from({ length: count }, (_, index) => safeHandlePositionPercent(index, count))
  return getMobileLodRailHeightForPositions(positions, zoom, baseHeight)
}

/** LOD（Level of Detail）— 根据画布缩放级别简化节点渲染。
 *
 * 桌面端优先保证大画布性能；移动端屏幕本就较小，缩放到浏览全图时仍应尽可能保留可读的节点内容，
 * 因而延后进入简化和极简模式。两套阈值都带迟滞，避免临界缩放时节点反复闪烁。
 */

export type LODLevel = 0 | 1 | 2

type LODThresholds = {
  enterCompact: number
  enterMinimal: number
  exitCompact: number
  exitMinimal: number
}

const DESKTOP_THRESHOLDS: LODThresholds = {
  enterCompact: 0.20,
  enterMinimal: 0.10,
  exitCompact: 0.28,
  exitMinimal: 0.16,
}

// 手机上的完整节点保留到更小缩放比；仅在确实无法辨读完整内容时才退化为图标。
const MOBILE_THRESHOLDS: LODThresholds = {
  enterCompact: 0.12,
  enterMinimal: 0.055,
  exitCompact: 0.16,
  exitMinimal: 0.08,
}

const LODContext = createContext<LODLevel>(0)

/** 迟滞 LOD 判级（纯函数）：由上一级 + 当前缩放算出新级别，进入/退出用不同阈值避免临界闪烁。 */
export function resolveLodLevel(prev: LODLevel, zoom: number, thresholds: LODThresholds): LODLevel {
  if (prev === 0) return zoom < thresholds.enterCompact ? (zoom < thresholds.enterMinimal ? 2 : 1) : 0
  if (prev === 1) return zoom >= thresholds.exitCompact ? 0 : (zoom < thresholds.enterMinimal ? 2 : 1)
  return zoom >= thresholds.exitMinimal ? (zoom >= thresholds.exitCompact ? 0 : 1) : 2
}

/**
 * 在 ReactFlowProvider 内订阅 LOD level，通过 Context 广播。
 *
 * 性能关键：selector 必须返回**离散的 level**，不能返回连续的 zoom 浮点值。
 * 本 Provider 包裹整个画布，Context 值变更会穿透所有节点的 React.memo；
 * 若订阅裸 zoom，滚轮缩放期间每帧都会重渲染全部节点（实测为画布卡顿主因）。
 * 判级在 selector 内完成后，缩放期间绝大多数帧的 level 不变 → Zustand 直接跳过重渲染。
 */
export function LODProvider({ children }: { children: ReactNode }) {
  const isMobile = useMobileLayout()
  const thresholds = isMobile ? MOBILE_THRESHOLDS : DESKTOP_THRESHOLDS
  // 迟滞需要上一次的 level；ref 在 selector 内读写，保证与 store 订阅同步。
  const prevLevelRef = useRef<LODLevel>(0)
  const level = useStore((state) => {
    const next = resolveLodLevel(prevLevelRef.current, state.transform[2], thresholds)
    prevLevelRef.current = next
    return next
  })

  return <LODContext.Provider value={level}>{children}</LODContext.Provider>
}

export type LODHandleSpec = {
  id?: string
  color?: string
  top?: string
}

export function LODHandle({ type, position, id, className, style, withMobileHitProxy }: {
  type: 'source' | 'target'
  position: Position
  id?: string
  className: string
  style?: CSSProperties
  withMobileHitProxy?: boolean
}) {
  if (!withMobileHitProxy) return <Handle type={type} position={position} id={id} className={className} style={style} />
  const handleClassName = className
    .replace(/!w-\d+(?:\.\d+)?\s*/g, '')
    .replace(/!h-\d+(?:\.\d+)?\s*/g, '')
    .replace(/!-right-1(?:\.5)?\s*/g, '')
    .replace(/!-left-1(?:\.5)?\s*/g, '')
    .replace(/!top-1\/2\s*/g, '')
    .replace(/!-translate-y-1\/2\s*/g, '')
  const top = style?.top || '50%'
  return (
    <Handle
      type={type}
      position={position}
      id={id}
      className={handleClassName}
      style={{ ...style, top, width: 44, height: 44, left: type === 'target' ? -22 : 'auto', right: type === 'source' ? -22 : 'auto', transform: 'translateY(-50%)' }}
    >
      <span aria-hidden="true" className="canvas-lod-handle-hit-proxy" />
    </Handle>
  )
}

/** 未使用 NodeShell 的复杂节点复用此占位渲染，避免各自遗漏 LOD。 */
export function LODNode({
  level, icon, label, accentText, accentHandle, nodeBg, selected, status, statusLabel,
  inputHandles = [undefined], outputHandles, hasOutput = true,
}: {
  level: Exclude<LODLevel, 0>
  icon: IconName
  label: string
  accentText: string
  accentHandle: string
  nodeBg: string
  selected?: boolean
  status?: string
  statusLabel?: string
  inputHandles?: Array<string | undefined>
  outputHandles?: LODHandleSpec[]
  hasOutput?: boolean
}) {
  const minimal = level === 2
  const isMobile = useMobileLayout()
  const outputSpecs = outputHandles || (hasOutput ? [{}] : [])
  const inputPositions = inputHandles.map((_, index) => safeHandlePositionPercent(index, inputHandles.length))
  const outputPositions = outputSpecs.map((spec, index) => Number.parseFloat(spec.top || `${safeHandlePositionPercent(index, outputSpecs.length)}`))
  const portCount = Math.max(inputHandles.length, outputSpecs.length)
  const mobilePortRail = isMobile && portCount > 1
  // zoom 仅用于移动端多引脚的轨道高度换算：
  // ① 桌面端与单引脚场景直接返回常量 0，selector 恒等 → 完全不因缩放重渲染；
  // ② 需要时也只订阅量化后的档位（0.05 步长），避免每帧浮点变化触发重渲染。
  // 画布缩小时同屏 LODNode 可达数十个，此处订阅裸 zoom 会让缩放呈平方级恶化。
  const railZoom = useStore(state => (mobilePortRail || minimal) ? quantizeMobileLodZoom(state.transform[2]) : 0)
  const baseHeight = minimal ? 32 : 36
  const minimalScale = minimal && !mobilePortRail ? minimalLodScaleForZoom(railZoom) : 1
  const height = mobilePortRail
    ? Math.max(
      getMobileLodRailHeightForPositions(inputPositions, railZoom, baseHeight),
      getMobileLodRailHeightForPositions(outputPositions, railZoom, baseHeight),
    )
    : baseHeight * minimalScale
  const width = minimal ? 48 * minimalScale : 320
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  useLayoutEffect(() => {
    if (!nodeId) return
    const syncOuterNode = () => {
      // 属性选择器直接命中，替代 querySelectorAll 全节点扫描 + Array.from + find
      // （原写法在每个 LODNode 上遍历整张画布的 DOM，节点多时开销随 N² 增长）。
      const outer = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
      if (!outer) return
      // 移动端多引脚轨道是本节点唯一的自定义高度来源，其余场景高度由内容决定。
      if (mobilePortRail) outer.style.setProperty('height', `${height}px`, 'important')
      else outer.style.removeProperty('height')
      // updateNodeInternals 会触发 ReactFlow 全局重算（重新测量并重算全部连线路径）。
      // N 个 LODNode 同时挂载/缩放时无条件调用会放大成 N 次全局重算，是画布卡顿主因。
      // 仅在本节点高度真正被改写（移动端多引脚轨道）时才需要通知 ReactFlow 重测。
      if (mobilePortRail) updateNodeInternals(nodeId)
    }
    const frame = requestAnimationFrame(syncOuterNode)
    return () => cancelAnimationFrame(frame)
  }, [height, minimalScale, mobilePortRail, nodeId, updateNodeInternals])
  const outputColor: Record<string, string> = {
    emerald: 'node-handle-success', rose: 'node-handle-danger', sky: 'node-handle-info', amber: 'node-handle-warning', teal: 'node-handle-accent',
  }
  const visualState = resolveNodeVisualState(status, Boolean(selected))
  const resolvedStatusLabel = statusLabel || visualState.status

  return (
    <div
      className={`canvas-lod-node ${minimal ? 'canvas-lod-node--minimal' : ''} ${mobilePortRail ? 'canvas-lod-node--mobile-port-rail' : ''} relative rounded-lg border ${nodeBg} shadow-md flex items-center ${minimal ? 'justify-center' : 'gap-2 px-3'} ${visualState.ringClass} ${visualState.showSelection ? 'ring-2 ring-[var(--accent-light)]' : ''}`}
      data-node-lod={minimal ? 'minimal' : 'compact'}
      data-node-status={visualState.status}
      aria-label={`${label} · ${resolvedStatusLabel}`}
      style={{ width, height, ...(mobilePortRail ? { '--canvas-lod-port-rail-height': `${height}px` } : {}) } as CSSProperties}
    >
      {inputHandles.map((handleId, index) => (
        <LODHandle key={handleId ?? `input-${index}`} type="target" position={Position.Left} id={handleId} className={`${accentHandle} canvas-lod-handle canvas-lod-handle--input ${smallInputHandleClass()}`} style={{ top: `${safeHandlePositionPercent(index, inputHandles.length)}%` }} withMobileHitProxy={mobilePortRail} />
      ))}
      <Icon name={icon} size={minimal ? Math.round(12 * minimalScale) : 12} className={`${accentText} flex-shrink-0`} />
      {!minimal && <span className="text-[length:var(--desk-micro)] font-semibold text-1 truncate flex-1" title={label}>{label}</span>}
      {status && <span aria-hidden="true" className={`pointer-events-none absolute right-1 top-1 z-30 h-1.5 w-1.5 rounded-full ${visualState.statusClass}${visualState.animate ? ' animate-pulse' : ''}`} />}
      {outputSpecs.map((spec, index) => (
        <LODHandle key={spec.id ?? `output-${index}`} type="source" position={Position.Right} id={spec.id} className={`${spec.color ? outputColor[spec.color] || accentHandle : accentHandle} canvas-lod-handle canvas-lod-handle--output ${smallOutputHandleClass()}`} style={{ top: spec.top || `${safeHandlePositionPercent(index, outputSpecs.length)}%` }} withMobileHitProxy={mobilePortRail} />
      ))}
    </div>
  )
}

/** 节点组件用此 hook 获取当前 LOD level */
export function useLOD(): LODLevel {
  return useContext(LODContext)
}
