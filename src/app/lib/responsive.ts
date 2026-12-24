import { useSyncExternalStore } from 'react'

/* ── Canonical breakpoint constants (single source of truth) ──
   These values are mirrored in tokens.css as documentation.
   Every media query string and every JS width check MUST derive from here. */

/** 540px — small mobile portrait (agent panel chat, compact layouts) */
/** 767px — mobile layout ceiling; max-width query boundary */
const BP_MD = 767
/** 1024px — tablet / coarse pointer ceiling */
const BP_TOUCH = 1024
/** 600px — landscape touch compact mode (max-height query) */
const BP_LANDSCAPE_COMPACT = 600

/**
 * A phone landscape viewport is still a touch UI even when its CSS width is
 * larger than the desktop breakpoint. Keep this query shared by shell/canvas
 * so they never disagree about which interaction model is active.
 */
export const MOBILE_LAYOUT_QUERY = `(max-width: ${BP_MD}px), (pointer: coarse) and (orientation: portrait) and (max-width: ${BP_TOUCH}px), (pointer: coarse) and (orientation: landscape) and (max-width: ${BP_TOUCH}px)`
export const MOBILE_PORTRAIT_QUERY = `(pointer: coarse) and (orientation: portrait) and (max-width: ${BP_TOUCH}px)`
export const DIRECTOR_DESK_COMPACT_QUERY = `(max-width: ${BP_MD}px), (pointer: coarse) and (orientation: landscape) and (max-width: ${BP_TOUCH}px), (pointer: coarse) and (orientation: portrait) and (max-width: ${BP_TOUCH}px)`
/** Landscape touch compact — matches CSS `(pointer: coarse) and (orientation: landscape) and (max-height: 600px)` */
export const LANDSCAPE_COMPACT_QUERY = `(pointer: coarse) and (orientation: landscape) and (max-height: ${BP_LANDSCAPE_COMPACT}px)`
/** 系统请求降低动态效果。与 CSS media query 共用，避免各处重复字面量。 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/**
 * MediaQueryList 缓存。
 *
 * 性能关键：window.matchMedia() 每次调用都会新建一个 MediaQueryList 对象并做一次
 * 媒体查询求值，成本远高于读取 `.matches`。useMobileLayout() 被 NodeShell、LODNode
 * 等每个节点组件调用，而下面的 snapshot 每次执行最多触发 3 次 matchMedia
 * （查询本身 + hasTouchCapability 的两次），节点越多调用越密集。
 * CPU profile 实测 matchMedia 占到 6.9% 的主线程采样。按 query 字符串缓存后，
 * 每个查询在整个页面生命周期内只创建一次。
 */
const mediaQueryCache = new Map<string, MediaQueryList>()
/**
 * 每个 query 的 subscribe/getSnapshot 都必须是**稳定引用**。
 * useSyncExternalStore 在 subscribe 引用变化时会退订并重新订阅；此前这两个函数
 * 在每次渲染时新建闭包，导致每个节点的每次重渲染都要拆装一整套事件监听
 * （media change + resize + orientationchange + visualViewport resize）。
 */
type QueryBinding = {
  subscribe: (onChange: () => void) => () => void
  getSnapshot: () => boolean
}
const bindingCache = new Map<string, QueryBinding>()
/**
 * 缓存版本键：绑定到当前的 window.matchMedia 函数引用。
 * 生产环境该引用恒定不变，缓存长期有效；测试替换 matchMedia 时引用变化，
 * 缓存自动失效并重建，不会跨用例串味。
 */
let mediaQueryCacheOwner: unknown = null

function getMediaQueryList(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  if (mediaQueryCacheOwner !== window.matchMedia) {
    mediaQueryCache.clear()
    bindingCache.clear()
    mediaQueryCacheOwner = window.matchMedia
  }
  let media = mediaQueryCache.get(query)
  if (!media) {
    media = window.matchMedia(query)
    mediaQueryCache.set(query, media)
  }
  return media
}

function subscribe(query: string, onChange: () => void) {
  const media = getMediaQueryList(query)
  if (!media) return () => undefined
  const viewport = window.visualViewport
  const handleChange = () => onChange()
  if (typeof media.addEventListener === 'function') media.addEventListener('change', handleChange)
  else if (typeof media.addListener === 'function') media.addListener(handleChange)
  window.addEventListener('resize', handleChange)
  window.addEventListener('orientationchange', handleChange)
  viewport?.addEventListener('resize', handleChange)
  return () => {
    if (typeof media.removeEventListener === 'function') media.removeEventListener('change', handleChange)
    else if (typeof media.removeListener === 'function') media.removeListener(handleChange)
    window.removeEventListener('resize', handleChange)
    window.removeEventListener('orientationchange', handleChange)
    viewport?.removeEventListener('resize', handleChange)
  }
}

function hasTouchCapability(): boolean {
  if (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) return true
  const coarse = getMediaQueryList('(pointer: coarse)')
  if (!coarse) return false
  return coarse.matches || Boolean(getMediaQueryList('(any-pointer: coarse)')?.matches)
}

function readSnapshot(query: string): boolean {
  const media = getMediaQueryList(query)
  if (!media) return false
  const mediaMatches = media.matches
  const width = window.innerWidth
  if (query === MOBILE_LAYOUT_QUERY || query === DIRECTOR_DESK_COMPACT_QUERY) {
    return mediaMatches || width <= BP_MD || (hasTouchCapability() && width <= BP_TOUCH)
  }
  if (query === MOBILE_PORTRAIT_QUERY) {
    return mediaMatches || (hasTouchCapability() && width <= BP_TOUCH && window.innerHeight >= width)
  }
  return mediaMatches
}

/**
 * 每个 query 的 subscribe/getSnapshot 都必须是稳定引用（缓存见文件顶部 bindingCache）。
 */
function getBinding(query: string): QueryBinding {
  let binding = bindingCache.get(query)
  if (!binding) {
    binding = {
      subscribe: (onChange: () => void) => subscribe(query, onChange),
      getSnapshot: () => readSnapshot(query),
    }
    bindingCache.set(query, binding)
  }
  return binding
}

function getServerSnapshot() { return false }

export function useMediaQuery(query: string): boolean {
  const binding = getBinding(query)
  return useSyncExternalStore(binding.subscribe, binding.getSnapshot, getServerSnapshot)
}

export function useMobileLayout(): boolean {
  return useMediaQuery(MOBILE_LAYOUT_QUERY)
}

export function useMobilePortrait(): boolean {
  return useMediaQuery(MOBILE_PORTRAIT_QUERY)
}

/** Query string for coarse pointer detection — use with useMediaQuery or hasCoarsePointer(). */
export const COARSE_POINTER_QUERY = '(pointer: coarse)'

/** Imperative one-shot check for effects/callbacks where hooks can't be called. */
export function hasCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia(COARSE_POINTER_QUERY).matches
}
