import type { Node, Edge } from '@xyflow/react'

/**
 * 画布「持久化形态」签名——脏判定的单一事实源。
 *
 * 语义：签名相同 ⇔ 这份画布落库后不会产生任何可察觉的内容差异。它把**不是用户内容、
 * 但每次打开/缩放都会变**的东西投影掉：
 *   · React Flow 的测量/交互态：measured、selected、dragging（挂载测量必写）；
 *   · 资源 URL 上短时效的签名参数（?token=… 30 分钟一换，落库前本来就会被剥）；
 *   · blob: 会话 URL（刷新即死，落库前本来就会被剥）；
 *   · 保存路径整体剔除的运行期字段（CANVAS_STRIP_DATA_KEYS）。
 * 其余内容（节点位置/尺寸/data/边）原样计入——所以它相对两条保存路径是**保守超集**：
 * 凡是保存会写出的变化，签名一定变化（绝不漏标脏）；反之签名不变就确实无需保存。
 *
 * 背景（2026-12-06 生产实测）：此前「nodes/edges 引用一变即标脏」。节点挂载测量
 * （dimensions change）会换 nodes 引用，于是 merely 打开一个页签就把画布标成「有未保存
 * 改动」——25 秒后补存一次 PUT、切页签/关页面再 flush 一次：每开一张画布写一次 D1、
 * 缩略图被当前主题重绘、measured/dragging 入库。签名判定后，这些场景零写入。
 */

/** 持久化时整体剔除的运行期字段（画布快照契约，新增临时字段在此登记）。
 *  `_temporaryOutput*` 是「输出仍是本地 blob、卸载时要回收」的标记——blob URL 本身不落库，
 *  标记留在外只能是陈旧位。
 *  ⚠️ `_runtimeInputType(s)` / `_runtimeOutputTypes` / `_runtimeOutputDescriptors` 刻意**不**剔除：
 *  算力客户端离线、节点尚未挂载（画布按视口懒挂载）时，它们是动态节点输出引脚与连线类型
 *  推断的唯一来源（DevNode 的 savedOutputHandles、connectionValidation.inferRuntimeOutputType）。
 *  剔除 = 离线时引脚消失、连线被判非法。存量画布首次打开补写一次属预期（之后零写入）。 */
export const CANVAS_STRIP_DATA_KEYS = ['outputScreenshots', '_inputBase64', '_overlayBase64', 'rawResp', '_temporaryOutput', '_temporaryOutputUrls'] as const

/** React Flow 写在节点对象上的测量/交互态：不是内容。 */
const TRANSIENT_NODE_KEYS: ReadonlySet<string> = new Set(['measured', 'selected', 'dragging'])

/** 与 main.tsx sanitizeDebugPayload / worker debug-log.ts 同源的凭据参数名清单（改动需三处同步）。 */
const SIGNED_PARAM_RE = /([?&#])(token|refreshToken|refresh_token|twofa|code|access_token|id_token|api_key|apikey|debug_key)=([^&#\s]+)/gi

const BLOB_PLACEHOLDER = '\u0000blob'
const SIGNED_PLACEHOLDER = '$1$2=[signed]'
/** 与 stripCanvasResourceToken 同一资源路径规则（/api/files|results/<id>）：
 *  落库只保留资源 ID、丢掉整段签名查询串（签名带 expires + token，每次重签都变）。 */
const API_RESOURCE_URL_RE = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#]+)?(\/api\/(?:files|results)\/[A-Za-z0-9_-]+)(?:[?#].*)?$/i
/** 超过此长度的字符串（典型：贴图后尚未上传的 base64 data: URL）改为全串摘要：
 *  任意位置的单字符修改都必须改变签名（首/中/尾采样会漏掉中段编辑）。 */
const LONG_STRING_LIMIT = 8192

/** 全串双 32 位 FNV 变体拼成 64 位十六进制：一次线性扫描，定长且覆盖每个字符。 */
function fnvPair(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ ((code + i * 31) & 0xffff), 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

/** 去掉短时效资源签名参数，仅保留安全资源 ID（正常保存与 beforeunload 同步落库共用）。
 *  与 projectPersistedString 共享 API_RESOURCE_URL_RE，避免两份同规则正则漂移；
 *  不依赖 window.location.origin，纯函数可供两仓直接消费。 */
export function stripCanvasResourceToken(u: string): string {
  const resource = API_RESOURCE_URL_RE.exec(u)
  return resource ? resource[1]! : u
}

/** 字符串层投影：资源签名查询串、blob: URL 不参与比较；超长字符串做全串哈希摘要。 */
export function projectPersistedString(value: string): string {
  if (value.startsWith('blob:')) return BLOB_PLACEHOLDER
  const resource = API_RESOURCE_URL_RE.exec(value)
  const projected = resource
    ? resource[1]!
    : value.indexOf('?') >= 0 || value.indexOf('&') >= 0 ? value.replace(SIGNED_PARAM_RE, SIGNED_PLACEHOLDER) : value
  if (projected.length <= LONG_STRING_LIMIT) return projected
  return `\u0000long:${projected.length}:${fnvPair(projected)}`
}

/** 递归投影：对象键排序（键序不同不算内容不同），其余类型原样。 */
function projectPersistedValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return projectPersistedString(value)
  if (!value || typeof value !== 'object') return value
  // 深度保险：异常数据（循环引用被 JSON 检出前）不让签名函数抛错。
  if (depth > 64) return '[depth]'
  if (Array.isArray(value)) return value.map((item) => projectPersistedValue(item, depth + 1))
  if (value instanceof Date) return value.toISOString()
  if (typeof File !== 'undefined' && value instanceof File) return `file:${value.name}:${value.size}:${value.lastModified}`
  if (typeof Blob !== 'undefined' && value instanceof Blob) return `blob-obj:${value.size}:${value.type}`
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) out[key] = projectPersistedValue(record[key], depth + 1)
  return out
}

/** 单个节点的持久化形态（普通对象，供 JSON 序列化）。 */
export function persistedNodeForm(node: Node): Record<string, unknown> {
  const source = node as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(source).sort()) {
    if (TRANSIENT_NODE_KEYS.has(key)) continue
    out[key] = key === 'data' ? persistedDataForm(source.data) : projectPersistedValue(source[key])
  }
  return out
}

/** 单条边的持久化形态。 */
function persistedEdgeForm(edge: Edge): Record<string, unknown> {
  const source = edge as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(source).sort()) {
    if (key === 'selected') continue
    out[key] = projectPersistedValue(source[key])
  }
  return out
}

function persistedDataForm(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return projectPersistedValue(data)
  const source = data as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(source).sort()) {
    if ((CANVAS_STRIP_DATA_KEYS as readonly string[]).includes(key)) continue
    out[key] = projectPersistedValue(source[key])
  }
  return out
}

// ── 签名 ──
// 节点/边对象在 React Flow 的变更流里只有被改到的那个会换引用，所以按对象身份缓存
// 单项哈希：每次判定只重算真正变化的节点（大画布下 O(变化数) 而不是 O(全量序列化)）。
const nodeHashCache = new WeakMap<object, string>()
const edgeHashCache = new WeakMap<object, string>()

/** 两个 32 位 FNV-1a 变体拼成 64 位十六进制——足够区分内容差异且定长。 */
function hashForm(form: Record<string, unknown>): string {
  const text = JSON.stringify(form)
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ ((code + i * 31) & 0xffff), 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

/**
 * 不可序列化的节点数据（循环引用等）签名函数绝不能抛——它跑在 effect 里。
 * 这类数据本就无法落库（保存会失败并走退避重试），这里给个稳定占位即可。
 */
function safeHash(compute: () => string): string {
  try {
    return compute()
  } catch {
    return 'unserializable'
  }
}

function cachedNodeHash(node: Node): string {
  let hash = nodeHashCache.get(node)
  if (!hash) {
    hash = safeHash(() => hashForm(persistedNodeForm(node)))
    nodeHashCache.set(node, hash)
  }
  return hash
}

function cachedEdgeHash(edge: Edge): string {
  let hash = edgeHashCache.get(edge)
  if (!hash) {
    hash = safeHash(() => hashForm(persistedEdgeForm(edge)))
    edgeHashCache.set(edge, hash)
  }
  return hash
}

/** 画布内容签名（不含 viewport：相机位置不是内容，缩放/平移绝不触发保存）。 */
export function canvasPersistedSignature(nodes: readonly Node[], edges: readonly Edge[]): string {
  const parts: string[] = [String(nodes.length), String(edges.length)]
  for (const node of nodes) parts.push(node.id, cachedNodeHash(node))
  for (const edge of edges) parts.push(edge.id, cachedEdgeHash(edge))
  return parts.join('|')
}
