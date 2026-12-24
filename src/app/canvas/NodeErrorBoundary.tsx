import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reportClientCrash, describeCrashError } from '../lib/clientCrashReport'
import { useI18n } from '../contexts/I18nContext'
import { getNodeLabel } from './nodePresentation'

interface BoundaryProps {
  /** React Flow 节点类型（props.type），仅用于报障定位与兜底卡片标题。 */
  nodeType?: string
  /** 节点 data 引用：变化即自动重试一次（目录/描述符到位后原本抛错的渲染可能已恢复）。 */
  data?: unknown
  children?: ReactNode
}
interface BoundaryState { error: Error | null; captured: boolean; dataAtError: unknown }

/**
 * 节点级错误边界：单个节点渲染抛错只塌陷它自己，不再把整张画布（乃至整个工作台）
 * 送进页面级 ErrorBoundary 的「页面发生错误」。
 *
 * 背景（2026-12-06 生产包复现）：3D 导演台节点在未显式保存尺寸时挂载即抛
 * TypeError（NodeShell 读 n.style.width 未判空）。画布按视口懒挂载——节点在视口外时
 * 不会挂载，页面一切正常；用户滚轮缩小画布 → 该节点进入视口 → 挂载 → 抛错 →
 * 整页崩溃。任何节点的挂载期崩溃都会表现成「缩放/平移后整页报错」，
 * 所以隔离必须做在节点这一层，而不是只修某一个节点。
 */
export class NodeErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null, captured: false, dataAtError: undefined }

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error, captured: false, dataAtError: undefined }
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    if (!state.error) return null
    // 进入错误态后的第一轮渲染：记下此刻的 data 作为基准。
    if (!state.captured) return { captured: true, dataAtError: props.data }
    // 之后 data 换了新引用 → 自动重试（目录/描述符到位后原本抛错的渲染可能已恢复）。
    return props.data === state.dataAtError ? null : { error: null, captured: false, dataAtError: undefined }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientCrash({
      kind: 'node-boundary',
      error,
      componentStack: info.componentStack,
      extra: { nodeType: this.props.nodeType ?? null },
    })
    if (import.meta.env.DEV) console.error('[NodeErrorBoundary]', this.props.nodeType, error, info.componentStack)
  }

  private retry = () => {
    this.setState({ error: null, captured: false, dataAtError: this.props.data })
  }

  override render() {
    if (!this.state.error) return this.props.children
    return <NodeErrorFallback error={this.state.error} nodeType={this.props.nodeType} onRetry={this.retry} />
  }
}

function NodeErrorFallback({ error, nodeType, onRetry }: { error: Error; nodeType?: string; onRetry: () => void }) {
  const { t } = useI18n()
  // 词表里没有的类型（dyn_* 目录未到/新节点）标签会回退成「未知节点」——那种情况直接显示类型 id，报障才有定位价值。
  const label = nodeType ? getNodeLabel(t, nodeType) : ''
  const title = label && label !== t.canvasNodes.unknownNode ? label : nodeType || t.canvasNodes.unknownNode
  return (
    // 铺满节点占位：节点有显式宽度时卡片随节点宽（产线实测 1120px 的导演台塌陷后，
    // 定宽 280px 的卡片缩在左上角像一块孤立浮层，看不出它就是那个节点）；无宽度时退回最小宽。
    // 高度同理：节点存了显式高度（实测 420×497）时卡片只有内容高（96px），下方 400px 是
    // 看不见却可选中/可拖动的空占位——卡片改为撑满节点盒并把内容垂直居中，所见即所占。
    // h-full 对无显式高度的节点等于 auto（父盒高度由内容决定）；min-h-min 保证内容比节点盒高时
    // （如折叠态 81px）卡片仍长到内容高，不被压扁裁切。
    <div
      role="alert"
      data-node-render-error={nodeType || 'unknown'}
      className="node-surface nodrag nopan flex h-full min-h-min w-full min-w-[280px] flex-col justify-center gap-2 rounded-2xl border border-subtle p-3 text-xs text-2 shadow"
    >
      <span className="flex items-center gap-1.5 font-medium text-danger">
        <span className="node-status-dot--error inline-block h-1.5 w-1.5 rounded-full" aria-hidden="true" />
        {title} · {t.common.error}
      </span>
      <pre className="max-h-24 overflow-auto whitespace-pre-wrap text-muted select-text">{describeCrashError(error)}</pre>
      <button type="button" className="admin-button admin-button-sm self-start" onClick={onRetry}>
        {t.common.retry}
      </button>
    </div>
  )
}
