import { describe, expect, it } from 'vitest'
import { VRM_BUBBLE, VRM_BUBBLE_UP_SHORTER, vrmBubblePlace } from '@infra/shared'

const H = 88 // chiều cao bong bóng một dòng chữ (khung mũi dưới)
const MINI = 136 // nhân vật dạng bong bóng
const mini = (left: number, top: number) => ({ left, top, width: MINI, height: MINI })
const view = { viewWidth: 1100, viewHeight: 700 }

describe('vrmBubblePlace: mũi nhọn chỉ đúng vào nhân vật', () => {
  it('giữa cửa sổ, đủ chỗ trên đầu: mũi giữa, đầu mũi ngay trên đỉnh nhân vật', () => {
    const p = vrmBubblePlace({ anchor: mini(480, 400), height: H, ...view })
    expect(p.tail).toBe('center')
    expect(p.tipX).toBeCloseTo(480 + MINI / 2, 5)
    expect(p.tipY).toBeCloseTo(400 - VRM_BUBBLE.gap, 5)
  })

  it('sát mép trái: đổi sang mũi trái và vẫn chỉ trúng tâm (trước đây lệch ~120px)', () => {
    const p = vrmBubblePlace({ anchor: mini(8, 400), height: H, ...view })
    expect(p.tail).toBe('left')
    expect(p.left).toBeGreaterThanOrEqual(VRM_BUBBLE.margin)
    expect(p.tipX).toBeCloseTo(8 + MINI / 2, 5)
  })

  it('sát mép phải: đổi sang mũi phải và vẫn chỉ trúng tâm', () => {
    const p = vrmBubblePlace({ anchor: mini(1100 - 8 - MINI, 400), height: H, ...view })
    expect(p.tail).toBe('right')
    expect(p.left + VRM_BUBBLE.width).toBeLessThanOrEqual(1100 - VRM_BUBBLE.margin)
    expect(p.tipX).toBeCloseTo(1100 - 8 - MINI / 2, 5)
  })

  it('mọi vị trí ngang hợp lệ, cửa sổ rộng hay hẹp: mũi nhọn lệch không quá dung sai và bong bóng không tràn', () => {
    for (const viewWidth of [1100, 600, 420]) {
      for (let left = 0; left <= viewWidth - MINI; left += 3) {
        const p = vrmBubblePlace({ anchor: mini(left, 400), height: H, viewWidth, viewHeight: 700 })
        expect(Math.abs(p.tipX - (left + MINI / 2))).toBeLessThanOrEqual(VRM_BUBBLE.tolerance)
        expect(p.left).toBeGreaterThanOrEqual(VRM_BUBBLE.margin)
        expect(p.left + VRM_BUBBLE.width).toBeLessThanOrEqual(viewWidth - VRM_BUBBLE.margin)
      }
    }
  })

  it('kéo nhân vật lên sát mép trên: bong bóng xuống DƯỚI, mũi trên chỉ lên đáy nhân vật', () => {
    const p = vrmBubblePlace({ anchor: mini(480, 8), height: H, ...view })
    expect(p.tail).toBe('up')
    expect(p.tipX).toBeCloseTo(480 + MINI / 2, 5)
    expect(p.tipY).toBeCloseTo(8 + MINI + VRM_BUBBLE.gap, 5)
    // Không đè lên nhân vật: đỉnh khung chỉ chạm vùng đầu mũi nhọn
    expect(p.top).toBeGreaterThan(8 + MINI - 6)
  })

  it('khung mũi trên thấp hơn đúng phần ảnh bị bớt: ~12px', () => {
    expect(VRM_BUBBLE_UP_SHORTER).toBeCloseTo(12, 0)
  })

  it('vừa đủ chỗ dưới với khung mũi trên (thấp hơn) thì vẫn đặt dưới', () => {
    const anchor = mini(480, 8)
    const belowTop = 8 + MINI + VRM_BUBBLE.gap - (VRM_BUBBLE.tip.up.edge * VRM_BUBBLE.width) / VRM_BUBBLE.srcWidth
    // Cửa sổ cao vừa đủ cho khung mũi trên, thiếu ~12px nếu tính theo khung mũi dưới
    const viewHeight = Math.ceil(belowTop + H - VRM_BUBBLE_UP_SHORTER + VRM_BUBBLE.margin)
    expect(vrmBubblePlace({ anchor, height: H, viewWidth: 1100, viewHeight }).tail).toBe('up')
  })

  it('không đủ chỗ cả trên lẫn dưới (nhân vật toàn thân choán cửa sổ): đặt trên và kẹp vào cửa sổ như cũ', () => {
    const p = vrmBubblePlace({ anchor: { left: 600, top: 40, width: 260, height: 640 }, height: H, ...view })
    expect(p.tail).not.toBe('up')
    expect(p.top).toBe(VRM_BUBBLE.margin)
    expect(Math.abs(p.tipX - 730)).toBeLessThanOrEqual(VRM_BUBBLE.tolerance)
  })

  it('cửa sổ nhân vật ngoài desktop (300px): mũi giữa gần như đúng tâm, bong bóng nằm gọn', () => {
    const p = vrmBubblePlace({ anchor: { left: 0, top: 64, width: 300, height: 356 }, height: H, viewWidth: 300, viewHeight: 420 })
    expect(p.tail).toBe('center')
    expect(p.left).toBe(VRM_BUBBLE.margin)
    expect(Math.abs(p.tipX - 150)).toBeLessThanOrEqual(VRM_BUBBLE.tolerance)
  })

  it('mũi trên chỉ có ở giữa: sát mép thì kẹp vào cửa sổ, chấp nhận mũi lệch', () => {
    const p = vrmBubblePlace({ anchor: mini(8, 8), height: H, ...view })
    expect(p.tail).toBe('up')
    expect(p.left).toBe(VRM_BUBBLE.margin)
  })

  it('bong bóng cao hơn (có nút): đầu mũi vẫn ngay trên đỉnh nhân vật', () => {
    const p = vrmBubblePlace({ anchor: mini(480, 400), height: 140, ...view })
    expect(p.tipY).toBeCloseTo(400 - VRM_BUBBLE.gap, 5)
    expect(p.top).toBeCloseTo(p.tipY - 140 + (VRM_BUBBLE.tip.center.edge * VRM_BUBBLE.width) / VRM_BUBBLE.srcWidth, 5)
  })
})
