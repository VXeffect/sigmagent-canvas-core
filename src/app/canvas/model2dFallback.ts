/**
 * model2dFallback.ts — 无 WebGL / WebGL 不可用时的 3D 模型 CPU 2D 回退渲染。
 * 解析 OBJ / GLB / STL 顶点三角形，用 Canvas2D 做平面着色 + 深度排序，
 * 让 3D 缩略图与交互预览在无 WebGL 环境也能工作（不依赖 three / model-viewer）。
 */
import type { Model3DFormat } from './model3d'

export type Model2DGeometry = {
  /** 三角形汤：每个三角形 3 个顶点 × xyz，连续排列 */
  vertices: Float32Array
  /** 每个三角形 RGB 基础色（0-255），长度 = 三角形数 × 3 */
  colors: Uint8Array
}

export type Prepared2DGeometry = Model2DGeometry & {
  triangleCount: number
  radius: number
}

const CLAY: [number, number, number] = [185, 199, 214]
const MAX_FALLBACK_TRIANGLES = 4200

let cachedWebGLSupport: boolean | null = null

export function hasWebGLSupport(): boolean {
  if (cachedWebGLSupport !== null) return cachedWebGLSupport
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
    if (!gl) return false
    const lose = (gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context')
    lose?.loseContext?.()
    cachedWebGLSupport = true
    return true
  } catch {
    cachedWebGLSupport = false
    return false
  }
}

export function supports2DFallback(format: Model3DFormat | null): boolean {
  return format === 'gltf' || format === 'obj' || format === 'stl'
}

function geometryFromTriangles(triangles: number[][], colors: Uint8Array | null): Model2DGeometry | null {
  if (triangles.length === 0) return null
  const stride = Math.max(1, Math.ceil(triangles.length / MAX_FALLBACK_TRIANGLES))
  const kept: number[][] = []
  for (let i = 0; i < triangles.length; i += stride) kept.push(triangles[i]!)
  const vertices = new Float32Array(kept.length * 9)
  const outColors = new Uint8Array(kept.length * 3)
  kept.forEach((tri, index) => {
    vertices.set(tri, index * 9)
    const sourceIndex = Math.min(colors ? Math.floor(index * stride) : 0, colors ? colors.length / 3 - 1 : 0)
    if (colors && sourceIndex >= 0) {
      outColors[index * 3] = colors[sourceIndex * 3]!
      outColors[index * 3 + 1] = colors[sourceIndex * 3 + 1]!
      outColors[index * 3 + 2] = colors[sourceIndex * 3 + 2]!
    } else {
      outColors[index * 3] = CLAY[0]
      outColors[index * 3 + 1] = CLAY[1]
      outColors[index * 3 + 2] = CLAY[2]
    }
  })
  return { vertices, colors: outColors }
}

export function parseObjGeometry(text: string): Model2DGeometry | null {
  const positions: number[] = []
  const triangles: number[][] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('v ')) {
      const parts = line.split(/\s+/)
      const x = Number(parts[1]); const y = Number(parts[2]); const z = Number(parts[3])
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) positions.push(x, y, z)
    } else if (line.startsWith('f ')) {
      const tokens = line.slice(2).trim().split(/\s+/)
      const indices: number[] = []
      for (const token of tokens) {
        const raw = Number.parseInt(token.split('/')[0] || '', 10)
        if (!Number.isFinite(raw) || raw === 0) continue
        const index = raw < 0 ? positions.length / 3 + raw : raw - 1
        if (index >= 0 && index < positions.length / 3) indices.push(index)
      }
      for (let i = 1; i + 1 < indices.length; i += 1) {
        const a = indices[0]!; const b = indices[i]!; const c = indices[i + 1]!
        triangles.push([
          positions[a * 3]!, positions[a * 3 + 1]!, positions[a * 3 + 2]!,
          positions[b * 3]!, positions[b * 3 + 1]!, positions[b * 3 + 2]!,
          positions[c * 3]!, positions[c * 3 + 1]!, positions[c * 3 + 2]!,
        ])
      }
    }
  }
  const colors = new Uint8Array(triangles.length * 3)
  for (let i = 0; i < triangles.length; i += 1) colors.set(CLAY, i * 3)
  return geometryFromTriangles(triangles, colors)
}

export function parseBinaryStlGeometry(buffer: ArrayBuffer): Model2DGeometry | null {
  const view = new DataView(buffer)
  if (buffer.byteLength < 84) return null
  const count = view.getUint32(80, true)
  if (count === 0 || 84 + count * 50 > buffer.byteLength) return null
  const triangles: number[][] = []
  const stride = Math.max(1, Math.ceil(count / MAX_FALLBACK_TRIANGLES))
  for (let i = 0; i < count; i += stride) {
    const base = 84 + i * 50 + 12
    const tri: number[] = []
    for (let v = 0; v < 3; v += 1) {
      tri.push(
        view.getFloat32(base + v * 12, true),
        view.getFloat32(base + v * 12 + 4, true),
        view.getFloat32(base + v * 12 + 8, true),
      )
    }
    triangles.push(tri)
  }
  return geometryFromTriangles(triangles, null)
}

export function parseAsciiStlGeometry(text: string): Model2DGeometry | null {
  const triangles: number[][] = []
  const re = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g
  const verts: number[] = []
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const x = Number(match[1]); const y = Number(match[2]); const z = Number(match[3])
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    verts.push(x, y, z)
    if (verts.length === 9) {
      triangles.push(verts.splice(0, 9))
    }
  }
  return geometryFromTriangles(triangles, null)
}

type Mat4 = number[]

function identityMat4(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

function multiplyMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0)
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row]! * b[col * 4 + k]!
      out[col * 4 + row] = sum
    }
  }
  return out
}

function nodeMatrix(node: Record<string, unknown>): Mat4 {
  const matrix = node.matrix as number[] | undefined
  if (Array.isArray(matrix) && matrix.length === 16) return matrix as Mat4
  const t = (node.translation as number[] | undefined) || [0, 0, 0]
  const q = (node.rotation as number[] | undefined) || [0, 0, 0, 1]
  const s = (node.scale as number[] | undefined) || [1, 1, 1]
  const [x, y, z, w] = q as [number, number, number, number]
  const [sx, sy, sz] = s as [number, number, number]
  const x2 = x + x; const y2 = y + y; const z2 = z + z
  const xx = x * x2; const xy = x * y2; const xz = x * z2
  const yy = y * y2; const yz = y * z2; const zz = z * z2
  const wx = w * x2; const wy = w * y2; const wz = w * z2
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0] || 0, t[1] || 0, t[2] || 0, 1,
  ]
}

function transformPoint(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ]
}

type GltfJson = {
  scenes?: Array<{ nodes?: number[] }>
  scene?: number
  nodes?: Array<Record<string, unknown>>
  meshes?: Array<{ primitives?: Array<Record<string, unknown>> }>
  materials?: Array<{ pbrMetallicRoughness?: { baseColorFactor?: number[] } }>
  accessors?: Array<Record<string, unknown>>
  bufferViews?: Array<Record<string, unknown>>
}

export function parseGlbGeometry(buffer: ArrayBuffer): Model2DGeometry | null {
  const view = new DataView(buffer)
  if (buffer.byteLength < 20) return null
  if (view.getUint32(0, true) !== 0x46546c67) return null // 'glTF'
  if (view.getUint32(4, true) !== 2) return null
  const total = Math.min(view.getUint32(8, true), buffer.byteLength)
  let offset = 12
  let json: GltfJson | null = null
  let binOffset = -1
  let binLength = 0
  while (offset + 8 <= total) {
    const chunkLength = view.getUint32(offset, true)
    const chunkType = view.getUint32(offset + 4, true)
    const dataStart = offset + 8
    if (dataStart + chunkLength > total) break
    if (chunkType === 0x4e4f534a) {
      try {
        json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, dataStart, chunkLength))) as GltfJson
      } catch { return null }
    } else if (chunkType === 0x004e4942) {
      binOffset = dataStart
      binLength = chunkLength
    }
    offset = dataStart + chunkLength
  }
  if (!json || binOffset < 0) return null
  const accessors = json.accessors || []
  const bufferViews = json.bufferViews || []

  const readPositions = (accessorIndex: number): Float32Array | null => {
    const accessor = accessors[accessorIndex]
    if (!accessor) return null
    if (accessor.componentType !== 5126 || accessor.type !== 'VEC3') return null
    const bvIndex = Number(accessor.bufferView)
    const bv = bufferViews[bvIndex]
    if (!bv || Number(bv.buffer || 0) !== 0) return null
    const count = Number(accessor.count) || 0
    if (count <= 0) return null
    const base = binOffset + Number(bv.byteOffset || 0) + Number(accessor.byteOffset || 0)
    const stride = Number(bv.byteStride || 12)
    if (base + (count - 1) * stride + 12 > binOffset + binLength) return null
    const out = new Float32Array(count * 3)
    for (let i = 0; i < count; i += 1) {
      const p = base + i * stride
      out[i * 3] = view.getFloat32(p, true)
      out[i * 3 + 1] = view.getFloat32(p + 4, true)
      out[i * 3 + 2] = view.getFloat32(p + 8, true)
    }
    return out
  }

  const readIndices = (accessorIndex: number): Uint32Array | null => {
    const accessor = accessors[accessorIndex]
    if (!accessor) return null
    const bvIndex = Number(accessor.bufferView)
    const bv = bufferViews[bvIndex]
    if (!bv || Number(bv.buffer || 0) !== 0) return null
    const count = Number(accessor.count) || 0
    if (count <= 0) return null
    const base = binOffset + Number(bv.byteOffset || 0) + Number(accessor.byteOffset || 0)
    const componentType = Number(accessor.componentType)
    const size = componentType === 5121 ? 1 : componentType === 5123 ? 2 : componentType === 5125 ? 4 : 0
    if (!size) return null
    const stride = Number(bv.byteStride || size)
    if (base + (count - 1) * stride + size > binOffset + binLength) return null
    const out = new Uint32Array(count)
    for (let i = 0; i < count; i += 1) {
      const p = base + i * stride
      out[i] = size === 1 ? view.getUint8(p) : size === 2 ? view.getUint16(p, true) : view.getUint32(p, true)
    }
    return out
  }

  const colorForMaterial = (materialIndex: unknown): [number, number, number] => {
    const factor = typeof materialIndex === 'number'
      ? json?.materials?.[materialIndex]?.pbrMetallicRoughness?.baseColorFactor
      : undefined
    if (!Array.isArray(factor) || factor.length < 3) return CLAY
    const channel = (value: number) => Math.round((0.24 + 0.60 * Math.max(0, Math.min(1, Number(value) || 0))) * 255)
    return [channel(factor[0]!), channel(factor[1]!), channel(factor[2]!)]
  }

  const triangles: number[][] = []
  const triColors: number[] = []
  const addMesh = (meshIndex: number, world: Mat4) => {
    const mesh = json!.meshes?.[meshIndex]
    if (!mesh) return
    for (const primitive of mesh.primitives || []) {
      const mode = primitive.mode === undefined ? 4 : Number(primitive.mode)
      if (mode !== 4) continue
      const attrs = primitive.attributes as Record<string, unknown> | undefined
      if (!attrs) continue
      const positions = readPositions(Number(attrs.POSITION))
      if (!positions) continue
      const indices = primitive.indices !== undefined ? readIndices(Number(primitive.indices)) : null
      const vertexCount = positions.length / 3
      const color = colorForMaterial(primitive.material)
      const order: ArrayLike<number> = indices || Array.from({ length: vertexCount }, (_, i) => i)
      for (let i = 0; i + 2 < order.length; i += 3) {
        const ia = order[i]!; const ib = order[i + 1]!; const ic = order[i + 2]!
        if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue
        const a = transformPoint(world, positions[ia * 3]!, positions[ia * 3 + 1]!, positions[ia * 3 + 2]!)
        const b = transformPoint(world, positions[ib * 3]!, positions[ib * 3 + 1]!, positions[ib * 3 + 2]!)
        const c = transformPoint(world, positions[ic * 3]!, positions[ic * 3 + 1]!, positions[ic * 3 + 2]!)
        triangles.push([...a, ...b, ...c])
        triColors.push(color[0], color[1], color[2])
      }
    }
  }

  const nodes = json.nodes || []
  const visited = new Set<number>()
  const walk = (index: number, parent: Mat4) => {
    if (index < 0 || index >= nodes.length || visited.has(index)) return
    visited.add(index)
    const node = nodes[index]!
    const world = multiplyMat4(parent, nodeMatrix(node))
    if (node.mesh !== undefined) addMesh(Number(node.mesh), world)
    const children = Array.isArray(node.children) ? node.children as number[] : []
    for (const child of children) walk(Number(child), world)
  }
  const scene = json.scenes?.[Number(json.scene || 0)] || json.scenes?.[0]
  const roots = scene?.nodes || nodes.map((_, i) => i)
  for (const root of roots) walk(Number(root), identityMat4())
  if (triangles.length === 0) return null
  return geometryFromTriangles(triangles, Uint8Array.from(triColors))
}

export async function load2DGeometry(src: string, format: Model3DFormat): Promise<Model2DGeometry | null> {
  try {
    const response = await fetch(src)
    if (!response.ok) return null
    const buffer = await response.arrayBuffer()
    if (format === 'obj') return parseObjGeometry(new TextDecoder().decode(buffer))
    if (format === 'gltf') return parseGlbGeometry(buffer)
    if (format === 'stl') {
      const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 256))).trimStart()
      if (/^solid\b/i.test(head) && /facet/i.test(head)) return parseAsciiStlGeometry(new TextDecoder().decode(buffer))
      return parseBinaryStlGeometry(buffer) || parseAsciiStlGeometry(new TextDecoder().decode(buffer))
    }
    return null
  } catch {
    return null
  }
}

export function prepare2DGeometry(geometry: Model2DGeometry): Prepared2DGeometry | null {
  const count = geometry.vertices.length / 9
  if (!Number.isFinite(count) || count < 1) return null
  let minX = Infinity; let minY = Infinity; let minZ = Infinity
  let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity
  for (let i = 0; i < geometry.vertices.length; i += 3) {
    const x = geometry.vertices[i]!; const y = geometry.vertices[i + 1]!; const z = geometry.vertices[i + 2]!
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null
  const cx = (minX + maxX) / 2; const cy = (minY + maxY) / 2; const cz = (minZ + maxZ) / 2
  const vertices = new Float32Array(geometry.vertices.length)
  let maxRadius = 1e-6
  for (let i = 0; i < vertices.length; i += 3) {
    const x = geometry.vertices[i]! - cx; const y = geometry.vertices[i + 1]! - cy; const z = geometry.vertices[i + 2]! - cz
    vertices[i] = x; vertices[i + 1] = y; vertices[i + 2] = z
    const r = Math.hypot(x, y, z)
    if (r > maxRadius) maxRadius = r
  }
  return { vertices, colors: geometry.colors, triangleCount: count, radius: maxRadius }
}

export type Paint2DOptions = { yaw: number; pitch: number; zoom?: number }

/** 在给定 2D 上下文（逻辑像素 width×height）绘制着色三角形；深度排序避免遮挡错误。 */
export function paint2DGeometry(ctx: CanvasRenderingContext2D, prepared: Prepared2DGeometry, width: number, height: number, options: Paint2DOptions): void {
  ctx.clearRect(0, 0, width, height)
  const { vertices, colors, triangleCount, radius } = prepared
  const yaw = options.yaw
  const pitch = options.pitch
  const cy = Math.cos(yaw); const sy = Math.sin(yaw)
  const cp = Math.cos(pitch); const sp = Math.sin(pitch)
  const scale = Math.min(width, height) * 0.40 * (options.zoom ?? 1)
  const distance = radius * 3.2
  const lightLen = Math.hypot(0.35, 0.55, 0.75)
  const lx = 0.35 / lightLen; const ly = 0.55 / lightLen; const lz = 0.75 / lightLen
  const order: number[] = new Array(triangleCount)
  const depths = new Float32Array(triangleCount)
  const projected = new Float32Array(triangleCount * 6)
  for (let t = 0; t < triangleCount; t += 1) {
    order[t] = t
    const base = t * 9
    const p = t * 6
    let depthSum = 0
    for (let v = 0; v < 3; v += 1) {
      const x = vertices[base + v * 3]!; const y = vertices[base + v * 3 + 1]!; const z = vertices[base + v * 3 + 2]!
      const x1 = x * cy + z * sy
      const z1 = -x * sy + z * cy
      const y2 = y * cp - z1 * sp
      const z2 = y * sp + z1 * cp
      const persp = distance / Math.max(distance * 0.25, distance - z2)
      projected[p + v * 2] = width / 2 + (x1 / radius) * scale * persp
      projected[p + v * 2 + 1] = height / 2 - (y2 / radius) * scale * persp
      depthSum += z2
    }
    depths[t] = depthSum / 3
  }
  order.sort((a, b) => depths[a]! - depths[b]!)
  // 重新计算旋转后的法线用于光照
  const rotated = new Float32Array(3)
  const rotateVertex = (base: number, v: number): void => {
    const x = vertices[base + v * 3]!; const y = vertices[base + v * 3 + 1]!; const z = vertices[base + v * 3 + 2]!
    const x1 = x * cy + z * sy
    const z1 = -x * sy + z * cy
    rotated[0] = x1
    rotated[1] = y * cp - z1 * sp
    rotated[2] = y * sp + z1 * cp
  }
  const stroke = triangleCount < 2600
  ctx.lineJoin = 'round'
  for (const t of order) {
    const base = t * 9
    rotateVertex(base, 0)
    const ax = rotated[0]!; const ay = rotated[1]!; const az = rotated[2]!
    rotateVertex(base, 1)
    const bx = rotated[0]!; const by = rotated[1]!; const bz = rotated[2]!
    rotateVertex(base, 2)
    const cx2 = rotated[0]!; const cy2 = rotated[1]!; const cz2 = rotated[2]!
    const ux = bx - ax; const uy = by - ay; const uz = bz - az
    const vx = cx2 - ax; const vy = cy2 - ay; const vz = cz2 - az
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx
    const nlen = Math.hypot(nx, ny, nz) || 1
    nx /= nlen; ny /= nlen; nz /= nlen
    const diffuse = Math.abs(nx * lx + ny * ly + nz * lz)
    const shade = 0.38 + 0.62 * diffuse
    const r = Math.min(255, Math.round(colors[t * 3]! * shade))
    const g = Math.min(255, Math.round(colors[t * 3 + 1]! * shade))
    const bl = Math.min(255, Math.round(colors[t * 3 + 2]! * shade))
    const fill = `rgb(${r},${g},${bl})`
    const p = t * 6
    ctx.beginPath()
    ctx.moveTo(projected[p]!, projected[p + 1]!)
    ctx.lineTo(projected[p + 2]!, projected[p + 3]!)
    ctx.lineTo(projected[p + 4]!, projected[p + 5]!)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    if (stroke) {
      ctx.strokeStyle = fill
      ctx.lineWidth = 0.6
      ctx.stroke()
    }
  }
}

/** 无 WebGL 时的 4:3 静态缩略图（320×240 PNG dataURL）。 */
export async function renderModel2DThumbnail(src: string, format: Model3DFormat): Promise<string | null> {
  if (typeof document === 'undefined' || !supports2DFallback(format)) return null
  const geometry = await load2DGeometry(src, format)
  if (!geometry) return null
  const prepared = prepare2DGeometry(geometry)
  if (!prepared) return null
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 240
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  paint2DGeometry(ctx, prepared, 320, 240, { yaw: 0.65, pitch: -0.32, zoom: 1 })
  try { return canvas.toDataURL('image/png') } catch { return null }
}
