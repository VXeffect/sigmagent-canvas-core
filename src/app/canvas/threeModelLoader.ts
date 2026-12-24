import type * as THREE_NS from 'three'
import type { DRACOLoader as DRACOLoaderType } from 'three/examples/jsm/loaders/DRACOLoader.js'
import type { Model3DFormat } from './model3d'

// DRACOLoader 内部持有常驻 worker 池：若每次加载都 new 且从不 dispose 会持续泄漏 worker。
// 解码器路径固定，整个页面共享一个实例即可。
let sharedDracoLoaderPromise: Promise<DRACOLoaderType | null> | null = null

function getSharedDracoLoader(): Promise<DRACOLoaderType | null> {
  if (!sharedDracoLoaderPromise) {
    sharedDracoLoaderPromise = import('three/examples/jsm/loaders/DRACOLoader.js')
      .then(({ DRACOLoader }) => {
        const draco = new DRACOLoader()
        draco.setDecoderPath('/assets/model-viewer/draco/')
        return draco
      })
      .catch(() => {
        // 无 Draco 解码器时仍可加载未压缩 GLB；下次加载再重试探测。
        sharedDracoLoaderPromise = null
        return null
      })
  }
  return sharedDracoLoaderPromise
}

/** 3D 模型预览材质：无贴图的 OBJ/STL/FBX 统一用浅蓝灰 Standard 材质，保证明暗层次清晰。 */
function createClayMaterial(THREE: typeof THREE_NS) {
  return new THREE.MeshStandardMaterial({
    color: 0xb9c7d6,
    roughness: 0.52,
    metalness: 0.08,
    side: THREE.DoubleSide,
  })
}

function applyPreviewMaterials(THREE: typeof THREE_NS, object: THREE_NS.Object3D, keepTexturedMaterials: boolean, preserveAllMaterials = false): void {
  object.traverse((child) => {
    const mesh = child as THREE_NS.Mesh
    if (!(mesh as { isMesh?: boolean }).isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const hasTexture = keepTexturedMaterials && materials.some(material => Boolean(material && (material as { map?: unknown }).map))
    if (preserveAllMaterials || hasTexture) {
      materials.forEach(material => {
        if (!material) return
        material.side = THREE.DoubleSide
        material.needsUpdate = true
      })
      return
    }
    mesh.material = createClayMaterial(THREE)
  })
}

/**
 * 用 three.js 加载 3D 模型（obj/fbx/stl/gltf），动态 import 保证不拖累首屏。
 * 返回 THREE 命名空间与已归一化材质、更新过矩阵的对象；调用方负责 scene 组装与 dispose。
 */
export async function loadThreeModelObject(src: string, format: Model3DFormat): Promise<{ THREE: typeof THREE_NS; object: THREE_NS.Object3D }> {
  const THREE = await import('three')
  let object: THREE_NS.Object3D
  if (format === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js')
    object = await new OBJLoader().loadAsync(src) as unknown as THREE_NS.Object3D
    applyPreviewMaterials(THREE, object, false)
  } else if (format === 'fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js')
    object = await new FBXLoader().loadAsync(src) as unknown as THREE_NS.Object3D
    applyPreviewMaterials(THREE, object, true)
  } else if (format === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js')
    const geometry = await new STLLoader().loadAsync(src)
    object = new THREE.Mesh(geometry, createClayMaterial(THREE))
  } else {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
    const loader = new GLTFLoader()
    const draco = await getSharedDracoLoader()
    if (draco) loader.setDRACOLoader(draco)
    const gltf = await loader.loadAsync(src)
    object = gltf.scene || gltf.scenes?.[0] || new THREE.Group()
    // glTF 自带材质；仍统一双面渲染，避免单面网格在旋转后消失
    applyPreviewMaterials(THREE, object, true, true)
  }
  object.updateMatrixWorld(true)
  return { THREE, object }
}

/** 释放模型对象持有的 geometry / material / texture，避免缩略图与预览反复切换时 GPU 泄漏。 */
export function disposeThreeObject(object: THREE_NS.Object3D | null | undefined): void {
  if (!object) return
  object.traverse((child) => {
    const mesh = child as THREE_NS.Mesh
    if (mesh.geometry) mesh.geometry.dispose?.()
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    materials.forEach((material) => {
      if (!material) return
      const record = material as unknown as Record<string, { dispose?: () => void } | undefined>
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap']) {
        record[key]?.dispose?.()
      }
      material.dispose?.()
    })
  })
}
