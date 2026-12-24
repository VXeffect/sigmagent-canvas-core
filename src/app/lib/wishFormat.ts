/**
 * wishFormat.ts — 许愿面板的纯格式化函数（时长 / 显存 / 产物地址安全）。
 * 不依赖 React，便于单测；文案由调用方按语言传入。
 */
import { fill, type WishStrings } from './wishI18n'
import type { WishQuote } from './wishApi'

/** 毫秒 → "<1 秒" / "12 秒" / "1.5 分钟"。0 = 没量到，照旧显示 "0 秒"。 */
export function formatDuration(ms: number, s: WishStrings): string {
  // 不足 1 秒的真实耗时（亚秒的 CPU 工具）不能四舍五入成「0 秒」——读起来像没统计到
  // （12-12 实录：图片压缩 237 毫秒，面板写「0 秒」）。
  if (ms > 0 && ms < 1000) return s.unitUnderSecond
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return fill(s.unitSecond, { n: seconds })
  return fill(s.unitMinute, { n: Math.round((seconds / 60) * 10) / 10 })
}

/**
 * 确认卡上的算力档位这句话有没有「量过这一类愿望」的证据。只有本人的相似愿望、点名工具的
 * 画像才算；类目 / 全站聚合里混着各种愿望，算力为 0 只说明那些愿望没占高性能算力，不说明
 * 这一条不占（12-12 实录：首条抠图愿望的预估落在全站聚合层，确认卡写了具体数字，实际
 * 峰值远高）。全站层的数字是「所有愿望里最重的一次」，对一条新愿望同样没有证据——既可能
 * 吓人也可能低估，所以不给数字。没证据时不替用户下结论，如实说以实际执行为准。
 * 2026-12-17 审计 L6（用户裁定）：确认卡不再出现显存/GPU 等底层技术词，改产品语义档位。
 */
export function formatEstimateVram(estimate: WishQuote, s: WishStrings): string {
  // 服务端已判定「计划里有要显卡却没算力样本的步骤」：同样没有证据，如实说未知
  if (estimate.vram_unknown || estimate.tier === 'global' || estimate.tier === 'default') return s.vramUnknown
  if (estimate.high_tier === true || (estimate.vram_mb ?? 0) > 0) return s.highTier
  // 按计划报价（tier=plan）时每一步都查过工具画像：没有算力样本的重步骤已被标成未知，
  // 走到这里说明计划里全是量过的轻量工具——轻量是结论
  const grounded = estimate.tier === 'similar' || estimate.tier === 'stats' || estimate.tier === 'tool-baseline' || estimate.tier === 'plan'
  return grounded ? s.cpuOnly : s.vramUnknown
}

/**
 * 确认卡上的耗时：计划里有没耗时样本的步骤时，已知部分只是下限——不给一个像完整的数字，
 * 如实说以实际执行为准。
 */
export function formatEstimateDuration(estimate: WishQuote, s: WishStrings): string {
  if (estimate.duration_unknown) return s.estTimeUnknown
  return formatDuration(estimate.duration_ms, s)
}

/**
 * 产物地址渲染门：服务端已过可信地址门，这里是纵深防御——只放行 http(s) 与
 * 同源绝对路径，拒绝 javascript: / data: / 协议相对地址。
 */
export function safeArtifactUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  if (/^\/(?!\/)/.test(raw)) return raw
  return ''
}

/**
 * 持久化 / 提交用的稳定资产地址：剥掉 30 分钟签名 token（token/access_token/authorization）。
 * `uploadLocalAsset` 等上传路径会把已签名 URL（`?token=...`）回填到 result.url，
 * 直接带进愿望附件会被服务端按「带凭据参数」判成无法解析归属；这里统一收敛回裸资产路径。
 */
export function stripSignedAssetQuery(raw: unknown): string {
  const safe = safeArtifactUrl(raw)
  if (!safe) return ''
  const credentialKeys = ['token', 'access_token', 'authorization']
  try {
    if (/^https?:\/\//i.test(safe)) {
      const url = new URL(safe)
      for (const key of credentialKeys) url.searchParams.delete(key)
      return url.toString()
    }
    const url = new URL(safe, 'https://stable.invalid')
    for (const key of credentialKeys) url.searchParams.delete(key)
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return safe
  }
}

type ArtifactKind = 'image' | 'video' | 'audio' | 'other'

/** 产物分型：优先看服务端记录的 MIME，其次看文件名扩展名。 */
export function artifactKindOf(name: string, mime = ''): ArtifactKind {
  if (/^image\//i.test(mime)) return 'image'
  if (/^video\//i.test(mime)) return 'video'
  if (/^audio\//i.test(mime)) return 'audio'
  if (/\.(?:jpe?g|png|gif|webp|bmp|avif)$/i.test(name)) return 'image'
  if (/\.(?:mp4|webm|mov|m4v)$/i.test(name)) return 'video'
  if (/\.(?:mp3|wav|ogg|m4a|flac|aac)$/i.test(name)) return 'audio'
  return 'other'
}

/** 字节数 → "212 KB" / "1.5 MB"；未知（≤0）返回空串。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 确认卡「依据明细」的标题：服务端最多列 5 条明细，统计口径可用到 8 条——
 * 列不全时两个数字如实区分，免得卡片写「基于 6 条」、明细写「参考了 5 条」。
 */
export function casesHeading(estimate: WishQuote, s: WishStrings): string {
  const listed = estimate.cases?.length || 0
  const total = estimate.samples || 0
  return listed < total ? fill(s.casesTitleSome, { listed, n: total }) : fill(s.casesTitle, { n: listed })
}
