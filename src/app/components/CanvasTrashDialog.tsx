/**
 * CanvasTrashDialog — 画布回收站（迁移 0087）。
 *
 * 入口在“打开”下拉底部。列表来自 GET /canvas/trash；恢复 / 彻底删除都是真实的服务端操作，
 * 失败原因就地显示：名额已满（403 PROJECT_LIMIT_REACHED）时服务端保留回收站那份，给比通用
 * 「已达上限」更具体的下一步；数据库未升级时 503 有专属词条。
 *
 * 焦点归还目标必须由调用方给：入口按钮随下拉菜单一起卸载，缺省归还会把焦点丢到 body。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { getCanvasTrash, purgeCanvasProject, restoreCanvasProject, type CanvasTrashItem } from '../lib/api'
import { localizedError, stableErrorCode } from '../lib/utils'
import { useI18n } from '../contexts/I18nContext'
import ConfirmDialog from './ConfirmDialog'
import CanvasDialogShell from './CanvasDialogShell'
import { formatCanvasHistoryDate } from './canvasHistoryFormat'

type Phase = 'loading' | 'error' | 'ready'

function isTrashItem(value: unknown): value is CanvasTrashItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && item.id.trim().length > 0
}

const DEFAULT_RETENTION_DAYS = 30;

export default function CanvasTrashDialog({ open, onClose, onRestored, restoreFocusRef }: {
  open: boolean
  onClose: () => void
  /** 成功恢复一张画布后回调（“打开”列表需要重新拉取）。 */
  onRestored?: (id: string) => void
  restoreFocusRef?: RefObject<HTMLElement | null>
}) {
  const { t, lang } = useI18n()
  const [items, setItems] = useState<CanvasTrashItem[]>([])
  const [retentionDays, setRetentionDays] = useState(DEFAULT_RETENTION_DAYS)
  const [phase, setPhase] = useState<Phase>('loading')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [purgeError, setPurgeError] = useState('')
  /** 在途请求所在的条目：同一时刻只允许一个写操作，避免两个请求互相改同一份列表。 */
  const [busyId, setBusyId] = useState<string | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<CanvasTrashItem | null>(null)
  const requestIdRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current
    setPhase('loading')
    setLoadError('')
    try {
      const resp = await getCanvasTrash()
      if (requestId !== requestIdRef.current) return
      setItems(Array.isArray(resp?.projects) ? resp.projects.filter(isTrashItem) : [])
      setRetentionDays(typeof resp?.retention_days === 'number' && resp.retention_days > 0 ? resp.retention_days : DEFAULT_RETENTION_DAYS)
      setPhase('ready')
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return
      setLoadError(localizedError(err, t, t.canvasToolbar.trashLoadFailed))
      setPhase('error')
    }
  }, [t])

  useEffect(() => {
    if (open) void load()
    // 关闭时作废在途请求的回写：下次打开重新拉取，不让旧结果覆盖新列表
    else requestIdRef.current += 1
  }, [open, load])

  const displayName = (item: CanvasTrashItem) => item.name?.trim() || t.canvasToolbar.untitledProject;

  const restore = async (item: CanvasTrashItem) => {
    if (busyId) return
    setBusyId(item.id)
    setNotice('')
    setActionError('')
    try {
      await restoreCanvasProject(item.id)
      setItems(current => current.filter(entry => entry.id !== item.id))
      setNotice(t.canvasToolbar.trashRestored(displayName(item)))
      onRestored?.(item.id)
    } catch (err: unknown) {
      setActionError(stableErrorCode(err) === 'PROJECT_LIMIT_REACHED' ? t.canvasToolbar.trashRestoreLimit : localizedError(err, t, t.canvasToolbar.trashActionFailed))
    } finally {
      setBusyId(null)
    }
  }

  const confirmPurge = async () => {
    if (!purgeTarget || busyId) return
    setBusyId(purgeTarget.id)
    setPurgeError('')
    try {
      await purgeCanvasProject(purgeTarget.id)
      setItems(current => current.filter(entry => entry.id !== purgeTarget.id))
      setPurgeTarget(null)
    } catch (err: unknown) {
      setPurgeError(localizedError(err, t, t.canvasToolbar.trashActionFailed))
    } finally {
      setBusyId(null)
    }
  }

  const rowAction = 'admin-button min-h-10 shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50';

  return (
    <>
      <CanvasDialogShell open={open} title={t.canvasToolbar.trashTitle} onClose={onClose} busy={busyId !== null} restoreFocusRef={restoreFocusRef}>
        {phase === 'ready' && <p className="text-2 mb-3 text-sm">{t.canvasToolbar.trashIntro(retentionDays)}</p>}
        <div role="status" aria-live="polite" className="text-muted mb-2 min-h-5 text-xs">{notice}</div>
        {actionError && <p role="alert" className="text-danger mb-2 text-sm">{actionError}</p>}
        {phase === 'loading' ? (
          <div className="flex justify-center py-8"><span className="ui-spinner h-5 w-5 animate-spin" /></div>
        ) : phase === 'error' ? (
          <div className="text-danger py-6 text-center text-sm">
            <p>{t.canvasToolbar.trashUnavailable}</p>
            <p className="text-muted mt-1 text-xs break-words">{loadError}</p>
            <button type="button" onClick={() => void load()} className="admin-button mt-3 min-h-10 rounded-lg px-3 py-1.5 text-xs">{t.canvasToolbar.retry}</button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-muted py-8 text-center text-sm">{t.canvasToolbar.trashEmpty}</p>
        ) : (
          <ul className="space-y-2">
            {items.map(item => (
              <li key={item.id} className="border-subtle flex items-center gap-3 rounded-lg border px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-1 truncate text-sm font-medium" title={displayName(item)}>{displayName(item)}</div>
                  <div className="text-muted mt-0.5 text-xs">
                    {formatCanvasHistoryDate(item.deleted_at, lang)}
                    {' · '}{t.canvasToolbar.historyNodes(item.node_count || 0)}
                    {item.purge_at ? ` · ${t.canvasToolbar.trashPurgeOn(formatCanvasHistoryDate(item.purge_at, lang))}` : ''}
                  </div>
                </div>
                <button type="button" onClick={() => void restore(item)} disabled={busyId !== null} className={rowAction}>
                  {busyId === item.id ? <span className="ui-spinner h-3.5 w-3.5 animate-spin" /> : t.canvasToolbar.trashRestore}
                </button>
                <button type="button" onClick={() => { setActionError(''); setPurgeError(''); setPurgeTarget(item) }} disabled={busyId !== null} className={`${rowAction} text-danger`}>
                  {t.canvasToolbar.trashPurge}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} disabled={busyId !== null} className="admin-button min-h-10 rounded-xl px-4 py-2 text-sm font-medium">{t.common.close}</button>
        </div>
      </CanvasDialogShell>
      {/* 二级确认是外壳的兄弟而非 children：合成事件沿组件树冒泡，塞进去会让 Esc 同时关掉两层 */}
      <ConfirmDialog
        open={purgeTarget !== null}
        title={t.canvasToolbar.trashPurgeTitle}
        message={t.canvasToolbar.trashPurgeMessage(purgeTarget ? displayName(purgeTarget) : '')}
        error={purgeError}
        loading={busyId !== null && purgeTarget !== null}
        onCancel={() => setPurgeTarget(null)}
        onConfirm={() => void confirmPurge()}
      />
    </>
  )
}
