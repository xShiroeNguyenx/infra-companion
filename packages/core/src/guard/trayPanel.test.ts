import { describe, expect, test } from 'vitest'
import {
  parseTrayPanelCommand,
  TRAY_PANEL,
  trayPanelHtml,
  trayPanelLayout,
  trayPanelState,
  trayRestartAllTargets,
  trayStartAllTargets,
  type TunnelRuleDto,
  type TunnelStateDto
} from '@infra/shared'

/** Hàm thuần của menu khay tự vẽ (`@infra/shared` trayPanel): main chỉ nối chúng vào cửa sổ. */

const rule = (id: string, label: string, bindPort = 3307): TunnelRuleDto => ({
  id,
  hostId: 'h1',
  type: 'L',
  label,
  bindHost: '127.0.0.1',
  bindPort,
  destHost: '10.20.30.40',
  destPort: 3306,
  autoStart: false
})

const RULES = [rule('t1', 'db-tunnel'), rule('t2', 'redis', 6380), rule('t3', '', 3308), rule('t4', 'web-01', 8080)]
const STATES: TunnelStateDto[] = [
  { ruleId: 't1', status: 'active' },
  { ruleId: 't3', status: 'error', detail: 'bind EADDRINUSE :3308' },
  { ruleId: 't4', status: 'starting' }
]

describe('trayPanelState', () => {
  test('chưa ghim: mức đầu = tunnel đang chạy (kể cả đang nối), có gợi ý ghim; flyout có MỌI rule', () => {
    const s = trayPanelState(RULES, STATES)
    expect(s.locked).toBe(false)
    expect(s.primary.map((t) => t.id)).toEqual(['t1', 't4'])
    expect(s.pinHint).toBe(true)
    expect(s.all.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4'])
    expect({ running: s.running, total: s.total }).toEqual({ running: 2, total: 4 })
  })

  test('đã ghim: mức đầu đúng bằng ghim kể cả tunnel đang tắt, không gợi ý, ⭐ đánh dấu trong flyout', () => {
    const s = trayPanelState(RULES, STATES, ['t2'])
    expect(s.primary.map((t) => t.id)).toEqual(['t2'])
    expect(s.primary[0]).toMatchObject({ status: 'stopped', pinned: true })
    expect(s.pinHint).toBe(false)
    expect(s.all.filter((t) => t.pinned).map((t) => t.id)).toEqual(['t2'])
  })

  test('rule không tên hiện :port; lý do lỗi chỉ đi kèm trạng thái lỗi', () => {
    const s = trayPanelState(RULES, STATES)
    const t3 = s.all.find((t) => t.id === 't3')
    expect(t3).toMatchObject({ name: ':3308', port: ':3308', status: 'error', detail: 'bind EADDRINUSE :3308' })
    expect(s.all.find((t) => t.id === 't1')?.detail).toBeNull()
  })

  test('nút hàng loạt chỉ bấm được khi có việc để làm', () => {
    expect(trayPanelState(RULES, STATES)).toMatchObject({ canStartAll: true, canStopAll: true, canRestartAll: true })
    const allUp: TunnelStateDto[] = RULES.map((r) => ({ ruleId: r.id, status: 'active' }))
    expect(trayPanelState(RULES, allUp)).toMatchObject({ canStartAll: false, canStopAll: true, canRestartAll: true })
    expect(trayPanelState(RULES, [])).toMatchObject({ canStartAll: true, canStopAll: false, canRestartAll: false })
  })

  test('vault khoá: không danh sách; Dừng tất cả vẫn bấm được nếu còn tunnel chạy (không cần credential)', () => {
    const s = trayPanelState(null, STATES, ['t1'], true)
    expect(s).toMatchObject({ locked: true, primary: [], all: [], canStartAll: false, canRestartAll: false, canStopAll: true, themeReset: true })
    expect(trayPanelState(null, []).canStopAll).toBe(false)
  })

  test('chưa có tunnel: không gợi ý ghim', () => {
    expect(trayPanelState([], [])).toMatchObject({ total: 0, pinHint: false, canStartAll: false })
  })
})

describe('trayStartAllTargets / trayRestartAllTargets', () => {
  test('khởi động tất cả = mọi rule chưa chạy, kể cả đang lỗi', () => {
    expect(trayStartAllTargets(RULES, STATES)).toEqual(['t2', 't3'])
  })

  test('khởi động lại = đang chạy + đang nối + đang lỗi; rule user đã tắt thì không đụng', () => {
    expect(trayRestartAllTargets(RULES, STATES)).toEqual(['t1', 't3', 't4'])
    expect(trayRestartAllTargets(RULES, [])).toEqual([])
  })
})

describe('trayPanelLayout', () => {
  const { PAD, PANEL_W, FLY_W, GAP, FLY_MIN_H } = TRAY_PANEL
  const WORK = { x: 0, y: 0, width: 1920, height: 1040 } // taskbar 40px ở dưới

  test('khay góc phải dưới (Windows): panel mọc lên-trái từ con trỏ, flyout bên trái', () => {
    const l = trayPanelLayout({ x: 1850, y: 1060 }, WORK, 500)
    expect(l.flySide).toBe('left')
    expect(l.vAlign).toBe('bottom')
    // mép phải panel = con trỏ; flyout + khe nằm bên trái
    expect(l.x + l.width - PAD).toBe(1850)
    expect(l.width).toBe(PANEL_W + GAP + FLY_W + PAD * 2)
    // con trỏ đang ở trên taskbar → đáy panel kẹp về đáy vùng làm việc, không đè taskbar
    expect(l.y + l.height - PAD).toBe(1040)
    expect(l.height).toBe(500 + PAD * 2)
  })

  test('panel thấp hơn chỗ dành cho flyout → cửa sổ vẫn cao đủ cho flyout', () => {
    expect(trayPanelLayout({ x: 1850, y: 1000 }, WORK, 200).height).toBe(FLY_MIN_H + PAD * 2)
  })

  test('menu bar ở trên (macOS): panel mọc xuống từ con trỏ', () => {
    const l = trayPanelLayout({ x: 1500, y: 12 }, WORK, 500)
    expect(l.vAlign).toBe('top')
    expect(l.y + PAD).toBe(12)
  })

  test('sát mép trái: panel mở sang phải con trỏ, flyout cũng sang phải', () => {
    const l = trayPanelLayout({ x: 40, y: 1000 }, WORK, 400)
    expect(l.flySide).toBe('right')
    expect(l.x + PAD).toBe(40)
  })

  test('màn hình thứ hai lệch gốc toạ độ: vẫn kẹp trong vùng làm việc của màn đó', () => {
    const work = { x: -1280, y: 200, width: 1280, height: 984 }
    const l = trayPanelLayout({ x: -10, y: 1190 }, work, 300)
    expect(l.x + l.width - PAD).toBe(-10)
    expect(l.y + l.height - PAD).toBe(200 + 984)
  })

  test('hướng không đổi theo chiều cao panel (dựng trang trước, đo sau)', () => {
    const a = trayPanelLayout({ x: 1850, y: 1000 }, WORK, 0)
    const b = trayPanelLayout({ x: 1850, y: 1000 }, WORK, 640)
    expect([a.flySide, a.vAlign, a.x]).toEqual([b.flySide, b.vAlign, b.x])
  })
})

describe('parseTrayPanelCommand', () => {
  test('lệnh hợp lệ', () => {
    expect(parseTrayPanelCommand('tp|1|open|')).toEqual({ cmd: 'open' })
    expect(parseTrayPanelCommand('tp|42|restart-all|')).toEqual({ cmd: 'restart-all' })
    expect(parseTrayPanelCommand('tp|3|toggle|a1b2-c3_d4')).toEqual({ cmd: 'toggle', id: 'a1b2-c3_d4' })
    expect(parseTrayPanelCommand('tp|4|pin|t1')).toEqual({ cmd: 'pin', id: 't1' })
    expect(parseTrayPanelCommand('tp|5|size|388')).toEqual({ cmd: 'size', height: 388 })
  })

  test('mọi thứ lệch khuôn bị bỏ: title ban đầu, lệnh lạ, id lạ, đối số thừa', () => {
    for (const bad of [
      'tray',
      '',
      'tp|1|rm|',
      'tp|x|open|',
      'tp|1|open|extra',
      'tp|1|toggle|',
      'tp|1|toggle|../../etc',
      'tp|1|toggle|a b',
      'tp|1|size|0',
      'tp|1|size|-5',
      'tp|1|size|12px',
      'tp|1|open||',
      'notice:open'
    ]) {
      expect(parseTrayPanelCommand(bad)).toBeNull()
    }
  })
})

describe('trayPanelHtml', () => {
  const base = { theme: 'neon' as const, lang: 'vi' as const, appName: 'Infra Companion', iconDataUrl: '', flySide: 'left' as const, vAlign: 'bottom' as const }

  test('tên tunnel không bao giờ thành HTML: đi qua JSON đã chặn </script>', () => {
    const evil = rule('t9', '</script><img src=x onerror=alert(1)>')
    const html = trayPanelHtml({ ...base, state: trayPanelState([evil], [], ['t9']) })
    expect(html).not.toContain('</script><img')
    expect(html).toContain('\\u003c/script>\\u003cimg')
  })

  test('icon chỉ nhận data URL ảnh; chữ giao diện theo ngôn ngữ', () => {
    const html = trayPanelHtml({ ...base, iconDataUrl: 'javascript:alert(1)', state: trayPanelState(RULES, STATES) })
    expect(html).not.toContain('javascript:alert')
    expect(html).toContain('Tìm tunnel…')
    const en = trayPanelHtml({ ...base, lang: 'en', state: trayPanelState(RULES, STATES) })
    expect(en).toContain('Restart all')
    expect(en).toContain('"summary":"running"')
  })

  test('hướng flyout / bám đáy đi vào class gốc', () => {
    const html = trayPanelHtml({ ...base, flySide: 'right', vAlign: 'top', state: trayPanelState([], []) })
    expect(html).toContain('class="root fly-right vt"')
  })
})
