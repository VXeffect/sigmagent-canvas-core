/**
 * canvasHistoryFormat.ts — 回收站 / 历史版本对话框共用的展示格式化（纯函数，便于单测）。
 */
import { getLocale, type Lang } from '../lib/i18n'

/** 与“打开”列表同一写法：本地化短日期 + 时刻；解析不了的时间给空串（宁可不显示，不显示 Invalid Date）。 */
export function formatCanvasHistoryDate(value: string | null | undefined, lang: Lang): string {
  if (!value) return ''
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(getLocale(lang), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(timestamp))
    : ''
}

/** 版本体积（服务端给的是序列化后的字符数，按字节近似展示）。单位符号是国际通用的，不走词条。 */
export function formatCanvasHistorySize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  if (size < 1024) return `${Math.round(size)} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}
