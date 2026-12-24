/**
 * AdminSchedulingPanel — 后台 dashboard 的调度观测卡（2026-09-16 第四批；2026-11-27 卡片化重构）。
 *
 * 数据源 GET /api/v1/admin/scheduling/trail（DO 内存 ring，hibernation 后为空）：
 * 生效配置（SCHED_* 三旋钮）+ 排队等待 SLO + 公共池租户占用 + 最近派发决策。
 * 自包含组件：挂载即拉取，失败/降级静默收缩为提示行，不阻塞 dashboard 其余卡片。
 * 布局：配置/SLO/亲和 → key-value 小卡网格；sanity/归档/池/信誉 → 分区卡片；派发表独立卡。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { adminFetch } from './AdminConsole'
import { useI18n } from '../contexts/I18nContext'
import { useConfirm } from '../lib/useConfirm'
import { toast } from './Toast'

interface SchedulingTrailPayload {
  ok?: boolean
  degraded?: boolean
  trail?: Array<{
    at?: number
    taskId?: string
    projectId?: string
    minVramMb?: number
    winner?: string
    score?: number
    reason?: string
    contenders?: Array<{ id: string; score: number }>
  }>
  queue_wait_slo?: { count: number; p50_ms: number; p95_ms: number; max_ms: number } | null
  public_pool_ledger?: Array<{ client_id: string; owner_id: string; running: number }>
  node_reputation?: Array<{ client_id: string; success: number; failure: number }>
  input_cache_stats?: { tracked_paths: number }
  config_hash?: string
  model_affinity_stats?: { decisions: number; hits: number }
  telemetry_sanity?: Array<{ rule: string; count: number }>
  scheduling_last_ops?: Array<{ type: 'archive' | 'restore'; actor: string; key?: string; at: number }>
  effective_config?: { public_pool_per_user_cap: number; pending_aging_step_ms: number; high_priority_active_cap: number; reputation_ttl_ms: number; recovery_consecutive_success: number; sanity_alert_threshold: number }
}

/** key-value 小卡：标签在上、数值加粗在下。 */
function SchedStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-h-[62px] flex-col justify-between rounded-lg border admin-line surface-2 px-3 py-2.5">
      <div className="text-[10px] leading-tight text-muted">{label}</div>
      <div className="mt-1 text-sm font-semibold leading-tight text-1">{value}</div>
    </div>
  )
}

/** 分区卡片：标题 + 内容。 */
function SchedSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border admin-line surface-2 p-3">
      <div className="mb-1.5 text-[11px] font-medium text-2">{title}</div>
      {children}
    </div>
  )
}

export function AdminSchedulingPanel({ refreshSignal = 0, canWrite = true }: { refreshSignal?: number; canWrite?: boolean }) {
  const { t } = useI18n()
  const labels = t.adminConsole.labels
  const { confirm, dialog } = useConfirm()
  const [data, setData] = useState<SchedulingTrailPayload | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const requestIdRef = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current
    try {
      const payload = await adminFetch<SchedulingTrailPayload>(t, '/scheduling/trail')
      if (!aliveRef.current || requestId !== requestIdRef.current) return
      setData(payload)
      setFailed(false)
    } catch {
      if (!aliveRef.current || requestId !== requestIdRef.current) return
      setFailed(true)
    }
  }, [t])

  useEffect(() => { void refresh() }, [refresh])
  // admin WS 推送 scheduling_decision 时由 AdminConsole 递增 refreshSignal 触发即时刷新
  useEffect(() => { if (refreshSignal > 0) void refresh() }, [refreshSignal, refresh])

  if (failed) {
    return (
      <div className="surface-2 rounded p-4 text-xs text-muted" data-testid="admin-scheduling-panel">
        {labels.sched_title} · {labels.sched_unavailable}
      </div>
    )
  }
  if (!data) return null
  const cfg = data.effective_config
  const trackedPaths = data.input_cache_stats?.tracked_paths
  const slo = data.queue_wait_slo
  const pool = data.public_pool_ledger || []
  const trail = data.trail || []
  const affinity = data.model_affinity_stats
  const sanity = data.telemetry_sanity || []

  return (
    <div className="space-y-3 rounded-xl border admin-line surface-2 p-4" data-testid="admin-scheduling-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-1">{labels.sched_title}</h3>
        <button onClick={() => void refresh()} className="rounded px-2 py-1 text-[11px] text-muted transition hover:bg-[var(--bg-hover)] hover:text-1">
          {t.adminConsole.refresh}
        </button>
      </div>

      {/* 生效配置 + SLO + 亲和 + 缓存：key-value 小卡网格（auto-fit 稀疏数据也拉满整行，防半行死区） */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(168px,1fr))] gap-2">
        {cfg && <>
          <SchedStat label={labels.sched_public_pool_cap} value={cfg.public_pool_per_user_cap} />
          <SchedStat label={labels.sched_aging_step} value={`${Math.round(cfg.pending_aging_step_ms / 60_000)}min`} />
          <SchedStat label={labels.sched_high_cap} value={cfg.high_priority_active_cap} />
          <SchedStat label={labels.sched_recovery} value={cfg.recovery_consecutive_success} />
          <SchedStat label={labels.sched_input_cache} value={trackedPaths ?? '—'} />
        </>}
        {slo ? (
          <SchedStat label={labels.sched_slo} value={`p50 ${Math.round(slo.p50_ms / 1000)}s · p95 ${Math.round(slo.p95_ms / 1000)}s`} />
        ) : (
          <SchedStat label={labels.sched_slo} value={<span className="text-2">{labels.sched_slo_empty}</span>} />
        )}
        <SchedStat
          label={labels.sched_affinity}
          value={affinity && affinity.decisions > 0
            ? `${affinity.hits}/${affinity.decisions}`
            : <span className="text-2">{labels.sched_slo_empty}</span>}
        />
        {data.config_hash && (
          <div className="col-span-2 rounded-lg border admin-line surface-2 px-3 py-2">
            <div className="text-[10px] text-muted">{labels.sched_hash}</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-2" title={data.config_hash}>{data.config_hash}</div>
          </div>
        )}
      </div>

      {/* 分区卡片：健全性 + 归档回灌 | 池占用 + 节点信誉 */}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          <SchedSection title={labels.sched_sanity_hits}>
            {sanity.length === 0 ? (
              <div className="text-[11px] text-2">{labels.sched_none}</div>
            ) : (
              <ul className="space-y-0.5 text-muted">
                {sanity.slice(0, 8).map((item) => (
                  <li key={item.rule} className="font-mono text-[length:var(--desk-label)]">
                    {item.rule} ×{item.count}
                  </li>
                ))}
              </ul>
            )}
          </SchedSection>
          <SchedSection title={labels.sched_last_ops}>
            {Array.isArray(data.scheduling_last_ops) && data.scheduling_last_ops.length > 0 ? (
              <ul className="mb-2 space-y-0.5 font-mono text-[length:var(--desk-label)] text-muted">
                {data.scheduling_last_ops.slice(0, 3).map((op, index) => (
                  <li key={`${op.at}-${index}`} className="truncate">
                    {op.type} · {op.actor} · {new Date(op.at).toLocaleString()}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mb-2 text-[11px] text-2">{labels.sched_none}</div>
            )}
          {canWrite && <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={async () => {
                if (!canWrite) return
                setBusy(true)
                try {
                  const preview = await adminFetch<{ archived?: number }>(t, '/scheduling/archive', { method: 'POST', body: JSON.stringify({ dry_run: true }) })
                  if ((preview.archived || 0) === 0) { setNotice(labels.sched_none); return }
                  if (!(await confirm(labels.sched_archive, `${labels.sched_archive_confirm}: ${preview.archived}`))) return
                  const result = await adminFetch<{ key?: string }>(t, '/scheduling/archive', { method: 'POST', body: '{}' })
                  setNotice(`${labels.sched_archive}: ${result.key || ''}`)
                  void refresh()
                } catch { setNotice(labels.sched_unavailable) } finally { setBusy(false) }
              }}
              className="admin-button rounded-lg px-3 py-1.5 text-[11px] transition disabled:opacity-50"
            >{labels.sched_archive}</button>
            <button
              disabled={busy}
              onClick={async () => {
                if (!canWrite) return
                setBusy(true)
                try {
                  const preview = await adminFetch<{ etag?: string; would_restore?: unknown[] }>(t, '/scheduling/restore', { method: 'POST', body: JSON.stringify({ dry_run: true }) })
                  const count = (preview.would_restore || []).length
                  if (count === 0 || !preview.etag) { setNotice(labels.sched_none); return }
                  if (!(await confirm(labels.sched_restore, `${labels.sched_restore_confirm}: ${count}`))) return
                  await adminFetch(t, '/scheduling/restore', { method: 'POST', body: JSON.stringify({ if_match: preview.etag }) })
                  setNotice(labels.sched_restore)
                  void refresh()
                } catch { setNotice(labels.sched_unavailable) } finally { setBusy(false) }
              }}
              className="admin-button rounded-lg px-3 py-1.5 text-[11px] transition disabled:opacity-50"
            >{labels.sched_restore}</button>
            {notice && <span className="self-center font-mono text-[10px] text-muted">{notice}</span>}
          </div>}
          </SchedSection>
        </div>

        <div className="space-y-3">
          <SchedSection title={labels.sched_pool}>
            {pool.length === 0 ? (
              <div className="text-[11px] text-2">{labels.sched_pool_empty}</div>
            ) : (
              <ul className="space-y-0.5">
                {pool.slice(0, 8).map((item) => (
                  <li key={`${item.client_id}-${item.owner_id}`} className="truncate font-mono text-[length:var(--desk-label)] text-2">
                    {item.client_id.slice(0, 16)}… ← {item.owner_id.slice(0, 8)}… ×{item.running}
                  </li>
                ))}
              </ul>
            )}
          </SchedSection>
          <SchedSection title={labels.sched_reputation}>
            {(data.node_reputation || []).length === 0 ? (
              <div className="text-[11px] text-2">{labels.sched_reputation_empty}</div>
            ) : (
              <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[length:var(--desk-label)] text-2">
                {(data.node_reputation || []).slice(0, 8).map((item) => (
                  <span key={item.client_id} className="inline-flex items-center gap-1">
                    <span>{item.client_id.slice(0, 12)}… {item.success}✓/{item.failure}✗</span>
                    {canWrite && <button
                      disabled={busy}
                      onClick={async () => {
                        if (!canWrite || busy) return
                        // 破坏性操作二次确认（与后台 confirm/reset 交互规范一致）
                        if (!(await confirm(labels.sched_reputation_reset, `${labels.sched_reputation_reset}? ${item.client_id}`))) return
                        setBusy(true)
                        try {
                          await adminFetch(t, '/scheduling/reputation', { method: 'POST', body: JSON.stringify({ client_id: item.client_id, action: 'reset', request_id: crypto.randomUUID() }) }, undefined)
                          void refresh()
                        } catch {
                          setNotice(labels.sched_unavailable)
                          toast.error(labels.sched_unavailable)
                        } finally { setBusy(false) }
                      }}
                      className="rounded px-1 text-[10px] text-muted transition hover:bg-[var(--bg-hover)] hover:text-1 disabled:opacity-50"
                    >{labels.sched_reputation_reset}</button>}
                  </span>
                ))}
              </div>
            )}
          </SchedSection>
        </div>
      </div>

      {/* 最近派发决策：独立卡片 + 表格 */}
      <SchedSection title={labels.sched_recent}>
        {trail.length === 0 ? (
          <div className="text-[11px] text-muted">{labels.sched_none}</div>
        ) : (
          <div className="max-h-40 overflow-auto">
            <table className="w-full text-[length:var(--desk-label)]">
              <tbody>
                {trail.slice(0, 10).map((item, index) => (
                  <tr key={`${item.taskId || 'na'}-${index}`} className="border-t border-[var(--bg-surface-2)]">
                    <td className="py-1 pr-2 text-muted whitespace-nowrap">{item.at ? new Date(item.at).toLocaleTimeString() : '—'}</td>
                    <td className="py-1 pr-2 font-mono">{item.taskId?.slice(0, 12) || '—'}</td>
                    <td className="py-1 pr-2">{item.projectId || '—'}</td>
                    <td className="py-1 pr-2 font-mono">{item.winner || '—'}{typeof item.score === 'number' ? ` (${item.score})` : ''}</td>
                    <td className="py-1 text-muted">{item.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SchedSection>
      {dialog}
    </div>
  )
}
