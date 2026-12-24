import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 登录/验证码重发倒计时。
 *
 * 单一计时器语义：start() 可重复调用（如用户切回 sendCode 再点发送），
 * 每次都先清掉上一个计时器再重建，避免多个 interval 并存时
 * `setCooldown(c => c - 1)` 每秒被应用多次导致倒计时加速。
 * 组件卸载时清理计时器，避免在已卸载组件上 setState 直到 60s 自然结束。
 *
 * 计数到 1 时归零并清除计时器（原内联逻辑同款语义：显示 0 = 可重发）。
 */
export function useCooldown(seconds: number): { cooldown: number; startCooldown: () => void } {
  const [cooldown, setCooldown] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const startCooldown = useCallback(() => {
    clearTimer() // 关键：重复 start 时不能叠加计时器
    setCooldown(seconds)
    timerRef.current = setInterval(() => {
      setCooldown((c) => {
        if (c <= 1) {
          clearTimer()
          return 0
        }
        return c - 1
      })
    }, 1000)
  }, [seconds, clearTimer])

  // 卸载清理：登录成功跳转后不再持有已卸载组件的 setState
  useEffect(() => clearTimer, [clearTimer])

  return { cooldown, startCooldown }
}
