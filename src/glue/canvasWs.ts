/**
 * canvasWs.ts — 画布测试节点用的 WebSocket 客户端（单例）。
 * 直连后端 /ws（dev: localhost:4873；生产: 同 host），带 token=dev-token&role=canvas。
 * 断线自动重连。提供 send() 与 onMessage()。
 */

import { useAuthStore } from '../app/lib/store'
import { isCatalogClientId, isCatalogProjectId, isCatalogRevision } from '../app/lib/nodeCatalogStore';
import { getWebSocketBaseUrl } from '../app/lib/api-base';



const CONFIG_REQUEST_ID_RE = /^[A-Za-z0-9_-]{1,100}$/

interface WsMessage {
  type?: string;
  from?: string;
  text?: string;
  ts?: number;
  [k: string]: unknown;
}

export type CanvasWsReasonCode =
  | 'LOGGED_OUT'
  | 'STALE_CONNECTION'
  | 'LOGIN_REQUIRED'
  | 'AUTH_SEND_FAILED'
  | 'PAGE_IDLE'
  | 'SESSION_REFRESHED'
  | 'AUTH_SERVICE_UNAVAILABLE'
  | 'SESSION_RECOVERY_RETRY'
  | 'AUTH_RECOVERY_FAILED'
  | 'NETWORK_INTERRUPTED'
  | 'HEARTBEAT_TIMEOUT'
  | 'CONNECTION_CLOSED'
  | 'RETRY_PAUSED'
  | 'RECONNECT_SCHEDULED'
  | 'RECONNECTED'
  | 'RESUMED'

export type CanvasWsReasonParams = Record<string, string | number | boolean>

export interface CanvasWsReasonMetadata {
  reasonCode: CanvasWsReasonCode
  reasonParams?: CanvasWsReasonParams
  /** Raw socket/provider detail, retained for diagnostics only. */
  reasonDiagnostic?: string
}

function connectionDiagnostic(value: unknown): string | undefined {
  if (typeof value === 'string') return value.slice(0, 2000) || undefined
  if (value instanceof Error) return value.message.slice(0, 2000) || undefined
  return value == null ? undefined : String(value).slice(0, 2000)
}

function connectionReason(reasonCode: CanvasWsReasonCode, diagnostic?: unknown, reasonParams?: CanvasWsReasonParams): CanvasWsReasonMetadata {
  const reasonDiagnostic = connectionDiagnostic(diagnostic)
  return {
    reasonCode,
    ...(reasonParams ? { reasonParams } : {}),
    ...(reasonDiagnostic ? { reasonDiagnostic } : {}),
  }
}

function closeReasonCode(code: number): CanvasWsReasonCode {
  if (code === 1006) return 'NETWORK_INTERRUPTED'
  if (code === 4004) return 'HEARTBEAT_TIMEOUT'
  return 'CONNECTION_CLOSED'
}

class CanvasWs {
  private ws: WebSocket | null = null;
  private listeners = new Set<(m: WsMessage) => void>();
  private url: string;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private replayCursor = 0;
  private nodeCatalogRevision = '0';
  private nodeCatalogRevisions = new Map<string, string>();
  private requestedCatalogRevisions = new Map<string, string>();
  private catalogRequestSequence = 0;
  private latestCatalogRequests = new Map<string, number>();
  private pendingCatalogRequests = new Map<string, { clientId?: string; sequence: number }>();
  private pendingConfigRequests = new Map<string, { message: WsMessage; retried: boolean }>();
  private authenticated = false;
  private lifecycleSuspended = false;
  private retryPaused = false;
  private protectedWork = false;
  private consecutiveFailures = 0;
  private pageActive = true;

  constructor() {
    // 与 HTTP API 共用同一套生产/本地地址配置，避免 Pages 环境变量导致 WS 和 API 指向不同服务。
    this.url = `${getWebSocketBaseUrl()}/ws?room=default&channel=user`;
    // 登录（token 从无到有）后自动连接，无需用户先手动操作；登出则断开且不再重连。
    useAuthStore.subscribe((state, prev) => {
      // 服务端支持 auth_refresh 原地续期（compute-room.ts）：同一连接出示新 token，
      // 避免 15min access token 过期时被 4003 踢断→整页恢复路径。仅当已认证且
      // token 有值轮换（t1→t2，非登出）时发送；失败静默——4003 兜底路径仍在。
      if (state.token && prev.token && state.token !== prev.token && this.authenticated && this.ws) {
        this.sendOn(this.ws, { type: 'auth_refresh', token: state.token });
        return;
      }
      if (state.token && !prev.token) {
        this.loggedOut = false;
        this.lifecycleSuspended = false;
        this.retryPaused = false;
        this.consecutiveFailures = 0;
        this.clearReconnect();
        if (!this.ws) this.connect();
      } else if (!state.token && prev.token) {
        this.loggedOut = true;
        this.authenticated = false;
        this.reconnectAttempts = 0;
        this.clearReconnect();
        this.pendingCatalogRequests.clear();
        this.latestCatalogRequests.clear();
        this.catalogRequestSequence = 0;
        this.listeners.forEach((listener) => listener({
          type: 'canvas:disconnected',
          code: 4001,
          reason: 'logged out',
          ...connectionReason('LOGGED_OUT', 'logged out', { closeCode: 4001 }),
          authenticated: false,
          ts: Date.now(),
        }));
        this.pendingConfigRequests.clear();
        this.replayCursor = 0;
        this.nodeCatalogRevision = '0';
        this.nodeCatalogRevisions.clear();
        this.requestedCatalogRevisions.clear();
        for (const entry of this.catalogRecheck.values()) clearTimeout(entry.timer);
        this.catalogRecheck.clear();
        // 目录防抖窗口（含 trailing timer）同样是会话状态：不清会让快速登出→重登
        // 命中残留 lastSentAt，把新会话 auth_ack 的首次目录请求合并进尾沿而非 leading 立即发。
        this.clearCatalogDebounceState();
        const socket = this.ws;
        this.ws = null;
        if (socket) {
          socket.onopen = null;
          socket.onmessage = null;
          socket.onclose = null;
          socket.onerror = null;
          socket.close(4001, 'logged out');
        }
      }
    });
    this.connect();
  }

  private emitConnectionEvent(data: Record<string, unknown>): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sigmagent:canvas-ws', { detail: data }));
  }

  private connect() {
    if (this.loggedOut || this.lifecycleSuspended || this.retryPaused) return;
    try {
      // 未登录时无 token，重连只会反复 4003——先进入待命，登录后自动连接。
      if (!useAuthStore.getState().token) {
        this.ws = null;
        this.clearReconnect();
        return;
      }
      // 已有连接（如重连定时器触发）则先关闭，避免孤儿 socket 覆盖新连接。
      if (this.ws && this.ws.readyState !== WebSocket.CLOSED) {
        this.ws.onclose = null;
        this.ws.close();
        this.ws = null;
      }
      const socket = new WebSocket(this.url);
      this.ws = socket;
      this.authenticated = false;
      let authAcked = false;
      socket.onopen = () => {
        if (this.ws !== socket) { socket.close(4001, 'stale connection'); return; }
        const token = useAuthStore.getState().token;
        if (!token || this.loggedOut) { socket.close(4003, 'login required'); return; }
        const replaySince = this.replayCursor > 0 ? this.replayCursor : undefined;
        if (!this.sendOn(socket, { type: 'auth', token, ...(replaySince ? { replay_since: replaySince } : {}) })) socket.close(4000, 'auth send failed');
      };
      socket.onmessage = (e) => {
        if (this.ws !== socket) return;
        try {
          let m = JSON.parse(e.data) as WsMessage;
          if (typeof m.event_id === 'number' && Number.isSafeInteger(m.event_id) && m.event_id > this.replayCursor) {
            this.replayCursor = m.event_id;
          }
          if (m.type === 'node_catalog:result' && typeof m.request_id === 'string') {
            const request = this.pendingCatalogRequests.get(m.request_id);
            this.pendingCatalogRequests.delete(m.request_id);
            if (request) {
              const scope = request.clientId || '*';
              const isLatest = this.latestCatalogRequests.get(scope) === request.sequence;
              m = {
                ...m,
                ...(request.clientId && typeof m.client_id !== 'string' ? { client_id: request.clientId } : {}),
                ...(isLatest ? {} : { catalog_request_stale: true }),
              };
            }
          }
          if (m.type === 'ping') {
            this.sendOn(socket, { type: 'pong' });
            this.emitConnectionEvent({ type: 'ping', ts: Date.now() });
          }
          if (m.type === 'auth_ack' && m.status === 'ok') {
            if (typeof m.replay_cursor === 'number' && Number.isSafeInteger(m.replay_cursor) && m.replay_cursor >= 0) {
              this.replayCursor = m.replay_cursor;
            }
            authAcked = true;
            this.authenticated = true;
            this.reconnectAttempts = 0;
            this.consecutiveFailures = 0;
            this.retryPaused = false;
            this.emitConnectionEvent({ type: 'auth_ack', status: 'ok', ts: Date.now() });
            const wasReconnected = this.notified;
            if (wasReconnected) {
              this.notified = false;
              this.emitConnectionEvent({ type: 'reconnected', reason: 'RECONNECTED', ...connectionReason('RECONNECTED'), ts: Date.now() });
            }
            // 首连与重连都请求一次能力目录：client 在 user WS 建立前注册时，
            // node_catalog:changed 推送会被错过，若只在重连时拉取，画布上的
            // Local 节点将永远拿不到 catalog（运行按钮保持禁用）。
            this.nodeCatalogRevision = '0';
            this.nodeCatalogRevisions.clear();
            this.requestedCatalogRevisions.clear();
            this.requestNodeCatalog();
            if (wasReconnected) {
              this.listeners.forEach((l) => l({ type: 'canvas:reconnected', reason: 'RECONNECTED', ...connectionReason('RECONNECTED'), ts: Date.now() }));
            }
          }
          if (m.type === 'cmd_result' && typeof m.request_id === 'string') {
            const pending = this.pendingConfigRequests.get(m.request_id);
            const error = m.error && typeof m.error === 'object' ? m.error as Record<string, unknown> : null;
            if (m.status === 'failed' && error?.code === 'PROJECT_CATALOG_STALE' && pending && !pending.retried) {
              pending.retried = true;
              this.pendingConfigRequests.set(m.request_id, pending);
              this.requestedCatalogRevisions.clear();
              this.requestNodeCatalog(typeof pending.message.client_id === 'string' ? pending.message.client_id : undefined);
            } else if (m.status !== 'failed' || !pending || pending.retried) {
              this.pendingConfigRequests.delete(m.request_id);
            }
          }
          if (m.type === 'node_catalog:result' && m.catalog_request_stale !== true && m.status === 'ok' && isCatalogRevision(m.revision)) {
            const clientId = isCatalogClientId(m.client_id) ? m.client_id : undefined;
            const hasClientRevisions = m.client_revisions !== undefined
              && typeof m.client_revisions === 'object'
              && !Array.isArray(m.client_revisions);
            const revisions = hasClientRevisions ? m.client_revisions as Record<string, unknown> : {};
            const validRevisions = new Map<string, string>();
            for (const [revisionClientId, revision] of Object.entries(revisions)) {
              if (isCatalogClientId(revisionClientId) && isCatalogRevision(revision)) {
                validRevisions.set(revisionClientId, revision);
              }
            }
            if (clientId) {
              if (hasClientRevisions) {
                const revision = validRevisions.get(clientId);
                if (revision) this.nodeCatalogRevisions.set(clientId, revision);
                else this.nodeCatalogRevisions.delete(clientId);
              } else {
                this.nodeCatalogRevisions.set(clientId, m.revision);
              }
              this.requestedCatalogRevisions.delete(clientId);
            } else {
              this.nodeCatalogRevision = m.revision;
              this.requestedCatalogRevisions.clear();
              if (hasClientRevisions) {
                for (const revisionClientId of this.nodeCatalogRevisions.keys()) {
                  if (!validRevisions.has(revisionClientId)) this.nodeCatalogRevisions.delete(revisionClientId);
                }
              }
            }
            for (const [revisionClientId, revision] of validRevisions) {
              this.nodeCatalogRevisions.set(revisionClientId, revision);
            }
            this.emitConnectionEvent({ type: 'node_catalog:updated', revision: m.revision, ts: Date.now() });
            for (const [requestId, pending] of this.pendingConfigRequests) {
              if (!pending.retried) continue;
              const pendingClientId = typeof pending.message.client_id === 'string' ? pending.message.client_id : undefined;
              if (hasClientRevisions && pendingClientId && !validRevisions.has(pendingClientId)) {
                this.pendingConfigRequests.delete(requestId);
                this.listeners.forEach((listener) => listener({
                  type: 'cmd_result',
                  cmd_type: pending.message.type === 'config:set' ? 'cmd_config_patch' : 'cmd_config_read',
                  status: 'failed',
                  client_id: pendingClientId,
                  project_id: pending.message.project_id,
                  request_id: requestId,
                  error: { code: 'PROJECT_NOT_AVAILABLE', message: 'Project is not available on this client' },
                }));
                continue;
              }
              const retryRevision = this.getNodeCatalogRevision(pendingClientId);
              const retryMessage = { ...pending.message, catalog_revision: retryRevision };
              pending.message = retryMessage;
              this.pendingConfigRequests.set(requestId, pending);
              this.sendOn(socket, retryMessage);
            }
          }
          if (m.type === 'node_catalog:result' && m.catalog_request_stale !== true && m.status !== 'ok') {
            const clientId = isCatalogClientId(m.client_id) ? m.client_id : undefined;
            const error = m.error && typeof m.error === 'object' ? m.error as Record<string, unknown> : null;
            const errorCode = typeof error?.code === 'string' ? error.code : 'NODE_CATALOG_FAILED';
            const errorMessage = typeof error?.message === 'string' ? error.message : typeof m.error === 'string' ? m.error : 'Local 能力目录刷新失败';
            for (const [requestId, pending] of this.pendingConfigRequests) {
              if (!pending.retried) continue;
              const pendingClientId = typeof pending.message.client_id === 'string' ? pending.message.client_id : undefined;
              if (clientId && pendingClientId !== clientId) continue;
              this.pendingConfigRequests.delete(requestId);
              this.listeners.forEach((listener) => listener({
                type: 'cmd_result',
                cmd_type: pending.message.type === 'config:set' ? 'cmd_config_patch' : 'cmd_config_read',
                status: 'failed',
                client_id: pendingClientId,
                project_id: pending.message.project_id,
                request_id: requestId,
                error: { code: errorCode, message: errorMessage },
              }));
            }
          }
          if (m.type === 'node_catalog:changed' && typeof m.revision === 'string' && authAcked) {
            const clientId = isCatalogClientId(m.client_id) ? m.client_id : undefined;
            const scope = clientId || '*';
            if (m.revision === this.requestedCatalogRevisions.get(scope)) return;
            this.requestedCatalogRevisions.set(scope, m.revision);
            if (clientId) this.nodeCatalogRevisions.set(clientId, m.revision);
            this.requestNodeCatalog(clientId);
          }
          this.listeners.forEach((l) => l(m));
        } catch {
          /* ignore non-json */
        }
      };
      socket.onclose = (event) => {
        if (this.ws !== socket) return;
        this.ws = null;
        this.authenticated = false;
        if (this.lifecycleSuspended) {
          this.emitConnectionEvent({ type: 'suspended', reason: 'PAGE_IDLE', ...connectionReason('PAGE_IDLE', 'page idle'), ts: Date.now() });
          this.listeners.forEach((l) => l({ type: 'canvas:suspended', reason: 'PAGE_IDLE', ...connectionReason('PAGE_IDLE', 'page idle'), ts: Date.now() }));
          return;
        }
        this.failPendingRequestsOnClose();
        if (!useAuthStore.getState().token || this.loggedOut) return;
        const code = event?.code ?? 1006;
        const eventReason = event?.reason || '';
        // 4003 表示 token 无效、账号失效或会话被撤销，继续重连不会恢复，
        // 清理本地会话并回到登录页，避免生产环境永久显示“重连中”。
        if (code === 4003) {
          this.reconnectAttempts = 0;
          this.clearReconnect();
          if (this.recoveringSession) return;
          this.recoveringSession = true;
          const sessionBeforeRecovery = useAuthStore.getState()
          const tokenBeforeRecovery = sessionBeforeRecovery.token
          const userBeforeRecovery = sessionBeforeRecovery.user
          const recover = async () => {
            const current = useAuthStore.getState()
            const result = tokenBeforeRecovery === current.token && userBeforeRecovery === current.user
              ? await current.restoreSession()
              : 'unavailable';
            this.recoveringSession = false
            if (result === 'refreshed') {
              this.notified = false;
              const metadata = connectionReason('SESSION_REFRESHED', 'token refreshed', { closeCode: code });
              this.emitConnectionEvent({ type: 'reconnecting', reason: 'token refreshed', ...metadata, attempt: 0, retryInMs: 0, ts: Date.now() });
              this.listeners.forEach((l) => l({ type: 'canvas:reconnecting', reason: 'token refreshed', ...metadata, attempt: 0, retryInMs: 0, ts: Date.now() }));
              this.connect();
            } else if (result === 'temporary') {
              const delay = this.scheduleReconnect('AUTH_SERVICE_UNAVAILABLE', 'authentication service temporarily unavailable', { closeCode: code });
              const metadata = connectionReason('AUTH_SERVICE_UNAVAILABLE', 'authentication service temporarily unavailable', { closeCode: code });
              this.emitConnectionEvent({ type: 'disconnected', code, reason: 'AUTH_SERVICE_UNAVAILABLE', ...metadata, authenticated: authAcked, retryInMs: delay, ts: Date.now() });
              this.listeners.forEach((l) => l({ type: 'canvas:disconnected', code, reason: 'AUTH_SERVICE_UNAVAILABLE', ...metadata, wasClean: false, authenticated: authAcked, retryInMs: delay, ts: Date.now() }));
            } else if (result === 'invalid') {
              this.notified = false;
              useAuthStore.getState().clearLocalSession();
            } else {
              const delay = this.scheduleReconnect('SESSION_RECOVERY_RETRY', 'session recovery state changed', { closeCode: code });
              const metadata = connectionReason('SESSION_RECOVERY_RETRY', 'session recovery state changed', { closeCode: code });
              this.emitConnectionEvent({ type: 'disconnected', code, reason: 'SESSION_RECOVERY_RETRY', ...metadata, authenticated: authAcked, retryInMs: delay, ts: Date.now() });
            }
          };
          void recover().catch((error) => {
            this.recoveringSession = false;
            const delay = this.scheduleReconnect('AUTH_RECOVERY_FAILED', error, { closeCode: code });
            const metadata = connectionReason('AUTH_RECOVERY_FAILED', error, { closeCode: code });
            this.emitConnectionEvent({ type: 'disconnected', code, reason: 'AUTH_RECOVERY_FAILED', ...metadata, authenticated: authAcked, retryInMs: delay, ts: Date.now() });
          });
          return;
        }
        const reasonCode = closeReasonCode(code);
        const reasonMetadata = connectionReason(reasonCode, eventReason, { closeCode: code, wasClean: event?.wasClean ?? false });
        this.consecutiveFailures += 1;
        const shouldPauseRetries = this.consecutiveFailures >= 5 && !this.protectedWork && this.pendingConfigRequests.size === 0;
        if (shouldPauseRetries) {
          this.retryPaused = true;
          this.clearReconnect();
          const pausedMetadata = connectionReason('RETRY_PAUSED', eventReason, { closeCode: code, failures: this.consecutiveFailures });
          this.emitConnectionEvent({ type: 'retry-paused', code, reason: 'RETRY_PAUSED', ...pausedMetadata, failures: this.consecutiveFailures, ts: Date.now() });
          this.listeners.forEach((l) => l({ type: 'canvas:retry-paused', code, reason: 'RETRY_PAUSED', ...pausedMetadata, failures: this.consecutiveFailures, ts: Date.now() }));
          this.notified = true;
          return;
        }
        const delay = this.scheduleReconnect(reasonCode, eventReason, { closeCode: code });
        this.emitConnectionEvent({ type: 'disconnected', code, reason: reasonCode, ...reasonMetadata, authenticated: authAcked, retryInMs: delay, ts: Date.now() });
        this.listeners.forEach((l) => l({
          type: 'canvas:disconnected',
          code,
          reason: reasonCode,
          ...reasonMetadata,
          wasClean: event?.wasClean ?? false,
          authenticated: authAcked,
          retryInMs: delay,
          ts: Date.now(),
        }));
        this.notified = true;

      };
      socket.onerror = () => {
        if (this.ws === socket) socket.close();
      };
    } catch {
      if (!useAuthStore.getState().token || this.loggedOut) return;
      this.scheduleReconnect();
      this.notified = true
    }
  }

  private notified = false;
  private loggedOut = false;
  private recoveringSession = false;

  private clearReconnect() {
    if (!this.retry) return;
    clearTimeout(this.retry);
    this.retry = null;
  }

  private scheduleReconnect(reasonCode: CanvasWsReasonCode = 'RECONNECT_SCHEDULED', diagnostic?: unknown, reasonParams?: CanvasWsReasonParams): number | null {
    if (this.retry || this.loggedOut || this.lifecycleSuspended || this.retryPaused || !useAuthStore.getState().token) return null;
    // 指数退避 + 抖动：2s → 4s → 8s → … 上限 30s，避免服务器恢复时被重连风暴
    // 打垮；+/-20% 随机抖动防止多客户端同步重连。
    const base = Math.min(2000 * 2 ** this.reconnectAttempts, 30000);
    const jitter = base * 0.2 * (Math.random() * 2 - 1);
    const delay = Math.max(500, Math.round(base + jitter));
    this.reconnectAttempts += 1;
    const retry = setTimeout(() => {
      if (this.retry !== retry) return;
      this.retry = null;
      if (!this.loggedOut && !this.lifecycleSuspended && !this.retryPaused && useAuthStore.getState().token) this.connect();
    }, delay);
    this.retry = retry;
    const metadata = connectionReason(reasonCode, diagnostic, { ...(reasonParams || {}), attempt: this.reconnectAttempts, retryInMs: delay });
    this.emitConnectionEvent({ type: 'reconnecting', reason: reasonCode, ...metadata, attempt: this.reconnectAttempts, retryInMs: delay, ts: Date.now() });
    this.listeners.forEach((l) => l({ type: 'canvas:reconnecting', reason: reasonCode, ...metadata, attempt: this.reconnectAttempts, retryInMs: delay, ts: Date.now() }));
    return delay;
  }

  /** 断线即本地终态（2026-12-19 F4）：close 路径此前只静默 clear 在途 config/catalog
   *  请求，发起方只能干等服务器的 60s CONFIG_TIMEOUT 闹钟兜底（dev-local 永不触发、
   *  生产也偏晚）。这里对每个在途条目合成一条与服务器同构的失败回执（cmd_result /
   *  node_catalog:result，code=WS_UNAVAILABLE——nodePresentation 的等待分类已有该码）
   *  广播给 listeners 后再清空；正常回执走 onmessage 路径不经此处，行为不变。 */
  private failPendingRequestsOnClose(): void {
    for (const [requestId, pending] of this.pendingCatalogRequests) {
      this.listeners.forEach((listener) => listener({
        type: 'node_catalog:result',
        request_id: requestId,
        status: 'error',
        ...(pending.clientId ? { client_id: pending.clientId } : {}),
        nodes: [],
        error: { code: 'WS_UNAVAILABLE', message: 'WebSocket connection closed before the catalog response arrived' },
      }));
    }
    this.pendingCatalogRequests.clear();
    for (const [requestId, pending] of this.pendingConfigRequests) {
      this.listeners.forEach((listener) => listener({
        type: 'cmd_result',
        cmd_type: pending.message.type === 'config:set' ? 'cmd_config_patch' : 'cmd_config_read',
        status: 'failed',
        client_id: typeof pending.message.client_id === 'string' ? pending.message.client_id : undefined,
        project_id: pending.message.project_id,
        request_id: requestId,
        error: { code: 'WS_UNAVAILABLE', message: 'WebSocket connection closed before the result arrived' },
      }));
    }
    this.pendingConfigRequests.clear();
  }

  private sendOn(socket: WebSocket, msg: WsMessage): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify({ ts: Date.now(), ...msg }));
      return true;
    } catch {
      return false;
    }
  }

  isAuthenticated(): boolean {
    return this.authenticated && this.ws?.readyState === WebSocket.OPEN;
  }

  setProtectedWork(protectedWork: boolean): void {
    if (this.protectedWork === protectedWork) return;
    this.protectedWork = protectedWork;
    if (!protectedWork && !this.pageActive) this.suspendIfIdle();
  }

  setPageActive(active: boolean): void {
    this.pageActive = active;
    if (active) {
      const wasPaused = this.lifecycleSuspended || this.retryPaused;
      this.lifecycleSuspended = false;
      this.retryPaused = false;
      this.consecutiveFailures = 0;
      this.clearReconnect();
      if (wasPaused) {
        const metadata = connectionReason('RESUMED')
        this.emitConnectionEvent({ type: 'resumed', ...metadata, ts: Date.now() });
        this.listeners.forEach((l) => l({ type: 'canvas:resumed', ...metadata, ts: Date.now() }));
      }
      if (!this.ws && !this.loggedOut && useAuthStore.getState().token) this.connect();
      return;
    }
    this.suspendIfIdle();
  }

  private suspendIfIdle(): void {
    if (this.pageActive || this.protectedWork || this.pendingCatalogRequests.size > 0 || this.pendingConfigRequests.size > 0) return;
    this.lifecycleSuspended = true;
    // idle 挂起也是会话边界：防抖状态不得带入恢复后的新连接（同登出清理）
    this.clearCatalogDebounceState();
    this.clearReconnect();
    const socket = this.ws;
    if (socket && socket.readyState !== WebSocket.CLOSED) socket.close(1000, 'page idle');
  }

  send(msg: WsMessage) {
    // 登录后才首次连接；页面休眠或重连熔断时禁止隐式建连。
    if (this.lifecycleSuspended || this.retryPaused) return false;
    if (!this.ws && !this.retry && !this.loggedOut && useAuthStore.getState().token) this.connect();
    return this.ws ? this.sendOn(this.ws, msg) : false;
  }

  onMessage(cb: (m: WsMessage) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getNodeCatalogRevision(clientId?: string): string {
    return (clientId ? this.nodeCatalogRevisions.get(clientId) : undefined) || this.nodeCatalogRevision;
  }

  /** 目录刷新防抖（2026-09-14）：画布加载/批量 Retry 时多节点几乎同时各发一次
   *  node_catalog:get，而重注册/心跳窗口恰是服务端目录覆写的脆弱期——请求撞进窗口
   *  会拿到瞬态目录并在前端驻留为 Unknown node。首发展 Leading + 窗口内 Trailing
   *  合并（1.5s）：单个请求立即发出（行为不变），窗口内的后续请求合并为尾沿一次；
   *  全部调用方均为 fire-and-forget，防抖不改变外部契约。 */
  private static readonly CATALOG_DEBOUNCE_MS = 1500
  private catalogDebounce = new Map<string, { lastSentAt: number; timer?: ReturnType<typeof setTimeout>; pendingClientId?: string }>()

  /** 目录/状态自愈重查（2026-09-15）：node_status 一次失败曾把 catalogError 钉死到
   *  下一次成功或整页 reload——而 node_status 只在目录成功后被动触发一次，瞬态
   *  WS 抖动即让全部动态节点禁用 11 分钟以上。这里提供有界退避重查（5s/15s/30s
   *  ×3），成功后由路由层取消；重查耗尽则保留错误与 Retry 入口，不无限打扰。 */
  private catalogRecheck = new Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> }>()
  private static readonly CATALOG_RECHECK_DELAYS_MS = [5_000, 15_000, 30_000]

  scheduleCatalogRecheck(clientId?: string): void {
    const scope = clientId || '*'
    const previous = this.catalogRecheck.get(scope)
    if (previous) {
      if (previous.attempts >= CanvasWs.CATALOG_RECHECK_DELAYS_MS.length) return
      clearTimeout(previous.timer)
    }
    const attempts = (previous?.attempts ?? 0)
    const delayMs = CanvasWs.CATALOG_RECHECK_DELAYS_MS[attempts]
    const timer = setTimeout(() => {
      const entry = this.catalogRecheck.get(scope)
      if (entry) entry.attempts += 1
      this.requestNodeCatalog(clientId)
    }, delayMs)
    this.catalogRecheck.set(scope, { attempts, timer })
  }

  cancelCatalogRecheck(clientId?: string): void {
    const scope = clientId || '*'
    const entry = this.catalogRecheck.get(scope)
    if (entry) clearTimeout(entry.timer)
    this.catalogRecheck.delete(scope)
  }

  /** 清理目录防抖窗口（含 trailing timer）：登出与 idle 挂起都是会话边界，不清会让
   *  快速重登/恢复后的新会话 auth_ack 首次目录请求命中残留 lastSentAt 被合并进尾沿
   *  而非 leading 立即发（Local 节点在目录送达前保持禁用）。 */
  private clearCatalogDebounceState(): void {
    for (const entry of this.catalogDebounce.values()) { if (entry.timer) clearTimeout(entry.timer); }
    this.catalogDebounce.clear();
  }

  requestNodeCatalog(clientId?: string): boolean {
    if (clientId && !isCatalogClientId(clientId)) return false
    // 挂起期间的用户动作（节点 Retry/目录刷新）是明确的在場信号：先恢复连接
    // 再拉取。否则请求会在 send 前被静默丢弃——UI 上点了 Retry 却零发送、零
    // 反馈，目录直到下一次 auth_ack 前都无法恢复（2026-09-15 生产实证）。
    if (!this.loggedOut && (this.lifecycleSuspended || this.retryPaused)) this.setPageActive(true)
    const scope = clientId || '*'
    const now = Date.now()
    const state = this.catalogDebounce.get(scope)
    if (!state || now - state.lastSentAt >= CanvasWs.CATALOG_DEBOUNCE_MS) {
      this.flushNodeCatalogRequest(scope, clientId)
      return true
    }
    state.pendingClientId = clientId
    if (!state.timer) {
      state.timer = setTimeout(() => {
        const pending = state.pendingClientId
        this.catalogDebounce.delete(scope)
        if (state.timer) clearTimeout(state.timer)
        this.flushNodeCatalogRequest(scope, pending)
      }, CanvasWs.CATALOG_DEBOUNCE_MS - (now - state.lastSentAt))
    }
    return true
  }

  private flushNodeCatalogRequest(scope: string, clientId?: string): void {
    // 丢弃（登出/挂起）必须在打防抖时间戳之前：被丢弃的请求若也落了 lastSentAt，
    // 窗口内的后续合法重试会被合并到尾沿定时器——而定时器触发时同样被丢弃，
    // 表现为整个防抖窗口"吞"请求（2026-09-15 Retry 静默失效的帮凶）。
    if (this.loggedOut || this.lifecycleSuspended) return
    this.catalogDebounce.set(scope, { lastSentAt: Date.now() })
    const requestId = `catalog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const sequence = ++this.catalogRequestSequence
    const sent = this.send({
      type: 'node_catalog:get',
      request_id: requestId,
      ...(clientId ? { client_id: clientId } : {}),
    })
    if (sent) {
      this.latestCatalogRequests.set(scope, sequence)
      this.pendingCatalogRequests.set(requestId, { clientId, sequence })
    }
  }

  requestNodeStatus(clientId: string, projectIds: string[] = []): boolean {
    if (!isCatalogClientId(clientId)) return false
    const ids = [...new Set(projectIds.filter((projectId) => isCatalogProjectId(projectId)))].slice(0, 500)
    const requestId = `status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    return this.send({
      type: 'node_status:refresh',
      request_id: requestId,
      client_id: clientId,
      ...(ids.length > 0 ? { project_ids: ids } : {}),
    })
  }

  requestConfigRead(clientId: string, projectId: string, requestId = `config_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`): boolean {
    if (!isCatalogClientId(clientId) || !isCatalogProjectId(projectId) || !CONFIG_REQUEST_ID_RE.test(requestId)) return false
    const message: WsMessage = {
      type: 'config:get',
      request_id: requestId,
      client_id: clientId,
      project_id: projectId,
      catalog_revision: this.getNodeCatalogRevision(clientId),
    };
    const sent = this.send(message);
    if (sent && typeof message.request_id === 'string') this.pendingConfigRequests.set(message.request_id, { message, retried: false });
    return sent;
  }

  requestConfigPatch(clientId: string, projectId: string, patches: Record<string, unknown>, expectedVersion: number, description?: string, requestId = `config_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`): boolean {
    const patchPrototype = patches && typeof patches === 'object' ? Object.getPrototypeOf(patches) : null
    if (!isCatalogClientId(clientId) || !isCatalogProjectId(projectId) || !CONFIG_REQUEST_ID_RE.test(requestId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || !patches || typeof patches !== 'object' || Array.isArray(patches) || (patchPrototype !== Object.prototype && patchPrototype !== null)) return false
    const message: WsMessage = {
      type: 'config:set',
      request_id: requestId,
      client_id: clientId,
      project_id: projectId,
      patches,
      expected_version: expectedVersion,
      catalog_revision: this.getNodeCatalogRevision(clientId),
      ...(description ? { description } : {}),
    };
    const sent = this.send(message);
    if (sent && typeof message.request_id === 'string') this.pendingConfigRequests.set(message.request_id, { message, retried: false });
    return sent;
  }

  readyStateLabel(): string {
    if (!this.ws) return 'CLOSED';
    return ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][this.ws.readyState] ?? 'CLOSED';
  }
}

let inst: CanvasWs | null = null;
export function getCanvasWs(): CanvasWs {
  return inst ?? (inst = new CanvasWs());
}
