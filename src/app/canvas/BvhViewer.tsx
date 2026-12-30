import { useEffect, useRef, useState } from 'react'
import type * as THREE_NS from 'three'
import { useI18n } from '../contexts/I18nContext'

/**
 * BVH 骨骼动画查看器：点线木偶（SkeletonHelper 骨架线 + 关节点小球），
 * 自动归一化到 1.7 世界单位高并脚贴地，循环播放 + 拖拽旋转/缩放。
 * three 与 BVHLoader 按需动态加载，不进主包。
 */
export default function BvhViewer({ url, className }: { url: string; className?: string }) {
  const { t } = useI18n()
  const hostRef = useRef<HTMLDivElement>(null)
  const timeLabelRef = useRef<HTMLSpanElement>(null)
  const playbackRef = useRef<{ play(): void; pause(): void } | null>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<{ bones: number; duration: number } | null>(null)
  const [playing, setPlaying] = useState(true)

  useEffect(() => {
    let disposed = false
    let stop = () => {}
    let partialRenderer: { dispose(): void; domElement: HTMLCanvasElement } | null = null
    let partialControls: { dispose: () => void } | null = null
    ;(async () => {
      try {
        const THREE = await import('three')
        const { BVHLoader } = await import('three/examples/jsm/loaders/BVHLoader.js')
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js')
        const host = hostRef.current
        if (!host || disposed) return

        const { skeleton, clip } = await new BVHLoader().loadAsync(url)
        const rootBone = skeleton.bones[0]
        if (disposed || !host) return
        if (!rootBone || !Number.isFinite(clip.duration) || clip.duration <= 0) {
          setError(true)
          setLoading(false)
          return
        }

        const scene = new THREE.Scene()
        scene.background = new THREE.Color(0x0d1117)
        const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 100)
        camera.position.set(2.2, 1.5, 3.0)
        const renderer = new THREE.WebGLRenderer({ antialias: true })
        partialRenderer = renderer
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        host.appendChild(renderer.domElement)

        const grid = new THREE.GridHelper(4, 16, 0x30363d, 0x21262d)
        scene.add(grid)

        // 归一化：按 rest pose 包围盒把骨架缩放到 1.7 世界单位高，并让最低点贴地。
        // 动画通道只驱动 bone 本地变换，wrapper 缩放对 root 位移同等生效。
        const wrapper = new THREE.Group()
        wrapper.add(rootBone)
        scene.add(wrapper)
        rootBone.updateWorldMatrix(true, true)
        const box = new THREE.Box3()
        const worldPos = new THREE.Vector3()
        for (const bone of skeleton.bones) {
          bone.getWorldPosition(worldPos)
          box.expandByPoint(worldPos)
        }
        const height = Math.max(box.max.y - box.min.y, 1e-6)
        const scale = 1.7 / height
        wrapper.scale.setScalar(scale)
        wrapper.position.y = -box.min.y * scale

        // 点线木偶：骨架线 + 每个关节一颗小球
        const helper = new THREE.SkeletonHelper(rootBone)
        scene.add(helper)
        const jointGeo = new THREE.SphereGeometry(1, 10, 10)
        const jointMat = new THREE.MeshBasicMaterial({ color: 0x58a6ff })
        const joints: THREE_NS.Mesh[] = []
        for (const bone of skeleton.bones) {
          const joint = new THREE.Mesh(jointGeo, jointMat)
          joint.scale.setScalar(0.022)
          bone.add(joint)
          joints.push(joint)
        }

        const mixer = new THREE.AnimationMixer(rootBone)
        const action = mixer.clipAction(clip)
        action.setLoop(THREE.LoopRepeat, Infinity)
        action.play()

        const controls = new OrbitControls(camera, renderer.domElement)
        partialControls = controls
        controls.target.set(0, 0.85, 0)
        controls.enableDamping = true
        controls.minDistance = 1
        controls.maxDistance = 12

        setMeta({ bones: skeleton.bones.length, duration: clip.duration })
        setLoading(false)

        const clock = new THREE.Clock()
        let raf = 0
        let lastLabel = ''
        const resize = () => {
          const width = host.clientWidth || 1
          const height = host.clientHeight || 1
          camera.aspect = width / height
          camera.updateProjectionMatrix()
          renderer.setSize(width, height)
          if (action.paused) renderer.render(scene, camera)
        }
        resize()
        const observer = new ResizeObserver(resize)
        observer.observe(host)
        let settleRaf = 0
        const inertiaLoop = () => {
          if (!action.paused || !controls.update()) { settleRaf = 0; return }
          renderer.render(scene, camera)
          settleRaf = requestAnimationFrame(inertiaLoop)
        }
        controls.addEventListener('change', () => { if (action.paused) renderer.render(scene, camera) })
        // damping 的惯性衰减需要在暂停期间继续跑完，否则拖拽停止后画面卡在最后一帧。
        controls.addEventListener('end', () => { if (action.paused && !settleRaf) settleRaf = requestAnimationFrame(inertiaLoop) })

        // 暂停时停止逐帧渲染：仅在交互引起相机变化和 resize 时按需渲染。
        // 标签按十分之一秒变化，避免每帧写 DOM textContent。
        const render = () => {
          raf = 0
          if (document.hidden) {
            if (!action.paused) { clock.getDelta(); raf = requestAnimationFrame(render) }
            return
          }
          mixer.update(clock.getDelta())
          controls.update()
          const label = timeLabelRef.current
          if (label) {
            const text = `${action.time.toFixed(1)}s / ${clip.duration.toFixed(1)}s`
            if (text !== lastLabel) { label.textContent = text; lastLabel = text }
          }
          renderer.render(scene, camera)
          if (!action.paused) raf = requestAnimationFrame(render)
        }
        const startLoop = () => {
          if (!raf) {
            clock.getDelta()
            raf = requestAnimationFrame(render)
          }
        }
        startLoop()

        playbackRef.current = {
          play: () => { action.paused = false; startLoop() },
          pause: () => { action.paused = true; if (raf) { cancelAnimationFrame(raf); raf = 0 }; renderer.render(scene, camera) },
        }

        stop = () => {
          if (raf) cancelAnimationFrame(raf)
          if (settleRaf) cancelAnimationFrame(settleRaf)
          observer.disconnect()
          controls.dispose()
          mixer.stopAllAction()
          renderer.dispose()
          jointGeo.dispose()
          jointMat.dispose()
          grid.geometry.dispose()
          ;(grid.material as THREE_NS.Material).dispose()
          renderer.domElement.remove()
          playbackRef.current = null
        }
        partialRenderer = null
        partialControls = null
      } catch {
        stop = () => {}
        partialControls?.dispose()
        partialControls = null
        partialRenderer?.dispose()
        partialRenderer?.domElement.remove()
        partialRenderer = null
        if (!disposed) {
          setError(true)
          setLoading(false)
        }
      }
    })()
    return () => {
      disposed = true
      stop()
    }
  }, [url])

  const toggle = () => {
    const api = playbackRef.current
    if (!api) return
    if (playing) {
      api.pause()
      setPlaying(false)
    } else {
      api.play()
      setPlaying(true)
    }
  }

  if (error) {
    return (
      <div className={`flex h-full w-full items-center justify-center ${className || ''}`}>
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="text-4xl opacity-60">🦴</div>
          <p className="text-muted text-sm">{t.canvasNodes.media.bvhParseFailed}</p>
        </div>
      </div>
    )
  }

  return (
    <div className={`relative h-full w-full overflow-hidden ${className || ''}`}>
      <div ref={hostRef} className="h-full w-full" />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="text-muted text-xs">{t.canvasNodes.media.bvhLoading}</p>
        </div>
      )}
      {!loading && (
        <div className="surface-overlay border-1 absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border px-4 py-2 text-xs text-1">
          <button
            type="button"
            onClick={toggle}
            className="admin-button rounded-lg px-3 py-1 font-medium"
            aria-label={playing ? t.canvasNodes.media.pause : t.canvasNodes.media.play}
          >
            {playing ? t.canvasNodes.media.pause : t.canvasNodes.media.play}
          </button>
          <span ref={timeLabelRef} className="tabular-nums text-2">0.0s / 0.0s</span>
          {meta && <span className="text-muted hidden sm:inline">{t.canvasNodes.media.bvhBones(meta.bones)}</span>}
        </div>
      )}
    </div>
  )
}
