/**
 * 节点共享纯函数层——从 nodeShared.tsx 外迁（3.4 #7 拆分第一批）。
 * 只允许纯函数与常量：不 import React、不 import 组件；类型依赖仅 @xyflow/react 与 nodeTypes。
 * 公共 API 经 nodeShared.tsx 再导出，消费方导入路径不变。
 */
import type { Edge, Node } from '@xyflow/react'
import { getNodeTypeDef, type NodeData } from '../nodeTypes'
import { computeResultSignature } from '../resultStaleness'

/** 生成节点 ID */
export const genId = () => `n_${crypto.randomUUID().slice(0, 8)}`

/** 收缩资源的唯一几何标准：渲染与画布布局必须共享这些值，不能由媒体原始尺寸决定。 */
export const COLLAPSED_SINGLE_ASSET_SIZE = { width: 240, height: 180 } as const

export const COLLAPSED_GRID_CELL_SIZE = 150

export const COLLAPSED_GRID_GAP = 4

export function getCollapsedAssetGridSize(assetCount: number) {
  const count = Math.max(1, assetCount)
  // 多资源收缩视图采用 1×N 竖列：所有结果的输出端口在右侧同一列，便于连续连线。
  const columns = 1
  const visibleItems = count
  const rows = count
  return {
    columns,
    visibleItems,
    width: COLLAPSED_GRID_CELL_SIZE,
    height: rows * COLLAPSED_GRID_CELL_SIZE + (rows - 1) * COLLAPSED_GRID_GAP,
  }
}

function normalizeMime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const mime = value.toLowerCase().split(';')[0].trim()
  return mime || undefined
}

function outputTypeFromMime(value: unknown): string | undefined {
  const mime = normalizeMime(value)
  if (!mime) return undefined
  if (mime === 'image/gif') return 'gif'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('image/')) return 'image'
  // Document MIME checks must precede the generic text/* branch (notably text/html).
  if (mime === 'application/pdf' || mime === 'application/x-pdf' || mime === 'text/html' || mime === 'application/json' || mime.startsWith('application/vnd.') || mime.startsWith('application/msword') || mime.includes('word') || mime.includes('spreadsheet')) return 'document'
  if (mime.startsWith('text/')) return 'text'
  if (mime.includes('gltf') || mime.includes('glb') || mime.includes('model') || mime.includes('obj') || mime.includes('fbx') || mime.includes('blend') || mime === 'application/octet-stream') return 'model3d'
  return undefined
}

function normalizeRuntimeOutputType(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const type = value.toLowerCase()
  if (type.includes('video')) return 'video'
  if (type.includes('audio')) return 'audio'
  if (type.includes('model') || type.includes('3d') || type.includes('gltf') || type.includes('mesh') || type.includes('blend')) return 'model3d'
  if (type.includes('document') || type.includes('pdf') || type.includes('html')) return 'document'
  if (type.includes('text') || type.includes('caption') || type.includes('prompt')) return 'text'
  if (type.includes('gif')) return 'gif'
  if (type.includes('image') || type.includes('mask') || type.includes('foreground') || type.includes('background')) return 'image'
  return undefined
}

function inferRuntimeOutputType(node: Node, sourceHandle?: string | null): string | undefined {
  const types = (node.data as Record<string, unknown>)?._runtimeOutputTypes
  if (!Array.isArray(types)) return undefined
  const index = sourceHandle?.match(/^out-(\d+)$/)?.[1]
  const value = types[index === undefined ? 0 : Number(index)]
  return normalizeRuntimeOutputType(value)
}

/** 推断节点产出的资源类型
 *  assetInput 的 assetType 固定为 'image'，但实际产出取决于拖入的资产
 *  依次取运行期动态引脚 → 命名出口(有值时) → 节点定义输出引脚 → outputMime / assetName → def.assetType
 *  .txt 归 'text'，html/htm/json 归 'document'（与 repo A 口径统一）。
 */
export function getSourceType(node?: Node, sourceHandle?: string | null): string | undefined {
  if (!node) return undefined
  const def = getNodeTypeDef(node.type)
  const d = node.data as NodeData
  // 动态节点运行期输出类型优先；算力客户端离线、节点尚未挂载时，
  // _runtimeOutputTypes 是动态输出引脚与连线类型推断的唯一来源。
  const runtimeType = inferRuntimeOutputType(node, sourceHandle)
  if (runtimeType) return runtimeType
  // Named director ports are authoritative when their values are present.
  if (sourceHandle === 'out-video' && (d?.videoOutput || d?.outputUrl)) {
    const videoValue = d?.videoOutput || d?.outputUrl
    if (typeof videoValue === 'object' && videoValue?.mime) return outputTypeFromMime(videoValue.mime) || 'video'
    if (/\.(mp4|webm|mov|avi|mkv)(?:[?#]|$)/i.test(String(videoValue)) || d?.videoOutput || String(d?.outputMime || '').toLowerCase().startsWith('video/')) return 'video'
  }
  if (sourceHandle === 'out-reference') {
    const referenceValue = d?.referenceOutput
    if (typeof referenceValue === 'object' && referenceValue?.mime) return outputTypeFromMime(referenceValue.mime) || 'image'
    const referenceMime = outputTypeFromMime(d?.referenceMime)
    if (referenceMime) return referenceMime
    if (d?.referenceOutput || d?.referenceUrl || d?.outputReferenceUrl) return 'image'
  }
  // 静态输出引脚声明（命名导演口有值时已由上方判定，避免遮蔽 gif 等实测 MIME）
  if (sourceHandle && def?.outputHandleTypes?.[sourceHandle]) return def.outputHandleTypes[sourceHandle]
  // 1. 优先从 outputMime 推断
  const mimeType = outputTypeFromMime(d?.outputMime)
  if (mimeType) return mimeType
  // 2. 从 assetName 后缀推断
  const name: string = d?.assetName || ''
  if (name) {
    const ext = name.split(/[?#]/)[0].split('.').pop()?.toLowerCase() || ''
    if (ext === 'gif') return 'gif'
    if (['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(ext)) return 'video'
    if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'svg', 'tiff'].includes(ext)) return 'image'
    if (['mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a'].includes(ext)) return 'audio'
    if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'html', 'htm', 'json'].includes(ext)) return ext === 'txt' ? 'text' : 'document'
    if (['glb', 'gltf', 'obj', 'fbx', 'stl', 'usdz', 'blend'].includes(ext)) return 'model3d'
  }
  // 3. 从 data.assetType 推断
  if (d?.assetType) return d.assetType
  // 4. 回退到节点定义的 assetType
  return def?.assetType
}

/** 生成单个节点的连接/输入警告
 *  优化版：接受预构建的 nodeMap 和 incoming edges，避免内部反复 find/filter
 */
export function getNodeWarnings(node: Node, nodesOrMap: Node[] | Map<string, Node>, incoming: Edge[]): string[] {
  const warnings: string[] = []
  const def = getNodeTypeDef(node.type)
  if (!def) return warnings

  const getNode = (id: string): Node | undefined =>
    Array.isArray(nodesOrMap) ? nodesOrMap.find(n => n.id === id) : nodesOrMap.get(id)

  // 1. 缺少必要输入
  if (def.inputs > 0) {
    const dynamicDefault = (node.type === 'textMerge' || node.type === 'imageMerge' || node.type === 'pdfTools') ? 2 : def.inputs
    const expected = (node.data as { _inputCount?: number })._inputCount ?? dynamicDefault
    if (incoming.length < expected) {
      warnings.push(`还需连接 ${expected - incoming.length} 个输入`)
    }
  }

  // 2. 类型不匹配
  if (def.acceptInputType) {
    const expectedTypes = Array.isArray(def.acceptInputType) ? def.acceptInputType : [def.acceptInputType]
    const targetAccepts = new Set<string>()
    expectedTypes.forEach(type => {
      if (type === 'image') { targetAccepts.add('image'); targetAccepts.add('gif') }
      else if (type === 'gif') { targetAccepts.add('gif'); targetAccepts.add('image') }
      else targetAccepts.add(type)
    })
    for (const edge of incoming) {
      const src = getNode(edge.source)
      const srcType = getSourceType(src, edge.sourceHandle)
      if (srcType && !targetAccepts.has(srcType)) {
        warnings.push(`输入类型不匹配：需要 ${expectedTypes.join(' / ')}`)
      }
    }
  }

  // 3. 资产输入未选择文件
  if (node.type === 'assetInput') {
    const d = node.data as NodeData
    if (!d?.assetUrl && !d?.assetId && !d?._file) warnings.push('未选择资产')
  }

  // 3b. 文本输入为空
  if (node.type === 'textInput') {
    const d = node.data as NodeData
    if (!d?.text?.trim()) warnings.push('文本为空')
  }

  // 3c. 文本合并未连接上游
  if (node.type === 'textMerge') {
    if (incoming.length === 0) warnings.push('未连接文本输入')
  }

  // 4. 执行节点未连接上游
  if (node.type === 'pipelineOutput') {
    if (incoming.length === 0) warnings.push('未连接上游节点')
  }

  // 5. 结果过期：执行完成的结果签名与当前输入/参数签名不一致。
  //    仅对已有结果（status done）且能算出签名的节点告警；签名算不出（data 不可序列化）则跳过。
  const d5 = node.data as Record<string, unknown>
  if (d5?._resultSignature && d5.status === 'done') {
    const nodeMap = Array.isArray(nodesOrMap) ? new Map(nodesOrMap.map(n => [n.id, n])) : nodesOrMap
    const current = computeResultSignature(d5, nodeMap, incoming)
    if (current && current !== d5._resultSignature) {
      warnings.push('结果已过期：上游或参数已变更，请重新执行')
    }
  }

  return warnings
}

/** 格式化毫秒为可读时长——实现已迁到 app/lib/utils（避免 lib↔canvas 反向依赖），此处 re-export 保持既有导入路径。 */
export { formatDuration } from '../../lib/utils'

/** PDF iframe 统一 scheme 白名单（http(s)、站内单斜杠相对路径、data:application/pdf、blob:）。 */
export function isSafePdfFrameSrc(url: string): boolean {
  if (typeof url !== 'string') return false
  return /^(?:https?:\/\/|\/(?!\/)|data:application\/pdf[;,]|blob:)/i.test(url.trim())
}

function isAssetUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const v = value.trim()
  if (!v || v.length > 2048) return false
  if (/^data:(?:image|video|audio|model)\//i.test(v) || /^data:application\/pdf[;,]?/i.test(v)) return true
  if (/^(?:blob:|https?:\/\/|\/api\/(?:files|results)\/)/i.test(v)) return true
  // 仅允许无 scheme 的站内/相对路径，且路径名本身带安全扩展名。
  // 旧实现在整串上做未锚定的扩展名匹配，导致 `javascript:alert(1)//.pdf` 被当成资产 URL
  // 进入收缩态 PDF iframe（红队 2026-12-20 确认 XSS）。
  if (/^\s*\/\//.test(v) || /^[a-z][a-z0-9+.-]*:/i.test(v)) return false
  try {
    const u = new URL(v, 'https://sigmagent.invalid')
    if (u.protocol !== 'https:') return false
    return /\.(?:png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov|avi|mkv|mp3|wav|ogg|flac|aac|m4a|glb|gltf|obj|fbx|blend|pdf)$/i.test(u.pathname)
  } catch {
    return false
  }
}
export function collectCompletedAssets(data: NodeData): Array<{ url: string; mime?: string; name?: string }> {
  if (!data) return []
  // assetInput 的 assetUrl 是用户当前选中的唯一资产；outputUrl 可能是历史执行残留，
  // 两者同时收集会在收缩态把同一资产节点错误显示成两张图。
  const isAssetInputData = data.assetId !== undefined || data._local !== undefined
  const primaryUrl = isAssetInputData ? data.assetUrl : data.outputUrl
  const candidates: unknown[] = [
    primaryUrl,
    // 3D 导演台的静帧使用独立字段，不能复用 outputUrl（它专用于视频）。
    // 识别后才能进入通用资产收缩视图，隐藏其内部 WebGL 视口并把拖拽交还 React Flow。
    ...(isAssetInputData ? [] : [
      data.assetUrl,
      data.outputReferenceUrl && { url: data.outputReferenceUrl, mime: 'image/png' },
      data.referenceUrl && { url: data.referenceUrl, mime: 'image/png' },
    ]),
    ...(Array.isArray(data.outputs) ? data.outputs : []),
    ...(Array.isArray(data.outputScreenshots) ? data.outputScreenshots : []),
    ...(Array.isArray(data._extractedFrames) ? data._extractedFrames : []),
    ...(Array.isArray(data.screenshots) ? data.screenshots : []),
    ...(Array.isArray(data._segments) ? data._segments : []),
    ...(Array.isArray(data.segments) ? data.segments : []),
  ]
  const seen = new Set<string>()
  const assets: Array<{ url: string; mime?: string; name?: string }> = []
  for (const candidate of candidates) {
    const value = typeof candidate === 'object' && candidate !== null
      ? ((candidate as { url?: string }).url || (candidate as { output?: unknown }).output || ((candidate as { file?: { url?: string } }).file?.url))
      : candidate
    if (!isAssetUrl(value) || seen.has(value)) continue
    seen.add(value)
    assets.push({ url: value, mime: (candidate as { mime?: string }).mime || data.outputMime, name: (candidate as { name?: string }).name || (candidate as { file?: { name?: string } }).file?.name || (data.assetName as string | undefined) })
  }
  return assets.slice(0, 50)
}

/** 上游节点媒体输出解析优先级：永久输出 URL → 资产 URL → 原始输出 → base64 输入。
 *  各媒体节点的输入收集统一走此函数，防回退链不一致导致上游输出丢失。 */
export function resolveUpstreamOutput(data: unknown): string | null {
  const d = data as Record<string, unknown> | null | undefined
  const url = d?.outputUrl || d?.assetUrl || d?.output || null
  if (url) return String(url)
  return typeof d?._inputBase64 === 'string' && d._inputBase64 ? d._inputBase64 : null
}

/** 媒体类型判定 */
export function guessMediaType(url?: string, mime?: string): 'image' | 'video' | 'audio' | 'model3d' | 'unknown' {
  if (!url && !mime) return 'unknown'
  const m = (mime || '').toLowerCase().split(';')[0].trim()
  if (url?.startsWith('data:')) {
    if (m.startsWith('video/')) return 'video'
    if (m.startsWith('audio/')) return 'audio'
    if (m.includes('model') || m.includes('octet-stream')) return 'model3d'
    return m.startsWith('image/') ? 'image' : 'unknown'
  }
  const u = (url || '').toLowerCase().split(/[?#]/)[0]
  if (m.startsWith('video/') || /\.(mp4|webm|mov|avi|mkv)$/.test(u)) return 'video'
  if (m.startsWith('audio/') || /\.(mp3|wav|ogg|flac|aac|m4a)$/.test(u)) return 'audio'
  if (m.includes('model') || m.includes('gltf') || m.includes('glb') || /\.(glb|gltf|obj|fbx|stl|blend)$/.test(u)) return 'model3d'
  if (m.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif|bmp|heic|svg)$/.test(u)) return 'image'
  return 'unknown'
}

/**
 * AssetOnlyShell — 极致收缩态：只显示图片/视频本身，无边框、无标题栏
 * hover 时右上角浮现"展开"按钮，Handle 只在图片左侧/右侧中间一个圆点
 */
export function isPrivateAssetUrl(url: string): boolean {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return false
  try {
    const parsed = new URL(url, window.location.origin)
    // /api/resources/{temp|perm}/...：multipart 分片上传产物，同样需签名后才能给媒体元素
    return /^\/api\/(?:files|results)\/[A-Za-z0-9_-]+/.test(parsed.pathname)
      || /^\/api\/resources\/(?:temp|perm)\//.test(parsed.pathname)
  } catch {
    return false
  }
}

export function resolveAssetUrl(url: string): string {
  return url
}
