import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../contexts/I18nContext'
import { getAudioContextCtor } from '../lib/audioContext'
import { useMediaQuery, REDUCED_MOTION_QUERY } from '../lib/responsive'
import { useUIStore } from '../lib/ui-store'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

const BAR_COUNT = 56
// 每根柱的固定相位与速度（模拟频谱用），避免每帧随机数造成的抖动噪感
const PHASE = Array.from({ length: BAR_COUNT }, (_, i) => i * 0.618)
const SPEED = Array.from({ length: BAR_COUNT }, (_, i) => 1 + (i % 7) * 0.13)
// 边缘收敛包络：中间高两侧低，视觉重心在播放器中心
const ENV = Array.from({ length: BAR_COUNT }, (_, i) => 0.35 + 0.65 * Math.sin((Math.PI * (i + 0.5)) / BAR_COUNT))

/**
 * 企业级音频播放器：中央大播放按钮 + 进度条 + 时间，
 * 背景是围绕水平中线对称跳动的频谱（AnalyserNode 真实 FFT；
 * 服务端 CORS 不可用或数据为零时退化为平滑模拟动效）。
 */
export default function AudioVisualizerPlayer({ src, name, autoPlay = true, downloadUrl, className = '' }: { src: string; name?: string; autoPlay?: boolean; downloadUrl?: string; className?: string }) {
  const { t } = useI18n()
  const reduceMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  // 主题/accent 是低频交互；把它们作为 effect 依赖，避免每帧 getComputedStyle 触发样式重算。
  const theme = useUIStore(state => state.theme)
  const accent = useUIStore(state => state.accent)
  const autoTheme = useUIStore(state => state.autoTheme)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const heightsRef = useRef<Float32Array>(new Float32Array(BAR_COUNT))
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [scrubbing, setScrubbing] = useState(false)
  // CORS 探测结果：true 才能安全挂 crossOrigin + AnalyserNode（跨域且无 ACAO 时挂了会静音）
  const [corsOk, setCorsOk] = useState<boolean | null>(null)

  useEffect(() => {
    let active = true
    setCorsOk(null)
    fetch(src, { method: 'HEAD', mode: 'cors' })
      .then(() => { if (active) setCorsOk(true) })
      .catch(() => { if (active) setCorsOk(false) })
    return () => { active = false }
  }, [src])

  // 播放时建立 Web Audio 链路（一次），拿真实频谱
  const ensureGraph = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !corsOk) return
    try {
      if (!audioCtxRef.current) {
        const Ctor = getAudioContextCtor()
        audioCtxRef.current = new Ctor()
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') void ctx.resume()
      if (!sourceRef.current && audioRef.current) {
        sourceRef.current = ctx.createMediaElementSource(audioRef.current)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        analyser.smoothingTimeConstant = 0.8
        sourceRef.current.connect(analyser)
        analyser.connect(ctx.destination)
        analyserRef.current = analyser
      }
    } catch { /* 解码链路异常时退化为模拟动效，不影响播放 */ }
  }, [corsOk])

  // 频谱渲染循环：真实 FFT 优先，播放中无数据则模拟，暂停时低幅呼吸
  useEffect(() => {
    let raf = 0
    const freq = new Uint8Array(1024)
    // 主题/accent 是低频交互：在 effect 启动时读一次计算样式即可，
    // 避免每帧 getComputedStyle 强制样式重算，拖慢 60fps 频谱。
    const styles = canvasRef.current ? getComputedStyle(canvasRef.current) : null
    const left = styles?.getPropertyValue('--accent').trim() || '#0d99ff'
    const right = styles?.getPropertyValue('--accent-light').trim() || '#66c4ff'
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      // 后台标签暂停绘制：rAF 在多数浏览器已自动停摆，这里显式跳过以覆盖
      // 仍会派发回调的实现，避免隐藏标签继续做 FFT/字符串/路径合成。
      if (document.hidden) return
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx2d = canvas.getContext('2d')
      if (!ctx2d) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (width <= 0 || height <= 0) return
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
      }
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx2d.clearRect(0, 0, width, height)

      const heights = heightsRef.current
      const analyser = analyserRef.current
      let hasRealData = false
      if (analyser && playing) {
        analyser.getByteFrequencyData(freq)
        let sum = 0
        for (let i = 0; i < 64; i++) sum += freq[i]
        hasRealData = sum > 0
      }

      const step = width / BAR_COUNT
      const barWidth = step * 0.62
      const maxBarHeight = height * 0.42
      const centerY = height / 2
      const gradient = ctx2d.createLinearGradient(0, 0, width, 0)
      gradient.addColorStop(0, left)
      gradient.addColorStop(0.5, right)
      gradient.addColorStop(1, left)
      ctx2d.fillStyle = gradient

      for (let i = 0; i < BAR_COUNT; i++) {
        let target: number
        if (hasRealData && analyser) {
          // 对数间距采样低中频段（音乐能量集中区），平均邻近 bin
          const pos = i / BAR_COUNT
          const bin = Math.floor(2 + Math.pow(pos, 1.6) * (analyser.frequencyBinCount * 0.55))
          const nextBin = Math.max(bin + 1, Math.floor(2 + Math.pow((i + 1) / BAR_COUNT, 1.6) * (analyser.frequencyBinCount * 0.55)))
          let acc = 0
          for (let b = bin; b < nextBin && b < analyser.frequencyBinCount; b++) acc += freq[b]
          const value = acc / Math.max(1, nextBin - bin) / 255
          target = Math.max(0.04, Math.min(1, value * 1.35)) * ENV[i]
        } else if (playing) {
          // 模拟频谱：多正弦叠加，平滑跳动；reduced-motion 下收敛为静态包络
          const wave = 0.5 + 0.3 * Math.sin(now * 0.0021 * SPEED[i] + PHASE[i] * 3.1) + 0.2 * Math.sin(now * 0.0037 * SPEED[i] + PHASE[i] * 1.7)
          target = reduceMotion ? ENV[i] * 0.3 : Math.max(0.08, Math.min(1, wave)) * ENV[i]
        } else {
          target = reduceMotion ? 0.05 : 0.05 + 0.02 * Math.sin(now * 0.0012 + PHASE[i] * 0.5)
        }
        heights[i] += (target - heights[i]) * 0.22
        const barHeight = Math.max(2, heights[i] * maxBarHeight)
        const x = i * step + (step - barWidth) / 2
        const y = centerY - barHeight
        if (typeof ctx2d.roundRect === 'function') {
          ctx2d.beginPath()
          ctx2d.roundRect(x, y, barWidth, barHeight * 2, barWidth / 2)
          ctx2d.fill()
        } else {
          ctx2d.fillRect(x, y, barWidth, barHeight * 2)
        }
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
    // theme/accent/autoTheme 变化会切换 data-* 属性，依赖列表确保新循环读新 token。
  }, [playing, reduceMotion, theme, accent, autoTheme])

  // 卸载时释放 Web Audio 资源
  useEffect(() => () => {
    sourceRef.current?.disconnect()
    analyserRef.current?.disconnect()
    void audioCtxRef.current?.close()
    sourceRef.current = null
    analyserRef.current = null
    audioCtxRef.current = null
  }, [])

  const toggle = () => {
    const audio = audioRef.current
    if (!audio) return
    ensureGraph()
    if (audio.paused) void audio.play().catch(() => {})
    else audio.pause()
  }

  const scrub = (event: React.PointerEvent<HTMLDivElement>) => {
    const audio = audioRef.current
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    audio.currentTime = ratio * audio.duration
    setTime(audio.currentTime)
  }

  /**
   * 键盘定位（WCAG 2.1.1 Keyboard + 4.1.2 Name/Role/Value）。
   *
   * 2026-11-11 审计实测缺陷：此进度条此前只有 role="slider"，但**既无
   * tabIndex 也无 onKeyDown** —— role="slider" 只是语义声明，不会让元素
   * 获得焦点，键盘用户完全无法聚焦/定位播放位置。
   * 的 4 处 slider 与 PdfPreviewNodes 的进度条均已配 tabIndex={0} + onKeyDown，
   * 此处是全仓唯一遗漏）。role=slider 却不可聚焦属于「声明了语义却没兑现
   * 交互能力」，比不做 role 更糟——辅助技术会把它当可操作控件播报。
   *
   * 键位沿用 WAI-ARIA slider 惯例：←/→ ±5s、Home/End 跳首尾，
   * Shift 加速 10×；步进与 PdfPreviewNodes 的进度条一致。
   */
  const scrubByKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const audio = audioRef.current
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    const step = 5 * (event.shiftKey ? 10 : 1)
    let target: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = audio.currentTime + step
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = audio.currentTime - step
    else if (event.key === 'Home') target = 0
    else if (event.key === 'End') target = audio.duration
    if (target === null) return
    event.preventDefault()
    event.stopPropagation()
    audio.currentTime = Math.max(0, Math.min(audio.duration, target))
    setTime(audio.currentTime)
  }

  const progress = duration > 0 ? time / duration : 0

  return (
    <div className={`audio-visualizer-player relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-xl ${className}`} onClick={e => e.stopPropagation()}>
      <div className="audio-visualizer-glow pointer-events-none absolute inset-0" aria-hidden="true" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      {corsOk === null && <div className={`audio-visualizer-probe absolute right-3 top-3 h-1.5 w-1.5 rounded-full ${reduceMotion ? '' : 'animate-pulse'}`} aria-hidden="true" />}
      <div className="relative z-10 flex w-[min(480px,86%)] flex-col items-center gap-5">
        <div className="flex min-w-0 max-w-full flex-col items-center gap-1.5 text-center">
          <div className="audio-visualizer-icon flex h-12 w-12 items-center justify-center rounded-2xl border">
            <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          </div>
          {name && <p className="text-1 max-w-full truncate text-sm font-medium">{name}</p>}
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? t.canvasNodes.media.pause : t.canvasNodes.media.play}
          className="audio-visualizer-toggle group flex h-16 w-16 items-center justify-center rounded-full"
        >
          {playing ? (
            <svg className="h-7 w-7" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg className="ml-1 h-7 w-7" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 001.54.84l10-6.5a1 1 0 000-1.68l-10-6.5A1 1 0 008 5.5z" /></svg>
          )}
        </button>
        <div className="w-full">
          <div
            onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setScrubbing(true); scrub(event) }}
            onPointerMove={event => { if (scrubbing) scrub(event) }}
            onPointerUp={() => setScrubbing(false)}
            onPointerCancel={() => setScrubbing(false)}
            role="slider"
            tabIndex={0}
            aria-label={t.canvasNodes.media.audioPreview}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration) || 0}
            aria-valuenow={Math.round(time) || 0}
            aria-valuetext={`${formatTime(time)} / ${formatTime(duration)}`}
            onKeyDown={scrubByKeyboard}
            className="audio-visualizer-scrubber group relative h-2 w-full cursor-pointer py-1.5"
          >
            <div className="audio-visualizer-track h-0.5 w-full overflow-hidden rounded-full transition-all group-hover:h-1 group-focus-within:h-1">
              <div className="audio-visualizer-track-fill h-full rounded-full" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="audio-visualizer-track-thumb absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 shadow transition group-hover:opacity-100 group-focus-within:opacity-100" style={{ left: `${progress * 100}%` }} />
          </div>
          <div className="audio-visualizer-time mt-1 flex items-center justify-between text-[length:var(--desk-micro)] tabular-nums">
            <span>{formatTime(time)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>
        {downloadUrl && (
          <a href={downloadUrl} download={name} className="audio-visualizer-download rounded-lg px-4 py-1.5 text-xs">
            {t.canvasNodes.media.downloadFile}
          </a>
        )}
      </div>
      {corsOk !== null && (
        <audio
          ref={audioRef}
          src={src}
          crossOrigin={corsOk ? 'anonymous' : undefined}
          autoPlay={autoPlay}
          preload="metadata"
          className="hidden"
          onPlay={() => { setPlaying(true); ensureGraph() }}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={event => { if (!scrubbing) setTime(event.currentTarget.currentTime) }}
          onLoadedMetadata={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        />
      )}
    </div>
  )
}
