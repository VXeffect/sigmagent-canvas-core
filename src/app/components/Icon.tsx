import React from 'react'
// 扁平化 SVG 矢量图标库
// 统一的 stroke 风格，继承 currentColor，便于主题适配

interface IconProps {
  className?: string
  size?: number | string
}

const baseProps = (size: number | string = 20, className = '') => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
})

// 通用包装
function Svg({ children, size, className }: { children: React.ReactNode; size?: number | string; className?: string }) {
  return <svg {...baseProps(size, className)}>{children}</svg>
}

// ========== 导航 / 业务图标 ==========

const IconTools = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2-2 2.5-2.5z" />
  </Svg>
)

const IconGif = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 10v4M10 10v4M10 12h2M14 10v4M14 10h2.5M14 12h2" />
  </Svg>
)

const IconPng = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="10" r="1.5" />
    <path d="M21 16l-5-5L5 19" />
  </Svg>
)

const IconJpg = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M3 16l5-5 4 4 3-3 6 6" />
    <circle cx="8" cy="9" r="1.2" />
  </Svg>
)

const IconLayoutGrid = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </Svg>
)

const IconCrop = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3v12a3 3 0 0 0 3 3h12" />
    <path d="M18 21V9a3 3 0 0 0-3-3H3" />
  </Svg>
)

const IconMaximize = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M21 16v5h-5" />
  </Svg>
)

const IconMinimize = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v5H3M16 3v5h5M8 21v-5H3M21 16h-5v5" />
  </Svg>
)

const IconFolderOpen = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v1H6.5a2 2 0 0 0-1.9 1.4L3 16.5V7z" />
    <path d="M3 16.5l1.6-4.1A2 2 0 0 1 6.5 11H21l-2 7a2 2 0 0 1-1.9 1.5H5a2 2 0 0 1-2-2v-.9z" />
  </Svg>
)

const IconListCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 6h11M9 12h11M9 18h7" />
    <path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17" />
  </Svg>
)

const IconSparkles = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3l1.8 4.5L18 9l-4.2 1.5L12 15l-1.8-4.5L6 9l4.2-1.5z" />
    <path d="M19 14l.7 1.8L21 16.5l-1.3.7L19 19l-.7-1.8L17 16.5l1.3-.7z" />
    <path d="M5 14l.6 1.5L7 16l-1.4.5L5 18l-.6-1.5L3 16l1.4-.5z" />
  </Svg>
)

const IconBox = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 8l-9-5-9 5 9 5 9-5z" />
    <path d="M3 8v8l9 5 9-5V8" />
    <path d="M12 13v8" />
  </Svg>
)

const IconRobot = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="8" width="16" height="11" rx="2" />
    <path d="M12 8V4M12 4h-1M12 4h1" />
    <circle cx="9" cy="13" r="1" />
    <circle cx="15" cy="13" r="1" />
    <path d="M9 16h6" />
    <circle cx="12" cy="3" r="1" />
  </Svg>
)

const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Svg>
)

const IconPlug = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 2v6M15 2v6" />
    <path d="M7 8h10v3a5 5 0 0 1-10 0z" />
    <path d="M12 16v6" />
  </Svg>
)

const IconBuilding = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="1" />
    <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" />
    <path d="M10 21v-3h4v3" />
  </Svg>
)

const IconUser = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
  </Svg>
)

// ========== 状态 / 操作图标 ==========

const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 6L9 17l-5-5" />
  </Svg>
)

const IconCheckCircle = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12l3 3 5-6" />
  </Svg>
)

const IconWarn = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3l10 18H2z" />
    <path d="M12 10v4M12 17.5v.5" />
  </Svg>
)

const IconWarnCircle = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v4M12 16v.5" />
  </Svg>
)

const IconUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
  </Svg>
)

const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4v12M7 11l5 5 5-5" />
    <path d="M4 20h16" />
  </Svg>
)

const IconSave = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
    <path d="M8 3v5h7M8 21v-7h8v7" />
  </Svg>
)

const IconBolt = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
  </Svg>
)

const IconTarget = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </Svg>
)

const IconFile = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v14a0 0 0 0 1 0 0H6a0 0 0 0 1 0 0z" />
    <path d="M14 3v4h4" />
  </Svg>
)

const IconPaperclip = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 11.5l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />
  </Svg>
)

const IconCog = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19 12a7 7 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2.2-1.3l-.3-2.5h-4l-.3 2.5a7 7 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12a7 7 0 0 0 .1 1.3l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2.2 1.3l.3 2.5h4l.3-2.5a7 7 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z" />
  </Svg>
)

const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z" />
    <path d="M9 12l2 2 4-4" />
  </Svg>
)

const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    <circle cx="12" cy="15.5" r="1" />
  </Svg>
)

const IconKey = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="4" />
    <path d="M11 11l9 9M16 16l2-2M18 18l2-2" />
  </Svg>
)

const IconLink = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </Svg>
)

const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4-4" />
  </Svg>
)

const IconChat = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />
    <path d="M8 10h8M8 13h5" />
  </Svg>
)

const IconImage = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="M21 16l-5-5L5 20" />
  </Svg>
)

const IconVideo = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="6" width="13" height="12" rx="2" />
    <path d="M16 10l5-3v10l-5-3z" />
  </Svg>
)

const IconAudio = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </Svg>
)

const IconCube = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 2l9 5v10l-9 5-9-5V7z" />
    <path d="M12 12l9-5M12 12v10M12 12L3 7" />
  </Svg>
)

const IconPalette = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.5 0-.4-.2-.7-.4-1-.2-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="14.5" cy="7" r="1" />
  </Svg>
)

const IconMouse = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="3" width="12" height="18" rx="6" />
    <path d="M12 7v4" />
  </Svg>
)

const IconCode = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 8l-5 4 5 4M15 8l5 4-5 4" />
  </Svg>
)

const IconRefresh = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
    <path d="M21 4v4h-4" />
    <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
    <path d="M3 20v-4h4" />
  </Svg>
)

/* 撤销/重做（2026-12-20 设计迭代）：顶栏原先用 Unicode ↶/↷ 字符冒充图标，
   与同一行其它 stroke SVG 字形光学尺寸/粗细/基线都对不上，且在多数中文字体里缺字。
   补成与全库同风格的描边矢量。调用点的 disabled 透明度同时从 25% 提到 50%——
   25% 下不管什么字形都糊成一团，用户看不出这儿有个不可用的撤销。 */
const IconUndo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
)

const IconRedo = (p: IconProps) => (
  <Svg {...p}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Svg>
)

const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13" />
  </Svg>
)

const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)

const IconMinus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12h14" />
  </Svg>
)

const IconAntenna = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 21l5-12 5 12" />
    <path d="M8 18h8" />
    <circle cx="12" cy="6" r="2" />
    <path d="M9 5L7 3M15 5l2-2" />
  </Svg>
)

const IconLayers = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3l9 5-9 5-9-5 9-5z" />
    <path d="M3 13l9 5 9-5M3 17l9 5 9-5" />
  </Svg>
)

const IconWave = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12c2 0 2-5 4-5s2 10 4 10 2-10 4-10 2 5 4 5" />
  </Svg>
)

const IconMenu = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </Svg>
)

const IconChevronLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 18l-6-6 6-6" />
  </Svg>
)

const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 18l6-6-6-6" />
  </Svg>
)

const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 9l6 6 6-6" />
  </Svg>
)

const IconPlay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3l14 9-14 9V3z" fill="currentColor" />
  </Svg>
)

const IconScissors = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <line x1="20" y1="4" x2="8.12" y2="15.88" />
    <line x1="14.47" y1="14.48" x2="20" y2="20" />
    <line x1="8.12" y1="8.12" x2="12" y2="12" />
  </Svg>
)

const IconWorkflow = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="3" width="6" height="6" rx="1" />
    <rect x="15" y="15" width="6" height="6" rx="1" />
    <path d="M9 6h3a3 3 0 0 1 3 3v6" />
  </Svg>
)

const IconMinimize2 = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
  </Svg>
)

const IconEye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
)

const IconEyeOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <path d="M2 2l20 20" />
  </Svg>
)

const IconPdf = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4" />
    <path d="M9 12h6" />
    <path d="M9 15h4" />
  </Svg>
)

const IconBvh = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="4.5" r="1.8" />
    <path d="M12 6.5v5" />
    <path d="M7 9.5l5 1 5-1" />
    <path d="M12 11.5l-4 6.5" />
    <path d="M12 11.5l4 6.5" />
    <circle cx="7" cy="9.5" r="1" />
    <circle cx="17" cy="9.5" r="1" />
    <circle cx="8" cy="18.5" r="1" />
    <circle cx="16" cy="18.5" r="1" />
  </Svg>
)

const IconText = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4" />
    <path d="M9 11h6" />
    <path d="M9 14.5h6" />
    <path d="M9 18h3.5" />
  </Svg>
)

const IconSubtitle = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M6.5 14.5h4" />
    <path d="M12.5 14.5h5" />
    <path d="M7 11h7" />
    <path d="M16 11h1" />
  </Svg>
)

export type IconName =
  | 'tools' | 'gif' | 'png' | 'jpg' | 'canvas' | 'layoutGrid' | 'crop' | 'maximize' | 'minimize' | 'minimize2' | 'folderOpen' | 'listCheck' | 'sparkles' | 'box' | 'robot'
  | 'folder' | 'plug' | 'building' | 'user'
  | 'check' | 'checkCircle' | 'warn' | 'warnCircle'
  | 'upload' | 'download' | 'save' | 'bolt' | 'target' | 'file' | 'paperclip'
  | 'cog' | 'lock' | 'key' | 'link' | 'search' | 'chat' | 'image' | 'video' | 'audio'
  | 'cube' | 'palette' | 'mouse' | 'code' | 'refresh' | 'trash' | 'plus' | 'minus' | 'play' | 'scissors' | 'workflow'
  | 'antenna' | 'layers' | 'wave' | 'menu' | 'chevronLeft' | 'chevronRight' | 'chevronDown' | 'eye' | 'eye-off'
  | 'shield' | 'pdf' | 'bvh' | 'text' | 'subtitle' | 'undo' | 'redo'

const ICONS: Record<IconName, (p: IconProps) => JSX.Element> = {
  tools: IconTools, gif: IconGif, png: IconPng, jpg: IconJpg,
  canvas: IconLayoutGrid, layoutGrid: IconLayoutGrid, crop: IconCrop, maximize: IconMaximize, minimize: IconMinimize, minimize2: IconMinimize2,
  folderOpen: IconFolderOpen, listCheck: IconListCheck,
  sparkles: IconSparkles, box: IconBox, robot: IconRobot,
  folder: IconFolder, plug: IconPlug, building: IconBuilding, user: IconUser,
  check: IconCheck, checkCircle: IconCheckCircle, warn: IconWarn, warnCircle: IconWarnCircle,
  upload: IconUpload, download: IconDownload, save: IconSave, bolt: IconBolt,
  target: IconTarget, file: IconFile, paperclip: IconPaperclip, cog: IconCog,
  lock: IconLock, key: IconKey, link: IconLink, search: IconSearch,
  chat: IconChat, image: IconImage, video: IconVideo, audio: IconAudio, cube: IconCube,
  palette: IconPalette, mouse: IconMouse, code: IconCode, refresh: IconRefresh,
  trash: IconTrash, plus: IconPlus, minus: IconMinus, antenna: IconAntenna, layers: IconLayers, play: IconPlay, scissors: IconScissors, workflow: IconWorkflow,
  shield: IconShield,
  pdf: IconPdf, bvh: IconBvh, text: IconText, subtitle: IconSubtitle,
  undo: IconUndo, redo: IconRedo,
  wave: IconWave, menu: IconMenu, chevronLeft: IconChevronLeft, chevronRight: IconChevronRight, chevronDown: IconChevronDown,
  eye: IconEye, 'eye-off': IconEyeOff,
}

export function Icon({ name, ...rest }: { name: IconName } & IconProps) {
  const Cmp = ICONS[name]
  return Cmp ? <Cmp {...rest} /> : null
}
