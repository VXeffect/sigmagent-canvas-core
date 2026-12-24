/**
 * Canvas WS 消息路由纯函数——node_catalog/node_status/cmd_result 三族业务消息
 * 落 zustand store，连接状态族消息经 setConnectionStatus 上抛。
 *
 * 从 Canvas.tsx 4406-4478 的内联 onMessage 回调抽离。store 经 useNodeCatalogStore.getState()
 * 访问（zustand 惯例，非 React 绑定）；setConnectionStatus/翻译文案以 deps 注入可测试。
 */
import { isCatalogClientId, isCatalogProjectId, isCatalogRevision, useNodeCatalogStore, type DynamicNodeCatalogEntry } from '../lib/nodeCatalogStore'
import { getCanvasWs } from '../../glue/canvasWs'
import type { CanvasConnectionStatus } from '../components/CanvasToolbar'

export interface CanvasWsMessageDeps {
  setConnectionStatus: (next: CanvasConnectionStatus | ((prev: CanvasConnectionStatus) => CanvasConnectionStatus)) => void
  taskFailedLabel: string
}

export function routeCanvasWsMessage(message: Parameters<Parameters<ReturnType<typeof getCanvasWs>['onMessage']>[0]>[0], deps: CanvasWsMessageDeps): void {
  const { setConnectionStatus, taskFailedLabel } = deps
  const store = useNodeCatalogStore.getState()

  if (message.type === 'node_catalog:result' && message.catalog_request_stale !== true) {
    const clientId = isCatalogClientId(message.client_id) ? message.client_id : undefined
    if (message.status === 'ok' && isCatalogRevision(message.revision) && Array.isArray(message.nodes)) {
      store.setCatalog(message.revision, message.nodes as DynamicNodeCatalogEntry[], clientId)
      store.clearCatalogError(clientId)
      getCanvasWs().cancelCatalogRecheck(clientId)
      if (clientId) {
        // 单 client 目录：请求该 client 全部节点状态
        const ws = getCanvasWs()
        ws.requestNodeStatus(clientId, (message.nodes as Array<{ client_id?: unknown; project_id?: unknown }>)
          .filter((node) => node.client_id === clientId && typeof node.project_id === 'string')
          .map((node) => node.project_id as string))
      } else {
        // 全局目录：按 client 分组请求状态
        const projectIdsByClient = new Map<string, string[]>()
        for (const node of message.nodes as Array<{ client_id?: unknown; project_id?: unknown }>) {
          if (!isCatalogClientId(node.client_id) || typeof node.project_id !== 'string') continue
          const projectIds = projectIdsByClient.get(node.client_id) || []
          projectIds.push(node.project_id)
          projectIdsByClient.set(node.client_id, projectIds)
        }
        const ws = getCanvasWs()
        for (const [catalogClientId, projectIds] of projectIdsByClient) ws.requestNodeStatus(catalogClientId, projectIds)
      }
    } else {
      const error = message.error && typeof message.error === 'object' ? message.error as Record<string, unknown> : null
      store.setCatalogError(clientId, {
        code: typeof error?.code === 'string' ? error.code : 'NODE_CATALOG_FAILED',
        message: typeof error?.message === 'string' ? error.message : taskFailedLabel,
        retryable: true,
      })
      getCanvasWs().scheduleCatalogRecheck(clientId)
    }
  }
  if (message.type === 'node_status:result') {
    const clientId = isCatalogClientId(message.client_id) ? message.client_id : undefined
    if (message.status === 'ok' && clientId && Array.isArray(message.items)) {
      store.setStatuses(clientId, message.items)
      store.clearCatalogError(clientId)
    } else {
      store.setCatalogError(clientId, {
        code: 'NODE_STATUS_FAILED',
        message: taskFailedLabel,
        retryable: true,
      })
      // 有界自愈：状态刷新失败常见于瞬态 WS 抖动/客户端忙碌。若无退避重查，
      // 该错误会钉死到下一次被动刷新（11 分钟以上）或整页 reload。
      getCanvasWs().scheduleCatalogRecheck(clientId)
    }
  }
  if (message.type === 'cmd_result' && isCatalogProjectId(message.project_id)) {
    const error = message.error && typeof message.error === 'object' ? message.error as Record<string, unknown> : null
    if (message.status === 'failed' && error) {
      const code = typeof error.code === 'string' ? error.code : 'COMMAND_FAILED'
      const text = typeof error.message === 'string' ? error.message : taskFailedLabel
      const clientId = isCatalogClientId(message.client_id) ? message.client_id : undefined
      store.setError(message.project_id, {
        code,
        message: text,
        retryable: ['PROJECT_CATALOG_STALE', 'PROJECT_NOT_AVAILABLE', 'CLIENT_UNAVAILABLE', 'RESULT_TOO_LARGE', 'CONFIG_TIMEOUT'].includes(code),
      }, clientId)
    } else if (message.status === 'success') {
      const clientId = isCatalogClientId(message.client_id) ? message.client_id : undefined
      store.clearError(message.project_id, clientId)
    }
  }

  // ── 连接状态族 ──
  if (message.type === 'auth_ack' && message.status === 'ok') {
    setConnectionStatus({ state: 'connected', replayLimited: false })
  }
  else if (message.type === 'canvas:reconnecting') setConnectionStatus({ state: 'reconnecting', replayLimited: false, retryInMs: typeof message.retryInMs === 'number' ? message.retryInMs : null, attempt: typeof message.attempt === 'number' ? message.attempt : undefined })
  else if (message.type === 'canvas:disconnected') setConnectionStatus({ state: message.retryInMs != null ? 'reconnecting' : 'disconnected', replayLimited: false, retryInMs: typeof message.retryInMs === 'number' ? message.retryInMs : null })
  else if (message.type === 'canvas:reconnected') setConnectionStatus({ state: 'connected', replayLimited: false })
  else if (message.type === 'task:replay_snapshot_limit') setConnectionStatus((previous) => ({ ...previous, replayLimited: true }))
  else if (message.type === 'canvas:suspended') setConnectionStatus({ state: 'suspended' })
  else if (message.type === 'canvas:retry-paused') setConnectionStatus({ state: 'retry-paused' })
  else if (message.type === 'canvas:resumed') setConnectionStatus({ state: 'connecting' })
}
