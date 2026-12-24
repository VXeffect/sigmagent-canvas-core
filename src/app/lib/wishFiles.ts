/**
 * wishFiles.ts — 首页「添加素材」的纯函数：合并新选的文件，按单文件上限 / 数量上限截断。
 *
 * 留在入口 chunk（Home 直接用）；许愿状态机分包从这里取同一个上限值，口径不分叉。
 *
 * 两档上限：不超过 MAX_WISH_FILE_BYTES 的附件内联进愿望；更大的先走资产通道上传、
 * 愿望只带平台资产地址（W2LA wishAgentRunner 按地址取回），单文件到 MAX_WISH_ASSET_BYTES。
 */
export const MAX_WISH_FILE_BYTES = 4 * 1024 * 1024
/** 引用附件的单文件上限，与 Worker wish-asset-refs 的 MAX_WISH_ASSET_REF_BYTES 同口径。 */
export const MAX_WISH_ASSET_BYTES = 500 * 1024 * 1024
export const MAX_WISH_FILES = 20

interface PickedWishFiles {
  files: File[]
  /** 未加入的文件名（超限或超出数量）：由调用方提示，不静默丢弃。 */
  rejected: string[]
}

export function pickWishFiles(
  existing: File[],
  incoming: File[],
  maxBytes = MAX_WISH_ASSET_BYTES,
  maxFiles = MAX_WISH_FILES,
): PickedWishFiles {
  const files = [...existing]
  const rejected: string[] = []
  for (const file of incoming) {
    if (file.size > maxBytes || files.length >= maxFiles) {
      rejected.push(file.name)
      continue
    }
    files.push(file)
  }
  return { files, rejected }
}

/** 超过内联上限的附件要先上传、再按地址引用。 */
export function needsWishUpload(file: File): boolean {
  return file.size > MAX_WISH_FILE_BYTES
}
