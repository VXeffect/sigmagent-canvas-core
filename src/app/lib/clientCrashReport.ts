import { getApiBaseUrl } from './api-base'
import { currentBuildId } from './chunkReload'
import { useAuthStore } from './store'

/**
 * React 渲染崩溃的专用上报出口（直连 /api/debug-log，不经 console）。
 *
 * 为什么必须独立于 console：生产构建 terser `drop_console: true` 会在**编译期删除**
 * 应用代码里所有 console.* 调用。ErrorBoundary.componentDidCatch 原先靠 console.error
 * 把崩溃喂给 main.tsx 的上报包装——这条链路在生产线上根本不存在（2026-12-06 实证：
 * 生产包里 componentDidCatch 只剩 setState；debug_logs 自 11-15 起零条浏览器崩溃记录，
 * 用户「缩放后页面发生错误」在服务端不留任何痕迹）。渲染崩溃是整页级故障，
 * 不能依赖一条会被构建器擦掉的副作用通道。
 *
 * 契约对齐 worker/src/debug-log.ts writeDebugLog：
 *   仅收 level=error；message ≤ 8000、stack ≤ 16000、url ≤ 2000、userAgent ≤ 500、
 *   extra ≤ 4000；非本地环境匿名 POST 一律 404（故无 token 时直接不上报）。
 * 服务端还有二次脱敏 + 同 message 节流 + 单 IP 200 条/小时限流；本模块在客户端先做
 * 同源脱敏与去重，避免把额度浪费在重复崩溃上。
 */

type ClientCrashKind = 'react-boundary' | 'node-boundary' | 'global-error' | 'unhandled-rejection'

interface ClientCrashInput {
  kind: ClientCrashKind
  error: unknown
  /** React componentDidCatch 的 info.componentStack（生产包里同样可用）。 */
  componentStack?: string | null
  /** 附加定位信息（节点类型、缩放级别等），必须是可 JSON 序列化的小对象。 */
  extra?: Record<string, unknown>
}

/** 与 main.tsx sanitizeDebugPayload 同源的三条脱敏规则（JWT / Bearer / URL 凭据参数）。 */
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g
const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/=]{8,}/gi
/** 敏感查询参数脱敏清单（单一真源，webVitals.ts 等 RUM 上报口共用）。 */
export const SENSITIVE_QUERY_KEYS = [
  'token', 'refreshToken', 'refresh_token', 'twofa', 'code',
  'access_token', 'id_token', 'api_key', 'apikey', 'debug_key', 'email',
] as const

const QUERY_TOKEN_RE = new RegExp(`([?&#])(${SENSITIVE_QUERY_KEYS.join('|')})=([^&\\s]+)`, 'gi')

export function sanitizeCrashText(text: string): string {
  return String(text)
    .replace(JWT_RE, '[redacted-jwt]')
    .replace(BEARER_RE, 'Bearer [redacted]')
    .replace(QUERY_TOKEN_RE, (_match, sep: string, name: string) => `${sep}${name}=[redacted]`)
}

const MESSAGE_LIMIT = 600
const STACK_LIMIT = 6000
const COMPONENT_STACK_FRAMES = 14
const DEDUPE_MS = 30_000
const SESSION_LIMIT = 10

const recentReports = new Map<string, number>()
let sessionReports = 0

export function describeCrashError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name || 'Error'
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; name?: unknown }
    if (typeof record.message === 'string' && record.message) return record.message
    if (typeof record.name === 'string' && record.name) return record.name
  }
  return String(error)
}

/** 纯源码定位项：生产包里的匿名组件没有名字，React 只给出 `https://站点/assets/chunk-x.js:1:106268`。 */
const SOURCE_LOCATION_RE = /^(?:[a-z][a-z0-9+.-]*:\/\/[^\s/]*(?:\/[^\s/]*)*\/)?([^/\s:]+\.m?js:\d+:\d+)$/i

/**
 * React componentStack 形如 `"\n    at Card\n    at div\n    at NodeShell (http…)"`。
 * 只保留组件名、丢掉源码 URL，既压体积又避免把构建产物地址写进日志。
 * 生产包里匿名组件的位置项只留 chunk 文件名+偏移（它指明是哪个懒加载块，有定位价值），站点来源丢掉。
 */
export function summarizeComponentStack(stack: string | null | undefined): string[] {
  if (!stack) return []
  const names: string[] = []
  for (const rawLine of stack.split('\n')) {
    const line = rawLine.trim()
    if (!line.startsWith('at ')) continue
    // 取到第一个 " (" 之前；匿名组件形如 at Card (http…) / at div
    let name = line.slice(3).replace(/\s+\(.*\)$/, '').trim()
    const location = SOURCE_LOCATION_RE.exec(name)
    if (location) name = location[1]
    if (name && names[names.length - 1] !== name) names.push(name)
    if (names.length >= COMPONENT_STACK_FRAMES) break
  }
  return names
}

export function resetClientCrashReporterForTest(): void {
  recentReports.clear()
  sessionReports = 0
}

/** 上报一次渲染崩溃；返回是否真的发出了请求（被去重/无凭据/无 fetch 环境时为 false）。 */
export function reportClientCrash(input: ClientCrashInput): boolean {
  try {
    // 非本地环境的匿名 POST 会被 Worker 404 拒收，直接省一次请求；
    // 先做环境/凭据判定，再去重——否则无凭据的调用会白白占用去重窗口。
    const token = useAuthStore.getState().token
    if (!token) return false
    if (typeof window === 'undefined' || typeof fetch !== 'function') return false
    const message = describeCrashError(input.error)
    const build = currentBuildId()
    const dedupeKey = `${input.kind}:${build}:${message.slice(0, 160)}`
    const now = Date.now()
    if (sessionReports >= SESSION_LIMIT) return false
    const last = recentReports.get(dedupeKey) || 0
    if (now - last < DEDUPE_MS) return false
    recentReports.set(dedupeKey, now)
    sessionReports++
    const stack = input.error instanceof Error && input.error.stack ? input.error.stack : ''
    const extra: Record<string, unknown> = {
      kind: input.kind,
      build,
      components: summarizeComponentStack(input.componentStack),
      ...(input.extra || {}),
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }
    const locale = document.documentElement.lang
    if (locale) headers['Accept-Language'] = locale
    void fetch(`${getApiBaseUrl()}/debug-log`, {
      method: 'POST',
      headers,
      // keepalive：崩溃后用户往往立刻点「重新加载」，普通 fetch 会被导航取消。
      body: JSON.stringify({
        level: 'error',
        message: sanitizeCrashText(`[${input.kind} build=${build}] ${message}`).slice(0, MESSAGE_LIMIT),
        stack: stack ? sanitizeCrashText(stack).slice(0, STACK_LIMIT) : undefined,
        url: sanitizeCrashText(`${window.location.pathname}${window.location.search}`),
        userAgent: navigator.userAgent,
        extra,
      }),
      keepalive: true,
    }).catch(() => undefined)
    return true
  } catch {
    return false
  }
}
