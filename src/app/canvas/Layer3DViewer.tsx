import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../contexts/I18nContext'
import { computeLayerDepthGap } from '../lib/layerStack'
import { isLang, type Lang } from '../lib/i18n'

export interface Layer3DViewerLayer {
  id: string
  url: string
  name?: string
}

interface Layer3DViewerProps {
  /** 最前景 → 最背景 的图层顺序（由 orderLayerStackItems 统一产出）。 */
  layers: Layer3DViewerLayer[]
  lang?: string
  /** card=列表卡片小尺寸；detail=全屏详情大尺寸（带控制条与键盘操作）。 */
  density?: 'card' | 'detail'
  interactive?: boolean
  defaultExpanded?: boolean
  showControls?: boolean
  fit?: 'cover' | 'contain'
  className?: string
}

const MAX_TILT_X = 68
const MAX_TILT_Y = 88

/** Layer3DViewer 四语词条（组件级局部词典，与全局 t.assetViewer.rotateLayers 配合，
 *  避免 ja/ru 静默落英文；属独占改动范围，不侵入共享 i18n 词典文件）。 */
const LAYER3D_TEXT: Record<Lang, {
  doubleClickReset: string
  resetView: string
  collapseLayers: string
  expandLayers: string
  ariaLabel: (count: number) => string
}> = {
  zh: {
    doubleClickReset: '双击复位',
    resetView: '正视图',
    collapseLayers: '收拢图层',
    expandLayers: '展开图层',
    ariaLabel: (count) => `${count} 个图层 3D 层叠预览，默认正视图；拖拽旋转查看层间间距，双击复位`,
  },
  en: {
    doubleClickReset: 'double-click to reset',
    resetView: 'Front view',
    collapseLayers: 'Collapse layers',
    expandLayers: 'Expand layers',
    ariaLabel: (count) => `${count}-layer 3D stack preview; drag to rotate, double-click to reset`,
  },
  ja: {
    doubleClickReset: 'ダブルクリックでリセット',
    resetView: '正面ビュー',
    collapseLayers: 'レイヤーを折りたたむ',
    expandLayers: 'レイヤーを展開',
    ariaLabel: (count) => `${count} レイヤーの3D重ね合わせプレビュー。ドラッグで回転、ダブルクリックでリセット`,
  },
  ru: {
    doubleClickReset: 'двойной щелчок — сброс',
    resetView: 'Вид спереди',
    collapseLayers: 'Свернуть слои',
    expandLayers: 'Развернуть слои',
    ariaLabel: (count) => `Предпросмотр 3D-стека из ${count} слоёв; перетащите для поворота, двойной щелчок — сброс`,
  },
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Layer3DViewer — 拆分图层的 3D 层叠 / 爆炸视图（PSD 图层栈的立体查看形态）。
 *
 * - 默认正视图（rotateX=0, rotateY=0）+ 无透视正交投影：各层严格对齐，合成效果与原图一致。
 * - 鼠标左右/上下拖拽旋转查看层间间距；双击或「正视图」复位。
 * - 「展开/收拢」：收拢时层间距归零（等同原图）；展开时以中间层为基准、其余层沿 Z 轴前后对称散开；
 *   从收拢状态直接拖拽会自动展开（从中心向外展开的交互）。
 * - 触屏支持 pointer 事件，键盘支持方向键旋转 / Home 复位 / 空格切换展开。
 */
export default function Layer3DViewer({
  layers,
  lang,
  density = 'card',
  interactive = true,
  defaultExpanded = true,
  showControls = false,
  fit = 'contain',
  className = '',
}: Layer3DViewerProps) {
  const { lang: uiLang, t: globalT } = useI18n()
  const activeLang: Lang = lang && isLang(lang) ? lang : uiLang
  const t = LAYER3D_TEXT[activeLang]
  const layerKey = layers.map((layer) => layer.id).join('|')
  const [rot, setRot] = useState({ x: 0, y: 0 })
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [dragging, setDragging] = useState(false)
  const pointerRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)
  const didDragRef = useRef(false)
  const keyboardRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setRot({ x: 0, y: 0 })
    setExpanded(defaultExpanded)
    setDragging(false)
    pointerRef.current = null
    didDragRef.current = false
  }, [layerKey, defaultExpanded])

  const stacked = useMemo(() => {
    const n = layers.length
    const gap = expanded ? computeLayerDepthGap(n, density) : 0
    // 以中心层为原点，前景向观众（+Z）、背景向远处（-Z）对称散开。
    return layers
      .map((layer, frontIndex) => ({
        layer,
        frontIndex,
        z: ((n - 1) / 2 - frontIndex) * gap,
      }))
      .reverse()
  }, [layers, expanded, density])

  const resetView = useCallback(() => {
    setRot({ x: 0, y: 0 })
  }, [])

  const toggleExpanded = useCallback(() => {
    setExpanded((prev) => {
      if (prev) setRot({ x: 0, y: 0 })
      return !prev
    })
  }, [])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || event.button !== 0 || layers.length === 0) return
    didDragRef.current = false
    pointerRef.current = {
      id: event.pointerId,
      sx: event.clientX,
      sy: event.clientY,
      ox: rot.x,
      oy: rot.y,
      moved: false,
    }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* no-op */ }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerRef.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.sx
    const dy = event.clientY - state.sy
    if (!state.moved && Math.hypot(dx, dy) < 4) return
    if (!state.moved) {
      state.moved = true
      didDragRef.current = true
      setDragging(true)
      // 收缩状态起手拖拽：自动展开图层（以中心为轴向外散开）。
      setExpanded(true)
    }
    if (event.cancelable) event.preventDefault()
    setRot({
      x: clamp(state.ox - dy * 0.38, -MAX_TILT_X, MAX_TILT_X),
      y: clamp(state.oy + dx * 0.55, -MAX_TILT_Y, MAX_TILT_Y),
    })
  }

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerRef.current
    if (!state || state.id !== event.pointerId) return
    pointerRef.current = null
    setDragging(false)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* no-op */ }
  }

  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!didDragRef.current) return
    // 拖拽旋转结束后浏览器仍会派发 click：吞掉它，避免误触外层卡片的展开/选中。
    didDragRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return
    const step = 8
    if (event.key === 'ArrowLeft') { event.preventDefault(); setExpanded(true); setRot((r) => ({ ...r, y: clamp(r.y - step, -MAX_TILT_Y, MAX_TILT_Y) })) }
    else if (event.key === 'ArrowRight') { event.preventDefault(); setExpanded(true); setRot((r) => ({ ...r, y: clamp(r.y + step, -MAX_TILT_Y, MAX_TILT_Y) })) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setExpanded(true); setRot((r) => ({ ...r, x: clamp(r.x - step, -MAX_TILT_X, MAX_TILT_X) })) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setExpanded(true); setRot((r) => ({ ...r, x: clamp(r.x + step, -MAX_TILT_X, MAX_TILT_X) })) }
    else if (event.key === 'Home' || event.key === '0') { event.preventDefault(); resetView() }
    else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggleExpanded() }
  }

  const rotated = Math.abs(rot.x) + Math.abs(rot.y) > 0.5
  const count = layers.length
  const dragHint = globalT.assetViewer.rotateLayers
  const resetLabel = t.resetView
  const expandLabel = expanded ? t.collapseLayers : t.expandLayers
  const ariaLabel = t.ariaLabel(count)
  const viewportClass = 'layer3d-viewport'
    + (interactive ? ' is-interactive' : '')
    + (dragging ? ' is-dragging' : '')
    + (rotated ? ' is-rotated' : '')
    + (className ? ' ' + className : '')

  return (
    <div
      ref={keyboardRef}
      className={viewportClass}
      data-layer3d=""
      data-layer-count={count}
      data-layer3d-expanded={expanded ? 'true' : 'false'}
      data-layer3d-rot-x={rot.x}
      data-layer3d-rot-y={rot.y}
      role={interactive ? 'group' : 'img'}
      aria-label={ariaLabel}
      tabIndex={interactive && density === 'detail' ? 0 : -1}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onClickCapture={onClickCapture}
      onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); resetView() }}
      onKeyDown={onKeyDown}
      onDragStart={(event) => { event.preventDefault(); event.stopPropagation() }}
      style={{ touchAction: interactive && density === 'detail' ? 'none' : undefined }}
    >
      <div
        className="layer3d-stage"
        style={{
          transform: 'rotateX(' + rot.x + 'deg) rotateY(' + rot.y + 'deg)',
          transition: dragging ? 'none' : undefined,
        }}
      >
        {stacked.map(({ layer, frontIndex, z }) => (
          <div
            key={layer.id}
            className="layer3d-layer"
            data-layer3d-layer={frontIndex}
            data-layer3d-z={z}
            style={{ transform: 'translateZ(' + z + 'px)', zIndex: count - frontIndex }}
          >
            <img
              src={layer.url}
              alt={layer.name || ''}
              draggable={false}
              loading="lazy"
              decoding="async"
              className={fit === 'contain' ? 'object-contain' : 'object-cover'}
            />
          </div>
        ))}
      </div>
      {showControls && (
        <div
          className="layer3d-controls"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <span className="layer3d-hint">{dragHint} · {t.doubleClickReset}</span>
          <button
            type="button"
            className="layer3d-control-btn"
            aria-pressed={expanded}
            onClick={toggleExpanded}
          >{expandLabel}</button>
          <button
            type="button"
            className="layer3d-control-btn"
            onClick={resetView}
          >{resetLabel}</button>
        </div>
      )}
    </div>
  )
}
