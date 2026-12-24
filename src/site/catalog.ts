// 官网产品目录（v1，前端静态配置）。
// 设计约定：本文件的结构就是未来管理后台「产品配置」的 API 契约——
// P2 落地 D1 products 表 + /api/v1/admin 端点后，由后台下发同一形状的 JSON，
// 前端渲染层（首页矩阵 + 产品详情页）零改动切换数据源。
// 新增产品 = 在 siteProducts 数组加一条：首页矩阵卡片与详情页自动出现。
import type { IconName } from '../app/components/Icon';
import { siteStrings } from './strings';

export type LangText = { zh: string; en: string };

/** 详情页内容块：图文视皆可表达；kind 决定渲染模板。 */
export type DetailBlock =
  | { kind: 'text'; body: LangText }
  /** 产品视觉位：旗舰渲染画布模拟图，其余渲染产品插画（ProductArt） */
  | { kind: 'art' }
  | { kind: 'image'; src: string; alt: LangText }
  /** src 缺省时渲染「视频即将上线」占位牌位 */
  | { kind: 'video'; src?: string; poster?: string; title: LangText }
  | { kind: 'features'; items: { icon: IconName; title: LangText; desc: LangText }[] };

export interface SiteProduct {
  id: string;
  icon: IconName;
  status: 'live' | 'soon';
  /** 旗舰产品：首页矩阵大卡 + 详情页 accent 处理 */
  flagship?: boolean;
  /** 产品家族：plugin 编辑器插件；tool 单件工具（罗列在 /products/tools 目录页）；hub 目录入口本身 */
  category?: 'plugin' | 'tool' | 'hub';
  name: LangText;
  tagline: LangText;
  /** 一句话简介：首页卡片与详情页 meta 用 */
  desc: LangText;
  blocks: DetailBlock[];
}

const t = { zh: siteStrings('zh'), en: siteStrings('en') };

// 无限画布的特性文案维持 strings.ts 单一来源，此处只做形状适配。
const canvasFeatures: Extract<DetailBlock, { kind: 'features' }>['items'] = [
  { icon: 'layers', title: { zh: t.zh.products.canvas.f1t, en: t.en.products.canvas.f1t }, desc: { zh: t.zh.products.canvas.f1d, en: t.en.products.canvas.f1d } },
  { icon: 'robot', title: { zh: t.zh.products.canvas.f2t, en: t.en.products.canvas.f2t }, desc: { zh: t.zh.products.canvas.f2d, en: t.en.products.canvas.f2d } },
  { icon: 'box', title: { zh: t.zh.products.canvas.f3t, en: t.en.products.canvas.f3t }, desc: { zh: t.zh.products.canvas.f3d, en: t.en.products.canvas.f3d } },
  { icon: 'play', title: { zh: t.zh.products.canvas.f4t, en: t.en.products.canvas.f4t }, desc: { zh: t.zh.products.canvas.f4d, en: t.en.products.canvas.f4d } },
];

export const siteProducts: SiteProduct[] = [
  {
    id: 'canvas',
    icon: 'workflow',
    status: 'live',
    flagship: true,
    name: { zh: t.zh.products.canvas.name, en: t.en.products.canvas.name },
    tagline: { zh: t.zh.products.canvas.tagline, en: t.en.products.canvas.tagline },
    desc: { zh: t.zh.products.canvas.tagline, en: t.en.products.canvas.tagline },
    blocks: [
      { kind: 'art' },
      {
        kind: 'text',
        body: {
          zh: '在无限画布上，图片生成、视频剪辑、3D 模型与媒体处理都是可自由连线的节点。描述想法，画布助手把它变成可执行的流水线；接入自有 GPU 工作站，创作数据留在你手里。',
          en: 'On the infinite canvas, image generation, video editing, 3D models and media processing are nodes you wire freely. Describe your idea and the canvas assistant turns it into an executable pipeline; attach your own GPU workstation to keep your data close.',
        },
      },
      { kind: 'features', items: canvasFeatures },
    ],
  },
  {
    id: 'unity',
    icon: 'cube',
    status: 'soon',
    category: 'plugin',
    name: { zh: 'Unity 插件', en: 'Unity Plugin' },
    tagline: { zh: '把无限画布带进 Unity 编辑器', en: 'The infinite canvas, inside Unity' },
    desc: {
      zh: '在 Unity 里直接调用 SigmAgent 的生成与编排能力，资产生成不出编辑器。',
      en: 'Call SigmAgent generation and orchestration right inside Unity — asset generation without leaving the editor.',
    },
    blocks: [
      {
        kind: 'text',
        body: {
          zh: 'Unity 插件正在与核心画布同步打磨：节点工作流直接接入 Unity 资产管线，生成的模型、贴图与动画片段一键入库，参数改动即时重跑。',
          en: 'The Unity plugin is being built alongside the core canvas: node workflows plug into the Unity asset pipeline, generated models, textures and clips land in your project in one click, and parameter changes re-run instantly.',
        },
      },
      { kind: 'video', title: { zh: '概念演示', en: 'Concept demo' } },
      {
        kind: 'features',
        items: [
          { icon: 'download', title: { zh: '一键入库', en: 'One-click import' }, desc: { zh: '生成结果直接写入项目资产目录，自动带元数据。', en: 'Generated results land in your project assets with metadata attached.' } },
          { icon: 'workflow', title: { zh: '工作流复用', en: 'Reuse workflows' }, desc: { zh: '画布上搭好的流水线，在编辑器里作为预设直接调用。', en: 'Pipelines built on the canvas become presets inside the editor.' } },
          { icon: 'refresh', title: { zh: '参数即时重跑', en: 'Instant re-runs' }, desc: { zh: '改一个参数只重算受影响的节点，迭代不等全量。', en: 'Changing a parameter recomputes only the affected nodes.' } },
        ],
      },
    ],
  },
  {
    id: 'ue',
    icon: 'video',
    status: 'soon',
    category: 'plugin',
    name: { zh: 'UE 插件', en: 'UE Plugin' },
    tagline: { zh: '虚幻引擎的创作流水线，接上无限画布', en: 'Pipe the infinite canvas into Unreal Engine' },
    desc: {
      zh: '把画布工作流接入蓝图与关卡管线，生成素材直达 Content Browser。',
      en: 'Wire canvas workflows into Blueprints and level pipelines — generated assets land straight in the Content Browser.',
    },
    blocks: [
      {
        kind: 'text',
        body: {
          zh: '面向虚幻引擎的官方插件规划中：以蓝图节点暴露画布工作流，生成的材质、贴图与场景元素直接进入 Content Browser，与关卡管线无缝衔接。',
          en: 'An official Unreal Engine plugin is on the roadmap: canvas workflows exposed as Blueprint nodes, with generated materials, textures and scene elements landing straight in the Content Browser.',
        },
      },
      { kind: 'video', title: { zh: '概念演示', en: 'Concept demo' } },
      {
        kind: 'features',
        items: [
          { icon: 'link', title: { zh: '蓝图原生', en: 'Blueprint native' }, desc: { zh: '画布工作流即蓝图节点，所见即所得地接入关卡逻辑。', en: 'Canvas workflows as Blueprint nodes — wire level logic visually.' } },
          { icon: 'image', title: { zh: '素材直达', en: 'Direct asset flow' }, desc: { zh: '生成素材自动导入 Content Browser 并归类。', en: 'Generated assets auto-import into the Content Browser, organized.' } },
          { icon: 'bolt', title: { zh: '就近调度', en: 'Local-first scheduling' }, desc: { zh: '支持把任务调度到你的 GPU 工作站，缩短迭代回路。', en: 'Schedule tasks onto your own GPU workstation to shorten iteration loops.' } },
        ],
      },
    ],
  },
  {
    // 目录入口：路由 /products/tools 渲染 ToolsHubPage（商品化罗列各款工具），
    // 该条目只出现在首页矩阵 / 相关产品卡里，自身不渲染详情页。
    id: 'tools',
    icon: 'tools',
    status: 'live',
    category: 'hub',
    name: { zh: '工具产品', en: 'Tools' },
    tagline: { zh: '轻量即用的创作小工具，持续上新', en: 'Light, single-purpose creative tools — new ones land regularly' },
    desc: {
      zh: '抠图、转码、字幕、超分……每件工具只做一件事，即开即用。',
      en: 'Cutout, transcode, subtitles, upscaling — each tool does one job, right away.',
    },
    blocks: [],
  },
];

// ── 工具产品目录（/products/tools 罗列；每款有独立详情页 /products/tools/:id）──
// 当前为占位内容：结构与文案位就绪，具体功能文案/图文视由后续补齐（或 P3 后台配置）。
const siteTools: SiteProduct[] = [
  {
    id: 'cutout',
    icon: 'scissors',
    status: 'soon',
    category: 'tool',
    name: { zh: '智能抠图', en: 'Smart Cutout' },
    tagline: { zh: '一键移除背景，保留发丝级边缘', en: 'Remove backgrounds in one click, hair-level edges kept' },
    desc: { zh: '上传图片即可抠除背景，导出透明 PNG。', en: 'Upload an image, remove its background, export a transparent PNG.' },
    blocks: [
      { kind: 'text', body: { zh: '上传图片，一键移除背景。人物、商品、动物都能得到干净的边缘，直接导出透明 PNG 或替换纯色底。', en: 'Upload an image and remove its background in one click. People, products and animals all get clean edges — export a transparent PNG or swap in a solid backdrop.' } },
      { kind: 'features', items: [
        { icon: 'image', title: { zh: '边缘精细', en: 'Fine edges' }, desc: { zh: '发丝、半透明物体保留细节。', en: 'Hair and translucent objects keep their detail.' } },
        { icon: 'bolt', title: { zh: '秒级出图', en: 'Seconds to result' }, desc: { zh: '无需排队，上传即出结果。', en: 'No queue — results right after upload.' } },
        { icon: 'download', title: { zh: '透明底导出', en: 'Transparent export' }, desc: { zh: 'PNG 透明底 / 纯色底任选。', en: 'Transparent PNG or solid backdrop, your choice.' } },
      ] },
    ],
  },
  {
    id: 'transcode',
    icon: 'refresh',
    status: 'soon',
    category: 'tool',
    name: { zh: '媒体转码', en: 'Media Transcode' },
    tagline: { zh: '图片、音频、视频格式互转', en: 'Convert image, audio and video formats' },
    desc: { zh: '常见格式互转，浏览器里直接完成。', en: 'Convert between common formats right in the browser.' },
    blocks: [
      { kind: 'text', body: { zh: '把素材转成你需要的格式：WebP/AVIF/PNG/JPG，MP4/WebM，MP3/WAV…… 拖进来选目标格式即可，无需安装任何软件。', en: 'Get your assets into the format you need: WebP/AVIF/PNG/JPG, MP4/WebM, MP3/WAV — drag in, pick a target format, done. No software to install.' } },
      { kind: 'features', items: [
        { icon: 'refresh', title: { zh: '全格式覆盖', en: 'Broad coverage' }, desc: { zh: '图片/音频/视频主流格式互转。', en: 'Mainstream image, audio and video formats.' } },
        { icon: 'bolt', title: { zh: '本地处理', en: 'Local processing' }, desc: { zh: '小文件浏览器内完成，不上传。', en: 'Small files convert in-browser, never uploaded.' } },
        { icon: 'download', title: { zh: '批量导出', en: 'Batch export' }, desc: { zh: '多文件排队，一次全部导出。', en: 'Queue many files, export all at once.' } },
      ] },
    ],
  },
  {
    id: 'subtitle',
    icon: 'subtitle',
    status: 'soon',
    category: 'tool',
    name: { zh: '字幕工坊', en: 'Subtitle Studio' },
    tagline: { zh: '语音转字幕，多语言翻译一并输出', en: 'Speech to subtitles, with translation built in' },
    desc: { zh: '上传视频或音频，自动生成对齐字幕。', en: 'Upload video or audio, get aligned subtitles automatically.' },
    blocks: [
      { kind: 'text', body: { zh: '上传视频或音频，自动识别语音并生成时间轴对齐的字幕；支持中英等多语言识别与互译，导出 SRT/VTT 或直接烧录到视频。', en: 'Upload video or audio; speech is recognized and turned into timeline-aligned subtitles. Multi-language recognition and translation included — export SRT/VTT or burn them into the video.' } },
      { kind: 'features', items: [
        { icon: 'text', title: { zh: '时间轴对齐', en: 'Timeline aligned' }, desc: { zh: '每句字幕精确对到画面。', en: 'Every line lands exactly on the frame.' } },
        { icon: 'wave', title: { zh: '多语言互译', en: 'Multi-language' }, desc: { zh: '识别与翻译一次完成。', en: 'Recognition and translation in one pass.' } },
        { icon: 'download', title: { zh: 'SRT/VTT 导出', en: 'SRT/VTT export' }, desc: { zh: '字幕文件或直接烧录。', en: 'Subtitle files, or burn-in directly.' } },
      ] },
    ],
  },
  {
    id: 'upscale',
    icon: 'maximize',
    status: 'soon',
    category: 'tool',
    name: { zh: '图片超分', en: 'Image Upscale' },
    tagline: { zh: '低清图变高清，细节自然补全', en: 'Turn low-res images sharp, with natural detail' },
    desc: { zh: '老照片、低分辨率图一键放大 2-4 倍。', en: 'Upscale old photos and low-res images 2–4×.' },
    blocks: [
      { kind: 'text', body: { zh: '把低分辨率图片放大 2-4 倍：老照片修复、网页素材救急、AI 生成图细化。细节自然，不出涂抹感。', en: 'Upscale low-resolution images 2–4×: restore old photos, rescue web assets, refine AI generations — natural detail without the smear.' } },
      { kind: 'features', items: [
        { icon: 'maximize', title: { zh: '2-4 倍放大', en: '2–4× upscale' }, desc: { zh: '按需选择放大倍数。', en: 'Pick the factor you need.' } },
        { icon: 'image', title: { zh: '细节自然', en: 'Natural detail' }, desc: { zh: '面部与纹理不糊不涂抹。', en: 'Faces and textures stay crisp.' } },
        { icon: 'bolt', title: { zh: '快速出图', en: 'Fast results' }, desc: { zh: '单图秒级到分钟级完成。', en: 'Seconds to minutes per image.' } },
      ] },
    ],
  },
  {
    id: 'compress',
    icon: 'minimize',
    status: 'soon',
    category: 'tool',
    name: { zh: '瘦身压缩', en: 'Smart Compress' },
    tagline: { zh: '视频图片大幅瘦身，画质几乎无损', en: 'Shrink video and image sizes with near-lossless quality' },
    desc: { zh: '大文件一键压缩，方便分享与上传。', en: 'One-click compression for easy sharing and uploads.' },
    blocks: [
      { kind: 'text', body: { zh: '给大文件瘦身：视频、图片在不明显损失画质的前提下大幅减小体积，方便社交分享、邮件附件与站点上传。', en: 'Slim down big files: video and images shrink dramatically with no visible quality loss — perfect for social sharing, email attachments and site uploads.' } },
      { kind: 'features', items: [
        { icon: 'minimize', title: { zh: '体积减半', en: 'Half the size' }, desc: { zh: '常见场景体积降 50% 以上。', en: '50%+ smaller in common cases.' } },
        { icon: 'eye', title: { zh: '画质优先', en: 'Quality first' }, desc: { zh: '默认参数即肉眼无损。', en: 'Default settings are visually lossless.' } },
        { icon: 'cog', title: { zh: '自由调节', en: 'Tune freely' }, desc: { zh: '目标体积/清晰度自选。', en: 'Pick target size or sharpness.' } },
      ] },
    ],
  },
  {
    id: 'gif',
    icon: 'gif',
    status: 'soon',
    category: 'tool',
    name: { zh: 'GIF 制作', en: 'GIF Maker' },
    tagline: { zh: '视频片段一键转高质量 GIF', en: 'Turn video clips into high-quality GIFs' },
    desc: { zh: '截取片段、调速、循环，导出 GIF。', en: 'Trim a clip, adjust speed and loop, export a GIF.' },
    blocks: [
      { kind: 'text', body: { zh: '从视频里截取一段，调好速度与循环，导出清晰流畅的 GIF：教程演示、聊天表情、发布公告都能用。', en: 'Trim a segment from video, tune speed and looping, and export a crisp, smooth GIF — for tutorials, chat reactions and announcements.' } },
      { kind: 'features', items: [
        { icon: 'scissors', title: { zh: '片段截取', en: 'Trim clips' }, desc: { zh: '起止点精确到帧。', en: 'In/out points accurate to the frame.' } },
        { icon: 'play', title: { zh: '速度调节', en: 'Speed control' }, desc: { zh: '快放慢放循环任选。', en: 'Fast, slow, or looped.' } },
        { icon: 'download', title: { zh: '高清导出', en: 'Crisp export' }, desc: { zh: '体积与帧率可调。', en: 'Size and framerate adjustable.' } },
      ] },
    ],
  },
];

// ── 后台数据源（0069 site_products）：启动时拉取，成功则覆盖内置目录 ─────────
// 空表/未迁移/网络失败 → 回退本文件内置静态目录（官网永不因后台故障白屏）。
// 覆盖语义：远端目录整体替换本地（后台 PUT 也是全量保存，两侧语义一致）。
let remoteProducts: SiteProduct[] | null = null;
let remoteLoaded = false;

function apiBaseForSite(): string {
  const isLocal = typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return import.meta.env.PROD && !isLocal ? 'https://api.sigmagent.org' : '';
}

export async function loadSiteProducts(): Promise<void> {
  if (remoteLoaded) return;
  remoteLoaded = true;
  try {
    const resp = await fetch(`${apiBaseForSite()}/api/site/products`, { headers: { Accept: 'application/json' } });
    if (!resp.ok) return;
    const data = await resp.json() as { fallback?: string; products?: unknown[] };
    if (data.fallback === 'db' && Array.isArray(data.products)) {
      // 形状宽松对齐：至少 id/name/blocks 齐全才采纳（后台脏数据不打挂官网）
      const valid = data.products.filter((p): p is SiteProduct => {
        if (!p || typeof p !== 'object') return false;
        const item = p as Partial<SiteProduct>;
        return typeof item.id === 'string' && typeof item.name === 'object' && Array.isArray(item.blocks);
      });
      if (valid.length > 0) remoteProducts = valid;
    }
  } catch { /* 回退静态 */ }
}

/** 当前生效目录（远端优先，静态兜底）。必须在 loadSiteProducts() 之后调用。 */
export function activeProducts(): SiteProduct[] {
  return remoteProducts ?? siteProducts;
}

export function activeProduct(id: string): SiteProduct | undefined {
  return (remoteProducts ?? siteProducts).find(p => p.id === id);
}

// 工具目录：远端语义下 tools 就是 site_products 全目录里 category='tool' 的行
// （Worker validateSiteProduct 校验该枚举，PUT 全量保存整表）；静态兜底走 siteTools。
// 不做「远端缺 tools 行就混回静态」的合并——那会让后台永远删不掉一款工具。
export function activeTools(): SiteProduct[] {
  if (remoteProducts) return remoteProducts.filter(p => p.category === 'tool');
  return siteTools;
}

export function activeTool(id: string): SiteProduct | undefined {
  if (remoteProducts) return remoteProducts.find(p => p.category === 'tool' && p.id === id);
  return siteTools.find(p => p.id === id);
}
