import { createContext, useContext } from 'react'

/**
 * 传递节点删除回调，供 NodeShell 右上角的圆形 X 删除按钮使用。
 *
 * 用 Context 而非 props 的原因：NodeShell 被十几种节点组件调用，
 * 给每个节点组件都加 onDelete prop 会非常冗余且容易漏。
 * 用 Context 只需在画布顶层 Provider 一次，所有 NodeShell 自动获得删除能力。
 *
 * 回调内部已包含"24小时内不再提醒"的确认弹窗逻辑（由画布主组件注入），
 * NodeShell 只需在点击时调用即可，无需自己处理确认。
 */
export const NodeDeleteContext = createContext<((nodeId: string) => void | Promise<void>) | null>(null)

export function useNodeDelete(): ((nodeId: string) => void | Promise<void>) | null {
  return useContext(NodeDeleteContext)
}
