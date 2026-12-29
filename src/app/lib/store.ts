/**
 * SigmAgent auth store — Electron 宿主与 Web 独立运行统一实现（twin 两侧逐字等价）。
 *
 * Electron 环境（window.electronAPI?.sigAuth，兼容 window.sigAuth）：
 * - 主进程是唯一会话真源：init 取 sig:getSessionState 投影，订阅 sig:session-changed；
 *   投影只含 token 存在性/主进程推导的 user/serverUrl/登录态/签发代次，
 *   短期 access token 走极窄 sig:getAccessToken，refreshToken/localApiSecret 永不下发。
 * - 不再向主进程注入任意 user/token：persistSession 只回放本进程签发的 token。
 * - 401 刷新走主进程 single-flight sig:refresh，sessionGeneration 代次守卫保持有效。
 *
 * Web 独立运行（无桥）：保留原有 localStorage(user) + HttpOnly Cookie persist/restore。
 */
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { getApiBaseUrl } from './api-base'

type UserRole = 'superadmin' | 'admin' | 'material_admin' | 'user'

// 前端只根据后端签发的 role 控制显示；真正的超级管理员邮箱校验由 Worker 环境变量完成。

export interface User {
  id: string
  username: string
  email?: string
  role: UserRole
  team?: string
  must_change_password?: boolean
  storage_quota: number
  storage_used: number
  plan_id?: string
  subscription_status?: string
  subscription_renews_at?: string | null
  credits_balance?: number
  created_at?: string
  locale?: string
}

export type SessionRestoreResult = 'refreshed' | 'invalid' | 'temporary' | 'unavailable'

/** 主进程会话投影（与 sigHandlers.SessionProjection 契约一致，零原始凭据）。 */
export interface ElectronSessionProjection {
  ok?: boolean
  has_token: boolean
  logged_in: boolean
  user: Record<string, unknown> | null
  server_url: string
  session_generation: number
  has_refresh_token?: boolean
  access_expires_at?: number
  access_expired?: boolean
}

/** preload 暴露的单一 sigAuth 实现（宿主 electronAPI.sigAuth 与 window.sigAuth 同对象）。 */
export interface SigAuthBridge {
  getSessionState: () => Promise<ElectronSessionProjection>
  getAccessToken: () => Promise<string>
  persistSession: (token: string, refreshToken?: string) => Promise<{ ok: boolean; session_generation?: number; error?: string }>
  onSessionChanged?: (cb: (projection: ElectronSessionProjection) => void) => () => void
  refresh: () => Promise<{ ok: boolean; token?: string; error?: string; invalid?: boolean }>
  logout: () => Promise<{ ok: boolean }>
  clear: () => Promise<{ ok: boolean }>
  /** 第三方 OAuth 登录：弹窗走 worker /start，主进程拦截落地凭据并持久化。 */
  sigOauthLogin?: (provider: string) => Promise<{ ok: boolean; needs2FA?: boolean; tempToken?: string; token?: string; refreshToken?: string; user?: Record<string, unknown>; error?: string }>
  /** Web 账号密码登录（邮箱或用户名 + 密码，client_type=client） */
  sigPasswordLogin?: (account: string, password: string) => Promise<{ ok: boolean; needs2FA?: boolean; tempToken?: string; email?: string; token?: string; refreshToken?: string; user?: Record<string, unknown>; error?: string }>
  /** Web 账号注册：发送 QQ 邮箱验证码 */
  sigRegisterSendCode?: (email: string) => Promise<{ ok: boolean; devCode?: string; error?: string }>
  /** Web 账号注册并自动登录 */
  sigRegister?: (email: string, code: string, password: string) => Promise<{ ok: boolean; needs2FA?: boolean; tempToken?: string; email?: string; token?: string; refreshToken?: string; user?: Record<string, unknown>; error?: string }>
  /** 2FA 挑战完成 */
  sigComplete2fa?: (tempToken: string, code: string) => Promise<{ ok: boolean; token?: string; refreshToken?: string; user?: Record<string, unknown>; error?: string }>
}

declare global {
  interface Window {
    sigAuth?: SigAuthBridge
  }
}

interface AuthState {
  user: User | null
  token: string | null
  refreshToken: string | null
  /** Electron：主进程会话投影是否已水合（CanvasHost 挂载后 await 一次）。 */
  initialized: boolean
  /** Web：首次 restoreSession 尝试已落定（无论成败）。 */
  sessionBooted: boolean
  init: () => Promise<void>
  login: (token: string, user: User, refreshToken?: string) => void
  restoreSession: () => Promise<SessionRestoreResult>
  refreshSession: () => Promise<boolean>
  syncUser: () => Promise<boolean>
  logout: () => void
  clearLocalSession: () => void
  setUser: (user: User) => void
}

let refreshPromise: Promise<SessionRestoreResult> | null = null
let sessionGeneration = 0
let lastProjectionGeneration = -1
// 跨标签登出同步（安全加固）：logout/clear 广播清空，其它标签页不保留内存态 token/user。
const authBroadcast: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sig-auth-sync') : null
let initPromise: Promise<void> | null = null
let unsubscribeSessionChanged: (() => void) | null = null

function currentLocale(): string {
  return typeof document !== 'undefined' ? document.documentElement.lang || 'en-US' : 'en-US'
}

/** 仅当桥具备主进程会话投影能力时才进入 Electron 模式（避免 OAuth-only 部分桩误判）。 */
function bridge(): SigAuthBridge | null {
  if (typeof window === 'undefined') return null
  // renderer/env.d.ts 声明的 electronAPI 不含 sigAuth（契约门禁禁止改声明），
  // 故按运行时桥形状窄化读取；主入口为 window.electronAPI?.sigAuth。
  const host = window as unknown as { electronAPI?: { sigAuth?: SigAuthBridge } }
  const candidate = host.electronAPI?.sigAuth ?? window.sigAuth
  return candidate && typeof candidate.getSessionState === 'function' ? candidate : null
}

function normalizeProjectionUser(raw: Record<string, unknown> | null): User | null {
  if (!raw) return null
  const role = raw.role
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    username: typeof raw.username === 'string' ? raw.username : '',
    ...(typeof raw.email === 'string' ? { email: raw.email } : {}),
    role: role === 'superadmin' || role === 'admin' || role === 'material_admin' ? role : 'user',
    team: typeof raw.team === 'string' ? raw.team : '',
    must_change_password: Boolean(raw.must_change_password),
    storage_quota: Number(raw.storage_quota) || 0,
    storage_used: Number(raw.storage_used) || 0,
    ...(typeof raw.plan_id === 'string' ? { plan_id: raw.plan_id } : {}),
  }
}

/** 应用主进程会话投影（幂等；不旋转 refresh_token，不触碰 sessionGeneration 401 守卫）。 */
async function applyProjection(projection: ElectronSessionProjection, auth: SigAuthBridge): Promise<void> {
  if (!projection || typeof projection.session_generation !== 'number') return
  if (projection.session_generation === lastProjectionGeneration) return
  // C-112u-6：旧代次迟到投影不得覆盖已更新的会话状态
  if (projection.session_generation < lastProjectionGeneration) return
  const generation = sessionGeneration
  lastProjectionGeneration = projection.session_generation
  const user = normalizeProjectionUser(projection.user)
  if (!projection.logged_in || !projection.has_token) {
    if (sessionGeneration !== generation) return
    useAuthStore.setState({ user: null, token: null, refreshToken: null, initialized: true, sessionBooted: true })
    return
  }
  let token = ''
  try { token = await auth.getAccessToken() } catch { /* main 未就绪，仅水合 user */ }
  if (projection.session_generation !== lastProjectionGeneration || sessionGeneration !== generation) return
  useAuthStore.setState({
    user,
    token: token || null,
    refreshToken: null,
    initialized: true,
    sessionBooted: true,
  })
}

function attachElectronProjection(): void {
  if (typeof window === 'undefined' || unsubscribeSessionChanged) return
  const auth = bridge()
  if (!auth?.onSessionChanged) return
  unsubscribeSessionChanged = auth.onSessionChanged((projection) => {
    void applyProjection(projection, auth)
  })
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      refreshToken: null,
      initialized: false,
      sessionBooted: false,
      init: async () => {
        if (get().initialized) return
        if (initPromise) { await initPromise; return }
        initPromise = (async () => {
          attachElectronProjection()
          const b = bridge()
          if (!b) {
            set({ initialized: true, sessionBooted: true })
            return
          }
          try {
            const projection = await b.getSessionState()
            if (projection) await applyProjection(projection, b)
            set({ initialized: true })
          } catch {
            // C-112u-6：主进程未就绪时不置 initialized:true，保留重试机会
          }
        })()
        try { await initPromise } finally { initPromise = null }
      },
      login: (token, user, refreshToken) => {
        sessionGeneration += 1
        const b = bridge()
        if (b) {
          // Electron：只回放主进程签发的 token，不传 user、不自行持久化；
          // 主进程校验后广播 sig:session-changed 成为双栈共同真源。
          set({ token, user, refreshToken: null })
          void b.persistSession(token, refreshToken ?? '').catch(() => {})
          return
        }
        set({ token, user, refreshToken: refreshToken ?? null })
      },
      restoreSession: () => {
        if (refreshPromise) return refreshPromise
        // 记录会话代次：注销/重新登录后，in-flight refresh 响应不得再落盘（否则
        // 用户已点退出却会被迟到的响应悄悄复活会话）。与 SGS twin 同契约。
        const generation = sessionGeneration
        refreshPromise = (async (): Promise<SessionRestoreResult> => {
          const b = bridge()
          if (b) {
            try {
              const result = await b.refresh()
              if (sessionGeneration !== generation) return 'unavailable'
              if (result.ok && result.token) {
                set({ token: result.token, refreshToken: null, initialized: true, sessionBooted: true })
                // 以主进程投影补齐 user/代次，避免画布与宿主用户态漂移
                try {
                  const projection = await b.getSessionState()
                  if (projection && sessionGeneration === generation) {
                    lastProjectionGeneration = projection.session_generation
                    set({ user: normalizeProjectionUser(projection.user) })
                  }
                } catch { /* 投影暂不可用不影响已轮换 token */ }
                return 'refreshed'
              }
              // 只信 main 的 invalid 判别（401/403 过期）；离线/5xx 等瞬时失败= temporary，
              // 否则 TokenRefresh 定时器会把断网当成会话失效，抹掉与算力节点共用的凭据。
              return result.invalid ? 'invalid' : 'temporary'
            } catch {
              return 'temporary'
            }
          }
          // 浏览器独立运行 fallback：直接调 Worker refresh（cookie 通道）。
          const state = get()
          const legacyToken = state.refreshToken
          if (!legacyToken && !state.user) return 'unavailable'
          const base = getApiBaseUrl()
          // 跨标签单飞（Web Locks，2026-09-03）：多标签并发 /auth/refresh 会共用
          // 同一枚旧 HttpOnly Cookie 触发重放防御；不支持 Locks 时直接请求。
          const sendRefresh = (): Promise<Response> => fetch(`${base}/auth/refresh`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(legacyToken ? { Authorization: `Bearer ${legacyToken}` } : {}),
              'Accept-Language': currentLocale(),
            },
            body: JSON.stringify(legacyToken ? { refreshToken: legacyToken } : {}),
            credentials: 'include',
          })
          const locks = (navigator as Navigator & { locks?: { request<R>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<R>): Promise<R> } }).locks
          try {
            const response = locks
              ? await locks.request('sigmagent:auth-refresh', { mode: 'exclusive' }, sendRefresh)
              : await sendRefresh()
            if (response.status === 401 || response.status === 403) return state.user ? 'invalid' : 'unavailable'
            if (!response.ok) return 'temporary'
            const data = await response.json() as { token?: string }
            if (!data.token) return 'temporary'
            // 代次只由会话凭据判定：401 刷新在途期间 syncUser() 更新 user 属同一会话，
            // 不得据此丢弃刚轮换出的 token（旧 user 引用比较会把合法刷新作废）。
            if (sessionGeneration !== generation || get().token !== state.token || get().refreshToken !== state.refreshToken) return 'unavailable'
            set({ token: data.token, refreshToken: null })
            return 'refreshed'
          } catch {
            return 'temporary'
          } finally {
            if (!get().sessionBooted) set({ sessionBooted: true })
          }
        })()
        const current = refreshPromise
        return current.finally(() => { if (refreshPromise === current) refreshPromise = null })
      },
      refreshSession: async (): Promise<boolean> => (await get().restoreSession()) === 'refreshed',
      syncUser: async (): Promise<boolean> => {
        const token = get().token
        if (!token) return false
        const generation = sessionGeneration
        const initialUser = get().user
        try {
          const response = await fetch(`${getApiBaseUrl()}/auth/me`, {
            headers: { Authorization: `Bearer ${token}`, 'Accept-Language': currentLocale() },
            credentials: 'include',
          })
          if (!response.ok) return false
          const data = await response.json() as { user?: User }
          if (!data.user) return false
          // 慢响应可能跨过登出/换号/跨标签同步：会话已变更则丢弃，避免旧响应覆盖当前 user。
          if (sessionGeneration !== generation || get().token !== token || get().user !== initialUser) return false
          set({ user: data.user })
          return true
        } catch {
          return false
        }
      },
      logout: () => {
        sessionGeneration += 1
        const b = bridge()
        if (b) {
          void b.logout().catch(() => {})
        } else {
          const state = get()
          fetch(`${getApiBaseUrl()}/auth/logout`, {
            method: 'POST',
            headers: {
              Authorization: state.token ? `Bearer ${state.token}` : '',
              'Content-Type': 'application/json',
              'Accept-Language': currentLocale(),
            },
            body: JSON.stringify({ refreshToken: state.refreshToken }),
            credentials: 'include',
            keepalive: true,
          }).catch(() => {})
        }
        set({ user: null, token: null, refreshToken: null })
        try { authBroadcast?.postMessage({ type: 'logout' }) } catch { /* ignore */ }
      },
      clearLocalSession: () => {
        sessionGeneration += 1
        set({ user: null, token: null, refreshToken: null })
        try { authBroadcast?.postMessage({ type: 'logout' }) } catch { /* ignore */ }
        void bridge()?.clear().catch(() => {})
      },
      setUser: (user) => set({ user }),
    }),
    {
      name: 'sig-auth',
      // 只持久化 user（UI 需要）；token/refreshToken 一律不落 localStorage。
      partialize: (state) => ({ user: state.user }) as AuthState,
      storage: createJSONStorage(() => ({
        getItem: (name) => {
          try {
            const persisted = localStorage.getItem(name)
            if (persisted) {
              // 一次性净化历史版本：旧版把 token/refreshToken 明文持久化在此。
              // refresh 轮换机制使旧值早已失效，剥除后仅保留 user，防 XSS 读取残留。
              try {
                const parsed = JSON.parse(persisted) as { state?: Record<string, unknown> }
                if (parsed?.state && ('token' in parsed.state || 'refreshToken' in parsed.state)) {
                  const sanitized = JSON.stringify({ ...parsed, state: { user: parsed.state.user ?? null } })
                  localStorage.setItem(name, sanitized)
                  return sanitized
                }
              } catch { /* 非 JSON 结构原样返回 */ }
              return persisted
            }
            // 一次性迁移旧版本 sessionStorage 会话，避免升级后强制重新登录。
            const legacy = sessionStorage.getItem(name)
            if (!legacy) return null
            try {
              const parsed = JSON.parse(legacy) as { version?: number; state?: { user?: User | null } }
              const sanitized = JSON.stringify({ version: parsed.version ?? 0, state: { user: parsed.state?.user ?? null } })
              localStorage.setItem(name, sanitized)
              sessionStorage.removeItem(name)
              return sanitized
            } catch {
              sessionStorage.removeItem(name)
              return null
            }
          } catch { return null }
        },
        setItem: (name, value) => { try { localStorage.setItem(name, value) } catch { /* 隐私模式/存储满 */ } },
        removeItem: (name) => {
          try { localStorage.removeItem(name); sessionStorage.removeItem(name) } catch { /* 隐私模式 */ }
        },
      })),
    }
  )
)

attachElectronProjection()

if (authBroadcast) {
  authBroadcast.onmessage = (event: MessageEvent) => {
    if (event.data && event.data.type === 'logout') {
      sessionGeneration += 1
      useAuthStore.setState({ user: null, token: null, refreshToken: null })
    }
  }
}

const TEAM_NAMES: Record<string, string> = {
  delta_force: '三角洲',
  assault: '逆战',
  cod: '使命召唤',
  cf: '穿越火线',
  hong: '虹',
}

type TeamLabelResolver = (teamId: string) => string | undefined

export function teamName(id: string, fallback = '', resolveLabel?: TeamLabelResolver): string {
  const teamId = id.trim()
  if (!teamId) return fallback
  const resolved = resolveLabel?.(teamId)?.trim()
  if (resolved) return resolved
  return TEAM_NAMES[teamId] || teamId
}

export function isPrimarySuperAdmin(user: User | null): boolean {
  // 前端判断仅用于界面入口；API 权限仍由 Worker 的 JWT + D1 + SUPER_ADMIN_EMAIL 校验。
  // 🔒 超管邮箱不再硬编码进前端产物（打包后任何人可见 = 账号可枚举）：
  // Worker /api/auth/me 已保证 SUPER_ADMIN_EMAIL 对应账号始终返回 role='superadmin'，
  // 前端只需信任后端签发的 role。部署前请确认生产 Worker 已配置 SUPER_ADMIN_EMAIL。
  return user?.role === 'superadmin'
}

// 开发后门调试句柄：仅 dev 构建挂载（生产 bundle 零产物），供 AI Agent 浏览器
// 自动化在页面上下文直设登录态（配合 POST /api/auth/dev-master-login，见
// docs/DEV_ADMIN_ACCESS.md）。用法：
//   __sigAuthStore.getState().login(token, user)
if (import.meta.env && import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__sigAuthStore = useAuthStore
}
