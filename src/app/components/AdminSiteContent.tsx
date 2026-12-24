/**
 * AdminSiteContent — 「产品页内容」管理面板（AdminConsole products tab）。
 *
 * 数据流：GET /api/v1/admin/site/products（全量含隐藏）→ 表格编辑
 * （名称/标语/排序/状态/JSON 内容块）→ PUT 全量保存（后端校验形状）。
 * 「从内置模板初始化」：把前端 site/catalog.ts 静态目录 POST 风格种入 D1
 * （PUT 同端点），首次使用一键迁移。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { adminFetch } from './AdminConsole'
import { siteProducts } from '../../site/catalog'
import { useI18n } from '../contexts/I18nContext'
import { toast } from './Toast'

interface AdminProductRow {
  id: string
  sort_order: number
  status: string
  content: Record<string, unknown> | null
  updated_at: string
  updated_by: string | null
}

export function AdminSiteContentPanel({ canWrite = true }: { canWrite?: boolean } = {}): JSX.Element {
  const { t } = useI18n()
  const tr = t.adminPanels
  const [rows, setRows] = useState<AdminProductRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftJson, setDraftJson] = useState('')
  // 乐观并发版本基准（If-Match）：GET 时记录服务端目录版本，PUT 时回传——
  // 期间被其他管理员保存过则 409，刷新重编（lost update 防护，2026-09-26）。
  const versionRef = useRef('')
  const loadSeqRef = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    try {
      const data = await adminFetch<{ products?: AdminProductRow[]; version?: string }>(t, '/site/products')
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      setRows(data.products || [])
      versionRef.current = data.version || ''
    } catch (error) {
      if (!aliveRef.current || seq !== loadSeqRef.current) return
      toast.error(error instanceof Error ? error.message : tr.loadFailed)
    } finally {
      if (aliveRef.current && seq === loadSeqRef.current) setLoading(false)
    }
  }, [t, tr])

  useEffect(() => { void load() }, [load])

  async function saveAll() {
    if (!canWrite) return
    setSaving(true)
    try {
      const products = rows.map(row => ({ ...row.content, id: row.id, sort_order: row.sort_order, status: row.status }))
      const data = await adminFetch<{ ok: boolean; saved?: number; error?: { message?: string } }>(t, '/site/products', {
        method: 'PUT',
        headers: versionRef.current ? { 'If-Match': `"site-products-${versionRef.current}"` } : {},
        body: JSON.stringify({ products }),
      }, 'site-products-save')
      if (data.ok) { toast.success(tr.scSaved(data.saved ?? 0)); await load() }
    } catch (error) {
      // 409 冲突按稳定码判定（adminFetch 把 error.code 挂在 Error 上）——
      // 不能字符串匹配服务端中文 message（Worker 文案改动即静默失效）
      const conflict = (error as { code?: string }).code === 'VERSION_CONFLICT'
      const message = error instanceof Error ? error.message : tr.saveFailed
      toast.error(conflict ? tr.scConflictHint(message) : message)
    } finally { setSaving(false) }
  }

  async function seedFromStatic() {
    if (!canWrite) return
    setSaving(true)
    try {
      // 保留内置目录的 status（soon/hidden 语义）：seed 只是内容初始化，不应把
      // 未上线产品翻成 live 提前挂出购买入口（安全审计 2026-09-04）。
      const products = siteProducts.map((p, index) => ({ ...p, sort_order: index }))
      const data = await adminFetch<{ ok: boolean; saved?: number }>(t, '/site/products', {
        method: 'PUT',
        headers: versionRef.current ? { 'If-Match': `"site-products-${versionRef.current}"` } : {},
        body: JSON.stringify({ products }),
      }, 'site-products-seed')
      if (data.ok) { toast.success(tr.scSeeded(data.saved ?? 0)); await load() }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tr.scSeedFailed)
    } finally { setSaving(false) }
  }

  function beginEdit(row: AdminProductRow) {
    if (!canWrite) return
    setEditingId(row.id)
    setDraftJson(JSON.stringify(row.content ?? {}, null, 2))
  }

  function applyEdit() {
    if (!canWrite || !editingId) return
    try {
      const parsed = JSON.parse(draftJson) as Record<string, unknown>
      setRows(current => current.map(r => (r.id === editingId ? { ...r, content: parsed } : r)))
      setEditingId(null)
    } catch {
      toast.error(tr.scJsonParseFailed)
    }
  }

  const cell = 'px-3 py-2 text-xs align-top'

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{tr.scDescription}</p>
        <div className="flex gap-2">
          {canWrite && rows.length === 0 && (
            <button type="button" disabled={saving} onClick={seedFromStatic} className="admin-button rounded-lg px-3 py-1.5 text-xs">{tr.scSeed}</button>
          )}
          {canWrite && rows.length > 0 && (
            <button type="button" disabled={saving} onClick={saveAll} className="btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
              {saving ? tr.scSaving : tr.scSaveCatalog}
            </button>
          )}
        </div>
      </div>

      {loading ? <p className="text-sm text-muted">{tr.loading}</p> : rows.length === 0 ? (
        <p className="text-sm text-muted">{tr.scNotInitialized}</p>
      ) : (
        <div className="admin-panel overflow-x-auto rounded-xl border border-[var(--border-color)]">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[var(--border-color)] text-xs text-muted">
                <th className="px-3 py-2">{tr.scColSort}</th><th className="px-3 py-2">ID</th><th className="px-3 py-2">{tr.scColName}</th>
                <th className="px-3 py-2">{tr.scColStatus}</th><th className="px-3 py-2">{tr.scColUpdated}</th>{canWrite && <th className="px-3 py-2">{tr.annColActions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const nameZh = (row.content?.name as { zh?: string } | undefined)?.zh ?? '—'
                return (
                  <tr key={row.id} className="border-b border-[var(--border-color)] last:border-0">
                    <td className={cell}>
                      <input type="number" value={row.sort_order} disabled={!canWrite} className="admin-control w-16 rounded px-2 py-1 text-xs"
                        onChange={e => setRows(current => current.map(r => (r.id === row.id ? { ...r, sort_order: Number(e.target.value) || 0 } : r)))} />
                    </td>
                    <td className={cell + ' font-mono'}>{row.id}</td>
                    <td className={cell}>{nameZh}</td>
                    <td className={cell}>
                      <select value={row.status} disabled={!canWrite} className="admin-control rounded px-2 py-1 text-xs"
                        onChange={e => setRows(current => current.map(r => (r.id === row.id ? { ...r, status: e.target.value } : r)))}>
                        <option value="live">live</option><option value="soon">soon</option><option value="hidden">hidden</option>
                      </select>
                    </td>
                    <td className={cell + ' text-muted'}>{String(row.updated_at).slice(0, 16).replace('T', ' ')}</td>
                    {canWrite && <td className={cell}>
                      <button type="button" onClick={() => (editingId === row.id ? applyEdit() : beginEdit(row))} className="admin-button rounded px-2 py-1 text-xs">
                        {editingId === row.id ? tr.scApplyJson : tr.scEditJson}
                      </button>
                    </td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {canWrite && editingId && (
            <div className="border-t border-[var(--border-color)] p-3">
              <p className="mb-2 text-xs text-muted">{tr.scEditHint(editingId)}</p>
              <textarea value={draftJson} onChange={e => setDraftJson(e.target.value)} rows={14}
                className="admin-control w-full rounded-lg p-3 font-mono text-xs" spellCheck={false} />
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={applyEdit} className="btn-primary rounded-lg px-3 py-1.5 text-xs font-semibold">{tr.scApplyToTable}</button>
                <button type="button" onClick={() => setEditingId(null)} className="admin-button rounded-lg px-3 py-1.5 text-xs">{tr.cancel}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
