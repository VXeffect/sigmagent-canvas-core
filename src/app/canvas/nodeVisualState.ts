import { normalizeNodeStatus, type NodeStatus } from './nodeTypes'

type NodeVisualState = {
  status: NodeStatus
  statusClass: string
  ringClass: string
  showSelection: boolean
  animate: boolean
}

export function resolveNodeVisualState(value: unknown, selected = false): NodeVisualState {
  const status = normalizeNodeStatus(value) || 'idle'
  if (status === 'error') return { status, statusClass: 'node-status-dot--error', ringClass: 'node-error-ring', showSelection: false, animate: false }
  if (status === 'running') return { status, statusClass: 'node-status-dot--running', ringClass: 'node-running-ring', showSelection: false, animate: true }
  if (status === 'pending') return { status, statusClass: 'node-status-dot--pending', ringClass: 'node-pending-ring', showSelection: false, animate: false }
  if (status === 'skipped') return { status, statusClass: 'node-status-dot--skipped', ringClass: 'node-skipped-ring', showSelection: false, animate: false }
  return { status, statusClass: status === 'done' ? 'node-status-dot--done' : 'node-status-dot--idle', ringClass: '', showSelection: selected, animate: false }
}
