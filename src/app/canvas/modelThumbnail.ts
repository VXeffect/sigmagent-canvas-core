import { useEffect, useState } from 'react'
import { loadThreeModelObject, disposeThreeObject } from './threeModelLoader'
import type { Model3DFormat } from './model3d'
import { hasWebGLSupport, renderModel2DThumbnail } from './model2dFallback'

const THUMB_WIDTH = 320
const THUMB_HEIGHT = 240
const MAX_CONCURRENT = 6
const MAX_CACHE_ENTRIES = 160

/** 缓存键：去掉签名 query，同一资源重签后复用缩略图，不重复解码渲染。 */
function thumbnailCacheKey(src: string, format: Model3DFormat): string {
  let key = src
  if (/^https?:/i.test(src)) {
    try {
      const url = new URL(src)
      key = `${url.origin}${url.pathname}`
    } catch { /* keep raw */ }
  } else if (src.startsWith('/')) {
    key = src.split(/[?#]/)[0] || src
  }
  return `${format}:${key}`
}

const thumbnailCache = new Map<string, string>()

type ThumbnailRenderer = {
  renderer: import('three').WebGLRenderer
  THREE: typeof import('three')
}

let sharedRenderer: Promise<ThumbnailRenderer | null> | null = null
let activeJobs = 0
const jobQueue: Array<() => void> = []

function runSerialized<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeJobs += 1
      task().then(resolve, reject).finally(() => {
        activeJobs -= 1
        const next = jobQueue.shift()
        if (next) next()
      })
    }
    if (activeJobs < MAX_CONCURRENT) run()
    else jobQueue.push(run)
  })
}

async function getSharedRenderer(): Promise<ThumbnailRenderer | null> {
  if (!sharedRenderer) {
    sharedRenderer = (async () => {
      try {
        const THREE = await import('three')
        if (typeof document === 'undefined') return null
        const canvas = document.createElement('canvas')
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
        renderer.setPixelRatio(1)
        renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false)
        renderer.setClearColor(0x000000, 0)
        renderer.outputColorSpace = THREE.SRGBColorSpace
        renderer.toneMapping = THREE.ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.05
        return { renderer, THREE }
      } catch {
        return null
      }
    })()
  }
  return sharedRenderer
}

async function renderThumbnail(src: string, format: Model3DFormat): Promise<string | null> {
  // 无 WebGL / 上下文创建失败：走 CPU 2D 回退渲染，保证缩略图在任何环境都能出图
  if (!hasWebGLSupport()) return renderModel2DThumbnail(src, format)
  let object: import('three').Object3D | null = null
  let rendered: string | null = null
  try {
    const shared = await getSharedRenderer()
    if (!shared) return renderModel2DThumbnail(src, format)
    const { renderer, THREE } = shared
    const loaded = await loadThreeModelObject(src, format)
    object = loaded.object
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x5b6b7a, 2.4))
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8)
    keyLight.position.set(3, 5, 4)
    scene.add(keyLight)
    const fillLight = new THREE.DirectionalLight(0xbcd6ff, 1.1)
    fillLight.position.set(-4, 2, -3)
    scene.add(fillLight)

    const box = new THREE.Box3().setFromObject(object)
    if (box.isEmpty()) return null
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    // 居中到原点，按包围球半径取景（横竖比例都完整落在 4:3 画布内）
    object.position.sub(center)
    const radius = Math.max(size.length() / 2, 1e-4)
    const camera = new THREE.PerspectiveCamera(35, THUMB_WIDTH / THUMB_HEIGHT, 0.01, 10000)
    const fov = (camera.fov * Math.PI) / 180
    const distance = (radius / Math.tan(fov / 2)) * 1.12
    camera.position.set(distance * 0.62, distance * 0.42, distance * 0.72)
    camera.lookAt(0, 0, 0)
    scene.add(object)
    renderer.render(scene, camera)
    const dataUrl = renderer.domElement.toDataURL('image/png')
    scene.remove(object)
    rendered = dataUrl.startsWith('data:image/png') ? dataUrl : null
  } catch {
    rendered = null
  } finally {
    disposeThreeObject(object)
  }
  if (rendered) return rendered
  return renderModel2DThumbnail(src, format)
}

/** 获取静态 3D 缩略图（data URL）；共享单 WebGL 渲染器 + 并发上限 2 + 缓存。 */
export async function getModelThumbnail(src: string, format: Model3DFormat): Promise<string | null> {
  if (!src) return null
  const key = thumbnailCacheKey(src, format)
  const cached = thumbnailCache.get(key)
  if (cached) return cached
  return runSerialized(async () => {
    const again = thumbnailCache.get(key)
    if (again) return again
    const result = await renderThumbnail(src, format)
    if (result) {
      thumbnailCache.set(key, result)
      while (thumbnailCache.size > MAX_CACHE_ENTRIES) {
        const oldest = thumbnailCache.keys().next().value
        if (oldest === undefined) break
        thumbnailCache.delete(oldest)
      }
    }
    return result
  })
}

/** React hook：启用后懒加载静态缩略图；失败返回 failed=true，由调用方回退到类型图标。 */
export function useModelThumbnail(src: string, format: Model3DFormat | null, enabled = true): { url: string; failed: boolean } {
  const [state, setState] = useState<{ url: string; failed: boolean }>({ url: '', failed: false })
  useEffect(() => {
    if (!enabled || !src || !format) {
      setState({ url: '', failed: false })
      return
    }
    const cached = thumbnailCache.get(thumbnailCacheKey(src, format))
    if (cached) {
      setState({ url: cached, failed: false })
      return
    }
    let alive = true
    setState({ url: '', failed: false })
    void getModelThumbnail(src, format).then((url) => {
      if (!alive) return
      setState(url ? { url, failed: false } : { url: '', failed: true })
    })
    return () => { alive = false }
  }, [src, format, enabled])
  return state
}
