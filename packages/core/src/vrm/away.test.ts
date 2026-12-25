import { describe, expect, it } from 'vitest'
import { VRM_AWAY, vrmAwayDelay, vrmAwayStill } from '@infra/shared'

const T = VRM_AWAY.stillAfterMs

describe('vrmAwayDelay: còn bao lâu nữa thì nhân vật đứng yên', () => {
  it('cửa sổ đang có focus: không đếm, dù để yên bao lâu', () => {
    expect(vrmAwayDelay({ focused: true, lastActiveAt: 0, now: 10 * T })).toBeNull()
  })

  it('mất focus: đếm từ hoạt động gần nhất, tới giờ thì 0 và không âm', () => {
    expect(vrmAwayDelay({ focused: false, lastActiveAt: 1_000, now: 1_000 })).toBe(T)
    expect(vrmAwayDelay({ focused: false, lastActiveAt: 1_000, now: 1_000 + T - 1 })).toBe(1)
    expect(vrmAwayDelay({ focused: false, lastActiveAt: 1_000, now: 1_000 + T })).toBe(0)
    expect(vrmAwayDelay({ focused: false, lastActiveAt: 1_000, now: 1_000 + 5 * T })).toBe(0)
  })

  it('hoạt động mới (rê chuột, sự kiện) dời mốc: đếm lại từ đầu', () => {
    const before = vrmAwayDelay({ focused: false, lastActiveAt: 0, now: T - 100 })
    const after = vrmAwayDelay({ focused: false, lastActiveAt: T - 100, now: T - 100 })
    expect(before).toBe(100)
    expect(after).toBe(T)
  })

  it('đủ dài để liếc sang app khác rồi quay lại mà nhân vật không khựng', () => {
    expect(T).toBeGreaterThanOrEqual(5_000)
  })
})

describe('vrmAwayStill: đứng yên khi hết giờ và không bận', () => {
  const due = { focused: false, lastActiveAt: 0, now: T }

  it('mất focus đủ lâu, không bận → đứng yên', () => {
    expect(vrmAwayStill(due, false)).toBe(true)
  })

  it('đang bận (ló ra, bong bóng cảnh báo, menu) → chưa đứng yên dù đã hết giờ', () => {
    expect(vrmAwayStill(due, true)).toBe(false)
  })

  it('chưa hết giờ hoặc đang có focus → vẫn chạy', () => {
    expect(vrmAwayStill({ ...due, now: T - 1 }, false)).toBe(false)
    expect(vrmAwayStill({ ...due, focused: true }, false)).toBe(false)
  })
})
