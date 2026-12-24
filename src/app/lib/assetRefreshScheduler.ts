/**
 * createTrailingRefreshScheduler — 尾随合并刷新调度器（2026-11-23）。
 *
 * 背景（资源管理器"保存风暴"根治）：资产保存经 notifyAssetSaved →
 * AssetFolderSidebar 全量 force 翻页重拉。流水线批量落库时事件连发，
 * 旧实现逐事件重拉（2890 条 ≈ 29 页请求 + 整库 JSON 写 localStorage/次），
 * 且保存事件若在在途拉取期间到达会 join 旧结果 → 最新资产不入列表。
 *
 * 语义：
 *  - debounce 窗口内连发的 schedule 合并为一次 run（请求风暴收敛）；
 *  - run 执行期间到达的 schedule 置尾随标记，run 结束后再走一轮窗口
 *    → 最后一次保存必被一次"事件之后启动"的刷新覆盖（不丢尾）；
 *  - run 串行（running 门闩），不会并发重入；
 *  - run 抛错经 onError 上报且不打断后续尾随循环；
 *  - cancel 清除挂起窗口与尾随标记（组件卸载用）。
 */
interface TrailingRefreshScheduler {
  schedule: () => void
  cancel: () => void
}

export function createTrailingRefreshScheduler(
  run: () => Promise<void> | void,
  debounceMs: number,
  onError?: (error: unknown) => void,
): TrailingRefreshScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let queued = false

  const schedule = () => {
    queued = true
    // run 在途时不另起窗口：等它结束后统一再走一轮（串行保证）。
    if (timer !== null || running) return
    timer = setTimeout(fire, debounceMs)
  }

  const fire = () => {
    timer = null
    queued = false
    running = true
    void (async () => {
      try {
        await run()
      } catch (error) {
        onError?.(error)
      } finally {
        running = false
      }
      if (queued) schedule()
    })()
  }

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    queued = false
  }

  return { schedule, cancel }
}
