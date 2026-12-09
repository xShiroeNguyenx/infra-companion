import { describe, expect, it } from 'vitest'
// Hàm nằm ở `shared` chứ không phải `core` vì **renderer phải dùng được** (§5: renderer không
// import được `@infra/core`). Test thì đặt ở đây, nơi vitest thật sự quét tới.
import {
  armSignFor,
  expressionForEvent,
  DEFAULT_VRM_SETTINGS,
  frameDistance,
  readVrmZoom,
  VRM_SIZE_PRESETS,
  VRM_ZOOM_DEFAULT,
  VRM_ZOOM_DEFAULT_VERSION,
  VRM_ZOOM_MAX,
  VRM_ZOOM_MAX_IN_SETTINGS,
  VRM_ZOOM_MIN,
  vrmSizePresetOf,
  zoomStep
} from '@infra/shared'

describe('readVrmZoom', () => {
  it('mặc định mới là 50% và nằm trong khoảng cho phép', () => {
    expect(VRM_ZOOM_DEFAULT).toBe(0.5)
    expect(DEFAULT_VRM_SETTINGS.zoom).toBe(VRM_ZOOM_DEFAULT)
    expect(VRM_ZOOM_DEFAULT).toBeGreaterThanOrEqual(VRM_ZOOM_MIN)
    expect(VRM_ZOOM_DEFAULT).toBeLessThanOrEqual(VRM_ZOOM_MAX)
  })

  it('file của bản cũ (chưa có dấu) → luôn về 50%, kể cả khi user đã từng chỉnh cỡ', () => {
    expect(readVrmZoom(1, undefined)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom(0.8, undefined)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom(2.5, undefined)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom(1.5, 1)).toBe(VRM_ZOOM_DEFAULT)
  })

  it('file đã có dấu → cỡ user chọn được giữ nguyên, kể cả 100%', () => {
    expect(readVrmZoom(1, VRM_ZOOM_DEFAULT_VERSION)).toBe(1)
    expect(readVrmZoom(0.8, VRM_ZOOM_DEFAULT_VERSION)).toBe(0.8)
  })

  it('thiếu hoặc hỏng → mặc định mới', () => {
    expect(readVrmZoom(undefined, undefined)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom(null, VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom(Number.NaN, VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom('', VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_DEFAULT)
    expect(readVrmZoom({}, VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_DEFAULT)
  })

  it('kẹp vào khoảng cho phép', () => {
    expect(readVrmZoom(0.1, VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_MIN)
    expect(readVrmZoom(99, VRM_ZOOM_DEFAULT_VERSION)).toBe(VRM_ZOOM_MAX)
    expect(readVrmZoom('1.2', VRM_ZOOM_DEFAULT_VERSION)).toBe(1.2)
  })
})

describe('frameDistance', () => {
  const base = { frameH: 1.6, bbW: 0.5, fovDeg: 30, aspect: 260 / 440 }

  it('đủ xa để chiều cao khung lọt trong FOV dọc', () => {
    const d = frameDistance(base)
    // Nửa chiều cao nhìn thấy được ở khoảng cách d phải >= nửa khung cần lọt
    const visibleHalfH = d * Math.tan((base.fovDeg * Math.PI) / 360)
    expect(visibleHalfH).toBeGreaterThanOrEqual(base.frameH / 2 - 1e-9)
  })

  it('đủ xa để bề ngang model lọt trong FOV ngang', () => {
    // Model rất rộng (váy xoè): ràng buộc ngang phải thắng, nếu không là cắt mất hai bên
    const wide = { ...base, bbW: 3 }
    const d = frameDistance(wide)
    const visibleHalfW = d * Math.tan((wide.fovDeg * Math.PI) / 360) * wide.aspect
    expect(visibleHalfW).toBeGreaterThanOrEqual(wide.bbW / 2 - 1e-9)
  })

  it('khung càng hẹp thì camera càng phải lùi xa', () => {
    // Đây là lý do phải tính lại mỗi lần resize: giữ nguyên khoảng cách khi panel hẹp lại
    // là cắt mất hai bên người
    const wide = frameDistance({ ...base, bbW: 3, aspect: 1.5 })
    const narrow = frameDistance({ ...base, bbW: 3, aspect: 0.4 })
    expect(narrow).toBeGreaterThan(wide)
  })

  it('model cao hơn thì camera lùi xa hơn', () => {
    expect(frameDistance({ ...base, frameH: 3 })).toBeGreaterThan(frameDistance(base))
  })
})

describe('armSignFor', () => {
  it('lật dấu cho VRM 0.x vì rotateVRM0 đã xoay hệ trục 180°', () => {
    expect(armSignFor('0')).toBe(-1)
  })

  it('giữ nguyên dấu cho VRM 1.0', () => {
    expect(armSignFor('1')).toBe(1)
  })
})

describe('zoomStep', () => {
  it('lăn lên (deltaY âm) là phóng to', () => {
    expect(zoomStep(1, -100)).toBeGreaterThan(1)
  })

  it('lăn xuống là thu nhỏ', () => {
    expect(zoomStep(1, 100)).toBeLessThan(1)
  })

  it('kẹp trong khoảng cho phép', () => {
    expect(zoomStep(VRM_ZOOM_MAX, -100)).toBe(VRM_ZOOM_MAX)
    expect(zoomStep(VRM_ZOOM_MIN, 100)).toBe(VRM_ZOOM_MIN)
  })

  it('mỗi nấc đổi cùng một TỈ LỆ, không phải cùng một lượng', () => {
    // Lý do dùng nhân thay vì cộng: cộng 0.1 ở mức 0.5 là nhảy 20%, ở mức 3 chỉ 3%
    const lo = zoomStep(0.8, -1) / 0.8
    const hi = zoomStep(2.4, -1) / 2.4
    expect(lo).toBeCloseTo(hi, 10)
  })

  it('phóng to rồi thu nhỏ thì về đúng chỗ cũ', () => {
    expect(zoomStep(zoomStep(1.5, -1), 1)).toBeCloseTo(1.5, 10)
  })
})

describe('expressionForEvent', () => {
  it('hết chuyện thì vui', () => {
    expect(expressionForEvent('recover', 'info')[0]).toBe('relaxed')
  })

  it('cảnh báo nặng khác cảnh báo nhẹ', () => {
    expect(expressionForEvent('alert', 'critical')[0]).toBe('surprised')
    expect(expressionForEvent('alert', 'warning')[0]).toBe('sad')
  })

  it('luôn kết thúc bằng neutral làm lưới an toàn', () => {
    // Model chỉ khai những biểu cảm tác giả muốn; setValue tên không có là no-op IM LẶNG,
    // nên danh sách phải luôn có một tên mà mọi model đều có
    for (const kind of ['alert', 'recover', 'info', 'marker']) {
      for (const sev of ['info', 'warning', 'critical']) {
        expect(expressionForEvent(kind, sev).at(-1)).toBe('neutral')
      }
    }
  })
})

describe('ba cỡ chọn nhanh (Nhỏ / Vừa / Lớn)', () => {
  it('Nhỏ là cỡ mặc định, Vừa 55%, Lớn 60%', () => {
    expect(VRM_SIZE_PRESETS.map((p) => p.zoom)).toEqual([VRM_ZOOM_DEFAULT, 0.55, 0.6])
  })

  it('nhận ra cỡ đang dùng, kể cả khi số có sai số dấu phẩy động', () => {
    expect(vrmSizePresetOf(0.5)).toBe('small')
    expect(vrmSizePresetOf(0.5500000001)).toBe('medium')
    expect(vrmSizePresetOf(0.6)).toBe('large')
  })

  it('cỡ Ctrl + lăn chuột ra ngoài ba nút thì không nút nào sáng', () => {
    expect(vrmSizePresetOf(0.75)).toBeNull()
    expect(vrmSizePresetOf(1)).toBeNull()
  })

  it('cả ba cỡ đều nằm trong khoảng cho phép, kể cả khi bảng cài đặt đang mở', () => {
    for (const p of VRM_SIZE_PRESETS) {
      expect(p.zoom).toBeGreaterThanOrEqual(VRM_ZOOM_MIN)
      expect(p.zoom).toBeLessThanOrEqual(VRM_ZOOM_MAX_IN_SETTINGS)
    }
  })
})
