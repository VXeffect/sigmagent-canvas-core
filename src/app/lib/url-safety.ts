/**
 * url-safety.ts — URL 外域判定与协议相对归一的单一真源（2026-11-24）。
 *
 * 背景：外域图判定此前散落三处（markdown-safe img / proxyMediaUrl×2 /
 * useProxiedImageSrc），各自实现 `startsWith('http')` 类判定——2026-11-24
 * 实测两类绕过（协议相对 //host、大写 HTTPS://）在三处同族中招，修复后
 * 若继续各写各的，第四处漂移只是时间问题（本文件即为收口）。
 *
 * 语义：
 * - normalizeProtocolRelative：//host → https://host（其余原样）。单斜杠
 *   /api/... 是站内路径，绝不能动。
 * - isExternalMediaUrl：任意 scheme（data:/blob: 除外）或 // 前缀 = 外域。
 *   用于「外域图缺省不加载」（N-5 隐私默认）与代理分流的同一条判定。
 */

/** 协议相对 URL 归一为 https 绝对地址；其余原样返回。 */
export function normalizeProtocolRelative(url: string): string {
  return url.startsWith('//') ? `https:${url}` : url
}

/**
 * 是否外域媒体 URL（大小写不敏感）：
 * - `//host/path`（协议相对，浏览器按页面协议解析到外域）→ 外域；
 * - 任意 scheme（如 https:/HTTPS:/ftp:）除 data:/blob: → 外域；
 * - 站内路径（/、./、相对路径）与 data:/blob: → 本地。
 *
 * A240 绕过收口：浏览器 URL 属性解析会**剥前导空白**并把**反斜杠视作斜杠**
 * （特殊协议解析语义）——` //evil.com` 与 `\\evil.com` 在守卫里像本地、在
 * 浏览器里是外域。判定前先按浏览器语义归一（剥前导空白 + `\`→`/`），
 * 归一后再做协议相对/scheme 判定。
 */
export function isExternalMediaUrl(url: string): boolean {
  const normalized = url.replace(/^[\s\u00a0\u3000]+/, '').replace(/\\/g, '/')
  if (!normalized) return false
  if (normalized.startsWith('//')) return true
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(normalized)?.[1]?.toLowerCase() ?? ''
  if (scheme === '' || scheme === 'data' || scheme === 'blob') return false
  return true
}
