/**
 * CanvasHistoryDialog — 画布历史版本（迁移 0087）。
 *
 * 入口在“打开”列表的右键菜单。列表来自 GET /canvas/projects/:id/versions（不含画布内容）；
 * 恢复交给页签层的 restoreVersion（未保存改动先落盘 → 服务端恢复 → 重新拉取页签内容），
 * 本组件只负责确认、结果提示与列表刷新。恢复本身可撤销：恢复前的内容由服务端存成最新版本，
 * 所以恢复成功后列表刷新即可看到它。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { getCanvasVersions, type CanvasVersionItem } from '../lib/api'
import { localizedError } from '../lib/utils'
import { useI18n } from '../contexts/I18nContext'
import ConfirmDialog from './ConfirmDialog'
import CanvasDialogShell from './CanvasDialogShell'
import { formatCanvasHistoryDate, formatCanvasHistorySize } from './canvasHistoryFormat'

type Phase = 'loading' | 'error' | 'ready'
export type CanvasVersionRestoreResult = 'restored' | 'save_failed' | 'reload_failed';

function isVersionItem(value: unknown): value is CanvasVersionItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && item.id.trim().length > 0
}

/** 版本的展示时刻：优先「这份内容最后保存的时间」，缺省回落「留档时间」。 */
const versionTime = (version: CanvasVersionItem) => version.saved_at || version.created_at;

export default function CanvasHistoryDialog({ open, project, restoreVersion, onClose, restoreFocusRef }: {
  open: boolean
  /** 目标画布；null = 没选定（对话框不发请求）。 */
  project: { id: string; name: string } | null
  /** 由页签层执行恢复；返回值决定提示文案。 */
  restoreVersion: (projectId: string, versionId: string) => Promise<CanvasVersionRestoreResult>
  onClose: () => void
  restoreFocusRef?: RefObject<HTMLElement | null>
}) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState<CanvasVersionItem[]>([])
  const [phase, setPhase] = useState<Phase>('loading')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<CanvasVersionItem | null>(null)
  const [restoreError, setRestoreError] = useState('')
  const requestIdRef = useRef(0)
  const projectId = project?.id ?? '';

  const load = useCallback(async () => {
    if (!projectId) return
    const requestId = ++requestIdRef.current
    setPhase('loading')
    setLoadError('')
    try {
      const resp = await getCanvasVersions(projectId)
      if (requestId !== requestIdRef.current) return
      setVersions(Array.isArray(resp?.versions) ? resp.versions.filter(isVersionItem) : [])
      setPhase('ready')
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return
      setLoadError(localizedError(err, t, t.canvasToolbar.historyLoadFailed))
      setPhase('error')
    }
  }, [projectId, t])

  useEffect(() => {
    if (open) void load()
    // 关闭/切换目标时作废在途请求的回写，不让 A 画布的版本列表盖到 B 画布上
    else requestIdRef.current += 1
    return () => { requestIdRef.current += 1 }
  }, [open, load])

  const confirmRestore = async () => {
    if (!project || !restoreTarget || busy) return
    setBusy(true)
    setNotice('')
    setRestoreError('')
    try {
      const result = await restoreVersion(project.id, restoreTarget.id)
      if (result === 'save_failed') {
        setRestoreError(t.canvasToolbar.historySaveCurrentFailed)
        return
      }
      setRestoreTarget(null)
      const time = formatCanvasHistoryDate(versionTime(restoreTarget), lang)
      setNotice(result === 'reload_failed' ? t.canvasToolbar.historyRestoredReloadFailed(time) : t.canvasToolbar.historyRestored(time))
      await load()
    } catch (err: unknown) {
      // 服务端恢复失败：关掉确认框，原因显示在列表上方
      setRestoreTarget(null)
      setRestoreError(localizedError(err, t, t.canvasToolbar.historyActionFailed))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <CanvasDialogShell open={open} title={`${t.canvasToolbar.historyTitle}${project?.name ? ` · ${project.name}` : ''}`} onClose={onClose} busy={busy} restoreFocusRef={restoreFocusRef}>
        {phase === 'ready' && <p className="text-2 mb-3 text-sm">{t.canvasToolbar.historyIntro}</p>}
        <div role="status" aria-live="polite" className="text-muted mb-2 min-h-5 text-xs break-words">{notice}</div>
        {restoreError && <p role="alert" className="text-danger mb-2 text-sm">{restoreError}</p>}
        {phase === 'loading' ? (
          <div className="flex justify-center py-8"><span className="ui-spinner h-5 w-5 animate-spin" /></div>
        ) : phase === 'error' ? (
          <div className="text-danger py-6 text-center text-sm">
            <p>{t.canvasToolbar.historyUnavailable}</p>
            <p className="text-muted mt-1 text-xs break-words">{loadError}</p>
            <button type="button" onClick={() => void load()} className="admin-button mt-3 min-h-10 rounded-lg px-3 py-1.5 text-xs">{t.canvasToolbar.retry}</button>
          </div>
        ) : versions.length === 0 ? (
          <p className="text-muted py-8 text-center text-sm">{t.canvasToolbar.historyEmpty}</p>
        ) : (
          <ul className="space-y-2">
            {versions.map(version => (
              <li key={version.id} className="border-subtle flex items-center gap-3 rounded-lg border px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-1 truncate text-sm font-medium">{formatCanvasHistoryDate(versionTime(version), lang)}</div>
                  <div className="text-muted mt-0.5 truncate text-xs">
                    {t.canvasToolbar.historyNodes(version.node_count || 0)} · {formatCanvasHistorySize(version.size)}
                    {version.name ? ` · ${version.name}` : ''}
                  </div>
                </div>
                <button type="button" onClick={() => { setRestoreError(''); setRestoreTarget(version) }} disabled={busy} className="admin-button min-h-10 shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                  {t.canvasToolbar.historyRestore}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} disabled={busy} className="admin-button min-h-10 rounded-xl px-4 py-2 text-sm font-medium">{t.common.close}</button>
        </div>
      </CanvasDialogShell>
      {/* 二级确认是外壳的兄弟而非 children：合成事件沿组件树冒泡，塞进去会让 Esc 同时关掉两层 */}
      <ConfirmDialog
        open={restoreTarget !== null}
        title={t.canvasToolbar.historyRestoreTitle}
        message={t.canvasToolbar.historyRestoreMessage(project?.name ?? '', formatCanvasHistoryDate(restoreTarget ? versionTime(restoreTarget) : null, lang))}
        error={restoreError}
        loading={busy}
        onCancel={() => { if (!busy) setRestoreTarget(null) }}
        onConfirm={() => void confirmRestore()}
      />
    </>
  )
}
