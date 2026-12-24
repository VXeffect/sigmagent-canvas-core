/**
 * 上传前图片压缩（创作输入带宽优化）——2026-12-12 用户裁定。
 *
 * 场景：用户的大图（>2MB 的 jpg/png）直接上传占带宽、拖慢创作输入。
 * 在浏览器端用 Canvas 重编码后再上传：
 * - JPEG：长边封顶 4096px + 质量 0.96（近无损）重编码；
 * - PNG：长边封顶 4096px 无损重编码（Canvas PNG 编码无画质损失），**保持 PNG 格式**
 *   （透明通道零风险；同尺寸重编码通常比原图大，此时保留原文件）；
 * - 压缩结果不小于原文件时一律回退原文件；任何失败 fail-open 返回原文件，
 *   绝不因压缩阻断上传。
 *
 * 接入点（消费方）：lib/api.ts 的 uploadInputAsset（算力任务输入）与
 * saveResult（仅 asset-import / canvas-asset-picker 用户导入语义；生成结果
 * 保存不压缩，避免降级产物），lib/wishApi.ts 愿望附件。
 * 注意：PNG 走 Canvas 重编码会丢动画帧（APNG）——>2MB 的 APNG 在创作输入
 * 场景极罕见，接受此取舍。
 */

export const UPLOAD_COMPRESS_MIN_BYTES = 2 * 1024 * 1024
export const UPLOAD_COMPRESS_MAX_SIDE = 4096
const JPEG_QUALITY = 0.96

interface UploadCompressionDecision {
  format: 'jpeg' | 'png'
  maxSide: number
}

/** 纯判定：该文件是否值得上传前压缩、压成什么。非 jpg/png 或不过门槛返回 null。 */
export function pickUploadCompression(file: File): UploadCompressionDecision | null {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') return null
  if (file.size <= UPLOAD_COMPRESS_MIN_BYTES) return null
  return { format: file.type === 'image/jpeg' ? 'jpeg' : 'png', maxSide: UPLOAD_COMPRESS_MAX_SIDE }
}

/**
 * 压缩入口：返回可直接上传的 File。不满足条件/失败/压不小 → 原文件。
 * 调用方须在压缩之后再算 sha256 / 取 mime，保证哈希与实际上传字节一致。
 */
export async function compressImageForUpload(file: File): Promise<File> {
  const decision = pickUploadCompression(file)
  if (!decision) return file
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    try {
      const scale = Math.min(1, decision.maxSide / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d', { alpha: true })
      if (!ctx) return file
      ctx.drawImage(bitmap, 0, 0, width, height)
      const mime = decision.format === 'jpeg' ? 'image/jpeg' : 'image/png'
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, mime, decision.format === 'jpeg' ? JPEG_QUALITY : undefined),
      )
      if (!blob || blob.size >= file.size) return file
      const base = (file.name || 'image').replace(/\.[^.]+$/, '')
      const ext = decision.format === 'jpeg' ? 'jpg' : 'png'
      const name = scale < 1 ? `${base}_${width}x${height}.${ext}` : `${base}.${ext}`
      return new File([blob], name, { type: mime, lastModified: Date.now() })
    } finally {
      bitmap.close()
    }
  } catch {
    // fail-open：解码/编码任何异常都回退原文件，上传链路不因压缩中断
    return file
  }
}

interface WishAttachmentsPrep {
  files: File[]
  /** 真正压小的文件数（不适用/压不小/失败不计）。 */
  shrunkCount: number
  /** 压缩省下的总字节数。 */
  savedBytes: number
}

/**
 * 愿望附件的统一预压缩：每个附件过一遍 compressImageForUpload（>2MB jpg/png），
 * 调用方再按**压缩后**的体积决定内联还是资产通道——很多大图压完就进得了 4MB 内联，
 * 免掉资产上传的额外一次往返。顺序处理保持用户挑选顺序；统计只数真正变小的文件。
 */
export async function compressWishAttachments(files: File[]): Promise<WishAttachmentsPrep> {
  const out: File[] = []
  let shrunkCount = 0
  let savedBytes = 0
  for (const file of files) {
    const compressed = await compressImageForUpload(file)
    out.push(compressed)
    if (compressed !== file && compressed.size < file.size) {
      shrunkCount += 1
      savedBytes += file.size - compressed.size
    }
  }
  return { files: out, shrunkCount, savedBytes }
}