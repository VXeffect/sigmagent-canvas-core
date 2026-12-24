import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
// gifuct-js 解码器在解码链内动态拉取（2026-11-24 首屏二期）：本组件被画布核心
// 急切引用，静态 import 会把解码器拖进急切依赖链——其真身体量仅 ~2.7KB
//（3.7MB du 是 demo 目录虚胖），本项属分桶卫生而非大额削减；语义收益是
// 无 GIF 的画布永不加载解码器。类型用 import type 零运行时代价；
// SGS 侧配套 manualChunks 具名懒桶 vendor-gifuct（W2L 走 rollup 自动分包）。
import type { ParsedGif } from 'gifuct-js'
import { fetchMediaBlob } from '../lib/mediaInput'
import { useI18n } from '../contexts/I18nContext'

interface GifFrame {
  dims: { left: number; top: number; width: number; height: number }
  patch: Uint8ClampedArray
  delay: number
  disposalType: number
  transparentIndex: number
}

export interface GifHoverPreviewHandle {
  play: () => void
  pause: () => void
  seek: (deltaSeconds: number) => void
  seekTo: (seconds: number) => void
  currentTime: () => number
  duration: () => number
}

interface GifHoverPreviewProps {
  src: string
  alt?: string
  playing?: boolean
  className?: string
  maxDecodeSize?: number
  onPlaybackChange?: (playing: boolean) => void
  onTimeUpdate?: (currentTime: number, duration: number) => void
  onError?: (error?: Error) => void
  /** false 时，解码失败不回退原生 img，避免 GIF 在收缩预览中自行播放。 */
  fallbackToNative?: boolean
}

const MIN_FRAME_DELAY_MS = 20
/** 解码预算：gifuct 会按原始分辨率保留每帧 patch，超限直接回退原生预览。 */
const MAX_GIF_DECODE_SIDE = 4096
const MAX_GIF_FRAME_PIXELS = 16_000_000
const MAX_GIF_CUMULATIVE_PIXELS = 100_000_000

/**
 * 可暂停的 GIF 画布预览。
 * 浏览器原生 <img> 无法暂停 GIF，<video> 又无法解码 GIF；这里逐帧解码到 canvas，
 * 从而实现悬停播放、离开暂停，并在再次悬停时从暂停帧继续。
 */
export const GifHoverPreview = forwardRef<GifHoverPreviewHandle, GifHoverPreviewProps>(function GifHoverPreview({
  src,
  alt = '',
  playing,
  className = '',
  maxDecodeSize = 512,
  onPlaybackChange,
  onTimeUpdate,
  onError,
  fallbackToNative = true,
}, forwardedRef) {
  const { t } = useI18n()
  const tr = t.mediaInput
  // 解码错误文案读取最新语言，但不把 tr 放进解码 effect 的依赖：
  // 否则切换语言会重新拉取并解码最大 64MB 的 GIF。ref 对象稳定，无需入依赖。
  const trRef = useRef(tr)
  trRef.current = tr
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const patchCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const framesRef = useRef<GifFrame[]>([])
  const frameStartsRef = useRef<number[]>([])
  const durationRef = useRef(0)
  const frameIndexRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timerStartedRef = useRef(0)
  const remainingDelayRef = useRef(MIN_FRAME_DELAY_MS)
  const playingRef = useRef(false)
  const previousFrameRef = useRef<GifFrame | null>(null)
  const restoreImageRef = useRef<ImageData | null>(null)
  const backgroundColorRef = useRef<[number, number, number] | null>(null)
  const scaleRef = useRef(1)
  const mountedRef = useRef(true)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [uncontrolledPlaying, setUncontrolledPlaying] = useState(false)

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const notifyTime = useCallback(() => {
    const startMs = frameStartsRef.current[frameIndexRef.current] || 0
    onTimeUpdate?.(startMs / 1000, durationRef.current / 1000)
  }, [onTimeUpdate])

  const resetComposition = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) {
      const background = backgroundColorRef.current
      if (background) {
        ctx.fillStyle = `rgb(${background[0]} ${background[1]} ${background[2]})`
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
      }
    }
    previousFrameRef.current = null
    restoreImageRef.current = null
  }, [])

  const drawSequentialFrame = useCallback((frame: GifFrame) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = scaleRef.current
    const previous = previousFrameRef.current

    if (previous?.disposalType === 2) {
      const left = Math.round(previous.dims.left * scale)
      const top = Math.round(previous.dims.top * scale)
      const width = Math.ceil(previous.dims.width * scale)
      const height = Math.ceil(previous.dims.height * scale)
      const background = backgroundColorRef.current
      if (background) {
        ctx.fillStyle = `rgb(${background[0]} ${background[1]} ${background[2]})`
        ctx.fillRect(left, top, width, height)
      } else {
        ctx.clearRect(left, top, width, height)
      }
    } else if (previous?.disposalType === 3 && restoreImageRef.current) {
      ctx.putImageData(restoreImageRef.current, 0, 0)
    }

    restoreImageRef.current = frame.disposalType === 3
      ? ctx.getImageData(0, 0, canvas.width, canvas.height)
      : null

    let patchCanvas = patchCanvasRef.current
    if (!patchCanvas) {
      patchCanvas = document.createElement('canvas')
      patchCanvasRef.current = patchCanvas
    }
    patchCanvas.width = frame.dims.width
    patchCanvas.height = frame.dims.height
    const patchCtx = patchCanvas.getContext('2d')
    if (!patchCtx) return
    const patchPixels = new Uint8ClampedArray(frame.patch.length)
    patchPixels.set(frame.patch)
    patchCtx.putImageData(new ImageData(patchPixels, frame.dims.width, frame.dims.height), 0, 0)
    ctx.drawImage(
      patchCanvas,
      0,
      0,
      frame.dims.width,
      frame.dims.height,
      Math.round(frame.dims.left * scale),
      Math.round(frame.dims.top * scale),
      Math.ceil(frame.dims.width * scale),
      Math.ceil(frame.dims.height * scale),
    )
    previousFrameRef.current = frame
  }, [])

  const renderFrame = useCallback((targetIndex: number) => {
    const frames = framesRef.current
    if (!frames.length) return
    const safeIndex = Math.max(0, Math.min(frames.length - 1, targetIndex))
    const currentIndex = frameIndexRef.current
    if (previousFrameRef.current && safeIndex === currentIndex + 1) {
      drawSequentialFrame(frames[safeIndex])
    } else {
      resetComposition()
      for (let index = 0; index <= safeIndex; index += 1) drawSequentialFrame(frames[index])
    }
    frameIndexRef.current = safeIndex
    remainingDelayRef.current = Math.max(MIN_FRAME_DELAY_MS, frames[safeIndex].delay || 100)
    notifyTime()
  }, [drawSequentialFrame, notifyTime, resetComposition])

  const scheduleNext = useCallback(() => {
    clearTimer()
    if (!playingRef.current || framesRef.current.length <= 1) return
    const delay = Math.max(MIN_FRAME_DELAY_MS, remainingDelayRef.current)
    timerStartedRef.current = performance.now()
    timerRef.current = setTimeout(() => {
      if (!playingRef.current || !mountedRef.current) return
      const nextIndex = (frameIndexRef.current + 1) % framesRef.current.length
      renderFrame(nextIndex)
      scheduleNext()
    }, delay)
  }, [clearTimer, renderFrame])

  const pause = useCallback(() => {
    if (!playingRef.current) return
    const elapsed = timerStartedRef.current ? performance.now() - timerStartedRef.current : 0
    remainingDelayRef.current = Math.max(0, remainingDelayRef.current - elapsed)
    playingRef.current = false
    clearTimer()
    onPlaybackChange?.(false)
  }, [clearTimer, onPlaybackChange])

  const play = useCallback(() => {
    if (!ready || failed || framesRef.current.length <= 1 || playingRef.current) return
    playingRef.current = true
    onPlaybackChange?.(true)
    scheduleNext()
  }, [failed, onPlaybackChange, ready, scheduleNext])

  const seekTo = useCallback((seconds: number) => {
    const starts = frameStartsRef.current
    if (!starts.length) return
    const durationMs = durationRef.current
    const targetMs = Math.max(0, Math.min(durationMs > 0 ? durationMs - 1 : 0, seconds * 1000))
    let targetIndex = starts.length - 1
    for (let index = 0; index < starts.length; index += 1) {
      const nextStart = starts[index + 1] ?? durationMs
      if (targetMs < nextStart) { targetIndex = index; break }
    }
    renderFrame(targetIndex)
    if (playingRef.current) scheduleNext()
  }, [renderFrame, scheduleNext])

  useImperativeHandle(forwardedRef, () => ({
    play,
    pause,
    seek: deltaSeconds => seekTo((frameStartsRef.current[frameIndexRef.current] || 0) / 1000 + deltaSeconds),
    seekTo,
    currentTime: () => (frameStartsRef.current[frameIndexRef.current] || 0) / 1000,
    duration: () => durationRef.current / 1000,
  }), [pause, play, seekTo])

  useEffect(() => {
    mountedRef.current = true
    const controller = new AbortController()
    clearTimer()
    playingRef.current = false
    setUncontrolledPlaying(false)
    framesRef.current = []
    frameStartsRef.current = []
    durationRef.current = 0
    frameIndexRef.current = 0
    setReady(false)
    setFailed(false)
    backgroundColorRef.current = null
    resetComposition()

    fetchMediaBlob(src, ['gif'], controller.signal, { maxBytes: 64 * 1024 * 1024, maxFrames: 600, maxPixels: MAX_GIF_FRAME_PIXELS, timeoutMs: 60_000 })
      .then(({ blob, frameCount }) => blob.arrayBuffer().then(buffer => ({ buffer, frameCount })))
      .then(async ({ buffer, frameCount }) => {
        if (controller.signal.aborted || !mountedRef.current) return
        const signature = new TextDecoder().decode(new Uint8Array(buffer).slice(0, 6))
        if (signature !== 'GIF87a' && signature !== 'GIF89a') throw new Error(trRef.current.gifInvalidSignature, { cause: 'GIF_INVALID_SIGNATURE' })
        const { parseGIF, decompressFrames } = await import('gifuct-js')
        const gif = parseGIF(buffer) as ParsedGif
        const declaredWidth = Number(gif.lsd?.width) || 0
        const declaredHeight = Number(gif.lsd?.height) || 0
        const framePixels = declaredWidth * declaredHeight
        if (declaredWidth > 0 && declaredHeight > 0
          && (Math.max(declaredWidth, declaredHeight) > MAX_GIF_DECODE_SIDE || framePixels > MAX_GIF_FRAME_PIXELS)) {
          throw new Error(trRef.current.pixelsExceeded, { cause: 'GIF_DECODE_BUDGET' })
        }
        if (framePixels > 0 && (frameCount ?? 0) * framePixels > MAX_GIF_CUMULATIVE_PIXELS) {
          throw new Error(trRef.current.gifFramesExceeded, { cause: 'GIF_DECODE_BUDGET' })
        }
        const backgroundIndex = gif.lsd.backgroundColorIndex
        backgroundColorRef.current = gif.gct?.[backgroundIndex] || null
        const decoded = decompressFrames(gif, true) as GifFrame[]
        if (!decoded.length) throw new Error(trRef.current.gifNoDecodableFrames, { cause: 'GIF_NO_DECODABLE_FRAMES' })
        if (decoded[0].transparentIndex === backgroundIndex) backgroundColorRef.current = null
        if (frameCount !== undefined && decoded.length !== frameCount) {
          throw new Error(trRef.current.gifFrameCountMismatch, { cause: 'GIF_FRAME_COUNT_MISMATCH' })
        }
        const sourceWidth = gif.lsd?.width || Math.max(...decoded.map(frame => frame.dims.left + frame.dims.width))
        const sourceHeight = gif.lsd?.height || Math.max(...decoded.map(frame => frame.dims.top + frame.dims.height))
        const scale = Math.min(1, maxDecodeSize / Math.max(sourceWidth, sourceHeight))
        const canvas = canvasRef.current
        if (!canvas || controller.signal.aborted || !mountedRef.current) return
        canvas.width = Math.max(1, Math.round(sourceWidth * scale))
        canvas.height = Math.max(1, Math.round(sourceHeight * scale))
        scaleRef.current = scale
        framesRef.current = decoded
        let cursor = 0
        frameStartsRef.current = decoded.map(frame => {
          const start = cursor
          cursor += Math.max(MIN_FRAME_DELAY_MS, frame.delay || 100)
          return start
        })
        durationRef.current = cursor
        frameIndexRef.current = 0
        resetComposition()
        drawSequentialFrame(decoded[0])
        remainingDelayRef.current = Math.max(MIN_FRAME_DELAY_MS, decoded[0].delay || 100)
        setReady(true)
        onTimeUpdate?.(0, cursor / 1000)
      })
      .catch(error => {
        if (error?.name === 'AbortError' || controller.signal.aborted || !mountedRef.current) return
        console.warn('[GifHoverPreview] GIF 解码失败，回退原生预览:', error)
        setFailed(true)
        onError?.(error instanceof Error ? error : new Error(String(error)))
      })

    return () => {
      mountedRef.current = false
      controller.abort()
      clearTimer()
      playingRef.current = false
    }
  }, [clearTimer, drawSequentialFrame, maxDecodeSize, onError, onTimeUpdate, resetComposition, src])

  useEffect(() => {
    if (playing === undefined) return
    if (playing) play()
    else pause()
  }, [pause, play, playing, ready])

  const activePlaying = playing ?? uncontrolledPlaying
  const accessibleAlt = alt || t.canvasNodes.gifAsset
  if (failed) {
    if (fallbackToNative) return <img src={src} alt={accessibleAlt} className={className} loading="lazy" />
    return (
      <div role="img" aria-label={accessibleAlt} className={`${className} surface-2 text-2 flex items-center justify-center rounded text-[length:var(--desk-label)]`}>
        {t.canvasNodes.media.unsupported}
      </div>
    )
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      className={className}
      onMouseEnter={playing === undefined ? () => { setUncontrolledPlaying(true); play() } : undefined}
      onMouseLeave={playing === undefined ? () => { setUncontrolledPlaying(false); pause() } : undefined}
      data-playing={activePlaying ? 'true' : 'false'}
    />
  )
})
