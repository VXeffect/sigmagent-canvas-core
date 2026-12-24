import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/**
 * 懒加载分片「部署后旧 hash」自愈。
 *
 * 背景：Pages 每次 push 自动重新部署，新一轮部署只保留新 hash 的 /assets/*.js；
 * 旧页面上尚未加载过的懒加载分片（React.lazy / import()）再去请求旧 hash 时，
 * 请求会被 Pages 的 SPA 回退接管、返回 index.html（text/html）。模块脚本受严格
 * MIME 校验（HTML spec），浏览器直接拒绝执行 → import() 以
 * "Failed to load module script … MIME type of text/html" 失败 → React.lazy
 * 渲染抛错 → ErrorBoundary「页面发生错误」。用户侧表现为：挂了几小时的页签在
 * 某次交互（如滚轮缩放触发 LOD 重渲染、首次展开某类节点）后突然崩溃，点
 * 「重新加载页面」又恢复——直到下一次部署再次出现。2026-12-05 晚实证：
 * 当晚十几次 push-部署窗口内，挂旧页签的用户必踩。
 *
 * 自愈策略：懒加载失败 → 整页 reload 一次，取回新 index.html 与新 hash 图。
 * 防循环双闸：① sessionStorage 按构建号（meta[name="app-version"]）记一次，
 * 同一构建失败后重载不再触发（防真 bug 死循环），新一轮部署（新构建号）重新
 * 放行；② sessionStorage 不可用（隐私模式/配额满）时退化为地址栏一次性标记
 * __chunk_reload，两闸都失效也不可能循环。
 */

const FLAG_PREFIX = 'sigmagent:chunk-reload:'
const RELOAD_MARKER = '__chunk_reload'
/** 本页面生命周期内已发起的重载（sessionStorage 不可用时的第一道内存闸）。 */
const memoryReloaded = new Set<string>()

export function currentBuildId(): string {
  if (typeof document === 'undefined') return 'unknown'
  return document.querySelector('meta[name="app-version"]')?.getAttribute('content') || 'unknown'
}

/** 懒加载失败后尝试重载一次；返回是否已发起重载（false = 防循环闸已触发）。 */
export function reloadForChunkFailureOnce(): boolean {
  if (typeof window === 'undefined') return false
  const key = FLAG_PREFIX + currentBuildId()
  if (memoryReloaded.has(key)) return false
  try {
    if (window.sessionStorage.getItem(key)) return false
    window.sessionStorage.setItem(key, '1')
  } catch {
    // 隐私模式/配额满：sessionStorage 写不进去，落到地址栏标记兜底。
  }
  memoryReloaded.add(key)
  try {
    const url = new URL(window.location.href)
    if (url.searchParams.has(RELOAD_MARKER)) return false
    url.searchParams.set(RELOAD_MARKER, '1')
    window.location.replace(url.toString())
    return true
  } catch {
    // location.href 不可解析（极端）：直接 reload，内存闸已挡住本页面内循环。
    window.location.reload()
    return true
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- React.lazy 泛型约定，与 nodeRegistry.lazyNamed 同口径
type AnyComponent = ComponentType<any>

/**
 * 懒加载分片「空闲预热」：按需分片若等到用户动作才拉取，第一次交互要等网络。
 * 首屏渲染完成后趁浏览器空闲预取一次，模块进缓存后 lazyWithReload 命中即同步可用。
 * 预热失败不处理（网络瞬断等）——真正使用时 lazyWithReload 自有「失败即重载」兜底。
 * 省流模式（navigator.connection.saveData）不预取，保持纯按需。返回取消函数。
 */
export function prefetchChunkOnIdle(loader: () => Promise<unknown>): () => void {
  if (typeof window === 'undefined') return () => {}
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) return () => {}
  const run = () => { void loader().catch(() => undefined) }
  if (typeof window.requestIdleCallback === 'function') {
    const idleId = window.requestIdleCallback(run, { timeout: 10_000 })
    return () => window.cancelIdleCallback(idleId)
  }
  const timer = window.setTimeout(run, 3_000)
  return () => window.clearTimeout(timer)
}

/**
 * 带「失败即重载」的 React.lazy：模块脚本失败（旧 hash 被 SPA 回退成 HTML、
 * 网络瞬断等）时触发一次性整页重载；重载期间返回悬挂 Promise 让 Suspense
 * 保持 pending，避免错误先于导航渲染出来。防循环闸触发后原样抛出，交给
 * ErrorBoundary 兜底。与 React.lazy 同契约：loader 解析为 { default: 组件 }。
 */
export function lazyWithReload<T extends AnyComponent>(
  loader: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await loader()
    } catch (error) {
      if (reloadForChunkFailureOnce()) return new Promise<{ default: T }>(() => {})
      throw error
    }
  })
}