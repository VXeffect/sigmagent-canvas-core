/**
 * useWishFlow.ts — 许愿面板的状态机：建愿望出预估卡 → 用户确认 → 派发执行 → 轮询到终态。
 *
 * 不变量（与 Worker wish-api.ts 同口径）：
 *   - 不确认不执行：start() 只建愿望（require_confirm），派发只发生在 confirm()；
 *   - 先规划后报价：没有同类案例的愿望先由小管家出执行计划（planning，不扣款），按计划出卡；
 *   - 确认的预估即计费上限；积分不足 / 机器不在线时不派发，愿望留在确认卡；
 *   - 执行中轮询 GET /v1/wishes/:id（3s 一次、最长 30 分钟），终态后停止；卸载即停。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  wishCancel, wishConfirm, wishCreate, wishGet, wishUploadAsset,
  type WishInlineFile, type WishQuote, type WishResult, type WishView,
} from './wishApi'
import { MAX_WISH_ASSET_BYTES, MAX_WISH_FILE_BYTES, needsWishUpload } from './wishFiles'
import { compressWishAttachments, pickUploadCompression } from './imageUploadCompress'
import { notifyAssetSaved, uploadErrorReason } from './utils'

export type WishPhase =
  | 'idle' | 'uploading' | 'quoting' | 'planning' | 'awaiting_confirm' | 'confirming' | 'executing'
  | 'delivered' | 'failed' | 'cancelled'

export type WishFlowError =
  | 'clientOffline' | 'insufficientCredits' | 'notConfirmable' | 'cancelRejected' | 'networkError'
  | 'estimateFailed' | 'fileTooLarge' | 'uploadFailed' | { server: string } | null

interface WishFlowState {
  phase: WishPhase
  wishId: string | null
  intent: string
  files: WishInlineFile[]
  estimate: WishQuote | null
  result: WishResult | null
  error: WishFlowError
  /** 执行开始的本地时刻（面板显示已用秒数）。 */
  startedAt: number
  /** 大附件上传进度（%），只在 uploading 阶段有意义。 */
  uploadPercent: number
  /** 浏览器端预压缩的结果（张数与省下的字节）；没有压小的附件时为 null。 */
  shrunk: { count: number; savedBytes: number } | null
}

/** 单文件内联上限（与 Worker wish-api 的 MAX_FILE_B64 同口径）；超过的先上传再按地址引用。 */
export const MAX_INLINE_FILE_BYTES = MAX_WISH_FILE_BYTES
const WISH_POLL_MS = 3000
/** 先规划后报价：等小管家出计划期间的轮询间隔（通常几秒到几十秒出计划）。 */
const WISH_PLAN_POLL_MS = 2000
const WISH_POLL_MAX_MS = 30 * 60 * 1000

const INITIAL: WishFlowState = { phase: 'idle', wishId: null, intent: '', files: [], estimate: null, result: null, error: null, startedAt: 0, uploadPercent: 0, shrunk: null }

export interface WishFlow extends WishFlowState {
  /** 建愿望并出预估卡（不派发）。 */
  start: (intent: string, files?: File[]) => Promise<void>
  /** 用户确认预估后执行。 */
  confirm: () => Promise<void>
  cancel: () => Promise<void>
  reset: () => void
}

/** 终态 → 面板阶段。 */
export function phaseOfStatus(status: WishView['status']): WishPhase | null {
  if (status === 'delivered') return 'delivered'
  if (status === 'failed' || status === 'escalated') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  return null
}

function fileToInline(file: File): Promise<WishInlineFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read failed'))
    reader.onload = () => {
      const data = String(reader.result || '')
      resolve({
        name: file.name,
        data_base64: data.slice(data.indexOf(',') + 1),
        size_bytes: file.size,
        ...(file.type ? { mime: file.type } : {}),
      })
    }
    reader.readAsDataURL(file)
  })
}

function errorFromCode(code: string, status: number): WishFlowError {
  if (code === 'INSUFFICIENT_CREDITS') return 'insufficientCredits'
  if (status === 409 || code === 'NOT_CONFIRMABLE') return 'notConfirmable'
  if (status === 0) return 'networkError'
  return { server: code }
}

export function useWishFlow(): WishFlow {
  const [state, setState] = useState<WishFlowState>(INITIAL)
  const stateRef = useRef(state)
  stateRef.current = state
  const notifiedWishRef = useRef<string | null>(null)
  useEffect(() => {
    if (state.phase === 'delivered' && state.wishId && notifiedWishRef.current !== state.wishId) {
      notifiedWishRef.current = state.wishId
      notifyAssetSaved()
    }
  }, [state.phase, state.wishId])
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const uploadAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)
  // 每次 start/confirm/cancel/reset 递增；迟到的网络响应必须校验代次，不能覆盖取消/新流程后的状态。
  const generationRef = useRef(0)
  const isActive = useCallback((gen: number) => mountedRef.current && generationRef.current === gen, [])

  const stopPolling = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPolling()
      uploadAbortRef.current?.abort()
      uploadAbortRef.current = null
      // 确认卡 / 规划中的愿望没扣款：卸载时顺手取消，不给台账留僵尸（best-effort）。
      const pending = stateRef.current
      if ((pending.phase === 'awaiting_confirm' || pending.phase === 'planning') && pending.wishId) void wishCancel(pending.wishId)
    }
  }, [stopPolling])

  const poll = useCallback((wishId: string, startedAt: number, failCount = 0) => {
    timerRef.current = setTimeout(async () => {
      timerRef.current = null
      const reply = await wishGet(wishId)
      if (!mountedRef.current) return
      // W2L-113u/C-112u-9：连续 5 拍网络失败立即提示，不再静默空转至 30min。
      const fails = reply.ok ? 0 : failCount + 1
      if (fails >= 5) setState((prev) => ({ ...prev, error: 'networkError' }))
      else if (fails === 0 && stateRef.current.error === 'networkError') setState((prev) => ({ ...prev, error: null }))
      // cancel/reset 竞态：stopPolling 时本拍已在飞（timerRef 已先置 null），醒来时
      // 流程可能已离开执行态——不得续链空转 30 分钟，也不得用迟到终态覆盖 cancel
      // 写入的零扣款结果。取消网络失败恢复路径 phase 仍是 executing，不受影响。
      const flow = stateRef.current
      if (flow.wishId !== wishId || flow.phase !== 'executing') return
      // 回包没有 wish（网关兜底页 / 瞬时坏包）按「未到终态」继续轮询：这里抛异常
      // 只会落在定时器回调里成为 unhandled rejection，轮询静默中断、面板永远停在执行中。
      const view = reply.ok ? reply.data?.wish : undefined
      const terminal = view ? phaseOfStatus(view.status) : null
      if (view && terminal && view.finished_at) {
        setState((prev) => ({ ...prev, phase: terminal, result: view.result || null, estimate: view.plan?.estimate || prev.estimate }))
        return
      }
      if (Date.now() - startedAt > WISH_POLL_MAX_MS) {
        setState((prev) => ({ ...prev, phase: 'failed', result: { error: 'poll_timeout' } }))
        return
      }
      poll(wishId, startedAt, fails)
    }, WISH_POLL_MS)
  }, [])

  /**
   * 先规划后报价：建愿望的请求等不到计划时服务端如实回 planning，这里接着轮询——
   * 小管家出了计划服务端就落确认卡（status=awaiting_confirm）；说不清 / 做不了则直接终态。
   */
  const pollPlan = useCallback((wishId: string, startedAt: number, failCount = 0) => {
    timerRef.current = setTimeout(async () => {
      timerRef.current = null
      const reply = await wishGet(wishId)
      if (!mountedRef.current) return
      const fails = reply.ok ? 0 : failCount + 1
      if (fails >= 5) setState((prev) => ({ ...prev, error: 'networkError' }))
      else if (fails === 0 && stateRef.current.error === 'networkError') setState((prev) => ({ ...prev, error: null }))
      // 与 poll 同一的取消竞态闸门：规划拍醒来时流程必须仍在 planning。
      const flow = stateRef.current
      if (flow.wishId !== wishId || flow.phase !== 'planning') return
      const view = reply.ok ? reply.data?.wish : undefined
      const terminal = view ? phaseOfStatus(view.status) : null
      if (view && terminal && view.finished_at) {
        setState((prev) => ({ ...prev, phase: terminal, result: view.result || null, error: null }))
        return
      }
      const card = view && view.status === 'awaiting_confirm' ? view.plan?.estimate : undefined
      if (view && card) {
        setState((prev) => ({ ...prev, phase: 'awaiting_confirm', estimate: card, error: null }))
        return
      }
      if (Date.now() - startedAt > WISH_POLL_MAX_MS) {
        setState((prev) => ({ ...prev, phase: 'failed', result: { error: 'poll_timeout' } }))
        return
      }
      pollPlan(wishId, startedAt, fails)
    }, WISH_PLAN_POLL_MS)
  }, [])

  const start = useCallback(async (intent: string, picked?: File[]) => {
    const text = intent.trim()
    if (!text) return
    const gen = ++generationRef.current
    const chosen = (picked || []).slice(0, 20)
    const oversized = chosen.find((file) => file.size > MAX_WISH_ASSET_BYTES)
    if (oversized) {
      setState((prev) => ({ ...prev, phase: 'idle', intent: text, error: 'fileTooLarge' }))
      return
    }
    // 超过内联上限的附件先走资产通道（大文件可能要几分钟）：期间可取消，取消后不再建愿望。
    // 大图先在浏览器里压一道（>2MB jpg/png）：压完很多就能直接内联——省带宽，
    // 也省掉「上传资产 → 愿望只带地址」的额外一次往返。压缩/上传期间都算准备附件。
    const needsUpload = chosen.some(needsWishUpload)
    const willCompress = chosen.some((file) => pickUploadCompression(file) !== null)
    const uploadAbort = new AbortController()
    uploadAbortRef.current = uploadAbort
    if (needsUpload || willCompress) {
      setState((prev) => ({ ...prev, phase: 'uploading', intent: text, files: [], estimate: null, result: null, error: null, uploadPercent: 0, shrunk: null }))
    }
    let prepared = chosen
    let shrunk: WishFlowState['shrunk'] = null
    if (willCompress) {
      try {
        const prep = await compressWishAttachments(chosen)
        prepared = prep.files
        if (prep.shrunkCount > 0) shrunk = { count: prep.shrunkCount, savedBytes: prep.savedBytes }
      } catch { prepared = chosen }
      if (!isActive(gen) || uploadAbort.signal.aborted) return
    }
    const files: WishInlineFile[] = []
    try {
      // 按用户选的顺序逐个处理：能内联的直接读，太大的上传后只带平台资产地址。
      for (const file of prepared) {
        if (!needsWishUpload(file)) {
          // 读不出的附件当没带：agent 会如实追问缺什么，用户看到的是追问而不是静默失败。
          try { files.push(await fileToInline(file)) } catch { /* 见上 */ }
          continue
        }
        files.push(await wishUploadAsset(file, (percent) => {
          if (isActive(gen)) setState((prev) => ({ ...prev, uploadPercent: percent }))
        }, uploadAbort.signal))
      }
    } catch (error) {
      uploadAbortRef.current = null
      // 用户取消或组件已卸载：cancel() 已把状态归位，这里只收尾。
      if (!isActive(gen) || uploadAbort.signal.aborted) return
      // 服务端拒绝的具体原因透出（准入拒绝/超限/HTTP 细节）——通用「上传失败，请重试」
      // 会让用户不知道为什么传不上；提不出原因的纯网络层错误才落通用文案。
      const reason = uploadErrorReason(error)
      setState((prev) => ({ ...prev, phase: 'idle', uploadPercent: 0, error: reason ? { server: reason } : 'uploadFailed' }))
      return
    }
    uploadAbortRef.current = null
    if (!isActive(gen) || uploadAbort.signal.aborted) return
    setState((prev) => ({ ...prev, phase: 'quoting', intent: text, uploadPercent: 0, files, shrunk, estimate: null, result: null, error: null }))
    const reply = await wishCreate({ intent: text, ...(files.length ? { files } : {}), require_confirm: true })
    // 取消/重开后的迟到报价回包直接丢弃，不能覆盖 cancel() 写回的 idle。
    if (!isActive(gen)) return
    if (!reply.ok) {
      setState((prev) => ({ ...prev, phase: 'idle', error: errorFromCode(reply.code, reply.status) }))
      return
    }
    const data = reply.data
    if (data.status === 'awaiting_confirm' && data.estimate) {
      setState((prev) => ({ ...prev, phase: 'awaiting_confirm', wishId: data.wish_id, estimate: data.estimate ?? null, error: null }))
      return
    }
    // 先规划后报价：请求等不到计划，小管家还在规划——面板显示规划中并轮询等确认卡（此时没扣款）。
    if (data.status === 'planning') {
      setState((prev) => ({ ...prev, phase: 'planning', wishId: data.wish_id, estimate: null, result: null, error: null }))
      pollPlan(data.wish_id, Date.now())
      return
    }
    // 规划阶段就结束（现有工具做不了 / 连计划都列不出）：没有扣积分，把小管家的说明当结果展示。
    const ended = data.status ? phaseOfStatus(data.status) : null
    if (ended && data.result) {
      setState((prev) => ({ ...prev, phase: ended, wishId: data.wish_id, result: data.result ?? null, error: null }))
      return
    }
    setState((prev) => ({ ...prev, phase: 'idle', error: 'estimateFailed' }))
  }, [isActive, pollPlan])

  const confirm = useCallback(async () => {
    const current = stateRef.current
    if (!current.wishId || current.phase !== 'awaiting_confirm') return
    const gen = generationRef.current
    setState((prev) => ({ ...prev, phase: 'confirming', error: null }))
    const reply = await wishConfirm(current.wishId, current.intent)
    // 确认期间取消/重开后回包作废，避免迟到 submitted 把面板重新推进 executing。
    if (!isActive(gen)) return
    if (!reply.ok) {
      // 积分不足 / 状态已变：愿望仍在确认卡（未扣款），用户可换愿望或充值后再确认。
      setState((prev) => ({ ...prev, phase: 'awaiting_confirm', error: errorFromCode(reply.code, reply.status) }))
      return
    }
    const data = reply.data
    if (data.status === 'submitted' && data.delivered) {
      const startedAt = Date.now()
      setState((prev) => ({ ...prev, phase: 'executing', startedAt, estimate: data.estimate || prev.estimate }))
      poll(current.wishId, startedAt)
      return
    }
    // 没派出去（机器不在线）：服务端已退款、愿望留在确认卡。
    setState((prev) => ({ ...prev, phase: 'awaiting_confirm', error: 'clientOffline' }))
  }, [isActive, poll])

  const cancel = useCallback(async () => {
    const gen = ++generationRef.current
    const current = stateRef.current
    // 规划中的愿望同样没扣款：取消后直接回到输入（服务端会通知 client 终止小管家）。
    const onConfirmCard = current.phase === 'awaiting_confirm' || current.phase === 'confirming' || current.phase === 'planning'
    if (!current.wishId || current.phase === 'idle' || current.phase === 'uploading') {
      stopPolling()
      // 上传中取消：掐断在途上传，start() 醒来看到 aborted 就不再建愿望。
      uploadAbortRef.current?.abort()
      uploadAbortRef.current = null
      setState((prev) => ({ ...prev, phase: 'idle', uploadPercent: 0, estimate: null, result: null, error: null, shrunk: null }))
      return
    }
    stopPolling()
    const reply = await wishCancel(current.wishId)
    if (!isActive(gen)) return
    if (!reply.ok && reply.status !== 0) {
      const failure = errorFromCode(reply.code, reply.status)
      // 执行中被拒（愿望可能已到终态/任务仍在跑）：进入本分支前已 stopPolling，
      // 必须恢复轮询——否则面板永远停在执行中，终态结果也带不出来。
      if (!onConfirmCard) poll(current.wishId, current.startedAt || Date.now())
      setState((prev) => ({
        ...prev,
        phase: onConfirmCard ? 'awaiting_confirm' : prev.phase,
        // 执行中被拒多半是愿望已到终态（已结算）：恢复的轮询会带出结果，不是「请重新许愿」。
        error: !onConfirmCard && failure === 'notConfirmable' ? 'cancelRejected' : failure,
      }))
      return
    }
    // 确认卡阶段没扣款：回到输入即可（服务端 24h 清扫会收掉未确认的愿望）。
    if (onConfirmCard) {
      setState((prev) => ({ ...prev, phase: 'idle', estimate: null, result: null, error: null, shrunk: null }))
      return
    }
    // 执行中：只有服务端确认了取消，预扣才算已全额退回。网络层失败（status 0）时
    // 服务端是否收到未知——留在执行态、恢复轮询并提示，让用户能再点一次取消。
    if (!reply.ok) {
      poll(current.wishId, current.startedAt || Date.now())
      setState((prev) => ({ ...prev, error: 'networkError' }))
      return
    }
    const cap = current.estimate?.max_points ?? 0
    setState((prev) => ({
      ...prev,
      phase: 'cancelled',
      error: null,
      result: { billing: { est_points: prev.estimate?.credits ?? 0, cap_points: cap, actual_points: 0, charged_points: 0, agent_fee: 0, tool_points: 0, over_estimate: false, tool_breakdown: [] } },
    }))
  }, [isActive, poll, stopPolling])

  const reset = useCallback(() => {
    generationRef.current += 1
    stopPolling()
    uploadAbortRef.current?.abort()
    uploadAbortRef.current = null
    setState(INITIAL)
  }, [stopPolling])

  return { ...state, start, confirm, cancel, reset }
}
