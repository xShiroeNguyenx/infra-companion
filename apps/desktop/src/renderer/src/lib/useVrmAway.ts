import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { vrmAwayDelay, vrmAwayStill } from '@infra/shared'
import { useEventsStore } from '../stores/events'

/** Rê chuột qua cửa sổ (kể cả khi nó không có focus) là user đang nhìn — nhân vật quay đầu theo chuột được. */
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const

/**
 * Nhân vật đứng yên khi user không dùng app (luật và số đo ở `vrmAway.ts`). Trả `true` = nên ngừng vẽ.
 *
 * Đánh thức: cửa sổ được focus, rê chuột qua cửa sổ, có sự kiện mới (nhân vật phản ứng với cảnh báo).
 * `busyRef` = nhân vật đang làm gì đó (ló ra, đi dạo, bong bóng thoại, menu…): đọc lúc hết giờ, đang
 * bận thì lùi lại thay vì đứng yên giữa chừng. Ref chứ không giá trị: các cờ đó tính SAU hook này
 * trong lúc render (lượt ló ra cần biết trạng thái đi dạo, v.v.).
 *
 * Focus lấy từ main (`onWindowFocus`) — `blur` của trang bắn cả khi user bấm vào iframe plugin. Giá trị
 * đầu lấy từ `document.hasFocus()`: preload cũ (chạy `pnpm dev` chưa khởi động lại) không có kênh này
 * thì cứ coi như đang dùng, chỉ mất phần tiết kiệm chứ không đứng yên sai lúc.
 */
export function useVrmAway({
  enabled,
  busyRef
}: {
  readonly enabled: boolean
  readonly busyRef: MutableRefObject<boolean>
}): boolean {
  const [still, setStill] = useState(false)
  const stillRef = useRef(false)

  useEffect(() => {
    if (!enabled) return
    let focused = document.hasFocus()
    let lastActive = performance.now()
    let timer: number | null = null
    let disposed = false

    const setStillBoth = (on: boolean): void => {
      if (stillRef.current === on) return
      stillRef.current = on
      setStill(on)
    }
    const check = (): void => {
      timer = null
      if (disposed) return
      const now = performance.now()
      // Đang bận đúng lúc hết giờ: tính như vừa có hoạt động, đếm lại từ đầu
      if (busyRef.current) lastActive = now
      if (vrmAwayStill({ focused, lastActiveAt: lastActive, now }, busyRef.current)) setStillBoth(true)
      else schedule()
    }
    /** Hẹn đúng một bộ đếm; đã có thì thôi — lúc nổ nó tự tính lại theo mốc mới nhất. */
    const schedule = (): void => {
      if (timer !== null || disposed) return
      const delay = vrmAwayDelay({ focused, lastActiveAt: lastActive, now: performance.now() })
      if (delay === null) return
      timer = window.setTimeout(check, delay)
    }
    /** Có hoạt động: tỉnh ngay, rồi đếm lại. Gọi theo từng `pointermove` nên phải rẻ. */
    const wake = (): void => {
      lastActive = performance.now()
      setStillBoth(false)
      schedule()
    }

    const offFocus = window.infra.vrm.onWindowFocus?.((f) => {
      focused = f
      if (f && timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      wake()
    })
    for (const ev of INPUTS) window.addEventListener(ev, wake, { passive: true })
    // Sự kiện mới (cảnh báo / đã ổn lại): nhân vật phải diễn được phản ứng. `marker` là user tự đánh
    // dấu, nhân vật không phản ứng nên cũng không cần tỉnh
    const offEvents = useEventsStore.subscribe((s, prev) => {
      const ev = s.events[0]
      if (!ev || ev.id === prev.events[0]?.id || ev.kind === 'marker') return
      wake()
    })
    schedule()

    return () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      offFocus?.()
      for (const ev of INPUTS) window.removeEventListener(ev, wake)
      offEvents()
      setStillBoth(false)
    }
  }, [enabled, busyRef])

  return enabled && still
}
