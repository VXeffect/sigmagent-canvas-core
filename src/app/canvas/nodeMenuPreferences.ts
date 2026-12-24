import { NODE_TYPES, type NodeTypeDef } from './nodeTypes'
import { useAuthStore } from '../lib/store'
// P0（2026-11-30）：相对 '/api' 在生产会打到 Pages 站点（HTML 200），节点菜单
// 远端同步/恢复从未真正生效——统一走 apiUrl() 解析到 API 源。
import { apiUrl } from '../lib/api-base'
import { fetchWithAuth } from '../lib/utils'


const STORAGE_KEY_PREFIX = 'sig-node-menu-preferences-v1'
const getStorageKey = () => `${STORAGE_KEY_PREFIX}:${useAuthStore.getState().user?.id || 'anonymous'}`

/**
 * 可新增面墓碑过滤谓词（CONTRACT-F03 / W50-CONTRACT-02）：hidden 或 _deprecated
 * 任一命中即墓碑，不得进入可新增面。目录铁律是「废弃用 _deprecated + hidden 墓碑」，
 * 但只标 _deprecated 不标 hidden 的节点同样不可新增——单侧过滤会漏进添加菜单与
 * 偏好管理面。ContextMenu 添加菜单与本模块 allNodeTypes 共用此单一实现，防两侧漂移。
 * （写入口对墓碑宽松是文档明示的故意口径，不在本谓词管辖内。）
 */
export function isAddableNodeType(node: NodeTypeDef): boolean {
  return !node.hidden && !node._deprecated
}

const allNodeTypes = () => NODE_TYPES.filter(isAddableNodeType).map(node => node.type)

/** 管理面板的作用域分类：shared 词表的 dev 分类 ⟺ 模块注册节点（cli 系与 wf 系，102 类型中占 77，
 * 双向零泄漏——2026-11-13 审计；运行时 dyn 系也派生 dev）。 */
export const MODULE_NODE_CATEGORY = 'dev'

/**
 * 管理面板作用域谓词：仅模块注册节点可由用户勾选隐藏。
 * 平台原生节点（assetInput/pipelineOutput 等非 dev 分类 25 个）是画布骨架——引擎执行 sink、
 * 模板骨架、资产拖插/粘贴机制硬编码引用这些类型（Canvas.tsx/assetInsert/agentTemplates/engine
 * 共 50+ 引用点），不提供个人级隐藏（产品裁决：基础节点默认必有，不可取消）。
 * 运行时 dyn_* 节点随客户端上下线生灭（瞬态），不入管理列表；12-12 收缩起添加菜单也不展示。
 */
export function isUserManageableNodeType(category: string | undefined, isDynamic: boolean): boolean {
  return category === MODULE_NODE_CATEGORY && !isDynamic
}

export interface NodeMenuPreferences {
  enabledNodeTypes: string[]
  pinnedNodeTypes: string[]
  version: number
}

const defaults = (): NodeMenuPreferences => ({ enabledNodeTypes: allNodeTypes(), pinnedNodeTypes: [], version: 1 })

export function loadNodeMenuPreferences(): NodeMenuPreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(getStorageKey()) || '') as Partial<NodeMenuPreferences>
    const known = new Set(allNodeTypes())
    const enabledValues = Array.isArray(raw.enabledNodeTypes) ? raw.enabledNodeTypes.filter(type => typeof type === 'string' && known.has(type)) : []
    const enabled = enabledValues.length > 0 ? enabledValues : allNodeTypes()
    const pinned = Array.isArray(raw.pinnedNodeTypes) ? raw.pinnedNodeTypes.filter(type => typeof type === 'string' && enabled.includes(type)) : []
    return { enabledNodeTypes: enabled, pinnedNodeTypes: pinned, version: 1 }
  } catch { return defaults() }
}

// 每次本地偏好编辑递增：远端 GET 发起后若本地已编辑（epoch 变化），
// 晚到的远端快照必须丢弃，避免覆盖用户刚改的本地偏好。
let editEpoch = 0

export function getNodeMenuPreferencesEditEpoch(): number {
  return editEpoch
}

function writeLocalNodeMenuPreferences(preferences: NodeMenuPreferences) {
  // 隐私模式/配额满 setItem 会抛（审计 #5）：本地持久化尽力而为——失败时仅
  // 本次会话内丢失偏好，同步到远端的偏好仍可由 loadRemoteNodeMenuPreferences 恢复。
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify(preferences))
  } catch { /* localStorage remains the offline fallback */ }
}

export function saveNodeMenuPreferences(preferences: NodeMenuPreferences) {
  editEpoch += 1
  writeLocalNodeMenuPreferences(preferences)
}

export function resetNodeMenuPreferences() {
  const next = defaults()
  saveNodeMenuPreferences(next)
  return next
}

let pendingSyncPreferences: NodeMenuPreferences | null = null
let syncLoopPromise: Promise<void> | null = null

async function runSyncLoop(): Promise<void> {
  try {
    while (pendingSyncPreferences) {
      const preferences = pendingSyncPreferences
      pendingSyncPreferences = null
      // 未登录时跳过远程同步：localStorage 已有本地副本，避免无意义的 401 请求噪音。
      if (!useAuthStore.getState().token) continue
      // fetchWithAuth：401 时恢复会话并重试一次；credentials include 让跨子域刷新 Cookie 随行。
      const response = await fetchWithAuth(apiUrl('/api/user/node-menu'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(preferences),
      })
      if (!response.ok) throw new Error(`node menu sync failed: ${response.status}`)
    }
  } finally {
    syncLoopPromise = null
  }
}

/**
 * 串行同步远端偏好并合并最新：同一时刻至多一个 PUT 在途，期间的新编辑只保留最后一份，
 * 前一个 PUT 完成后再发；非 2xx（含刷新后仍 401）通过 Promise reject 暴露给调用方。
 */
export function syncNodeMenuPreferences(preferences: NodeMenuPreferences): Promise<void> {
  pendingSyncPreferences = preferences
  if (!syncLoopPromise) syncLoopPromise = runSyncLoop()
  return syncLoopPromise
}

export async function loadRemoteNodeMenuPreferences(): Promise<NodeMenuPreferences | null> {
  // 未登录时直接返回 null：前端会用 localStorage 默认值，不发请求避免 401 报错。
  if (!useAuthStore.getState().token) return null
  const epochAtStart = editEpoch
  try {
    const response = await fetchWithAuth(apiUrl('/api/user/node-menu'), { credentials: 'include' })
    if (!response.ok) return null
    // 远端响应期间用户已本地编辑：丢弃过期 GET，防止旧快照覆盖本地偏好。
    if (editEpoch !== epochAtStart) return null
    const body = await response.json() as { preferences?: Array<{ node_type: string; enabled: number; pinned: number; sort_order: number | null }> }
    if (editEpoch !== epochAtStart) return null
    if (!Array.isArray(body.preferences) || body.preferences.length === 0) return null
    const known = new Set(allNodeTypes())
    const rows = body.preferences.filter(row => known.has(row.node_type)).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    const enabledNodeTypes = rows.filter(row => row.enabled).map(row => row.node_type)
    if (enabledNodeTypes.length === 0) return null
    const next = { enabledNodeTypes, pinnedNodeTypes: rows.filter(row => row.pinned && row.enabled).map(row => row.node_type), version: 1 }
    writeLocalNodeMenuPreferences(next)
    return next
  } catch { return null }
}
