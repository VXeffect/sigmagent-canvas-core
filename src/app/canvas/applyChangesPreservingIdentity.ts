import { applyEdgeChanges, applyNodeChanges, type Edge, type EdgeChange, type Node, type NodeChange } from '@xyflow/react'

/**
 * 「变更应用后内容没变 ⇒ 返回原数组」——受控画布的闭环熔断器。
 *
 * 背景（2026-12-07 生产实测）：@xyflow 的 apply*Changes 无论变更是否真的起作用，都会逐个 push
 * 重建一个**新数组**（空变更集、replace 同一对象、select 同值皆然）。受控模式下「新数组引用」
 * 就是「状态变化 = 整画布重渲染」。而 React Flow 的批处理队列（useQueue）在 setNodes/setEdges
 * 之后总会回调 on*Change——哪怕队列里的更新函数原样返回了输入。于是任何「每次渲染都调一次
 * setEdges」的副作用都会形成：副作用 → onEdgesChange → 新引用 → 重渲染 → 副作用……的闭环。
 * 后果实测：画布静置时每秒上百轮重渲染；且每轮提交的副作用再排一个同步更新，React 根节点的
 * 调度任务每拍被取消重建，普通/重试/过渡优先级的工作永远排不上（懒加载对话框要点开两次才出现）。
 *
 * 规则：先交给 @xyflow 应用变更，再把结果与原数组逐位比较；每个位置同 id 且内容等值（浅比较，
 * measured 再比一层宽高）就返回**原数组**——引用不变，React 判定无更新。
 */

type Element = { id: string; measured?: { width?: number; height?: number } | null }

function measuredEqual(a: Element['measured'], b: Element['measured']): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.width === b.width && a.height === b.height
}

/** 浅比较 + measured 的宽高比较（React Flow 每次测量都会新建 measured 对象，哪怕宽高没变）。 */
function sameElement(next: unknown, current: unknown): boolean {
  if (next === current) return true
  if (!next || !current || typeof next !== 'object' || typeof current !== 'object') return false
  const a = next as Record<string, unknown>
  const b = current as Record<string, unknown>
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (key === 'measured') {
      if (!measuredEqual(a[key] as Element['measured'], b[key] as Element['measured'])) return false
      continue
    }
    if (!Object.is(a[key], b[key])) return false
  }
  return true
}

function sameContent<T>(next: T[], current: T[]): boolean {
  if (next === current) return true
  if (next.length !== current.length) return false
  return next.every((item, index) => sameElement(item, current[index]))
}

export function applyNodeChangesPreservingIdentity(changes: NodeChange[], nodes: Node[]): Node[] {
  const next = applyNodeChanges(changes, nodes)
  return sameContent(next, nodes) ? nodes : next
}

export function applyEdgeChangesPreservingIdentity(changes: EdgeChange[], edges: Edge[]): Edge[] {
  const next = applyEdgeChanges(changes, edges)
  return sameContent(next, edges) ? edges : next
}
