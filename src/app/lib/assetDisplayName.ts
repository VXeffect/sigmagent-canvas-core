/** 资源展示名精简：去临时哈希前缀/0000 序号/_compressed 后缀，保留扩展名并截断。 */
export function friendlyAssetName(raw: string | null | undefined): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  const extIdx = s.lastIndexOf('.')
  const ext = extIdx > 0 ? s.slice(extIdx) : ''
  let stem = extIdx > 0 ? s.slice(0, extIdx) : s
  stem = stem.replace(/^0000[_-]?/, '')
  // 临时哈希段只在段首（含 "· " 分隔后的段首）剥离。不锚定的全局剥离会误伤
  // 用户真名里的 8 位十六进制段（12-19 实录：全局下划线→空格把交付实名
  // t2i_00001_.png 渲染成 t2i 00001.png，卡上名字对不上文件——展示名改造
  // 超出本文档"去临时件"范围即伪装真实文件名，故不替换下划线、只按锚剥离）。
  stem = stem.replace(/^[0-9a-f]{8}[_-]/gi, '')
  stem = stem.replace(/((?:^|·)\s*)[0-9a-f]{8}[_-]/gi, '$1')
  stem = stem.replace(/(?:[_-]compressed)+/gi, '')
  stem = stem.trim()
  if (!stem) stem = 'resource'
  if (stem.length > 40) stem = `${stem.slice(0, 37)}…`
  return `${stem}${ext}`
}
