/**
 * layerStack.ts — 拆分图层套组识别、排序与 3D 层叠预览辅助。
 *
 * 网页端图层成果（ming_layer / seethrough / layerd / alphaanything 等）通常以
 * 同一 task_id 的多张透明 PNG 交付，文件名为语义层顺序：
 *   - ming_layer:       layer_01.png … layer_N.png（01=最前景，N=背景）
 *   - seethrough/layerd: 00_back hair.png … 15_front hair.png / 00_layer.png, 01_layer.png
 *                       （编号升序=从后到前）
 * 3D 爆炸视图需要统一的「最前景 → 最背景」顺序与几何对齐，本模块集中此规则（含单测）。
 */

export interface LayerStackAsset {
  id: string
  original_name: string
  mime_type?: string | null
  metadata?: Record<string, unknown> | null
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i
const NON_LAYER_NAME_RE = /(?:^|[_\-. ])(?:reconstruction|composite|preview|previews|checker|contact[_-]?sheet|overlay|thumbnail|thumb|mask)(?:[_\-. ]|$)/i
const LAYER_NUMBERED_RE = /(?:^|[_\-. ])layer[_\-. ]?(\d+)/i
const NUMERIC_PREFIX_RE = /(?:^|[_\-. ])(\d{1,2})[_\-. ].+$/i
const LAYER_PROJECT_RE = /(?:^|[-_/])(?:ming_layer|seethrough|layerd|alphaanything|imagelayers|layer[_-]?split)(?:$|[-_/])/i

function metadataText(item: LayerStackAsset): string {
  const meta = item.metadata && typeof item.metadata === 'object' ? item.metadata : null
  if (!meta) return ''
  return ['project_id', 'source_node', 'node_type', 'tool', 'model']
    .map((key) => (typeof meta[key] === 'string' ? meta[key] as string : ''))
    .filter(Boolean)
    .join(' ')
}

export function isImageAsset(item: LayerStackAsset): boolean {
  const mime = (item.mime_type || '').toLowerCase()
  if (mime.startsWith('image/')) return true
  return IMAGE_EXT_RE.test(item.original_name || '')
}

/** 是否为图层文件名（layer_01 / 00_back hair / 01_layer 等），排除重建预览等派生物。 */
export function isLayerFileName(name: string): boolean {
  const base = (name || '').replace(/^.*[\\/]/, '')
  if (!base || NON_LAYER_NAME_RE.test(base)) return false
  const stem = base.replace(/\.[^.]+$/, '')
  return LAYER_NUMBERED_RE.test(stem) || NUMERIC_PREFIX_RE.test(base)
}

/** 判断同任务套组是否是「同一画布的拆分图层」（而非独立散件/模型包/预览集合）。 */
export function isLayerStackGroup(items: readonly LayerStackAsset[]): boolean {
  if (!items || items.length < 2) return false
  const candidates = items.filter(
    (item) => isImageAsset(item) && !NON_LAYER_NAME_RE.test(item.original_name || ''),
  )
  if (candidates.length < 2) return false
  if (candidates.some((item) => LAYER_PROJECT_RE.test(metadataText(item)))) return true
  const layerNamed = candidates.filter((item) => isLayerFileName(item.original_name))
  return layerNamed.length >= 2 && layerNamed.length === candidates.length
}

/**
 * 返回最前景 → 最背景顺序的图层列表（3D 视图按 index 0 为最靠近观众层渲染）。
 * 无法判定顺序时保留输入顺序，避免误排。
 */
export function orderLayerStackItems<T extends LayerStackAsset>(items: readonly T[]): T[] {
  const images = items.filter(
    (item) => isImageAsset(item) && !NON_LAYER_NAME_RE.test(item.original_name || ''),
  )
  if (images.length <= 1) return [...images]

  const styled = images.map((item, index) => {
    const stem = item.original_name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
    const numbered = LAYER_NUMBERED_RE.exec(stem)
    if (numbered) {
      return { item, index, mode: 'layer-number' as const, order: Number(numbered[1]) }
    }
    const numeric = NUMERIC_PREFIX_RE.exec(item.original_name)
    if (numeric) {
      return { item, index, mode: 'numeric-back-to-front' as const, order: Number(numeric[1]) }
    }
    return { item, index, mode: 'unknown' as const, order: index }
  })

  const layerNamed = styled.filter((entry) => entry.mode === 'layer-number')
  if (layerNamed.length === images.length) {
    // layer_01 = 最前景 → layer_N = 背景：升序即 front→back
    return [...styled].sort((a, b) => a.order - b.order || a.index - b.index).map((entry) => entry.item)
  }
  const numericNamed = styled.filter((entry) => entry.mode === 'numeric-back-to-front')
  if (numericNamed.length === images.length) {
    // 00 = 最后景 → 数字越大越靠前：倒序得 front→back
    return [...styled].sort((a, b) => b.order - a.order || a.index - b.index).map((entry) => entry.item)
  }
  return [...images]
}

/** 3D 爆炸视图的单层 Z 轴间距（px）：层次越多间距越小，保持总景深可控。 */
export function computeLayerDepthGap(layerCount: number, density: 'card' | 'detail'): number {
  const n = Math.max(1, layerCount)
  if (n <= 1) return 0
  if (density === 'detail') return Math.max(8, Math.min(32, 184 / (n - 1)))
  return Math.max(2.5, Math.min(8, 44 / (n - 1)))
}