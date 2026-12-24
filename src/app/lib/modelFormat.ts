/**
 * 3D 模型格式识别（资产库 / 画布节点 / 圆球资源共用）。
 * - glb / gltf → 浏览器 model-viewer（glTF 生态）
 * - obj / fbx / stl → three.js 轻量查看器（缩略图与服务端渲染）
 */
export type Model3DFormat = 'gltf' | 'obj' | 'fbx' | 'stl'

const EXT_FORMAT: Record<string, Model3DFormat> = {
  glb: 'gltf',
  gltf: 'gltf',
  obj: 'obj',
  fbx: 'fbx',
  stl: 'stl',
}

// 明确不是 3D 模型的后缀（避免把 .obj.mtl / 图片 / 文档误判成模型）
const NON_MODEL_EXTS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico', 'tif', 'tiff', 'heic', 'heif',
  'mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', 'mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'opus',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'json', 'csv', 'tsv', 'srt', 'vtt', 'ass', 'ssa',
  'html', 'htm', 'bvh', 'abc', 'mtl', 'bin', 'zip', 'rar', '7z', 'py', 'js', 'ts', 'sh',
])

function extensionOf(value?: string): string {
  if (!value) return ''
  const clean = value.split(/[?#]/)[0] || ''
  const base = clean.split(/[\\/]/).pop() || ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function detectModelFormat(input: { fileName?: string; mime?: string; url?: string }): Model3DFormat | null {
  const mime = (input.mime || '').toLowerCase().split(';')[0]?.trim() || ''
  const ext = extensionOf(input.fileName) || extensionOf(input.url)
  if (ext) {
    const byExt = EXT_FORMAT[ext]
    if (byExt) return byExt
    if (NON_MODEL_EXTS.has(ext)) return null
  }
  if (mime.includes('gltf') || mime.includes('glb')) return 'gltf'
  if (mime === 'model/obj' || mime.includes('/obj') || mime.endsWith('+obj')) return 'obj'
  if (mime.includes('fbx')) return 'fbx'
  if (mime.includes('stl')) return 'stl'
  if (mime.startsWith('model/')) return null
  // 历史签名 URL 无后缀且 mime 为 octet-stream/空：沿用旧行为按 glTF 尝试，避免旧 GLB 失去预览；
  // 必须存在真实 URL——否则「加载资源」这类空占位球会被误判成 3D 模型。
  if (!ext && input.url && (mime === '' || mime === 'application/octet-stream')) return 'gltf'
  return null
}

export function isThreeModelFormat(format: Model3DFormat | null): format is 'obj' | 'fbx' | 'stl' {
  return format === 'obj' || format === 'fbx' || format === 'stl'
}


/**
 * 是否是「无扩展名 + 泛型/空 MIME」的歧义 3D 源（例如 /api/results/:id 签名 URL + octet-stream）。
 * 这类源不能直接猜 gltf：OBJ 会加载失败并误报不支持，需要先读文件头嗅探真实格式。
 */
export function isAmbiguousModelSource(input: { fileName?: string; mime?: string; url?: string }): boolean {
  const mime = (input.mime || '').toLowerCase().split(';')[0]?.trim() || ''
  if (extensionOf(input.fileName) || extensionOf(input.url)) return false
  if (mime.includes('gltf') || mime.includes('glb')) return false
  if (mime === 'model/obj' || mime.includes('/obj') || mime.endsWith('+obj')) return false
  if (mime.includes('fbx') || mime.includes('stl')) return false
  return true
}

/** 读取文件头（Range/流式，最多 512 字节）嗅探 3D 格式：GLB 魔数 / glTF JSON / OBJ / FBX / STL。 */
export async function sniffModelFormat(src: string): Promise<Model3DFormat | null> {
  try {
    // 不设置 Range 头（避免非白名单请求头触发 CORS 预检）；读满 512B 后立即 cancel 流
    const response = await fetch(src)
    if (!response.ok) return null
    let bytes: Uint8Array
    const reader = response.body?.getReader?.()
    if (reader) {
      const chunks: Uint8Array[] = []
      let total = 0
      while (total < 512) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        chunks.push(value)
        total += value.byteLength
      }
      void reader.cancel().catch(() => undefined)
      const merged = new Uint8Array(Math.min(total, 512))
      let offset = 0
      for (const chunk of chunks) {
        const part = chunk.byteLength > 512 - offset ? chunk.subarray(0, 512 - offset) : chunk
        merged.set(part, offset)
        offset += part.byteLength
        if (offset >= 512) break
      }
      bytes = merged
    } else {
      bytes = new Uint8Array(await response.arrayBuffer()).slice(0, 512)
    }
    if (bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return 'gltf'
    const head = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '').trimStart()
    if (!head) return null
    if (head.startsWith('Kaydara FBX Binary') || /^;\s*FBX/.test(head)) return 'fbx'
    if (head.startsWith('{') && /"asset"|"meshes"|"nodes"/.test(head)) return 'gltf'
    if (/^solid\b/i.test(head)) return 'stl'
    if (head.startsWith('#') || /^(?:v|vt|vn|vp|f|o|g|s|usemtl|mtllib)(?:\s|$)/m.test(head)) return 'obj'
    return null
  } catch {
    return null
  }
}