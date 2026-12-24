/**
 * wishPhase.ts — 首页判断「现在能不能再许一个愿」的纯函数。
 *
 * 留在入口 chunk（Home 直接用）；许愿状态机本身在按需加载的 WishSession 分包里，
 * 这里只 import 类型，不把分包拖回首屏。
 */
import type { WishPhase } from './useWishFlow'

/** 忙碌阶段：上传附件 / 估算中 / 规划中 / 确认中 / 执行中——先取消或等结果，不允许再提交新愿望。 */
export function wishBusy(phase: WishPhase | null | undefined): boolean {
  return phase === 'uploading' || phase === 'quoting' || phase === 'planning' || phase === 'confirming' || phase === 'executing'
}
