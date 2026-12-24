/**
 * 自动保存生成结果到资产库
 * 抽离自 Canvas.tsx 以减少主组件文件体积（P0-7 拆分）
 */
import { saveResult, cloneUrlToAssets } from '../lib/api'
import { isInternalWoaAsset } from '../lib/api'
import { getFileUrl, notifyAssetSaved, reportClientError } from '../lib/utils'

// S-4: 已保存 URL 集合，防止重复存入资产（带时间戳过期，限制容量防止内存泄漏）
const _savedUrlKeys = new Map<string, { ts: number; savedUrl: string }>() // key → {timestamp, 已保存 URL}
const MAX_SAVED_KEYS = 500
const SAVED_KEY_TTL = 300_000 // 5分钟过期

async function buildSaveKey(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value))
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    } catch {
      // 某些受限上下文暴露 crypto.subtle 但拒绝 digest，继续使用稳定 fallback。
    }
  }
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `fallback-${value.length}-${(hash >>> 0).toString(16)}`
}


function isSameOriginWorkerResultsUrl(url: string): boolean {
  try {
    const u = new URL(url, window.location.origin)
    return u.origin === window.location.origin && /^\/api\/(results|files)\//.test(u.pathname)
  } catch {
    return false
  }
}

export function sanitizeAssetName(name: string): string {
  return (name.trim() || '未命名媒体结果').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120)
}

export async function autoSaveToAssets(dataUrl: string, name: string, tool: string, force = false, signal?: AbortSignal): Promise<string | undefined> {
  const source = dataUrl.trim()
  if (!source) {
    // 空输入是调用方 bug（autoSave 失败=结果滞留 data:/blob: 有滞后丢失风险），进错误中心
    reportClientError(`autoSave: empty source url (tool=${tool})`)
    return undefined
  }
  const safeName = sanitizeAssetName(name)
  const key = await buildSaveKey(source)
  const now = Date.now()
  // 检查是否已保存且未过期：去重命中必须返回已保存 URL（而不是 data:/blob: 原始 source）
  if (!force) {
    const entry = _savedUrlKeys.get(key)
    if (entry && now - entry.ts < SAVED_KEY_TTL && entry.savedUrl) return entry.savedUrl
  }
  _savedUrlKeys.set(key, { ts: now, savedUrl: '' })
  // S-4: 清理过期条目
  if (_savedUrlKeys.size > MAX_SAVED_KEYS) {
    for (const [k, entry] of _savedUrlKeys) {
      if (now - entry.ts > SAVED_KEY_TTL) _savedUrlKeys.delete(k)
    }
    // 如果清理后仍然太多，删最旧的
    if (_savedUrlKeys.size > MAX_SAVED_KEYS) {
      let oldestKey: string | null = null; let oldestTs = Infinity
      for (const [k, entry] of _savedUrlKeys) { if (entry.ts < oldestTs) { oldestTs = entry.ts; oldestKey = k } }
      if (oldestKey) _savedUrlKeys.delete(oldestKey)
    }
  }
  const commitSavedUrl = (savedUrl: string): string => {
    _savedUrlKeys.set(key, { ts: Date.now(), savedUrl })
    return savedUrl
  }
  try {
    // woa.com 域名（3000平台图片代理）：服务端被 ACL 拦截，必须由用户浏览器直接 fetch
    // 其他 http/https 地址：优先让后端克隆（节省带宽）
    // data:/blob: URL：前端中转
    // A315 续：与 proxyMediaUrl 同口径——hostname 精确后缀匹配替换子串
    // （https://evil.com/?x=.woa.com 子串伪装不再被当作内网直连源）
    const needFrontendFetch = isInternalWoaAsset(source) || source.startsWith('data:') || source.startsWith('blob:')
    if (needFrontendFetch || source.startsWith('http')) {
      if (needFrontendFetch && source.startsWith('http')) {
        // 前端直接 fetch blob 再上传
        const res = await fetch(source, { signal })
        if (!res.ok) throw new Error(`fetch ${res.status}`)
        const blob = await res.blob()
        const ext = blob.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg'
        const saved = await saveResult(new File([blob], `${safeName}.${ext}`, { type: blob.type }), { tool }, signal)
        if (saved?.result?.id) { notifyAssetSaved(); return commitSavedUrl(getFileUrl(saved.result.id)) }
      } else if (source.startsWith('http')) {
        // 非 woa.com 的外网地址，让后端克隆
        const saved = await cloneUrlToAssets(source, safeName, { tool }, signal)
        if (saved?.result?.id) { notifyAssetSaved(); return commitSavedUrl(getFileUrl(saved.result.id)) }
      } else {
        // data:/blob:
        const res = await fetch(source, { signal }); const blob = await res.blob()
        const ext = blob.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg'
        const saved = await saveResult(new File([blob], `${safeName}.${ext}`, { type: blob.type }), { tool }, signal)
        if (saved?.result?.id) { notifyAssetSaved(); return commitSavedUrl(getFileUrl(saved.result.id)) }
      }
    } else if (source.startsWith('/api/') || isSameOriginWorkerResultsUrl(source)) {
      // /api/files/:id 与 /api/results/:id（相对或绝对同源形式，如链路产物
      // `${origin}/api/results/<id>`）都已经是当前用户资产库中的资源，不能再次
      // clone——绝对 URL 走 cloneUrlToAssets 会被 validateRemoteAssetUrl 拒收或
      // 触发无鉴权外呼 401。
      notifyAssetSaved()
      return commitSavedUrl(source)
    } else {
      // 未识别的 URL 协议：保存不会发生，结果滞留本地有滞后丢失风险
      reportClientError(`autoSave: unhandled url scheme (tool=${tool}): ${source.slice(0, 48)}`)
    }
  } catch (e) {
    // 保存失败仅吞错+返回 undefined（调用方保底用本地 URL 展示），但必须进错误中心：
    // autoSave 失败=结果未持久化到资产库，data:/blob: 被画布清理即滞后丢失
    console.error('[autoSaveToAssets] 保存失败:', e)
    reportClientError(`autoSave failed (tool=${tool}): ${e instanceof Error ? e.message : String(e)}`)
    _savedUrlKeys.delete(key)
  }
  return undefined
}
