/**
 * WishSession — 一次许愿会话，也是许愿功能的按需加载分包入口。
 *
 * 首页入口 app chunk 的体积预算只剩个位数 KB（2026-12-11 实测：许愿面板静态进
 * 入口后 660.7→682.9KB，撞破 665KB 门禁），所以状态机（useWishFlow）、面板
 * （WishPanel）与四语言文案（wishI18n）全部落在这个 lazy 分包里；Home 只持有
 * 一句话 intent 与阶段，提交时挂载一个会话。
 *
 * 生命周期：挂载即建愿望出预估卡（不派发）；用户在面板里确认 → 执行 → 结果。
 * 「再许一个愿」/「知道了」= reset → onDone，由 Home 卸载会话。确认卡阶段被
 * 卸载时 useWishFlow 会顺手取消未扣款的愿望。
 */
import { useEffect, useRef } from 'react'
import WishPanel from './WishPanel'
import { useWishFlow, type WishFlow, type WishPhase } from '../lib/useWishFlow'

interface WishSessionProps {
  intent: string
  /** 用户附带的素材（随愿望内联提交，agent 在沙箱里读取）。 */
  files?: File[]
  /** 阶段上行：Home 据此决定许愿按钮是否可再提交。 */
  onPhase: (phase: WishPhase) => void
  /** 会话结束（面板 reset）：Home 卸载本会话。 */
  onDone: () => void
}

export default function WishSession({ intent, files, onPhase, onDone }: WishSessionProps) {
  const flow = useWishFlow()
  const started = useRef(false)

  // 只在挂载时启动一次：start 是稳定引用（useCallback 无依赖），不进依赖数组。
  // files 取首渲染的值：换素材 = 提交新愿望 = 换一个会话（key 递增）。
  const firstFiles = useRef(files)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void flow.start(intent, firstFiles.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { onPhase(flow.phase) }, [flow.phase, onPhase])

  const sessionFlow: WishFlow = { ...flow, reset: onDone }
  return <WishPanel flow={sessionFlow} />
}
