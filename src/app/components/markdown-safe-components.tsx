/**
 * markdown-safe-components.ts — react-markdown 的安全渲染组件（共享版）。
 *
 * 全景审计 F-06：抽自 AgentMessageItem（a 协议白名单 + img 走 SecureImage/代理），
 * 供全仓多处 ReactMarkdown 复用，消除"第二处没过滤"的防御纵深缺口。
 * 注意：react-markdown v10 的 defaultUrlTransform 仍会剥 javascript: 协议，
 * 此组件层是纵深加固 + noopener/noreferrer 强制 + 内部资源走鉴权加载。
 */
import type { ReactNode } from 'react'
import { isExternalMediaUrl } from '../lib/url-safety'

/**
 * 链接白名单：仅放行显式安全协议（http/https/mailto）与单斜杠站内路径。
 * 复用 url-safety 的浏览器语义归一（剥前导空白 + `\`→`/`）拦截
 * `//evil.com`、` //evil.com`、`/\evil.com` 等协议相对外域钓鱼。
 */
export function isSafeMarkdownLinkHref(href: string): boolean {
  const normalized = href.replace(/^[\s\u00a0\u3000]+/, '').replace(/\\/g, '/')
  if (!normalized || normalized !== href) return false
  if (/^(https?:|mailto:)/i.test(normalized)) return true
  return normalized.startsWith('/') && !isExternalMediaUrl(normalized)
}

interface MarkdownSafeComponentsInput {
  /** 内部资源（/api/files|results）的鉴权加载组件；不传则原样 <img>。 */
  secureImage?: (props: { src: string; alt?: string }) => ReactNode
  /** 外域图片的代理加载组件；不传则原样 <img>。 */
  externalImage?: (props: { src: string; alt?: string }) => ReactNode
}

export function markdownSafeComponents({ secureImage, externalImage }: MarkdownSafeComponentsInput = {}) {
  return {
    a: ({ href, children }: { href?: string; children?: ReactNode }) => {
      // 安全过滤：阻止危险协议与 // 协议相对外域链接
      if (!href || !isSafeMarkdownLinkHref(href)) return <span>{children}</span>
      return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    },
    img: ({ src, alt }: { src?: string; alt?: string }) => {
      if (!src || typeof src !== 'string') return <img src={String(src || '')} alt={alt} />
      if ((src.startsWith('/api/files/') || src.startsWith('/api/results/')) && secureImage) {
        return secureImage({ src, alt })
      }
      // 缺省即安全（复审 N-5）：未显式提供外域加载器的渲染点（如用户上传文件内容
      // 预览）不加载外域图——跟踪像素/IP 泄露/任意 GET 打点的面在缺省下不存在。
      // 判定走 url-safety 单一真源（2026-11-24 修绕过：旧 !startsWith('http') 漏
      // 协议相对 //host 与大写 HTTPS:// 两类外域，三处同族曾同时中招）。
      if (!isExternalMediaUrl(src) || externalImage) {
        return externalImage ? externalImage({ src, alt }) : <img src={src} alt={alt} />
      }
      return <span className="text-muted text-xs">[{alt || 'external image'}]</span>
    },
  }
}
