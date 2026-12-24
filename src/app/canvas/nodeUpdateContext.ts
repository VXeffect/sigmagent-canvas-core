import { createContext, useContext } from 'react'
import type { Node } from '@xyflow/react'

export interface NodeUpdateOptions {
  /** 系统状态同步、初始化迁移等不应进入用户撤销栈的更新可显式关闭历史。 */
  history?: boolean
}

interface NodeUpdateContextValue {
  setNodes: React.Dispatch<React.SetStateAction<Node[]>>
  updateNodeData: (nodeId: string, patch: Record<string, unknown>, options?: NodeUpdateOptions) => void
  checkpoint: (mergeKey?: string) => void
}

/**
 * 传递画布受控状态更新器及带撤销事务的节点 data 更新入口。
 *
 * 节点参数必须走 updateNodeData，画布才能在参数变化前记录快照并把连续输入
 * 合并成一个撤销步骤；setNodes 保留给不需要记录用户历史的底层更新。
 */
export const NodeUpdateContext = createContext<NodeUpdateContextValue | null>(null)

export function useNodeUpdateContext(): NodeUpdateContextValue | null {
  return useContext(NodeUpdateContext)
}
