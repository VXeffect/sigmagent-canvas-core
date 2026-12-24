import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'

/**
 * 搜索会话期保持列表滚动位（2026-11-14 用户实证「左侧列表搜索时，打开的资源窗口网格跑到顶部」）。
 *
 * 打字过滤使网格内容收缩，浏览器把 scrollTop 钳制归零且不可逆——清空搜索后也回不到原位。
 * 做法：首次「空 → 非空」时记下会话（原位 + 当时的渲染批量数）；此后每次查询变化在布局阶段
 * 恢复（钳到新内容上限，先于绘制无闪烁）。清空搜索即会话收尾：先把内容范围按起始批量数
 * 还原，再恢复原位，然后丢弃会话——之后用户继续浏览（触底加载改变批量数）不得再被拉回。
 * 换视图同样丢弃会话，避免把上一视图的位置恢复到新视图。
 *
 * 2026-12-07 补洞（原实现只在巧合路径上生效，常见路径仍是「清空搜索落回顶部」）：
 *  - 清空时批量数已被重置回首批，原位若在第 2 页之后就会被「只剩一批」的上限截掉——
 *    所以会话记下起始批量数并在收尾时还原，renderCount 进依赖让还原后的那一帧重放写入；
 *  - 批量数的「查询变化即缩回首批」也收在这里：会话收尾那一帧必须跳过，否则还原会被覆盖。
 */
interface SearchScrollSession {
  top: number
  renderCount: number
}

interface SearchScrollRestoreOptions {
  search: string
  setSearch: Dispatch<SetStateAction<string>>
  renderCount: number
  setRenderCount: Dispatch<SetStateAction<number>>
  /** 列表滚动容器（缩略图网格所在的那个 overflow 容器） */
  scrollerRef: RefObject<HTMLElement | null>
  /** 当前视图标识（只认相等）：换视图 = 丢弃会话 */
  viewKey: unknown
  /** 分批渲染的批量步长（查询变化时缩回一批） */
  batchSize: number
}

export function useSearchScrollRestore({ search, setSearch, renderCount, setRenderCount, scrollerRef, viewKey, batchSize }: SearchScrollRestoreOptions) {
  const sessionRef = useRef<SearchScrollSession | null>(null)
  const lastRestoreSearchRef = useRef<string | null>(null)

  useEffect(() => { sessionRef.current = null }, [viewKey])

  useLayoutEffect(() => {
    const el = scrollerRef.current
    const saved = sessionRef.current
    if (!el || !saved) return
    const searchChanged = lastRestoreSearchRef.current !== search
    lastRestoreSearchRef.current = search
    // 非空查询期间批量数变化（过滤结果里触底自动加载）不重放恢复——用户正在结果里自己滚动
    if (!searchChanged && search !== '') return
    if (search === '') {
      // 会话收尾：内容范围不够就先还原（同步重渲染，先于绘制），由 renderCount 依赖重放下面的写入
      if (renderCount < saved.renderCount) {
        setRenderCount(count => Math.max(count, saved.renderCount))
        return
      }
      sessionRef.current = null
    }
    el.scrollTop = Math.min(saved.top, Math.max(0, el.scrollHeight - el.clientHeight))
  }, [search, renderCount, scrollerRef, setRenderCount])

  // 查询/视图变化时批量数缩回一批（分页可能已把它推大）；清空搜索 = 会话收尾，范围由上面的恢复逻辑还原
  useEffect(() => {
    if (!(search === '' && sessionRef.current)) setRenderCount(batchSize)
  }, [viewKey, search, batchSize, setRenderCount])

  /** 包住搜索框的 onChange：首次「空 → 非空」时记下会话 */
  const onSearchValue = useCallback((value: string) => {
    if (search === '' && value !== '') sessionRef.current = { top: scrollerRef.current?.scrollTop ?? 0, renderCount }
    setSearch(value)
  }, [search, renderCount, scrollerRef, setSearch])

  return onSearchValue
}
