import { describe, expect, test } from 'vitest'
import {
  EVENT_SOURCES,
  EVENT_TONES,
  countUnread,
  dailyToneCounts,
  dayKey,
  defaultSeverity,
  eventDisplayTitle,
  eventGroupKey,
  eventTone,
  filterEvents,
  foldSearchText,
  groupEventsByDay,
  groupSimilarEvents,
  lossOutcomes,
  MAP_LOST_FORGET_MS,
  markerX,
  summarizeLoss,
  toChartMarkers,
  type AppEventDto
} from '@infra/shared'

/** Thực thi ở `packages/shared` — renderer dùng, không import được `@infra/core` (CLAUDE.md §5). */

const ev = (id: number, over: Partial<AppEventDto>): AppEventDto => ({
  id,
  ts: 0,
  kind: 'alert',
  source: 'monitor',
  severity: 'warning',
  hostId: 'h1',
  title: `e${id}`,
  detail: null,
  ackedAt: null,
  ...over
})

// Dùng Date theo giờ máy để test không phụ thuộc múi giờ của máy chạy CI
const at = (y: number, m: number, d: number, h: number): number => new Date(y, m - 1, d, h).getTime()

describe('dayKey / groupEventsByDay', () => {
  test('dayKey theo giờ máy, đủ 2 chữ số', () => {
    expect(dayKey(at(2026, 9, 6, 23))).toBe('2026-09-06')
    expect(dayKey(at(2026, 1, 1, 0))).toBe('2026-01-01')
  })

  test('gom theo ngày, giữ thứ tự đầu vào (mới → cũ), ngày rải rác vẫn về một nhóm', () => {
    const events = [
      ev(4, { ts: at(2026, 9, 7, 9) }),
      ev(3, { ts: at(2026, 9, 6, 22) }),
      ev(2, { ts: at(2026, 9, 6, 8) }),
      ev(1, { ts: at(2026, 9, 5, 1) })
    ]
    const groups = groupEventsByDay(events)
    expect(groups.map((g) => g.day)).toEqual(['2026-09-07', '2026-09-06', '2026-09-05'])
    expect(groups[1]!.items.map((e) => e.id)).toEqual([3, 2])
  })

  test('rỗng → rỗng', () => {
    expect(groupEventsByDay([])).toEqual([])
  })
})

describe('countUnread / defaultSeverity', () => {
  test('không tính marker, không tính đã ack', () => {
    expect(
      countUnread([
        ev(1, {}),
        ev(2, { ackedAt: 5 }),
        ev(3, { kind: 'marker', ackedAt: 1 }),
        ev(4, { kind: 'marker', ackedAt: null }),
        ev(5, { kind: 'recover' })
      ])
    ).toBe(2)
  })

  test('alert → warning, còn lại info', () => {
    expect(defaultSeverity('alert')).toBe('warning')
    expect(defaultSeverity('recover')).toBe('info')
    expect(defaultSeverity('marker')).toBe('info')
  })

  test('bộ nguồn đủ 11, có user (marker tay), terminal (F25 báo động theo mẫu), remote (điện thoại) và map (sơ đồ hạ tầng)', () => {
    expect(EVENT_SOURCES).toHaveLength(11)
    expect(EVENT_SOURCES).toContain('map')
    expect(EVENT_SOURCES).toContain('check')
    expect(EVENT_SOURCES).toContain('user')
    expect(EVENT_SOURCES).toContain('terminal')
    expect(EVENT_SOURCES).toContain('remote')
  })
})

describe('toChartMarkers / markerX', () => {
  test('marker → accent, alert critical → danger, alert warning → warning, recover → success, info bỏ', () => {
    const marks = toChartMarkers([
      ev(1, { kind: 'marker', title: 'Deploy', ts: 10 }),
      ev(2, { kind: 'alert', severity: 'critical', title: 'offline', ts: 20 }),
      ev(3, { kind: 'alert', severity: 'warning', title: 'cpu', ts: 30 }),
      ev(4, { kind: 'recover', title: 'ok', ts: 40 }),
      ev(5, { kind: 'info', title: 'bỏ', ts: 50 })
    ])
    expect(marks).toEqual([
      { ts: 10, label: 'Deploy', tone: 'accent' },
      { ts: 20, label: 'offline', tone: 'danger' },
      { ts: 30, label: 'cpu', tone: 'warning' },
      { ts: 40, label: 'ok', tone: 'success' }
    ])
  })

  test('markerX: 0–100 trong khoảng, null ngoài khoảng hoặc khoảng rỗng', () => {
    expect(markerX(100, 100, 200)).toBe(0)
    expect(markerX(150, 100, 200)).toBe(50)
    expect(markerX(200, 100, 200)).toBe(100)
    expect(markerX(99, 100, 200)).toBeNull()
    expect(markerX(201, 100, 200)).toBeNull()
    expect(markerX(100, 100, 100)).toBeNull()
  })
})

describe('eventTone', () => {
  test('marker / recover theo loại, alert & info theo mức độ', () => {
    expect(eventTone({ kind: 'marker', severity: 'critical' })).toBe('marker')
    expect(eventTone({ kind: 'recover', severity: 'warning' })).toBe('recover')
    expect(eventTone({ kind: 'alert', severity: 'critical' })).toBe('critical')
    expect(eventTone({ kind: 'alert', severity: 'warning' })).toBe('warning')
    expect(eventTone({ kind: 'alert', severity: 'info' })).toBe('info')
    expect(eventTone({ kind: 'info', severity: 'info' })).toBe('info')
    expect(EVENT_TONES).toEqual(['critical', 'warning', 'recover', 'marker', 'info'])
  })
})

describe('eventDisplayTitle', () => {
  test('bỏ emoji đầu câu và tiền tố [host], viết hoa chữ đầu', () => {
    expect(eventDisplayTitle('🔴 [app-05] không kết nối được tới 203.0.113.10:80')).toBe('Không kết nối được tới 203.0.113.10:80')
    expect(eventDisplayTitle('⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-01:80')).toBe('26 kết nối CLOSE-WAIT tới web-01:80')
    expect(eventDisplayTitle('✅ [app-08] đã kết nối lại tới db-tunnel:3306')).toBe('Đã kết nối lại tới db-tunnel:3306')
  })

  test('emoji có biến thể (U+FE0F) và emoji nằm sau [host] cũng bỏ', () => {
    expect(eventDisplayTitle('⚠️ [app-01] ⚠ ổ đĩa đầy')).toBe('Ổ đĩa đầy')
  })

  test('từ đầu là tên máy / có số / có gạch thì không viết hoa', () => {
    expect(eventDisplayTitle('[app-01] nginx-1 dừng')).toBe('nginx-1 dừng')
    expect(eventDisplayTitle('app-01 offline')).toBe('app-01 offline')
    expect(eventDisplayTitle('cpu.load cao')).toBe('cpu.load cao')
  })

  test('không có gì để bỏ → giữ nguyên; chỉ toàn emoji + host → trả nguyên văn, không rỗng', () => {
    expect(eventDisplayTitle('Deploy v2.3')).toBe('Deploy v2.3')
    expect(eventDisplayTitle('🔴 [app-01]')).toBe('🔴 [app-01]')
  })

  test('chữ số đầu câu không bị coi là emoji', () => {
    expect(eventDisplayTitle('3 host mất kết nối')).toBe('3 host mất kết nối')
  })
})

describe('eventGroupKey / groupSimilarEvents', () => {
  test('cùng câu, khác host và khác số đếm → cùng khoá', () => {
    const a = ev(1, { title: '⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-01:80', hostId: 'h7' })
    const b = ev(2, { title: '⚠ [app-08] 25 kết nối CLOSE-WAIT tới web-01:80', hostId: 'h8' })
    expect(eventGroupKey(a)).toBe(eventGroupKey(b))
  })

  test('khác cổng, khác IP, khác đích → khác khoá (số dính vào chữ/dấu được giữ)', () => {
    const base = { title: '⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-01:80' }
    expect(eventGroupKey(ev(1, base))).not.toBe(eventGroupKey(ev(2, { title: '⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-01:8080' })))
    expect(eventGroupKey(ev(1, { title: 'không kết nối được tới 203.0.113.10:80' }))).not.toBe(
      eventGroupKey(ev(2, { title: 'không kết nối được tới 203.0.113.11:80' }))
    )
    expect(eventGroupKey(ev(1, base))).not.toBe(eventGroupKey(ev(2, { title: '⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-02:80' })))
  })

  test('khác nguồn / loại / mức độ → khác khoá dù cùng câu', () => {
    const base = ev(1, { title: 'x' })
    expect(eventGroupKey(base)).not.toBe(eventGroupKey({ ...base, source: 'map' }))
    expect(eventGroupKey(base)).not.toBe(eventGroupKey({ ...base, kind: 'recover' }))
    expect(eventGroupKey(base)).not.toBe(eventGroupKey({ ...base, severity: 'critical' }))
  })

  test('gom theo thứ tự mới → cũ: lần mới nhất đại diện, host không trùng, đếm chưa đọc', () => {
    const syn = (id: number, host: string, ackedAt: number | null = null): AppEventDto =>
      ev(id, { title: `🔴 [${host}] không kết nối được tới 203.0.113.10:80`, hostId: host, severity: 'critical', ackedAt })
    const groups = groupSimilarEvents([
      syn(9, 'h6'),
      ev(8, { title: 'khác hẳn', hostId: 'h1' }),
      syn(7, 'h5', 100),
      syn(6, 'h6'),
      syn(5, 'h7')
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]!.latest.id).toBe(9)
    expect(groups[0]!.items.map((e) => e.id)).toEqual([9, 7, 6, 5])
    expect(groups[0]!.hostIds).toEqual(['h6', 'h5', 'h7'])
    expect(groups[0]!.unread).toBe(3)
    expect(groups[1]!.latest.id).toBe(8)
  })

  test('marker không tính chưa đọc; sự kiện không gắn host không thêm host', () => {
    const groups = groupSimilarEvents([
      ev(2, { kind: 'marker', title: 'Deploy', hostId: null, ackedAt: null }),
      ev(1, { kind: 'marker', title: 'Deploy', hostId: null, ackedAt: null })
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.unread).toBe(0)
    expect(groups[0]!.hostIds).toEqual([])
  })
})

describe('foldSearchText / filterEvents', () => {
  test('bỏ dấu tiếng Việt, cả đ/Đ, về chữ thường', () => {
    expect(foldSearchText('Không Kết Nối ĐƯỢC')).toBe('khong ket noi duoc')
  })

  const events = [
    ev(1, { title: '🔴 [app-05] không kết nối được tới 203.0.113.10:80', hostId: 'h5', severity: 'critical' }),
    ev(2, { title: '⚠ [app-07] 26 kết nối CLOSE-WAIT tới web-01:446', hostId: 'h7', source: 'map', ackedAt: 3 }),
    ev(3, { kind: 'recover', title: '✅ đã hồi phục', hostId: 'h7', severity: 'info' }),
    ev(4, { kind: 'marker', title: 'Deploy v2', hostId: null, source: 'user', severity: 'info' })
  ]
  const label = (id: string): string | undefined => ({ h5: 'app-05', h7: 'app-07' })[id]

  test('tìm không dấu, mọi từ đều phải có, tìm cả nhãn host', () => {
    expect(filterEvents(events, { text: 'ket noi' }, label).map((e) => e.id)).toEqual([1, 2])
    expect(filterEvents(events, { text: 'ket noi 446' }, label).map((e) => e.id)).toEqual([2])
    expect(filterEvents(events, { text: '203.0.113.10' }, label).map((e) => e.id)).toEqual([1])
    expect(filterEvents(events, { text: 'APP-07' }, label).map((e) => e.id)).toEqual([2, 3])
    expect(filterEvents(events, { text: '   ' }, label)).toHaveLength(4)
  })

  test('lọc mức độ, nguồn, phạm vi host, chỉ chưa đọc', () => {
    expect(filterEvents(events, { tones: new Set(['critical', 'recover'] as const) }).map((e) => e.id)).toEqual([1, 3])
    expect(filterEvents(events, { sources: new Set(['map', 'user'] as const) }).map((e) => e.id)).toEqual([2, 4])
    // Có phạm vi host thì sự kiện không gắn host (marker cả fleet) bị loại
    expect(filterEvents(events, { hostIds: new Set(['h7']) }).map((e) => e.id)).toEqual([2, 3])
    // Chưa đọc: bỏ đã ack và bỏ marker
    expect(filterEvents(events, { unreadOnly: true }).map((e) => e.id)).toEqual([1, 3])
    expect(filterEvents(events, { tones: null, sources: null, hostIds: null })).toHaveLength(4)
  })
})

describe('dailyToneCounts', () => {
  test('đủ số ngày, cũ → mới, ngày trống vẫn có mặt, đếm theo mức độ', () => {
    const now = at(2026, 12, 24, 10)
    const rows = dailyToneCounts(
      [
        ev(1, { ts: at(2026, 12, 24, 9), severity: 'critical' }),
        ev(2, { ts: at(2026, 12, 24, 1) }),
        ev(3, { ts: at(2026, 12, 22, 23), kind: 'recover', severity: 'info' }),
        ev(4, { ts: at(2026, 12, 1, 12) }) // ngoài khoảng: không có cột nào
      ],
      3,
      now
    )
    expect(rows.map((r) => r.key)).toEqual(['2026-12-22', '2026-12-23', '2026-12-24'])
    expect(rows[0]!.counts.recover).toBe(1)
    expect(rows[1]!.total).toBe(0)
    expect(rows[2]!.counts).toEqual({ critical: 1, warning: 1, recover: 0, marker: 0, info: 0 })
    expect(rows[2]!.total).toBe(2)
    expect(dayKey(rows[2]!.noon)).toBe('2026-12-24')
  })

  test('qua ranh giới tháng / năm', () => {
    const rows = dailyToneCounts([], 3, at(2027, 1, 1, 8))
    expect(rows.map((r) => r.key)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
  })
})

describe('lossOutcomes / summarizeLoss', () => {
  const lost = (id: number, ts: number, over: Partial<AppEventDto> = {}): AppEventDto =>
    ev(id, { ts, source: 'map', title: '🔴 [app-01] mất kết nối tới db-tunnel:3306 (MySQL)', ...over })
  const back = (id: number, ts: number, over: Partial<AppEventDto> = {}): AppEventDto =>
    ev(id, { ts, source: 'map', kind: 'recover', severity: 'info', title: '✅ [app-01] đã kết nối lại tới db-tunnel:3306 (MySQL)', ...over })

  test('ghép với lần nối lại KẾ TIẾP, thứ tự đầu vào không quan trọng', () => {
    const events = [lost(1, 10), back(2, 20), lost(3, 30), back(4, 40), lost(5, 50)]
    const want = [
      [1, { state: 'recovered', at: 20 }],
      [3, { state: 'recovered', at: 40 }],
      [5, { state: 'open' }]
    ]
    for (const list of [events, [...events].reverse()]) expect([...lossOutcomes(list, 60)].sort((a, b) => a[0] - b[0])).toEqual(want)
  })

  test('khác host hoặc khác cổng thì không ghép', () => {
    const other = back(3, 30, { title: '✅ [app-01] đã kết nối lại tới db-tunnel:3307' })
    expect(lossOutcomes([lost(1, 10), back(2, 20, { hostId: 'h2' }), other], 40).get(1)).toEqual({ state: 'open' })
  })

  test('quá hạn theo dõi, hoặc mất thêm lần nữa mà không có nối lại ở giữa → không rõ', () => {
    expect(lossOutcomes([lost(1, 0)], MAP_LOST_FORGET_MS).get(1)).toEqual({ state: 'open' })
    expect(lossOutcomes([lost(1, 0)], MAP_LOST_FORGET_MS + 1).get(1)).toEqual({ state: 'unknown' })
    const twice = lossOutcomes([lost(1, 10), lost(2, 20)], 30)
    expect([twice.get(1), twice.get(2)]).toEqual([{ state: 'unknown' }, { state: 'open' }])
  })

  test('cảnh báo loại khác không có trạng thái', () => {
    const syn = lost(1, 10, { title: '🔴 [app-01] không kết nối được tới db-tunnel:3306 (MySQL)' })
    expect(lossOutcomes([syn, lost(2, 10, { source: 'monitor' })], 20).size).toBe(0)
  })

  test('nhóm: còn chưa khôi phục thì đếm; hết thì lấy lần khôi phục muộn nhất', () => {
    const outcomes = lossOutcomes([lost(1, 10), back(2, 20), lost(3, 30), back(4, 40), lost(5, 15, { hostId: 'h2' })], 50)
    expect(summarizeLoss([{ id: 1 }, { id: 3 }, { id: 5 }], outcomes)).toEqual({ state: 'open', open: 1 })
    expect(summarizeLoss([{ id: 1 }, { id: 3 }], outcomes)).toEqual({ state: 'recovered', at: 40, open: 0 })
    expect(summarizeLoss([{ id: 2 }], outcomes)).toBeNull()
  })
})
