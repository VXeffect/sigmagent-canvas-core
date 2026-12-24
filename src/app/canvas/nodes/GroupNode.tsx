import { NodeData } from '../nodeTypes'
import { useState, useEffect, useRef } from 'react'
import { NodeResizer } from '@xyflow/react'
import { useI18n } from '../../contexts/I18nContext'
import { useNodeDelete } from '../nodeDeleteContext'
import { useNodeUpdateContext } from '../nodeUpdateContext'
import { LODNode, useLOD } from '../lod'

/**
 * 分组节点 — 支持双击重命名、拖拽调整大小
 */
export function GroupNode({ id, data, selected }: { id: string; data: NodeData; selected?: boolean }) {
  const { t } = useI18n()
  const defaultLabel = t.canvas.group
  const lod = useLOD()
  const nodeUpdateContext = useNodeUpdateContext()
  const [editing, setEditing] = useState(false)
  const [editVal, setEditVal] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const renameButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFocusRef = useRef(false)
  const deleteNode = useNodeDelete()
  const [delHover, setDelHover] = useState(false)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
      return
    }
    // 键盘提交/取消卸载输入框后，把焦点交回重命名按钮，避免焦点跌回 body。
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      renameButtonRef.current?.focus()
    }
  }, [editing])

  const cancelRenameRef = useRef(false)
  const finishedRef = useRef(false)
  const beginRename = () => {
    setEditVal(data?.label || defaultLabel)
    cancelRenameRef.current = false
    restoreFocusRef.current = false
    finishedRef.current = false
    setEditing(true)
  }
  const commitRename = (restoreFocus = false) => {
    if (finishedRef.current) return
    finishedRef.current = true
    restoreFocusRef.current = restoreFocus
    if (!cancelRenameRef.current) {
      const val = editVal.trim() || defaultLabel
      if (val !== (data?.label || defaultLabel)) {
        // 画布是受控状态：必须走 NodeUpdateContext，否则重命名不进撤销历史/自动保存且会被外层 setNodes 覆盖。
        nodeUpdateContext?.updateNodeData(id, { label: val })
      }
    }
    cancelRenameRef.current = false
    setEditing(false)
  }

  if (lod === 2) {
    return <LODNode level={lod} icon="layers" label={data?.label || defaultLabel} accentText="text-2" accentHandle="!border-strong" nodeBg="surface-1 border-1" selected={selected} status={data?.status} inputHandles={[]} hasOutput={false} />
  }

  const groupSurface = selected ? 'bg-[var(--bg-selected)]' : 'surface-1'
  const groupBorder = selected ? 'border-strong' : 'border-subtle'

  return (
    <>
      <NodeResizer
        isVisible={selected}
        minWidth={160}
        minHeight={120}
        maxWidth={4000}
        maxHeight={4000}
        lineStyle={{ borderColor: 'transparent', borderWidth: 0 }}
        handleStyle={{ width: 8, height: 8, borderRadius: 2, backgroundColor: 'var(--border-strong)', border: '1.5px solid var(--bg-surface)' }}
      />
      <div
        className={`relative rounded-2xl border-2 border-dashed ${groupSurface} ${groupBorder} transition-colors`}
        style={{ width: '100%', height: '100%', boxSizing: 'border-box', padding: 20 }}
      >
        {editing ? (
          <input
            ref={inputRef}
            value={editVal}
            aria-label={`${t.canvasNodes.common.renameGroup}: ${data?.label || defaultLabel}`}
            title={t.canvasNodes.common.renameGroup}
            onChange={(e) => setEditVal(e.target.value)}
            onBlur={() => commitRename(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commitRename(true) }
              if (e.key === 'Escape') { e.preventDefault(); cancelRenameRef.current = true; commitRename(true) }
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="admin-control absolute -top-3 left-4 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-[var(--border-focus)]"
            style={{ width: `${Math.max(60, editVal.length * 8 + 16)}px` }}
          />
        ) : (
          <button
            ref={renameButtonRef}
            type="button"
            onClick={(e) => { e.stopPropagation(); beginRename() }}
            aria-label={`${t.canvasNodes.common.renameGroup}: ${data?.label || defaultLabel}`}
            className={`admin-button absolute -top-3 left-4 px-2 py-0.5 text-xs font-medium rounded-md whitespace-nowrap
              ${selected ? 'surface-2 border-accent' : 'surface-1 border-subtle'} text-1`}
            title={t.canvasNodes.common.renameGroup}
          >
            {data?.label || defaultLabel}
          </button>
        )}
        {/* 右上角删除分组按钮 — 用 React state 而非 group-hover（ReactFlow 跨层级不可靠） */}
        {deleteNode && (
          <div
            className="absolute top-0 right-0 w-7 h-7 z-30"
            onMouseEnter={() => setDelHover(true)}
            onMouseLeave={() => setDelHover(false)}
          >
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); deleteNode(id) }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`canvas-node-delete-button nodrag absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full transition-[background-color,color,border-color,opacity,transform] focus-visible:opacity-100 ${
                delHover ? 'opacity-100' : 'opacity-0'
              }`}
              title={t.canvasNodes.common.deleteGroup}
              aria-label={t.canvasNodes.common.deleteGroup}
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </>
  )
}
