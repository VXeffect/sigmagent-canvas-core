/**
 * 撤销/重做快照的纯函数层。
 *
 * 从 Canvas.tsx 抽出，使历史快照的两条关键契约可被单测锁死：
 *   1) 克隆时剥离运行时字段（执行产物不进撤销栈，省 CPU 与内存）
 *   2) 恢复时把当前节点的运行时字段合并回来（撤销不得抹掉已有执行结果）
 * 这两条必须成对成立，任一单独存在都会造成功能回归。
 */
import type { Edge, Node } from '@xyflow/react'

export type CanvasSnapshot = { nodes: Node[]; edges: Edge[] }

/**
 * 系统产生、不应进入用户编辑撤销栈的节点 data 字段。
 * 执行状态与生成结果都归这里：撤销"我刚才连错了一根线"不应该顺手删掉已经跑出来的结果。
 */
export const RUNTIME_NODE_DATA_KEYS: ReadonlySet<string> = new Set([
  'status', 'error', 'progress', 'rawResp', 'jobId', 'serverName', 'clamps', 'renderDuration', 'saved',
  'outputUrl', 'outputText', 'outputMime', 'outputSize', 'outputScreenshots', 'outputs',
  '_executionMs', '_httpResponseHeaders', '_historyRestoreKey', '_resultSignature',
])

/**
 * 剥离节点 data 里的运行时字段。
 *
 * 性能关键：`outputUrl` 可能是几 MB 的 data URL，`rawResp` / `outputScreenshots`
 * 同样可能很大，而撤销栈最多保留 100 份快照。此前 structuredClone 会把它们全部
 * 深拷贝（CPU profile 实测 cloneCanvasSnapshot 占 4.1% 自耗时）。
 * 无运行时字段的节点原样返回（保持引用，避免无谓分配）。
 */
export function stripRuntimeNodeData(nodes: Node[]): Node[] {
  return nodes.map(node => {
    const data = node.data as Record<string, unknown> | undefined
    if (!data) return node
    let hasRuntimeKey = false
    for (const key of Object.keys(data)) {
      if (RUNTIME_NODE_DATA_KEYS.has(key)) { hasRuntimeKey = true; break }
    }
    if (!hasRuntimeKey) return node
    const kept: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(data)) {
      if (!RUNTIME_NODE_DATA_KEYS.has(key)) kept[key] = value
    }
    return { ...node, data: kept }
  })
}

export function cloneCanvasSnapshot(state: CanvasSnapshot): CanvasSnapshot {
  const lean: CanvasSnapshot = { nodes: stripRuntimeNodeData(state.nodes), edges: state.edges }
  try {
    return structuredClone(lean)
  } catch {
    // File/Blob 或第三方对象无法结构化克隆时保留其不可变引用，其余画布结构仍独立复制。
    return {
      nodes: lean.nodes.map(node => ({
        ...node,
        position: { ...node.position },
        data: { ...node.data },
        style: node.style ? { ...node.style } : node.style,
      })),
      edges: lean.edges.map(edge => ({
        ...edge,
        data: edge.data ? { ...edge.data } : edge.data,
        style: edge.style ? { ...edge.style } : edge.style,
      })),
    }
  }
}

/**
 * 这个 data patch 是否值得记入撤销栈。
 * 纯运行时字段（执行状态/结果）与轮询内部字段的变更不算用户编辑。
 */
export function shouldRecordNodeDataPatch(patch: Record<string, unknown>): boolean {
  const keys = Object.keys(patch)
  return keys.length > 0 && keys.some(key => !RUNTIME_NODE_DATA_KEYS.has(key) && !key.startsWith('_poll'))
}

/** 节点 data 的比较签名；`_historyRestoreKey` 本身不参与比较，对象键按字典序稳定排序。 */
export function nodeDataSignature(data: Record<string, unknown>): string | null {
  try {
    return JSON.stringify(data, (key, value) => {
      if (key === '_historyRestoreKey') return undefined
      // 以键序稳定化的浅拷贝替换对象；JSON.stringify 仍按原语义处理 toJSON / undefined / 循环引用。
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const k of Object.keys(record).sort()) sorted[k] = record[k]
        return sorted
      }
      return value
    })
  } catch {
    return null
  }
}

/**
 * 恢复快照。
 *
 * 两件事：
 *   - 把当前节点上的运行时字段合并回来（克隆期已剥离），撤销不得抹掉执行产物
 *   - data 实质变化的节点打上 _historyRestoreKey，供节点内部重置本地编辑态
 *   - data 与运行时字段均与当前一致时直接复用原 target 节点引用，避免额外外层渲染
 *     （输入不失焦、草稿不丢；吸收 repo A Canvas.tsx 引用稳定版）
 */
export function prepareRestoredSnapshot(
  target: CanvasSnapshot,
  current: CanvasSnapshot,
  restoreKey: number,
): CanvasSnapshot {
  const currentById = new Map(current.nodes.map(node => [node.id, node]))
  return {
    ...target,
    nodes: target.nodes.map(node => {
      const currentNode = currentById.get(node.id)
      if (!currentNode) return node
      const targetData = node.data as Record<string, unknown> | undefined
      const currentData = currentNode.data as Record<string, unknown> | undefined
      let runtime: Record<string, unknown> | null = null
      if (currentData) {
        for (const key of RUNTIME_NODE_DATA_KEYS) {
          if (key in currentData) {
            if (!runtime) runtime = {}
            runtime[key] = currentData[key]
          }
        }
      }
      const mergedData = runtime ? { ...targetData, ...runtime } : targetData
      const before = nodeDataSignature(currentData as Record<string, unknown>)
      const after = nodeDataSignature(mergedData as Record<string, unknown>)
      if (before !== null && before === after) {
        // 运行时字段（_historyRestoreKey 除外）逐值一致时 target 节点即为稳定引用，直接复用。
        const runtimeSame = [...RUNTIME_NODE_DATA_KEYS]
          .filter(key => key !== '_historyRestoreKey')
          .every(key => Object.is(targetData?.[key], currentData?.[key]))
        if (runtimeSame) return node
        return { ...node, data: mergedData as Record<string, unknown> }
      }
      return { ...node, data: { ...(mergedData as Record<string, unknown>), _historyRestoreKey: restoreKey } }
    }),
  }
}
