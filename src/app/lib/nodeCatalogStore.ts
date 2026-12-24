import { create } from 'zustand'

interface DynamicNodeHealth {
  model_ready: boolean | null
  engine_ready: boolean | null
  missing_nodes: string[]
}

export interface DynamicNodeCatalogEntry {
  client_id: string
  project_id: string
  name: string
  version: string
  protocol_version?: 1 | 2
  asset_auth?: 'header_token' | 'bearer_legacy'
  online: boolean
  valid: boolean
  capabilities: Record<string, unknown> | null
  health: DynamicNodeHealth
}

interface DynamicNodeStatusEntry {
  client_id: string
  project_id: string
  revision: string
  status: string
  enabled: boolean
  accepting_tasks: boolean
  reason: string | null
  updated_at: string
  capacity?: {
    running: number
    queued: number
    max_concurrent: number
    free_vram_mb: number
    gpu_indices: number[]
  }
  engine?: {
    required: boolean
    ready: boolean
    ports: number[]
  }
}

export interface DynamicNodeError {
  code: string
  /** Stable non-sensitive marker retained for compatibility; provider detail is diagnostic-only. */
  message: string
  retryable: boolean
  diagnostic?: string
}

export function normalizeCatalogIdentity(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.trim() || undefined
}

export function dynamicNodeErrorKey(projectId: string, clientId?: string): string {
  const normalizedProject = normalizeCatalogIdentity(projectId) || ''
  const normalizedClient = normalizeCatalogIdentity(clientId) || ''
  return `${normalizedClient || '*'}:${normalizedProject}`
}

export function dynamicNodeStatusKey(projectId: string, clientId: string): string {
  return `${normalizeCatalogIdentity(clientId) || ''}:${normalizeCatalogIdentity(projectId) || ''}`
}

function sanitizeCatalogText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function normalizeNodeStatuses(clientId: string, items: unknown): DynamicNodeStatusEntry[] {
  if (!isCatalogClientId(clientId) || !Array.isArray(items)) return []
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const source = item as Record<string, unknown>
    if (!isCatalogProjectId(source.project_id) || typeof source.status !== 'string') return []
    const status: DynamicNodeStatusEntry = {
      client_id: clientId,
      project_id: source.project_id,
      revision: isCatalogRevision(source.revision) ? source.revision : '',
      status: sanitizeCatalogText(source.status, 32) || 'unknown',
      enabled: source.enabled === true,
      accepting_tasks: source.accepting_tasks === true,
      reason: source.reason === null || typeof source.reason === 'string' ? (typeof source.reason === 'string' ? sanitizeCatalogText(source.reason, 500) || null : null) : null,
      updated_at: sanitizeCatalogText(source.updated_at, 64),
    }
    if (source.capacity && typeof source.capacity === 'object' && !Array.isArray(source.capacity)) {
      const capacity = source.capacity as Record<string, unknown>
      status.capacity = {
        running: typeof capacity.running === 'number' && Number.isFinite(capacity.running) ? Math.max(0, capacity.running) : 0,
        queued: typeof capacity.queued === 'number' && Number.isFinite(capacity.queued) ? Math.max(0, capacity.queued) : 0,
        max_concurrent: typeof capacity.max_concurrent === 'number' && Number.isFinite(capacity.max_concurrent) ? Math.max(0, capacity.max_concurrent) : 0,
        free_vram_mb: typeof capacity.free_vram_mb === 'number' && Number.isFinite(capacity.free_vram_mb) ? Math.max(0, capacity.free_vram_mb) : 0,
        gpu_indices: Array.isArray(capacity.gpu_indices) ? capacity.gpu_indices.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0).slice(0, 32) : [],
      }
    }
    return [status]
  })
}

const CATALOG_CLIENT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/
const CATALOG_PROJECT_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/
const CATALOG_REVISION_RE = /^[A-Za-z0-9_.:-]{1,100}$/
const DYNAMIC_INPUT_KEY_RE = /^[A-Za-z0-9_.-]{1,128}$/
const DYNAMIC_COMMAND_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/

export function isCatalogClientId(value: unknown): value is string {
  return typeof value === 'string' && CATALOG_CLIENT_ID_RE.test(value) && value.trim() === value
}

export function isCatalogProjectId(value: unknown): value is string {
  return typeof value === 'string' && CATALOG_PROJECT_ID_RE.test(value) && value.trim() === value
}

export function isCatalogRevision(value: unknown): value is string {
  return typeof value === 'string' && CATALOG_REVISION_RE.test(value)
}

function isCatalogNode(value: unknown): value is DynamicNodeCatalogEntry {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const clientId = typeof record.client_id === 'string' ? record.client_id.trim() : ''
  const projectId = typeof record.project_id === 'string' ? record.project_id.trim() : ''
  return isCatalogClientId(clientId) && isCatalogProjectId(projectId)
    && (record.protocol_version === undefined || record.protocol_version === 1 || record.protocol_version === 2)
    && (record.asset_auth === undefined || record.asset_auth === 'header_token' || record.asset_auth === 'bearer_legacy')
    && typeof record.online === 'boolean'
    && typeof record.valid === 'boolean'
    && (record.capabilities === null || (typeof record.capabilities === 'object' && !Array.isArray(record.capabilities)))
}

function catalogNodePriority(node: DynamicNodeCatalogEntry): number {
  const health = node.health && typeof node.health === 'object' ? node.health : null
  const healthy = health?.engine_ready === true && health?.model_ready === true && Array.isArray(health.missing_nodes) && health.missing_nodes.length === 0
  return (node.valid ? 8 : 0) + (node.online ? 4 : 0) + (node.capabilities ? 2 : 0) + (healthy ? 1 : 0)
}

const MAX_CATALOG_NODES = 500

function normalizeCatalogNodes(nodes: unknown): DynamicNodeCatalogEntry[] {
  if (!Array.isArray(nodes)) return []
  const unique = new Map<string, DynamicNodeCatalogEntry>()
  for (const node of nodes) {
    if (unique.size >= MAX_CATALOG_NODES) break
    if (!isCatalogNode(node)) continue
    const clientId = normalizeCatalogIdentity(node.client_id)
    const projectId = normalizeCatalogIdentity(node.project_id)
    if (!clientId || !projectId) continue
    const normalizedNode = clientId === node.client_id && projectId === node.project_id
      ? node
      : { ...node, client_id: clientId, project_id: projectId }
    const key = `${clientId}:${projectId}`
    const current = unique.get(key)
    if (!current || catalogNodePriority(normalizedNode) > catalogNodePriority(current)) unique.set(key, normalizedNode)
  }
  return [...unique.values()].sort((left, right) => {
    const clientOrder = left.client_id < right.client_id ? -1 : left.client_id > right.client_id ? 1 : 0
    return clientOrder || (left.project_id < right.project_id ? -1 : left.project_id > right.project_id ? 1 : 0)
  })
}

export function isDynamicNodeError(value: unknown): value is DynamicNodeError {
  if (value === null || typeof value !== 'object') return false
  const error = value as Record<string, unknown>
  return typeof error.code === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(error.code)
    && (error.message === undefined || typeof error.message === 'string')
    && (error.diagnostic === undefined || typeof error.diagnostic === 'string')
    && typeof error.retryable === 'boolean'
}

function normalizeDynamicNodeError(value: unknown): DynamicNodeError | null {
  if (!isDynamicNodeError(value)) return null
  const diagnostic = sanitizeCatalogText(value.diagnostic ?? value.message, 2000)
  return {
    code: value.code,
    // Do not persist provider/server text as user-facing state. Presentation maps the code.
    message: value.code,
    retryable: value.retryable,
    ...(diagnostic ? { diagnostic } : {}),
  }
}

interface NodeCatalogState {
  revision: string
  nodes: DynamicNodeCatalogEntry[]
  statuses: Record<string, DynamicNodeStatusEntry>
  errors: Record<string, DynamicNodeError>
  catalogErrors: Record<string, DynamicNodeError>
  updatedAt: number | null
  setCatalog: (revision: string, nodes: DynamicNodeCatalogEntry[], clientId?: string) => void
  setStatuses: (clientId: string, items: unknown) => void
  setCatalogError: (clientId: string | undefined, error: DynamicNodeError) => void
  clearCatalogError: (clientId?: string) => void
  setError: (projectId: string, error: DynamicNodeError, clientId?: string) => void
  clearError: (projectId: string, clientId?: string) => void
  clearCatalog: () => void
}

export const useNodeCatalogStore = create<NodeCatalogState>((set) => ({
  revision: '0',
  nodes: [],
  statuses: {},
  errors: {},
  catalogErrors: {},
  updatedAt: null,
  setCatalog: (revision, nodes, clientId) => set((state) => {
    if (!isCatalogRevision(revision) || (clientId !== undefined && !isCatalogClientId(clientId))) return state
    const statuses = clientId
      ? Object.fromEntries(Object.entries(state.statuses).filter(([key]) => !key.startsWith(`${clientId}:`)))
      : {}
    // 离线保留（2026-09-03 目录自愈）：服务端 buildNodeCatalog 只返回 online 客户端，
    // 此前收到空/缺失结果会把已知条目毁灭性清空，画布节点随之退回歧义的
    // "目录条目不存在（Local · Waiting）" 兜底门控。改为保留最后已知条目并标记
    // online:false——门控显示准确的「离线」，客户端回归（注册推送触发重拉）后自动恢复。
    const markOffline = (node: DynamicNodeCatalogEntry): DynamicNodeCatalogEntry => (node.online ? { ...node, online: false } : node)
    const byCatalogOrder = (left: DynamicNodeCatalogEntry, right: DynamicNodeCatalogEntry): number => {
      const clientOrder = left.client_id < right.client_id ? -1 : left.client_id > right.client_id ? 1 : 0
      return clientOrder || (left.project_id < right.project_id ? -1 : left.project_id > right.project_id ? 1 : 0)
    }
    return {
      revision: clientId ? state.revision : revision,
      nodes: (() => {
        const normalized = normalizeCatalogNodes(nodes)
        if (!clientId) {
          const listedClients = new Set(normalized.map((node) => node.client_id))
          const retainedOffline = state.nodes.filter((node) => !listedClients.has(node.client_id)).map(markOffline)
          return [...normalized, ...retainedOffline].slice(0, MAX_CATALOG_NODES).sort(byCatalogOrder)
        }
        const incoming = normalized.filter((node) => node.client_id === clientId)
        if (incoming.length > 0) {
          return [...state.nodes.filter((node) => node.client_id !== clientId), ...incoming]
        }
        const previous = state.nodes.filter((node) => node.client_id === clientId)
        if (previous.length === 0) return state.nodes
        return [
          ...state.nodes.filter((node) => node.client_id !== clientId),
          ...previous.map(markOffline),
        ]
      })(),
      errors: clientId
        ? Object.fromEntries(Object.entries(state.errors).filter(([key]) => !key.startsWith(`${clientId}:`)))
        : {},
      statuses,
      updatedAt: Date.now(),
    }
  }),
  setStatuses: (clientId, items) => set((state) => {
    if (!isCatalogClientId(clientId)) return state
    const statuses = Object.fromEntries(Object.entries(state.statuses).filter(([key]) => !key.startsWith(`${clientId}:`)))
    for (const item of normalizeNodeStatuses(clientId, items)) statuses[dynamicNodeStatusKey(item.project_id, clientId)] = item
    return { statuses }
  }),
  setCatalogError: (clientId, error) => set((state) => {
    const normalizedError = normalizeDynamicNodeError(error)
    if ((clientId !== undefined && !isCatalogClientId(clientId)) || !normalizedError) return state
    return { catalogErrors: { ...state.catalogErrors, [clientId || '*']: normalizedError } }
  }),
  clearCatalogError: (clientId) => set((state) => {
    if (clientId !== undefined && !isCatalogClientId(clientId)) return state
    const catalogErrors = { ...state.catalogErrors }
    if (clientId) delete catalogErrors[clientId]
    else delete catalogErrors['*']
    return { catalogErrors }
  }),
  setError: (projectId, error, clientId) => set((state) => {
    const normalizedError = normalizeDynamicNodeError(error)
    if ((clientId !== undefined && !isCatalogClientId(clientId)) || !isCatalogProjectId(projectId) || !normalizedError) return state
    return { errors: { ...state.errors, [dynamicNodeErrorKey(projectId, clientId)]: normalizedError } }
  }),
  clearError: (projectId, clientId) => set((state) => {
    if ((clientId !== undefined && !isCatalogClientId(clientId)) || !isCatalogProjectId(projectId)) return state
    const errors = { ...state.errors }
    delete errors[dynamicNodeErrorKey(projectId, clientId)]
    return { errors }
  }),
  clearCatalog: () => set({ revision: '0', nodes: [], statuses: {}, errors: {}, catalogErrors: {}, updatedAt: null }),
}))

interface DynamicNodeAvailability {
  node?: DynamicNodeCatalogEntry
  error?: string
}

export function selectDynamicNode(nodes: readonly unknown[], projectId: string, clientId?: string): DynamicNodeCatalogEntry | undefined {
  const candidates = normalizeCatalogNodes(nodes).filter((node) => node.project_id === projectId)
  return clientId ? candidates.find((node) => node.client_id === clientId) : candidates[0]
}

type DynamicNodeStatus = '在线' | '能力未就绪' | '配置无效' | '离线' | '需升级'
type DynamicNodeStatusCode = 'online' | 'not_ready' | 'invalid' | 'offline' | 'upgrade'

const MAX_DISPLAY_MISSING_NODES = 5
const MAX_DISPLAY_NODE_NAME_LENGTH = 80

function sanitizeMissingNodeName(value: unknown): string {
  if (typeof value !== 'string') return '未知节点'
  const sanitized = value
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DISPLAY_NODE_NAME_LENGTH)
  return sanitized || '未知节点'
}

export function formatMissingNodeMessage(missingNodes: readonly unknown[]): string {
  const displayable = missingNodes.filter((item) => typeof item === 'string' || item === null || item === undefined)
  const missing = displayable.slice(0, MAX_DISPLAY_MISSING_NODES).map(sanitizeMissingNodeName).join(', ')
  const suffix = displayable.length > MAX_DISPLAY_MISSING_NODES ? ` 等 ${displayable.length} 个节点` : ''
  // 2026-12-17 审计 L6 收尾：面向用户的报错不点名底层引擎（ComfyUI）
  return `工作流缺少节点：${missing || '未知节点'}${suffix}`
}

export function getDynamicNodeStatusCode(node: DynamicNodeCatalogEntry): DynamicNodeStatusCode {
  if (!node.online) return 'offline'
  if (!node.valid || !node.capabilities) return 'invalid'
  if (node.protocol_version === 1 || node.asset_auth === 'bearer_legacy') return 'upgrade'
  const health = node.health && typeof node.health === 'object' && !Array.isArray(node.health) ? node.health : null
  if (!health || typeof health.engine_ready !== 'boolean' || typeof health.model_ready !== 'boolean' || !Array.isArray(health.missing_nodes)) return 'not_ready'
  if (health.engine_ready === false || health.model_ready === false || health.missing_nodes.length > 0) return 'not_ready'
  return 'online'
}

function getDynamicNodeStatus(node: DynamicNodeCatalogEntry): { label: DynamicNodeStatus; message: string } {
  if (getDynamicNodeStatusCode(node) === 'offline') return { label: '离线', message: 'Local 算力节点当前离线' }
  if (getDynamicNodeStatusCode(node) === 'invalid') return { label: '配置无效', message: 'Local 项目无效或缺少可执行能力' }
  if (getDynamicNodeStatusCode(node) === 'upgrade') return { label: '需升级', message: 'Local 客户端版本较旧，带文件输入的任务需要升级到安全协议 v2' }
  const health = node.health && typeof node.health === 'object' && !Array.isArray(node.health) ? node.health : null
  if (!health) return { label: '能力未就绪', message: 'Local 健康状态不可用，请刷新能力目录' }
  if (typeof health.engine_ready !== 'boolean' || typeof health.model_ready !== 'boolean' || !Array.isArray(health.missing_nodes)) {
    return { label: '能力未就绪', message: 'Local 健康状态不可用，请刷新能力目录' }
  }
  if (health.engine_ready === false || health.model_ready === false) return { label: '能力未就绪', message: 'Local 模型或引擎尚未就绪' }
  const missingNodes = health.missing_nodes
  if (missingNodes.length > 0) {
    return { label: '能力未就绪', message: formatMissingNodeMessage(missingNodes) }
  }
  return { label: '在线', message: 'Local 已就绪' }
}

export function getDynamicNodeStatusLabel(node: DynamicNodeCatalogEntry): DynamicNodeStatus {
  return getDynamicNodeStatus(node).label
}

export function getDynamicNodeStatusMessage(node: DynamicNodeCatalogEntry): string {
  return getDynamicNodeStatus(node).message
}

export function getDynamicNodeRuntimeStatus(projectId: string, clientId?: string): DynamicNodeStatusEntry | undefined {
  if (!clientId || !isCatalogClientId(clientId) || !isCatalogProjectId(projectId)) return undefined
  return useNodeCatalogStore.getState().statuses[dynamicNodeStatusKey(projectId, clientId)]
}

function getDynamicNodeRuntimeStatusMessage(projectId: string, clientId?: string): string | undefined {
  const status = getDynamicNodeRuntimeStatus(projectId, clientId)
  if (!status) return undefined
  if (!status.enabled) return 'Local 节点已禁用'
  if (!status.accepting_tasks) return status.reason || 'Local 当前不接受新任务'
  if (['offline', 'invalid', 'disabled', 'blocked', 'draining', 'failed'].includes(status.status)) return status.reason || `Local 当前状态：${status.status}`
  return undefined
}

export function getDynamicNodeAvailability(projectId: string, clientId?: string): DynamicNodeAvailability {
  if (!isCatalogProjectId(projectId) || (clientId !== undefined && !isCatalogClientId(clientId))) return { error: 'Local 项目标识无效，请刷新能力目录' }
  const state = useNodeCatalogStore.getState()
  const node = selectDynamicNode(state.nodes, projectId, clientId)
  if (!node) return { error: clientId ? '选定的 Local 当前不可用，请刷新能力目录或切换节点' : '本地节点目录尚未就绪，请等待刷新后再执行' }
  const statusMessage = getDynamicNodeRuntimeStatusMessage(projectId, clientId || node.client_id)
  if (statusMessage) return { error: statusMessage }
  const status = getDynamicNodeStatus(node)
  if (status.label !== '在线' && status.label !== '需升级') return { error: status.message }
  return { node }
}

export function validateDynamicNodeRequest(node: DynamicNodeCatalogEntry, inputKeys: string[], commandId?: string, requiresSecureAssets = false): string | null {
  if (!isCatalogNode(node)) return 'Local 项目能力身份无效'
  if (requiresSecureAssets && node.asset_auth !== 'header_token') return '当前 Local 不支持安全资产授权，请升级客户端'
  if (!Array.isArray(inputKeys) || inputKeys.some((key) => typeof key !== 'string' || !DYNAMIC_INPUT_KEY_RE.test(key))) return 'Local 输入字段无效'
  if (commandId !== undefined && (typeof commandId !== 'string' || !DYNAMIC_COMMAND_ID_RE.test(commandId))) return 'Local 命令标识无效'
  const capabilities = node.capabilities
  if (!capabilities) return 'Local 项目缺少 capabilities'
  const commandIds = Array.isArray(capabilities.command_ids) ? capabilities.command_ids.filter((id): id is string => typeof id === 'string') : []
  if (commandId && commandIds.length > 0 && !commandIds.includes(commandId)) return `Local 不支持命令：${commandId}`
  const inputs = capabilities.inputs
  const properties = inputs && typeof inputs === 'object' && !Array.isArray(inputs)
    ? (inputs as Record<string, unknown>).properties
    : undefined
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return 'Local 项目缺少输入 schema'
  for (const key of inputKeys) {
    if (key && !Object.prototype.hasOwnProperty.call(properties, key)) return `Local 输入 schema 缺少字段：${key}`
  }
  return null
}

export function validateDynamicNodeParams(node: DynamicNodeCatalogEntry, values: Record<string, unknown>): string | null {
  if (!isCatalogNode(node) || !node.capabilities) return 'Local 项目能力身份无效'
  const inputs = node.capabilities.inputs
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return 'Local 项目缺少输入 schema'
  const inputRecord = inputs as Record<string, unknown>
  const properties = inputRecord.properties
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return 'Local 项目缺少输入 schema'
  const schemas = properties as Record<string, unknown>
  const required = Array.isArray(inputRecord.required) ? inputRecord.required.filter((key): key is string => typeof key === 'string') : []
  for (const key of required) {
    const value = values[key]
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return `Local 必填字段缺少：${key}`
  }
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    const schema = schemas[key]
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) continue
    const definition = schema as Record<string, unknown>
    const type = definition.type
    if (type === 'file') {
      if (!Array.isArray(value) || value.length === 0 || value.some(file => !file || typeof file !== 'object' || Array.isArray(file))) return `Local 文件字段无效：${key}`
      continue
    }
    if (type === 'boolean' && typeof value !== 'boolean') return `Local 字段类型错误：${key}`
    if ((type === 'integer' || type === 'number') && (typeof value !== 'number' || !Number.isFinite(value))) return `Local 字段类型错误：${key}`
    if (type === 'integer' && !Number.isInteger(value)) return `Local 字段必须为整数：${key}`
    if (type === 'string' && typeof value !== 'string') return `Local 字段类型错误：${key}`
    if (type === 'array') {
      if (!Array.isArray(value)) return `Local 字段类型错误：${key}`
      if (typeof definition.minItems === 'number' && value.length < definition.minItems) return `Local 数组项目过少：${key}`
      if (typeof definition.maxItems === 'number' && value.length > definition.maxItems) return `Local 数组项目过多：${key}`
      const items = definition.items && typeof definition.items === 'object' && !Array.isArray(definition.items) ? definition.items as Record<string, unknown> : undefined
      if (items?.type === 'file' && value.some(file => !file || typeof file !== 'object' || Array.isArray(file))) return `Local 文件数组无效：${key}`
      if (items?.type === 'number' && value.some(item => typeof item !== 'number' || !Number.isFinite(item))) return `Local 数组项目类型错误：${key}`
      if (items?.type === 'string' && value.some(item => typeof item !== 'string')) return `Local 数组项目类型错误：${key}`
      const itemEnum = Array.isArray(items?.enum) ? items.enum : undefined
      if (itemEnum && value.some(item => !itemEnum.some((option: unknown) => Object.is(option, item)))) return `Local 数组项目取值无效：${key}`
    }
    if (type === 'object' && (typeof value !== 'object' || value === null || Array.isArray(value))) return `Local 字段类型错误：${key}`
    if (typeof definition.minimum === 'number' && typeof value === 'number' && value < definition.minimum) return `Local 字段小于最小值：${key}`
    if (typeof definition.maximum === 'number' && typeof value === 'number' && value > definition.maximum) return `Local 字段超过最大值：${key}`
    if (typeof definition.minLength === 'number' && typeof value === 'string' && value.length < definition.minLength) return `Local 字段过短：${key}`
    if (typeof definition.maxLength === 'number' && typeof value === 'string' && value.length > definition.maxLength) return `Local 字段过长：${key}`
    if (typeof definition.pattern === 'string' && typeof value === 'string') {
      try { if (!new RegExp(definition.pattern).test(value)) return `Local 字段格式无效：${key}` } catch { return `Local 字段格式无效：${key}` }
    }
    if (Array.isArray(definition.enum) && !definition.enum.some((option) => Object.is(option, value))) return `Local 字段取值无效：${key}`
  }
  return null
}
export function normalizeDynamicNodeParams(node: DynamicNodeCatalogEntry, values: Record<string, unknown>): { values?: Record<string, unknown>; error?: string } {
  if (!isCatalogNode(node) || !node.capabilities) return { error: 'Local 项目能力身份无效' }
  const inputs = node.capabilities.inputs
  const properties = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? (inputs as Record<string, unknown>).properties : undefined
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return { values }
  const normalized = { ...values }
  for (const [key, rawValue] of Object.entries(values)) {
    const schema = (properties as Record<string, unknown>)[key]
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) continue
    const type = (schema as Record<string, unknown>).type
    if ((type !== 'array' && type !== 'object') || typeof rawValue !== 'string') continue
    try {
      const parsed = JSON.parse(rawValue)
      if (type === 'array' && !Array.isArray(parsed)) return { error: `Local 字段必须为数组：${key}` }
      if (type === 'object' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) return { error: `Local 字段必须为对象：${key}` }
      normalized[key] = parsed
    } catch {
      return { error: `Local 字段 JSON 格式无效：${key}` }
    }
  }
  return { values: normalized }
}

