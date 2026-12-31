import { describe, expect, it } from 'vitest'
import { lossOutcomes, type AppEventDto, type MapScanEvent } from '@infra/shared'
import { MAP_NOTIFY_GROUP_OVER, mapEventToAppEvent, mapNotificationText, outageText } from './mapEvents'

const ev = (over: Partial<MapScanEvent>): MapScanEvent => ({
  kind: 'lost',
  hostId: 'h-web',
  dir: 'out',
  peerIp: '10.20.30.40',
  port: 3306,
  process: 'php-fpm',
  count: 12,
  at: 1_000,
  ...over
})

describe('mapEventToAppEvent', () => {
  it('mất kết nối: nhãn host đầu câu, đầu kia theo tên host + service đoán từ cổng', () => {
    const a = mapEventToAppEvent(ev({}), { host: 'web-01', peer: 'app-02' })
    expect(a).toMatchObject({ source: 'map', kind: 'alert', severity: 'warning', hostId: 'h-web', ts: 1_000 })
    expect(a.title).toBe('🔴 [web-01] mất kết nối tới app-02:3306 (MySQL)')
    expect(a.detail).toContain('12 kết nối')
  })

  it('không nhận ra đầu kia thì ghi IP (list_events của MCP tự che địa chỉ)', () => {
    expect(mapEventToAppEvent(ev({}), { host: 'web-01', peer: null }).title).toBe('🔴 [web-01] mất kết nối tới 10.20.30.40:3306 (MySQL)')
  })

  it('cổng lạ thì không bịa tên service', () => {
    expect(mapEventToAppEvent(ev({ port: 7777, process: null }), { host: 'web-01', peer: 'app-02' }).title).toBe('🔴 [web-01] mất kết nối tới app-02:7777')
  })

  it('nối lại là sự kiện recover mức info', () => {
    const a = mapEventToAppEvent(ev({ kind: 'recovered' }), { host: 'web-01', peer: 'app-02' })
    expect(a).toMatchObject({ kind: 'recover', severity: 'info' })
    expect(a.title).toBe('✅ [web-01] đã kết nối lại tới app-02:3306 (MySQL)')
    expect(a.detail).toBeNull()
  })

  it('nối lại ghi rõ mất từ lúc nào, bao lâu; khác ngày thì kèm ngày', () => {
    const at = new Date(2026, 5, 16, 10, 48).getTime()
    const lostAt = new Date(2026, 5, 15, 20, 4).getTime()
    expect(mapEventToAppEvent(ev({ kind: 'recovered', at, lostAt }), { host: 'web-01', peer: 'app-02' }).detail).toBe(
      'Mất từ 20:04 ngày 15-06, kéo dài 14 giờ 44 phút.'
    )
    expect(outageText(new Date(2026, 5, 16, 9, 25).getTime(), at)).toBe('Mất từ 09:25, kéo dài 1 giờ 23 phút.')
  })

  it('câu "mất" và "nối lại" ghép được với nhau ở trung tâm thông báo (đổi câu thì sửa cả lossOutcomes)', () => {
    for (const peer of ['app-02', null]) {
      const names = { host: 'web-01', peer }
      const dto = (id: number, e: MapScanEvent): AppEventDto => {
        const a = mapEventToAppEvent(e, names)
        return { id, ts: e.at, kind: a.kind, source: a.source, severity: a.severity, hostId: a.hostId ?? null, title: a.title, detail: a.detail ?? null, ackedAt: null }
      }
      const events = [dto(1, ev({ at: 10 })), dto(2, ev({ kind: 'recovered', at: 20, count: 3, lostAt: 10 }))]
      expect(lossOutcomes(events, 30).get(1)).toEqual({ state: 'recovered', at: 20 })
    }
  })

  it('khoảng mất: bỏ đơn vị bằng 0, từ một ngày trở lên thì tính ngày + giờ', () => {
    const from = new Date(2026, 5, 16, 1, 0).getTime()
    const after = (min: number): string => outageText(from, from + min * 60_000).split('kéo dài ')[1]!
    expect([after(0.5), after(4), after(120), after(1440), after(53 * 60 + 10)]).toEqual([
      'chưa tới 1 phút.',
      '4 phút.',
      '2 giờ.',
      '1 ngày.',
      '2 ngày 5 giờ.'
    ])
  })

  it('SYN-SENT kéo dài là critical: đầu kia không nhận kết nối', () => {
    const a = mapEventToAppEvent(ev({ kind: 'syn', count: 4 }), { host: 'web-01', peer: 'app-02' })
    expect(a).toMatchObject({ kind: 'alert', severity: 'critical' })
    expect(a.title).toContain('không kết nối được tới app-02:3306')
    expect(a.detail).toContain('SYN-SENT')
  })

  it('CLOSE-WAIT chiều vào: cổng của máy mình, đầu kia là client', () => {
    const a = mapEventToAppEvent(ev({ kind: 'closewait', dir: 'in', hostId: 'h-db', process: 'mysqld', count: 25 }), { host: 'app-03', peer: 'web-01' })
    expect(a.title).toBe('⚠ [app-03] 25 kết nối CLOSE-WAIT trên cổng 3306 từ web-01')
    expect(a.detail).toContain('mysqld chưa đóng socket')
  })

  it('chiều ra: tên tiến trình là bên GỌI, không được lấy làm tên service đầu kia', () => {
    // php-fpm gọi MySQL: câu phải nói MySQL, không phải PHP-FPM
    expect(mapEventToAppEvent(ev({ process: 'php-fpm' }), { host: 'web-01', peer: 'app-02' }).title).toContain('app-02:3306 (MySQL)')
  })

  it('CLOSE-WAIT chiều ra: bên chưa đóng socket là tiến trình của máy này (client)', () => {
    const a = mapEventToAppEvent(ev({ kind: 'closewait', count: 30 }), { host: 'web-01', peer: null })
    expect(a.title).toBe('⚠ [web-01] 30 kết nối CLOSE-WAIT tới 10.20.30.40:3306 (MySQL)')
    expect(a.detail).toContain('php-fpm chưa đóng socket')
    const b = mapEventToAppEvent(ev({ kind: 'closewait', process: null, count: 30 }), { host: 'web-01', peer: null })
    expect(b.detail).toContain('tiến trình bên này chưa đóng socket')
  })
})

describe('mapNotificationText', () => {
  const alert = (n: number) => ({ kind: 'alert' as const, title: `t${n}` })

  it('không có gì xấu thì không bật thông báo (nối lại không đáng làm phiền)', () => {
    expect(mapNotificationText([])).toBeNull()
    expect(mapNotificationText([{ kind: 'recover', title: 'ok' }])).toBeNull()
  })

  it('ít sự kiện thì liệt kê đủ', () => {
    expect(mapNotificationText([alert(1), { kind: 'recover', title: 'ok' }, alert(2)])).toBe('t1\nt2')
  })

  it('nhiều sự kiện cùng lượt thì gộp một câu, không bắn cả chục thông báo', () => {
    const text = mapNotificationText(Array.from({ length: MAP_NOTIFY_GROUP_OVER + 3 }, (_, i) => alert(i)))!
    expect(text.startsWith(`${MAP_NOTIFY_GROUP_OVER + 3} kết nối có vấn đề`)).toBe(true)
    expect(text).toContain('t0\nt1\n…')
    expect(text).not.toContain('t2')
  })
})
