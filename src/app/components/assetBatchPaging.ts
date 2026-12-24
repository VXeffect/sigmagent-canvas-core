/** 资源网格分批渲染：首批与每次「加载更多」的步长（AssetFolderSidebar.renderCount）。 */
export const ASSET_BATCH_SIZE = 48

/**
 * 触底自动加载 / 点「显示更多」之后的批量数——只增不减。
 *
 * 可见集比已渲染的还短（搜索过滤之后）就没有更多可加载，保持原值。
 * 这里曾写成 `Math.min(count + 48, visibleLength)`：过滤到 1 项时一次触底会把批量数
 * 反向缩成 1，清空搜索那一帧网格只剩 1 张卡，滚动位恢复被钳到 0
 * （「搜索时资源窗口跑到顶部」在常见路径上的真因，2026-12-07）。
 */
export function growAssetBatch(count: number, visibleLength: number): number {
  return visibleLength > count ? Math.min(count + ASSET_BATCH_SIZE, visibleLength) : count
}
