/**
 * 结果过期（staleness）检测的纯函数层。
 *
 * 契约：节点执行完成时把当时的"输入签名"写进 data._resultSignature；
 * 之后 getNodeWarnings 用同一函数重算当前签名，不一致即视为结果过期
 * （上游换了连线/上游产物重跑/本节点参数改动，三者任一都会改变签名）。
 *
 * 设计取舍：
 *  - 签名只覆盖"直接输入 + 本节点参数"。上游参数改动但未重跑时其产物 URL 不变，
 *    下游消费的产物没变，不算过期（上游节点自身会先标脏）。
 *  - 参数签名排除 RUNTIME_NODE_DATA_KEYS 与所有 `_` 前缀内部字段，
 *    避免执行产物回写自身造成假阳性。
 *  - 资源 URL 上短时效签名 token（?token=… / ?expires=…）在签名计算前统一归一，
 *    写入端与读取端共用同一口径，不再要求各仓手工包归一 map。
 *  - 不可序列化的 data（File/Blob 等）按"无法判定"处理，返回 null 不告警。
 */
import type { Edge, Node } from '@xyflow/react'
import { RUNTIME_NODE_DATA_KEYS } from './historySnapshot'
import { stripCanvasResourceToken } from './canvasPersistedForm'

/** 仅归一节点 data 中参与签名的资源 URL（outputUrl/assetUrl），返回浅拷贝。 */
function normalizeSignatureData(data: Record<string, unknown>): Record<string, unknown> {
  const normalized = { ...data }
  if (typeof normalized.outputUrl === 'string') normalized.outputUrl = stripCanvasResourceToken(normalized.outputUrl)
  if (typeof normalized.assetUrl === 'string') normalized.assetUrl = stripCanvasResourceToken(normalized.assetUrl)
  return normalized
}

/** 稳定字符串化：对象键排序，保证同内容不同插入顺序得到同一签名。 */
function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return String(value)
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableStringify(record[key])).join(',') + '}'
}

/** 上游节点对外的产物标识：任一产物字段变化（重跑、换资产）即视为下游过期；去签名 token。 */
function outputIdentity(data: Record<string, unknown>): string {
  const normalized = normalizeSignatureData(data)
  return stableStringify({
    outputUrl: normalized.outputUrl ?? null,
    outputText: normalized.outputText ?? null,
    outputMime: normalized.outputMime ?? null,
    outputSize: normalized.outputSize ?? null,
    outputs: Array.isArray(normalized.outputs) ? normalized.outputs : null,
    referenceOutput: normalized.referenceOutput ?? null,
    videoOutput: normalized.videoOutput ?? null,
    assetUrl: normalized.assetUrl ?? null,
  })
}

/** 本节点用户参数签名：排除运行时字段与 `_` 内部字段，并去资源签名 token。 */
function ownParamsSignature(data: Record<string, unknown>): string {
  const normalized = normalizeSignatureData(data)
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(normalized)) {
    if (RUNTIME_NODE_DATA_KEYS.has(key) || key.startsWith('_')) continue
    kept[key] = value
  }
  return stableStringify(kept)
}

/**
 * 计算节点的结果签名。返回 null 表示无法判定（data 不可序列化），调用方不应告警。
 * 内部对 nodeData 与上游 sourceData 的 outputUrl/assetUrl 去签名 token；三参签名不变，
 * 写入端 buildNodeDoneDataPatch 与读取端 getNodeWarnings 直接共用即可。
 * @param nodeData  该节点当前的 data（执行完成写入时应传"补丁合并后"的 data）
 * @param nodeMap   node id → Node 查找表（上游 data 的来源）
 * @param incoming  该节点的入边
 */
export function computeResultSignature(
  nodeData: Record<string, unknown>,
  nodeMap: Map<string, Node>,
  incoming: Edge[],
): string | null {
  try {
    const edgeParts = incoming
      .slice()
      .sort((a, b) => `${a.source}|${a.sourceHandle || ''}|${a.targetHandle || ''}`.localeCompare(`${b.source}|${b.sourceHandle || ''}|${b.targetHandle || ''}`))
      .map(edge => {
        const source = nodeMap.get(edge.source)
        const sourceData = (source?.data || {}) as Record<string, unknown>
        return `${edge.source}|${edge.sourceHandle || ''}|${edge.targetHandle || ''}|${outputIdentity(sourceData)}`
      })
    return `params:${ownParamsSignature(nodeData)}~in:${edgeParts.join(';')}`
  } catch {
    return null
  }
}

/** 按 target 分组入边索引，供执行链 onNodeDone 回调复用。 */
export function indexIncomingEdges(edges: Edge[]): Map<string, Edge[]> {
  const map = new Map<string, Edge[]>()
  for (const edge of edges) {
    const arr = map.get(edge.target)
    if (arr) arr.push(edge)
    else map.set(edge.target, [edge])
  }
  return map
}

/**
 * 把本轮执行 results 里上游已重跑的新产物投影进 nodeMap 的 data 视图。
 *
 * 单次链路里上游 A 与下游 B 可能都被执行：A 的新产物只存在于 results（尚未经
 * onNodeDone 写回 React state）。签名计算若直接读 nodeMap 里的旧 data，会把
 * "刚执行完"的 B 标上基于 A 旧产物的签名——下一帧告警比对立即误报"结果已过期"。
 * 投影字段与 buildNodeDoneDataPatch 的 done 写回字段保持一致。
 */
export function projectChainResultsIntoNodeMap(
  nodeMap: Map<string, Node>,
  incoming: Edge[],
  results: Map<string, { status?: string; output?: string; outputs?: string[]; referenceOutput?: string; videoOutput?: string; outputMime?: string }>,
): Map<string, Node> {
  const projected = new Map(nodeMap)
  for (const edge of incoming) {
    const r = results.get(edge.source)
    if (!r || r.status !== 'done') continue
    const source = nodeMap.get(edge.source)
    if (!source) continue
    projected.set(edge.source, {
      ...source,
      data: {
        ...((source.data || {}) as Record<string, unknown>),
        outputUrl: r.output, outputs: r.outputs, outputMime: r.outputMime,
        referenceOutput: r.referenceOutput, videoOutput: r.videoOutput,
      },
    })
  }
  return projected
}

/**
 * 执行链 onNodeDone 的统一 data 补丁（收敛 Canvas 两处 + PipelineOutputNode 的重复写块）。
 * done 时附带结果签名；error 时统一带上 errorCode/errorDiagnostic（原先 Canvas 侧缺失）。
 * @param results 本轮链路执行的结果表：上游刚重跑的产物只在这里，签名必须基于
 *                投影后的视图计算，否则同一轮链路执行的下游节点会被立即误报过期。
 */
export function buildNodeDoneDataPatch(
  node: Node | undefined,
  nodeMap: Map<string, Node>,
  incoming: Edge[],
  result: { status: string; output?: string; outputs?: string[]; referenceOutput?: string; videoOutput?: string; outputMime?: string; outputSize?: number; metadata?: Record<string, unknown>; error?: string; errorCode?: string; errorParams?: Record<string, unknown>; errorDiagnostic?: string },
  elapsedMs?: number,
  results?: Map<string, { status?: string; output?: string; outputs?: string[]; referenceOutput?: string; videoOutput?: string; outputMime?: string }>,
): Record<string, unknown> {
  if (result.status === 'done') {
    const fields: Record<string, unknown> = {
      status: 'done', error: undefined,
      outputUrl: result.output, outputMime: result.outputMime, outputSize: result.outputSize,
      ...(result.outputs ? { outputs: result.outputs } : {}),
      ...(result.referenceOutput ? { referenceOutput: result.referenceOutput } : {}),
      ...(result.videoOutput ? { videoOutput: result.videoOutput } : {}),
      ...(result.metadata ? { metadata: result.metadata } : {}),
      ...(elapsedMs !== undefined ? { _executionMs: elapsedMs } : {}),
    }
    if (node) {
      const merged = { ...((node.data || {}) as Record<string, unknown>), ...fields }
      const effectiveMap = results ? projectChainResultsIntoNodeMap(nodeMap, incoming, results) : nodeMap
      const signature = computeResultSignature(merged, effectiveMap, incoming)
      if (signature) fields._resultSignature = signature
    }
    return fields
  }
  return {
    status: 'error', error: result.error,
    ...(result.errorCode ? { errorCode: result.errorCode } : {}),
    // errorParams 一并写回：ErrMsg/localizedError 的参数化词条（超时窗 timeoutMs、
    // 合并缺口 minimum/received）只在 entry 带参数时命中，丢参数就回退通用文案。
    ...(result.errorParams ? { errorParams: result.errorParams } : {}),
    ...(result.errorDiagnostic ? { errorDiagnostic: result.errorDiagnostic } : {}),
  }
}
