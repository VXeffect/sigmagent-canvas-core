/**
 * assetGrouping.ts — 资源管理器成套叠放（3 层错位叠加 + 第 4 层 +/− 展开收合）与资产溯源清洗
 *
 * 设计依据（UX 审美学与认知心理学）：
 * 1. 格式塔共同区域与接近性律（Gestalt Law of Common Region & Proximity）：
 *    同一任务/节点（如 UI 拆解、图层分离、多视角生成）一次性产出的多张散图共享同一 task_id/group_id。
 *    默认以「三层错位卡片堆叠 + 第四层 `+` 计数徽章」聚合为单一视觉单元，消除资源列表被散图洪泛的视觉噪音。
 * 2. 渐进式披露（Progressive Disclosure）：
 *    用户点击 `+` 展开整套散图并在首卡/套组头提供 `−` 收合按钮，按需查看单张细节，再点 `−` 恢复紧凑叠放。
 * 3. 溯源清洗与品牌脱敏（Provenance Sanitization）：
 *    将底层 CLI project_id / tool / model 映射为中性、专业的节点功能名称，剥离内部模型代号、第三方 AI 品牌名与本地路径。
 */

import { detectModelFormat } from './modelFormat'
import type { Lang } from './i18n/core'

export interface GroupableAssetItem {
  id: string
  original_name: string
  mime_type: string | null
  size: number | null
  created_at: string
  metadata?: Record<string, unknown> | null
}

type AssetDisplayEntry<T extends GroupableAssetItem = GroupableAssetItem> =
  | {
      kind: 'single'
      item: T
    }
  | {
      kind: 'stack'
      groupKey: string
      items: T[]
      /** 前三层错位叠加展示的封面项（1..3） */
      layers: T[]
      totalCount: number
      extraCount: number
      sourceLabel: string
    }
  | {
      kind: 'expanded-item'
      groupKey: string
      item: T
      indexInGroup: number
      totalCount: number
      isFirst: boolean
      sourceLabel: string
    }

// 文件名实况（bt-1f5ab548…_4b2c.png）：bt 前常是 '_'、16hex 后常是 '_'/'.png'——
// 两侧 \b 在词字符（_ 也是 \w）夹击下恒不成立，改用前后非字母数字的环视。
const EMBEDDED_TASK_RE = /(?<![0-9A-Za-z])bt-[0-9a-f]{16}(?![0-9a-f])/i
const DEV_NAME_PREFIX_RE = /^dev_([a-zA-Z0-9_-]+)_\d+/

/**
 * 提取资产所属的成套批次键（仅当明确具备同源任务/批次标识时返回非空串）。
 * 普通独立上传的散件无此标识，返回 null（保持独立单卡，不误合并）。
 */
export function getAssetBatchKey(item: GroupableAssetItem): string | null {
  const meta = item.metadata
  if (meta && typeof meta === 'object') {
    for (const key of ['group_id', 'batch_id', 'task_id'] as const) {
      const val = meta[key]
      if (typeof val === 'string') {
        const trimmed = val.trim()
        if (trimmed.length > 0 && trimmed !== 'undefined' && trimmed !== 'null') {
          return trimmed
        }
      }
    }
  }
  const match = EMBEDDED_TASK_RE.exec(item.original_name || '')
  if (match) return match[0].toLowerCase()
  return null
}

/**
 * 内部/第三方 AI 模型与技术名称脱敏词表。
 * 严禁在前端 UI 暴露底层开源模型名、插件作者名或推理框架名。
 */
const SENSITIVE_AI_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:qwen[-_ ]?image[-_ ]?(?:edit[-_ ]?)?(?:2\.?1|2511)?|qwen\d*(?:[-_ ]?(?:vl|asr|tts|moe|agent))?)\b/gi, '智能多模态引擎'],
  [/\b(?:minimax[-_ ]?(?:h3[-_ ]?(?:image|vdn|liuyue|meridian|selfift)?|music\d*|h3x)?|h3[-_ ]?(?:img|ic|vlm|interpolate|upscale))\b/gi, '高保真生成引擎'],
  [/\b(?:sensenova[-_ ]?(?:u1\.?6|loop)?|sensevoice)\b/gi, '智能图文与语音引擎'],
  [/\b(?:hunyuan(?:3d)?|hy[-_ ]?(?:motion|mt\d*))\b/gi, '智能生成引擎'],
  // CJK 词（孤海）两侧不是 \w，\b 恒不成立——按字面剥离；ASCII 词维持 \b 防误伤子串。
  [/\b(?:comfyui|guhai|diffusers|vllm|sglang|llama\.?cpp|gguf|safetensors|sherpa[-_ ]?onnx|lora)\b/gi, '核心管线'],
  [/(?<![0-9A-Za-z])孤海(?![0-9A-Za-z])/g, '核心管线'],
  [/\b(?:birefnet|feynobg|rmbg\d*|sam[23]?(?:matting)?|wevisone[-_ ]?vl)\b/gi, '智能分割引擎'],
  [/\b(?:krea2?(?:imageediter\d*|edit)?|klein[-_ ]?transfer|flux\.?\d*|sdxl|stable[-_ ]?diffusion)\b/gi, '视觉创作引擎'],
  [/\b(?:f2k(?:[-_ ][a-z0-9_]+)?|vosr2|relay[-_ ]?vsr|recavsr|solrefiner|pixrestore|ltx(?:25msr|upscale)?)\b/gi, '超清重建引擎'],
  [/\b(?:wan(?:animate\d*|2\.\d+)?|viggle[-_ ]?remake|scail\d*|veda|hyperflow[-_ ]?flash|fasth3[-_ ]?v2|sparkdiffusion)\b/gi, '动态视频引擎'],
  [/\b(?:indextts\d*|audio8tts|fishtts|higgsaudio|drama3|cosyvoice\d*|funasrnano|confucius[-_ ]?r2t2)\b/gi, '智能语音引擎'],
  [/\b(?:songgeneration\d*|levo\d*|yue2|acestep\d*|moss[-_ ]?(?:soundeffect|image))\b/gi, '智能声学与视觉引擎'],
  [/\b(?:minicpm[-_ ]?v?\d*(?:\.\d+)?|gsq\d*b|hyperqwen|bonsai\d*b|mimo\d*b|clef|kev4b)\b/gi, '智能推理引擎'],
  [/\b(?:layerd|seethrough|imagelayers|uiforge)\b/gi, '智能图层拆解引擎'],
  [/\b(?:pixal3d|flashworld|metaview|kimodo|unimate|puppeteer|instant[-_ ]?meshes)\b/gi, '三维与动作引擎'],
  [/\b(?:paddleocr[-_ ]?vl|wemmvideo|index[-_ ]?translate)\b/gi, '文档与多模态识别引擎'],
]

/** 剥离本地路径、内部前缀与敏感 AI 名称 */
export function scrubSensitiveAiText(raw: string): string {
  if (!raw) return ''
  let text = raw
    // 剥离 Linux / Windows 本地绝对路径
    .replace(/(?:\/home\/[^\s,;)"']+|\/media\/[^\s,;)"']+|[A-Za-z]:\\[^\s,;)"']+)/g, '')
    .replace(/^dev[-_]/i, '')
    .replace(/^cli[-_]/i, '')
    .trim()
  for (const [pattern, replacement] of SENSITIVE_AI_PATTERNS) {
    text = text.replace(pattern, replacement)
  }
  return text.replace(/\s{2,}/g, ' ').trim()
}

/**
 * 标准模块 ID → 脱敏后的中性专业节点名称（中/英双语，其余语种回退英文）。
 */
const CLEAN_NODE_LABELS_ZH: Readonly<Record<string, string>> = {
  uiforge: 'UI 拆解与生成节点',
  imagelayers: '智能图层拆解节点',
  layerd: '平面设计分层节点',
  seethrough: '插画图层分解节点',
  qwenimage21: '统一图像生成与编辑节点',
  'sensenova-u16': '海报与图文精修节点',
  h3img: '超清图像生成节点 (16MP)',
  'minimaxh3-image': '图像洗图与理解节点',
  mossimage: '快速写实生图节点',
  zimage: '极速图文生图节点',
  qwenimageedit2511: '高保真指令改图节点',
  Krea2ImageEditer397: '多风格图像编辑节点',
  klein_transfer: '参考图光线迁移节点',
  rmbg3: '精细软遮罩抠图节点',
  feynobg: '发丝级背景移除节点',
  birefnet: '通用主体抠图节点',
  sam2matting: '交互式掩膜抠图节点',
  'wevisone-vl': '视觉指代分割与抠图节点',
  vosr2: '图像超分辨率节点',
  f2k: '序列图像放大精修节点',
  pixrestore: '物理退化图像修复节点',
  'relay-vsr': '流式视频超分节点',
  recavsr: '图文视频超分节点',
  LTXUpscale: '多档位视频高清化节点',
  h3ic: '上下文保真视频精修节点',
  SoLRefiner: '视频细节精修节点',
  veda: '高清视频生成节点',
  'fasth3-v2': '快速文生视频节点',
  'hyperflow-flash': '多参考音画视频生成节点',
  minimaxh3x: '多模态视频生成节点',
  'minimaxh3-vdn-fusion': '蒸馏视频生成节点',
  'minimaxh3-liuyue': '中文招牌与视频生成节点',
  'minimaxh3-meridian': '视频多机位重摄节点',
  LTX25MSR: '多主体音视频生成节点',
  wananimate2: '角色动作迁移节点',
  'viggle-remake': '视频角色重拍节点',
  Scail2: '参考人物动作替换节点',
  livelight: '视频交互重光照节点',
  aivideo: '全流程故事短片节点',
  h3interpolate: '视频智能补帧节点',
  vidstab: '视频运动稳像节点',
  ffmpeg: '媒体转码与处理节点',
  'depth-anything-v3': '单目深度估计节点',
  qwen3tts: '多模式语音合成节点',
  indextts2: '情感控制语音合成节点',
  indextts25: '极速旁白语音合成节点',
  audio8tts: '多语种语音合成节点',
  drama3: '多角色戏剧语音节点',
  qwen3asr: '多语种语音转写节点',
  confucius_r2t2: '实时流式语音转写节点',
  sensevoice: '极速语音与事件转写节点',
  funasrnano: '方言与远场语音转写节点',
  SongGeneration: '人声歌曲生成节点',
  songgeneration2: '人声歌曲生成节点',
  yue2: '可控乐谱歌曲生成节点',
  acestep15: '全曲配乐与伴奏节点',
  minimaxmusic3: '长曲音乐生成节点',
  'moss-soundeffect': '游戏音效生成节点',
  hunyuan3d: '单图转 3D 模型节点',
  pixal3d: '像素对齐 PBR 3D 节点',
  sharp: '3D 高斯泼溅生成节点',
  flashworld: '3D 漫游场景生成节点',
  metaview: '单图新视角合成节点',
  retopology: '四边网格重拓扑节点',
  blender52: '离线光线追踪渲染节点',
  kimodo: '文本生成骨骼动画节点',
  t2m: '三维人体动作生成节点',
  rig: '网格自动绑骨蒙皮节点',
  unimate: '通用骨架动画生成节点',
  spineai: '2D 骨骼动画换肤节点',
  'paddleocr-vl': '结构化文档识别节点',
  F2K_CaptionReverse: '图像提示词反推节点',
  F2K_HiRes_Local_Restore: '高分局部修复节点',
  F2K_HiRes_Targeted_Inpainting: '目标区域局部重绘节点',
  F2K_Inpaint_Local_Edit: '内补式局部编辑节点',
  F2K_Single_Dual_Mask_Editor: '单双图遮罩编辑节点',
  h3vlm: '视频分镜提示词生成节点',
  wemmvideo: '音视频联合感知节点',
  'index-translate': '多语种文档翻译节点',
  image_compress: '无损图像压缩节点',
  ytdlp: '全站媒体下载节点',
  clef: '多模态路由决策节点',
  kev4b: '质量门禁判定节点',
  minicpmv47: '多模态智能助手节点',
  gsq27b: '视觉语言对话节点',
  hyperqwen: '高并发文本推理节点',
  qwenagent: '自动化编排代理节点',
  maskPaint: '遮罩手绘与扩张节点',
  'asset-import': '本地资产导入',
  'canvas-asset-picker': '画布资产导入',
}

const CLEAN_NODE_LABELS_EN: Readonly<Record<string, string>> = {
  uiforge: 'UI Decomposition & Gen Node',
  imagelayers: 'Layer Decomposition Node',
  layerd: 'Design Layer Split Node',
  seethrough: 'Illustration Layer Split Node',
  qwenimage21: 'Unified Image Gen & Edit Node',
  'sensenova-u16': 'Poster & Text-Accurate Image Node',
  h3img: 'Ultra-HD Image Gen Node (16MP)',
  'minimaxh3-image': 'Image Enhancement & Caption Node',
  mossimage: 'Fast Realistic Image Node',
  zimage: 'Turbo Image Generation Node',
  qwenimageedit2511: 'High-Fidelity Instruction Edit Node',
  Krea2ImageEditer397: 'Multi-Style Image Edit Node',
  klein_transfer: 'Reference Relighting Node',
  rmbg3: 'Soft Alpha Matting Node',
  feynobg: 'Hair-Detail Background Removal',
  birefnet: 'General Subject Matting Node',
  sam2matting: 'Interactive Mask Matting Node',
  'wevisone-vl': 'Referring Matting & Segmentation',
  vosr2: 'Image Super-Resolution Node',
  f2k: 'Batch Image Upscale & Refine',
  pixrestore: 'Degradation Restoration Node',
  'relay-vsr': 'Streaming Video Super-Resolution',
  recavsr: 'Text-Preserving Video Upscale',
  LTXUpscale: 'Multi-Tier Video Upscale Node',
  h3ic: 'Context-Preserving Video Refine',
  SoLRefiner: 'Video Detail Refiner Node',
  veda: 'HD Video Generation Node',
  'fasth3-v2': 'Fast Text-to-Video Node',
  'hyperflow-flash': 'Multi-Reference AV Gen Node',
  minimaxh3x: 'Multimodal Video Gen Node',
  'minimaxh3-vdn-fusion': 'Distilled Video Gen Node',
  'minimaxh3-liuyue': 'Signage & Video Gen Node',
  'minimaxh3-meridian': 'Multi-Camera Video Recapture',
  LTX25MSR: 'Multi-Subject AV Gen Node',
  wananimate2: 'Character Motion Transfer Node',
  'viggle-remake': 'Video Character Remake Node',
  Scail2: 'Subject Motion Replacement Node',
  livelight: 'Interactive Video Relighting Node',
  aivideo: 'End-to-End Story Video Node',
  h3interpolate: 'Video Frame Interpolation Node',
  vidstab: 'Video Stabilization Node',
  ffmpeg: 'Media Transcode & Process Node',
  'depth-anything-v3': 'Monocular Depth Estimation',
  qwen3tts: 'Multi-Mode Speech Synthesis',
  indextts2: 'Expressive Speech Synthesis',
  indextts25: 'Fast Narration Speech Node',
  audio8tts: 'Multilingual Speech Synthesis',
  drama3: 'Multi-Speaker Drama TTS Node',
  qwen3asr: 'Multilingual Speech Recognition',
  confucius_r2t2: 'Streaming Speech Recognition',
  sensevoice: 'Fast Speech & Event Recognition',
  funasrnano: 'Dialect & Far-Field ASR Node',
  SongGeneration: 'Vocal Song Generation Node',
  songgeneration2: 'Vocal Song Generation Node',
  yue2: 'Score-Controllable Music Node',
  acestep15: 'Full-Track BGM & Accompaniment',
  minimaxmusic3: 'Long-Form Music Generation',
  'moss-soundeffect': 'Game Sound Effect Gen Node',
  hunyuan3d: 'Image-to-3D Mesh Node',
  pixal3d: 'Pixel-Aligned PBR 3D Node',
  sharp: '3D Gaussian Splatting Node',
  flashworld: '3D Roaming Scene Gen Node',
  metaview: 'Novel View Synthesis Node',
  retopology: 'Quad Mesh Retopology Node',
  blender52: 'Offline Ray-Tracing Render Node',
  kimodo: 'Text-to-Skeletal Animation Node',
  t2m: '3D Human Motion Gen Node',
  rig: 'Auto Rigging & Skinning Node',
  unimate: 'Universal Skeleton Animation',
  spineai: '2D Skeletal Reskinning Node',
  'paddleocr-vl': 'Structured Document OCR Node',
  F2K_CaptionReverse: 'Image Prompt Reverse Node',
  F2K_HiRes_Local_Restore: 'Hi-Res Local Restore Node',
  F2K_HiRes_Targeted_Inpainting: 'Targeted Inpainting Node',
  F2K_Inpaint_Local_Edit: 'Local Inpaint Edit Node',
  F2K_Single_Dual_Mask_Editor: 'Dual-Image Mask Editor Node',
  h3vlm: 'Video Storyboard Prompt Node',
  wemmvideo: 'Audio-Visual Perception Node',
  'index-translate': 'Multilingual Translation Node',
  image_compress: 'Lossless Image Compression',
  ytdlp: 'Media Download Node',
  clef: 'Multimodal Routing Decision',
  kev4b: 'Quality Gate Decision Node',
  minicpmv47: 'Multimodal Assistant Node',
  gsq27b: 'Vision-Language Chat Node',
  hyperqwen: 'High-Concurrency Text Node',
  qwenagent: 'Automated Agent Node',
  maskPaint: 'Mask Paint & Expand Node',
  'asset-import': 'Local Asset Import',
  'canvas-asset-picker': 'Canvas Asset Import',
}

const CLEAN_NODE_LABELS_JA: Readonly<Record<string, string>> = {
  uiforge: 'UI 分解・生成ノード',
  imagelayers: 'インテリジェントレイヤー分解ノード',
  layerd: 'グラフィックデザイン階層ノード',
  seethrough: 'イラストレイヤー分解ノード',
  qwenimage21: '統合画像生成・編集ノード',
  'sensenova-u16': 'ポスター・画像テキスト補正ノード',
  h3img: '超高精細画像生成ノード (16MP)',
  'minimaxh3-image': '画像補正・理解ノード',
  mossimage: '高速リアル画像生成ノード',
  zimage: '高速テキスト画像生成ノード',
  qwenimageedit2511: '高忠実度指示画像編集ノード',
  Krea2ImageEditer397: '多スタイル画像編集ノード',
  klein_transfer: '参考画像光線移行ノード',
  rmbg3: '高精細ソフトマット切り抜きノード',
  feynobg: '髪の毛単位の背景除去ノード',
  birefnet: '汎用被写体切り抜きノード',
  sam2matting: '対話式マスク切り抜きノード',
  'wevisone-vl': '視覚指示分割・切り抜きノード',
  vosr2: '画像超解像ノード',
  f2k: '連番画像拡大補正ノード',
  pixrestore: '劣化画像修復ノード',
  'relay-vsr': 'ストリーミング動画超解像ノード',
  recavsr: 'テキスト付き動画超解像ノード',
  LTXUpscale: '多段階動画高画質化ノード',
  h3ic: '文脈保持動画補正ノード',
  SoLRefiner: '動画ディテール補正ノード',
  veda: 'HD 動画生成ノード',
  'fasth3-v2': '高速テキストtoビデオノード',
  'hyperflow-flash': '多参考画像・音声動画生成ノード',
  minimaxh3x: 'マルチモーダル動画生成ノード',
  'minimaxh3-vdn-fusion': '蒸留動画生成ノード',
  'minimaxh3-liuyue': '中国語看板・動画生成ノード',
  'minimaxh3-meridian': '動画マルチカメラ再撮影ノード',
  LTX25MSR: '多主体音声動画生成ノード',
  wananimate2: 'キャラクター動作移行ノード',
  'viggle-remake': '動画キャラクター再撮影ノード',
  Scail2: '参考人物動作置換ノード',
  livelight: '動画インタラクティブ再照明ノード',
  aivideo: '一貫ストーリー短編動画ノード',
  h3interpolate: '動画知的フレーム補間ノード',
  vidstab: '動画手ぶれ補正ノード',
  ffmpeg: 'メディア変換・処理ノード',
  'depth-anything-v3': '単眼深度推定ノード',
  qwen3tts: '多モード音声合成ノード',
  indextts2: '感情制御音声合成ノード',
  indextts25: '高速ナレーション音声合成ノード',
  audio8tts: '多言語音声合成ノード',
  drama3: '多役ドラマ音声ノード',
  qwen3asr: '多言語音声文字起こしノード',
  confucius_r2t2: 'リアルタイムストリーミング音声文字起こしノード',
  sensevoice: '高速音声・イベント文字起こしノード',
  funasrnano: '方言・遠距離音声文字起こしノード',
  SongGeneration: 'ボーカル楽曲生成ノード',
  songgeneration2: 'ボーカル楽曲生成ノード',
  yue2: '楽譜制御楽曲生成ノード',
  acestep15: 'フル曲BGM・伴奏ノード',
  minimaxmusic3: '長尺楽曲生成ノード',
  'moss-soundeffect': 'ゲーム効果音生成ノード',
  hunyuan3d: '単一画像から3Dモデル変換ノード',
  pixal3d: 'ピクセル整合PBR 3Dノード',
  sharp: '3Dガウシアンスプラッティング生成ノード',
  flashworld: '3D探索シーン生成ノード',
  metaview: '単一画像新視点合成ノード',
  retopology: '四辺形リトポロジーノード',
  blender52: 'オフラインレイトレンダーノード',
  kimodo: 'テキストから骨格アニメーション生成ノード',
  t2m: '3D人体動作生成ノード',
  rig: 'メッシュ自動リグ・スキンノード',
  unimate: '汎用スケルトンアニメーションノード',
  spineai: '2D骨格アニメーションスキン変更ノード',
  'paddleocr-vl': '構造化文書認識ノード',
  F2K_CaptionReverse: '画像プロンプト逆生成ノード',
  F2K_HiRes_Local_Restore: '高解像度部分修復ノード',
  F2K_HiRes_Targeted_Inpainting: '対象領域局所再描画ノード',
  F2K_Inpaint_Local_Edit: 'インペイント局部編集ノード',
  F2K_Single_Dual_Mask_Editor: '単一・二重画像マスク編集ノード',
  h3vlm: '動画絵コンテプロンプト生成ノード',
  wemmvideo: '音声映像統合知覚ノード',
  'index-translate': '多言語文書翻訳ノード',
  image_compress: '可逆画像圧縮ノード',
  ytdlp: '全サイトメディアダウンロードノード',
  clef: 'マルチモーダルルーティング決定ノード',
  kev4b: '品質ゲート判定ノード',
  minicpmv47: 'マルチモーダル知的アシスタントノード',
  gsq27b: '視覚言語対話ノード',
  hyperqwen: '高並列テキスト推論ノード',
  qwenagent: '自動オーケストレーションエージェントノード',
  maskPaint: 'マスク手描き・拡張ノード',
  'asset-import': 'ローカル資産インポート',
  'canvas-asset-picker': 'キャンバス資産インポート',
}

const CLEAN_NODE_LABELS_RU: Readonly<Record<string, string>> = {
  uiforge: 'Узел разборки и генерации UI',
  imagelayers: 'Узел интеллектуального разделения слоёв',
  layerd: 'Узел разделения слоёв дизайна',
  seethrough: 'Узел разделения слоёв иллюстрации',
  qwenimage21: 'Узел единой генерации и редактирования изображений',
  'sensenova-u16': 'Узел обработки постеров и графики',
  h3img: 'Узел генерации сверхчётких изображений (16MP)',
  'minimaxh3-image': 'Узел коррекции и осмысления изображений',
  mossimage: 'Узел быстрой реалистичной генерации',
  zimage: 'Узел быстрой генерации по тексту',
  qwenimageedit2511: 'Узел высокоточного редактирования по инструкции',
  Krea2ImageEditer397: 'Узел многостилевого редактирования изображений',
  klein_transfer: 'Узел переноса освещения по референсу',
  rmbg3: 'Узел точного мягкого матирования',
  feynobg: 'Узел удаления фона с проработкой волос',
  birefnet: 'Узел универсального вырезания объекта',
  sam2matting: 'Узел интерактивного матирования маской',
  'wevisone-vl': 'Узел визуального разделения и матирования по указанию',
  vosr2: 'Узел суперразрешения изображений',
  f2k: 'Узел увеличения и коррекции серии изображений',
  pixrestore: 'Узел восстановления деградированных изображений',
  'relay-vsr': 'Узел потокового суперразрешения видео',
  recavsr: 'Узел суперразрешения видео с сохранением текста',
  LTXUpscale: 'Узел многоуровневого повышения качества видео',
  h3ic: 'Узел коррекции видео с сохранением контекста',
  SoLRefiner: 'Узел уточнения деталей видео',
  veda: 'Узел генерации HD-видео',
  'fasth3-v2': 'Узел быстрой генерации видео по тексту',
  'hyperflow-flash': 'Узел генерации видео с несколькими референсами',
  minimaxh3x: 'Узел мультимодальной генерации видео',
  'minimaxh3-vdn-fusion': 'Узел дистиллированной генерации видео',
  'minimaxh3-liuyue': 'Узел генерации видео с китайскими вывесками',
  'minimaxh3-meridian': 'Узел многокамерной пересъёмки видео',
  LTX25MSR: 'Узел генерации аудио-видео с несколькими субъектами',
  wananimate2: 'Узел переноса движений персонажа',
  'viggle-remake': 'Узел пересъёмки персонажа в видео',
  Scail2: 'Узел замены движений по референсу',
  livelight: 'Узел интерактивного переосвещения видео',
  aivideo: 'Узел создания короткометражного сюжетного видео',
  h3interpolate: 'Узел интеллектуальной интерполяции кадров',
  vidstab: 'Узел стабилизации видео',
  ffmpeg: 'Узел транскодирования и обработки медиа',
  'depth-anything-v3': 'Узел монокулярной оценки глубины',
  qwen3tts: 'Узел многорежимного синтеза речи',
  indextts2: 'Узел синтеза речи с управлением эмоциями',
  indextts25: 'Узел быстрого синтеза закадровой речи',
  audio8tts: 'Узел многоязычного синтеза речи',
  drama3: 'Узел многоролевой драматической речи',
  qwen3asr: 'Узел многоязычного распознавания речи',
  confucius_r2t2: 'Узел потокового распознавания речи в реальном времени',
  sensevoice: 'Узел быстрого распознавания речи и событий',
  funasrnano: 'Узел распознавания диалектной и дальней речи',
  SongGeneration: 'Узел генерации вокала',
  songgeneration2: 'Узел генерации вокала',
  yue2: 'Узел генерации музыки по партитуре',
  acestep15: 'Узел полной фоновой музыки и аккомпанемента',
  minimaxmusic3: 'Узел генерации длинной музыки',
  'moss-soundeffect': 'Узел генерации игровых звуковых эффектов',
  hunyuan3d: 'Узел преобразования изображения в 3D-модель',
  pixal3d: 'Узел пиксельно-выровненной PBR 3D-модели',
  sharp: 'Узел генерации 3D-гауссиан',
  flashworld: 'Узел генерации 3D-сцены для обхода',
  metaview: 'Узел синтеза нового ракурса из изображения',
  retopology: 'Узел ретопологии в квадросетку',
  blender52: 'Узел офлайн-трассировки лучей',
  kimodo: 'Узел генерации скелетной анимации из текста',
  t2m: 'Узел генерации 3D-движений человека',
  rig: 'Узел автоматического риггинга и скиннинга меша',
  unimate: 'Узел универсальной скелетной анимации',
  spineai: 'Узел смены скина 2D-скелетной анимации',
  'paddleocr-vl': 'Узел распознавания структурированных документов',
  F2K_CaptionReverse: 'Узел обратной генерации промпта изображения',
  F2K_HiRes_Local_Restore: 'Узел локального восстановления высокой детализации',
  F2K_HiRes_Targeted_Inpainting: 'Узел точечной перерисовки области',
  F2K_Inpaint_Local_Edit: 'Узел локального редактирования с заливкой',
  F2K_Single_Dual_Mask_Editor: 'Узел редактирования маски одного/двух изображений',
  h3vlm: 'Узел генерации промпта раскадровки видео',
  wemmvideo: 'Узел аудиовизуального восприятия',
  'index-translate': 'Узел многоязычного перевода документов',
  image_compress: 'Узел сжатия изображений без потерь',
  ytdlp: 'Узел загрузки медиа со всех сайтов',
  clef: 'Узел принятия мультимодальных решений',
  kev4b: 'Узел оценки качества',
  minicpmv47: 'Узел мультимодального интеллектуального помощника',
  gsq27b: 'Узел визуально-языкового диалога',
  hyperqwen: 'Узел высокопроизводительного текстового вывода',
  qwenagent: 'Узел автоматизированного агента-оркестратора',
  maskPaint: 'Узел ручной росписи и расширения маски',
  'asset-import': 'Импорт локальных ассетов',
  'canvas-asset-picker': 'Импорт ассетов на холст',
}

const CANVAS_COMPUTE_LABELS: Readonly<Record<Lang, string>> = {
  zh: '画布计算节点',
  en: 'Canvas Compute Node',
  ja: 'キャンバス計算ノード',
  ru: 'Вычислительный узел холста',
}

const MODEL_PACK_LABELS: Readonly<Record<Lang, string>> = {
  zh: '3D 模型包',
  en: '3D Model Pack',
  ja: '3Dモデルパック',
  ru: 'Пакет 3D-моделей',
}

const ASSET_SET_LABELS: Readonly<Record<Lang, string>> = {
  zh: '成套资源',
  en: 'Asset Set',
  ja: 'セット素材',
  ru: 'Набор ресурсов',
}

const CLEAN_NODE_LABEL_TABLES: Readonly<Record<Lang, Readonly<Record<string, string>>>> = {
  zh: CLEAN_NODE_LABELS_ZH,
  en: CLEAN_NODE_LABELS_EN,
  ja: CLEAN_NODE_LABELS_JA,
  ru: CLEAN_NODE_LABELS_RU,
}

function normalizeLabelLang(lang: string): Lang {
  return lang === 'zh' || lang === 'en' || lang === 'ja' || lang === 'ru' ? lang : 'en'
}

function lookupCleanNodeLabel(rawId: string, lang: string): string | null {
  const normalized = rawId.replace(/^dev[-_]/i, '').replace(/^cli[-_]/i, '').trim()
  if (!normalized) return null
  const table = CLEAN_NODE_LABEL_TABLES[normalizeLabelLang(lang)]
  if (table[normalized]) return table[normalized]
  const lower = normalized.toLowerCase()
  for (const [k, v] of Object.entries(table)) {
    if (k.toLowerCase() === lower) return v
  }
  return null
}

interface CleanedAssetProvenance {
  /** 清洗后的来源节点/生成工具名（无敏感 AI 词汇） */
  sourceNodeLabel: string
  /** 清洗后的提示词或指令文本（无则返回空串） */
  cleanedPrompt: string
  /** 成套批次简短标识（如 #0ffe34c1），独立散件为 null */
  batchBadge: string | null
  /** 同套资产总数（≥2 时有意义） */
  batchTotalCount: number
}

/**
 * 清洗并提取资产的生成来源、提示词与批次信息。
 */
export function resolveCleanAssetProvenance(
  item: GroupableAssetItem,
  lang = 'zh',
  batchTotalCount = 1,
): CleanedAssetProvenance {
  const meta = item.metadata && typeof item.metadata === 'object' ? item.metadata : null
  const rawCandidates = [
    meta?.source_node,
    meta?.project_id,
    meta?.node_type,
    meta?.tool,
    meta?.model,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)

  const nameMatch = DEV_NAME_PREFIX_RE.exec(item.original_name || '')
  if (nameMatch?.[1]) rawCandidates.push(nameMatch[1])

  let sourceNodeLabel = ''
  for (const candidate of rawCandidates) {
    const mapped = lookupCleanNodeLabel(candidate, lang)
    if (mapped) {
      sourceNodeLabel = mapped
      break
    }
  }
  if (!sourceNodeLabel && rawCandidates.length > 0) {
    const scrubbed = scrubSensitiveAiText(rawCandidates[0]!)
    if (scrubbed && scrubbed !== '—') {
      sourceNodeLabel = scrubbed
    }
  }
  if (!sourceNodeLabel) {
    const batchKey = getAssetBatchKey(item)
    if (batchKey) {
      sourceNodeLabel = CANVAS_COMPUTE_LABELS[normalizeLabelLang(lang)]
    } else {
      sourceNodeLabel = '—'
    }
  }

  const rawPromptCandidates = [
    meta?.prompt,
    meta?.text,
    meta?.instruction,
    meta?.query,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)

  const cleanedPrompt = rawPromptCandidates.length > 0
    ? scrubSensitiveAiText(rawPromptCandidates[0]!)
    : ''

  const batchKey = getAssetBatchKey(item)
  const batchBadge = batchKey
    ? `#${batchKey.replace(/^bt-/i, '').replace(/^g_/i, '').slice(0, 8)}`
    : null

  return {
    sourceNodeLabel,
    cleanedPrompt,
    batchBadge,
    batchTotalCount: Math.max(1, batchTotalCount),
  }
}

/** 3D 生成包内的文件排序权重：优先展示可预览模型（glb > obj > fbx/stl），材质/贴图/其余随后。 */
function modelPackageRank(item: GroupableAssetItem): number | null {
  const format = detectModelFormat({ fileName: item.original_name, mime: item.mime_type || undefined })
  if (format === 'gltf') return 0
  if (format === 'obj') return 1
  if (format === 'fbx' || format === 'stl') return 2
  const name = (item.original_name || '').toLowerCase()
  if (/\.mtl$/.test(name) || /\.bin$/.test(name)) return 3
  if (/\.(?:png|jpe?g|webp|tga|bmp|ktx2?|dds|exr|hdr)$/.test(name)) return 4
  return null
}

/**
 * 将可见资产列表按同源批次聚合成展示条目：
 * - 同源数量 ≥ 2 且未展开 → 合并为 1 个 `stack` 叠放卡（3 层错位叠加 + 第 4 层 `+` 展开交互）
 * - 同源数量 ≥ 2 且已展开 → 展开为 N 个 `expanded-item`（首项及组内提供 `−` 收合交互）
 * - 无批次键或仅 1 项 → 保持 `single` 单卡（零改变既有单卡行为）
 */
export function groupAssetsForDisplay<T extends GroupableAssetItem>(
  items: readonly T[],
  expandedGroups: ReadonlySet<string>,
  lang = 'zh',
): AssetDisplayEntry<T>[] {
  const buckets = new Map<string, T[]>()
  for (const item of items) {
    const key = getAssetBatchKey(item)
    if (!key) continue
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }

  const emittedGroups = new Set<string>()
  const result: AssetDisplayEntry<T>[] = []

  for (const item of items) {
    const key = getAssetBatchKey(item)
    const groupItems = key ? buckets.get(key) : undefined
    if (!key || !groupItems || groupItems.length < 2) {
      result.push({ kind: 'single', item })
      continue
    }
    if (emittedGroups.has(key)) continue
    emittedGroups.add(key)

    // 3D 生成包（obj/glb/mtl/贴图等同 task 多文件）：把可预览模型排到最前作为叠放封面，
    // 展开后也按 模型 → 材质/贴图 顺序展示，避免封面落在 .mtl 文本文件上。
    const isModelPackage = groupItems.some(item => modelPackageRank(item) !== null)
    const orderedItems = isModelPackage
      ? groupItems
        .map((item, index) => ({ item, index, rank: modelPackageRank(item) ?? 5 }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(entry => entry.item)
      : groupItems
    const resolvedLang = normalizeLabelLang(lang)
    const provenance = resolveCleanAssetProvenance(orderedItems[0]!, resolvedLang, orderedItems.length)
    const genericLabel = provenance.sourceNodeLabel === '—'
      || Object.values(CANVAS_COMPUTE_LABELS).includes(provenance.sourceNodeLabel)
    const sourceLabel = isModelPackage && genericLabel
      ? MODEL_PACK_LABELS[resolvedLang]
      : provenance.sourceNodeLabel !== '—'
        ? provenance.sourceNodeLabel
        : ASSET_SET_LABELS[resolvedLang]

    if (expandedGroups.has(key)) {
      orderedItems.forEach((member, idx) => {
        result.push({
          kind: 'expanded-item',
          groupKey: key,
          item: member,
          indexInGroup: idx,
          totalCount: orderedItems.length,
          isFirst: idx === 0,
          sourceLabel,
        })
      })
    } else {
      result.push({
        kind: 'stack',
        groupKey: key,
        items: orderedItems,
        layers: orderedItems.slice(0, 3),
        totalCount: orderedItems.length,
        extraCount: Math.max(0, orderedItems.length - 3),
        sourceLabel,
      })
    }
  }

  return result
}
