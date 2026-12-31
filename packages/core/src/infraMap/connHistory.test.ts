import { describe, expect, it } from 'vitest'
import type { ConnScanDto, ScanConn, ScanListen } from '@infra/shared'
import {
  FLAP_WINDOW_MS,
  LOST_FORGET_MS,
  PROBLEM_QUIET_MS,
  STABLE_WINDOW,
  cleanConnHistory,
  isStable,
  lostFromHistory,
  updateConnHistory,
  watchesLoss,
  type ConnHistory
} from './connHistory'

const MIN = 120_000

const conn = (peerIp: string, peerPort: number, count = 4, state: ScanConn['state'] = 'estab', process: string | null = 'java'): ScanConn => ({
  dir: 'out',
  localPort: 0,
  peerIp,
  peerPort,
  state,
  count,
  process
})

const scan = (conns: ScanConn[], truncated = false): ConnScanDto => ({ ips: ['10.20.30.41'], listens: [], conns, webTotal: null, truncated })

/** Chạy lần lượt các lần quét, 2 phút một lần; trả lịch sử cuối + mọi sự kiện. */
function run(scans: ConnScanDto[], start: ConnHistory = {}, t0 = 0): { history: ConnHistory; events: ReturnType<typeof updateConnHistory>['events']; t: number } {
  let history = start
  const events: ReturnType<typeof updateConnHistory>['events'] = []
  let t = t0
  for (const s of scans) {
    t += MIN
    const r = updateConnHistory(history, s, 'app-01', t)
    history = r.history
    events.push(...r.events)
  }
  return { history, events, t }
}

const DB = conn('10.20.30.43', 3306)

describe('updateConnHistory — kết nối bị mất', () => {
  it('ổn định 3 lần rồi vắng 2 lần liên tiếp → mất (báo một lần); thấy lại → nối lại', () => {
    const r = run([scan([DB]), scan([DB]), scan([DB]), scan([]), scan([])])
    expect(r.events.map((e) => e.kind)).toEqual(['lost'])
    expect(r.events[0]).toMatchObject({ hostId: 'app-01', dir: 'out', peerIp: '10.20.30.43', port: 3306, count: 4, process: 'java' })
    expect(lostFromHistory(r.history)).toEqual([{ peerIp: '10.20.30.43', peerPort: 3306, process: 'java', lostAt: 5 * MIN, lastCount: 4 }])

    const more = run([scan([]), scan([DB])], r.history, r.t)
    expect(more.events.map((e) => [e.kind, e.lostAt])).toEqual([['recovered', 5 * MIN]])
    expect(lostFromHistory(more.history)).toEqual([])
  })

  it('vắng một lần không phải mất; kết nối lúc có lúc không (HTTP ngắn) không bao giờ mất', () => {
    expect(run([scan([DB]), scan([DB]), scan([DB]), scan([]), scan([DB])]).events).toEqual([])
    const api = conn('10.20.30.44', 8080, 1)
    const flappy = [scan([api]), scan([]), scan([]), scan([api]), scan([]), scan([]), scan([api]), scan([]), scan([])]
    expect(run(flappy).events).toEqual([])
  })

  it('lần quét bị cắt (trần dòng) không tính là vắng', () => {
    expect(run([scan([DB]), scan([DB]), scan([DB]), scan([], true), scan([], true), scan([], true)]).events).toEqual([])
  })

  it('chỉ còn SYN-SENT cũng là mất ESTAB; SYN-SENT kéo dài 2 lần báo một lần', () => {
    const syn = conn('10.20.30.43', 3306, 3, 'syn-sent')
    const r = run([scan([DB]), scan([DB]), scan([DB]), scan([syn]), scan([syn]), scan([syn])])
    expect(r.events.map((e) => e.kind).sort()).toEqual(['lost', 'syn'])
  })

  it('CLOSE-WAIT dồn ≥ 20 trong 2 lần quét → báo một lần; cả kết nối VÀO từ máy nội bộ', () => {
    const cwIn: ScanConn = { dir: 'in', localPort: 8080, peerIp: '10.20.30.41', peerPort: 0, state: 'close-wait', count: 25, process: null }
    const r = run([scan([cwIn]), scan([cwIn]), scan([cwIn])])
    expect(r.events.map((e) => [e.kind, e.dir, e.port])).toEqual([['closewait', 'in', 8080]])
    // Client internet vào: không theo dõi
    const pub: ScanConn = { ...cwIn, peerIp: '203.0.113.10' }
    expect(run([scan([pub]), scan([pub])]).events).toEqual([])
  })

  it('bỏ cổng 22; kết nối vào bình thường không được nhớ', () => {
    const ssh = conn('10.20.30.43', 22)
    const inbound: ScanConn = { dir: 'in', localPort: 3306, peerIp: '10.20.30.41', peerPort: 0, state: 'estab', count: 2, process: null }
    expect(Object.keys(run([scan([ssh, inbound])]).history)).toEqual([])
  })

  it('mất quá 24 giờ thì quên', () => {
    const r = run([scan([DB]), scan([DB]), scan([DB]), scan([]), scan([])])
    const later = updateConnHistory(r.history, scan([]), 'app-01', r.t + LOST_FORGET_MS + 1)
    expect(lostFromHistory(later.history)).toEqual([])
  })

  it('không sửa lịch sử truyền vào', () => {
    const r = run([scan([DB])])
    const frozen = JSON.stringify(r.history)
    updateConnHistory(r.history, scan([]), 'app-01', 10 * MIN)
    expect(JSON.stringify(r.history)).toBe(frozen)
  })
})

describe('updateConnHistory — client đóng kết nối sau mỗi request (chỉ còn TIME-WAIT)', () => {
  const tw = (conns: ScanConn[], timeWait: Array<{ peerIp: string; peerPort: number; count: number }>): ConnScanDto => ({
    ...scan(conns),
    outTimeWait: timeWait
  })
  const WEB_TW = { peerIp: '10.20.30.44', peerPort: 80, count: 180 }
  const WEB = conn('10.20.30.44', 80, 6, 'estab', 'httpd')

  it('đã ổn định rồi chỉ còn TIME-WAIT tới đúng đầu kia → vẫn là đang dùng, không báo mất', () => {
    const r = run([scan([WEB]), scan([WEB]), scan([WEB]), ...Array.from({ length: 10 }, () => tw([], [WEB_TW]))])
    expect(r.events).toEqual([])
    expect(lostFromHistory(r.history)).toEqual([])
    // Số kết nối "lần cuối thấy" vẫn là số ESTAB, không bị TIME-WAIT ghi đè
    expect(r.history['out|10.20.30.44|80']).toMatchObject({ seen: 13, miss: 0, lastCount: 6 })
  })

  it('TIME-WAIT tới đầu kia KHÁC không cứu được kết nối đã mất', () => {
    const other = { peerIp: '10.20.30.45', peerPort: 80, count: 50 }
    const r = run([scan([WEB]), scan([WEB]), scan([WEB]), tw([], [other]), tw([], [other])])
    expect(r.events.map((e) => e.kind)).toEqual(['lost'])
  })

  it('đang mất mà TIME-WAIT quay lại → nối lại', () => {
    const r = run([scan([WEB]), scan([WEB]), scan([WEB]), scan([]), scan([]), tw([], [WEB_TW])])
    expect(r.events.map((e) => [e.kind, e.count])).toEqual([
      ['lost', 6],
      ['recovered', 180]
    ])
  })

  it('chỉ có TIME-WAIT thì không tạo mục mới (tránh mục rác theo cổng ephemeral của client)', () => {
    const r = run([tw([], [WEB_TW, { peerIp: '203.0.113.10', peerPort: 51234, count: 1 }])])
    expect(r.history).toEqual({})
  })

  it('cổng bị bỏ qua (22) cũng bỏ qua ở TIME-WAIT', () => {
    const ssh = conn('10.20.30.43', 22)
    expect(run([tw([ssh], [{ peerIp: '10.20.30.43', peerPort: 22, count: 3 }])]).history).toEqual({})
  })
})

describe('updateConnHistory — tỉ lệ ổn định tính trên cửa sổ gần đây', () => {
  it('một quãng dài chập chờn trong quá khứ không làm kết nối mãi "không ổn định"', () => {
    // 60 lần quét chỉ thấy 1/3 (tỉ lệ cả đời sẽ kéo xuống), rồi 30 lần thấy liên tục
    const flaky = Array.from({ length: 60 }, (_, i) => scan(i % 3 === 0 ? [DB] : []))
    const steady = Array.from({ length: 30 }, () => scan([DB]))
    const r = run([...flaky, ...steady, scan([]), scan([])])
    // Tỉ lệ cả đời = 50/90 < 60% → cách tính cũ không bao giờ báo; cửa sổ 30 lần gần nhất = 100%
    expect(r.events.map((e) => e.kind)).toEqual(['lost'])
  })

  it('isStable: đủ số lần thấy và ≥ 60% của cửa sổ, không tính chuỗi vắng hiện tại', () => {
    expect(isStable({ seen: 3, recent: 0b11100, recentN: 5, miss: 2 })).toBe(true)
    expect(isStable({ seen: 2, recent: 0b1100, recentN: 4, miss: 2 })).toBe(false)
    expect(isStable({ seen: 40, recent: 0b1001001001, recentN: 10, miss: 0 })).toBe(false)
    expect(isStable({ seen: 40, recent: 0, recentN: 0, miss: 0 })).toBe(false)
  })

  it('cửa sổ chỉ giữ STABLE_WINDOW lần gần nhất', () => {
    const r = run(Array.from({ length: STABLE_WINDOW + 10 }, () => scan([DB])))
    expect(r.history['out|10.20.30.43|3306']).toMatchObject({ recent: 2 ** STABLE_WINDOW - 1, recentN: STABLE_WINDOW })
  })
})

describe('updateConnHistory — chống nảy mất / nối lại', () => {
  const S = scan([DB])
  const M = scan([])

  it('báo tối đa 2 lần mất trong 1 giờ; lần sau chỉ đổi trạng thái, nối lại cũng im', () => {
    const r = run([S, S, S, M, M, S, S, M, M, S, S, M, M])
    expect(r.events.map((e) => e.kind)).toEqual(['lost', 'recovered', 'lost', 'recovered'])
    // Lần mất thứ ba không báo nhưng sơ đồ vẫn thấy là mất
    expect(lostFromHistory(r.history)).toHaveLength(1)
    const back = run([S], r.history, r.t)
    expect(back.events).toEqual([])
    expect(lostFromHistory(back.history)).toEqual([])
  })

  it('yên được 1 giờ thì báo lại bình thường', () => {
    const r = run([S, S, S, M, M, S, S, M, M, S, S])
    const later = run([S, S, M, M], r.history, r.t + FLAP_WINDOW_MS)
    expect(later.events.map((e) => e.kind)).toEqual(['lost'])
  })
})

describe('updateConnHistory — một đợt SYN-SENT / CLOSE-WAIT chỉ báo một lần', () => {
  const syn = conn('10.20.30.45', 8080, 1, 'syn-sent', 'httpd')
  const cw = conn('10.20.30.46', 8080, 30, 'close-wait', 'httpd')
  const QUIET_SCANS = PROBLEM_QUIET_MS / MIN

  it('SYN-SENT lúc quét trúng lúc không (httpd thử lại backend theo nhịp) → một cảnh báo cho cả ngày', () => {
    const cycle = [scan([syn]), scan([syn]), scan([]), scan([syn]), scan([syn]), scan([]), scan([])]
    const r = run(Array.from({ length: 100 }, () => cycle).flat())
    expect(r.events.map((e) => e.kind)).toEqual(['syn'])
  })

  it('CLOSE-WAIT lên xuống quanh ngưỡng cũng chỉ báo một lần', () => {
    const low = conn('10.20.30.46', 8080, 5, 'close-wait', 'httpd')
    const r = run(Array.from({ length: 20 }, () => [scan([cw]), scan([cw]), scan([low])]).flat())
    expect(r.events.map((e) => e.kind)).toEqual(['closewait'])
  })

  it('yên đủ 1 giờ thì đợt sau báo lại; chưa đủ thì không', () => {
    const quiet = (n: number): ConnScanDto[] => Array.from({ length: n }, () => scan([]))
    const first = run([scan([syn]), scan([syn])])
    // Lần quét yên đầu tiên là mốc 0, nên cần thêm một lần nữa để đủ 1 giờ
    const tooSoon = run([...quiet(QUIET_SCANS), scan([syn]), scan([syn])], first.history, first.t)
    expect(tooSoon.events).toEqual([])
    const later = run([...quiet(QUIET_SCANS + 1), scan([syn]), scan([syn])], first.history, first.t)
    expect(later.events.map((e) => e.kind)).toEqual(['syn'])
  })

  it('app tắt nhiều giờ không phải là yên: mở lại vẫn thấy lỗi cũ thì không báo lại', () => {
    const first = run([scan([syn]), scan([syn])])
    const saved = cleanConnHistory(JSON.parse(JSON.stringify(first.history)))
    expect(run([scan([syn]), scan([syn])], saved, first.t + 10 * PROBLEM_QUIET_MS).events).toEqual([])
  })

  it('lần quét bị cắt không cho biết gì: không đếm là yên, không ngắt chuỗi đang thấy', () => {
    expect(run([scan([syn]), scan([], true), scan([syn])]).events.map((e) => e.kind)).toEqual(['syn'])
    const first = run([scan([syn]), scan([syn])])
    const cut = Array.from({ length: QUIET_SCANS * 2 }, () => scan([], true))
    expect(run([...cut, scan([syn]), scan([syn])], first.history, first.t).events).toEqual([])
  })

  it('hai đầu kia khác nhau là hai sự cố, mỗi cái báo riêng', () => {
    const other = conn('10.20.30.47', 8080, 1, 'syn-sent', 'httpd')
    const r = run([scan([syn]), scan([syn, other]), scan([syn, other])])
    expect(r.events.map((e) => e.peerIp)).toEqual(['10.20.30.45', '10.20.30.47'])
  })

  it('bản lưu cũ (chưa có mốc yên) vẫn giữ cờ đã báo', () => {
    const { synQuietSince: _s, cwQuietSince: _c, ...old } = run([scan([syn]), scan([syn])]).history['out|10.20.30.45|8080']!
    const back = cleanConnHistory({ 'out|10.20.30.45|8080': old })
    expect(back['out|10.20.30.45|8080']).toMatchObject({ synAlerted: true, synQuietSince: null, cwQuietSince: null })
    expect(run([scan([]), scan([syn]), scan([syn])], back, 2 * MIN).events).toEqual([])
  })
})

describe('cleanConnHistory', () => {
  it('giữ mục đúng hình, bỏ mục sai', () => {
    const r = run([scan([DB]), scan([DB]), scan([DB]), scan([]), scan([])])
    const back = cleanConnHistory(JSON.parse(JSON.stringify({ ...r.history, bad: { dir: 'x' }, worse: 3 })))
    expect(back).toEqual(r.history)
  })

  it('bản lưu cũ chưa có cửa sổ / chống nảy → cửa sổ bắt đầu từ trống', () => {
    const old = { dir: 'out', peerIp: '10.20.30.43', port: 3306, process: 'java', firstSeen: 0, lastSeen: 10, seen: 50, scans: 90, miss: 0, lostAt: null, lastCount: 4 }
    expect(cleanConnHistory({ 'out|10.20.30.43|3306': old })['out|10.20.30.43|3306']).toMatchObject({
      recent: 0,
      recentN: 0,
      lostLog: [],
      quiet: false
    })
    const bad = { ...old, recent: -1, recentN: 99, lostLog: ['x', 5] }
    expect(cleanConnHistory({ k: bad }).k).toMatchObject({ recent: 0, recentN: 0, lostLog: [5] })
  })
})

describe('updateConnHistory — chỉ báo "mất" khi đầu kia có địa chỉ cố định', () => {
  /** IP internet bất kỳ (dịch vụ ngoài, IP xoay vòng theo DNS). */
  const EXT = conn('203.0.113.10', 443, 2)
  /** Host người dùng đã thêm, có IP public. */
  const OWN = conn('203.0.113.11', 3306, 2)
  const KNOWN: ReadonlySet<string> = new Set(['203.0.113.11'])

  function runWith(scans: ConnScanDto[], knownIps: ReadonlySet<string> | undefined, start: ConnHistory = {}, t0 = 0) {
    let history = start
    const events: ReturnType<typeof updateConnHistory>['events'] = []
    let t = t0
    for (const s of scans) {
      t += MIN
      const r = updateConnHistory(history, s, 'app-01', t, { knownIps })
      history = r.history
      events.push(...r.events)
    }
    return { history, events, t }
  }
  const lostThenGone = (c: ScanConn): ConnScanDto[] => [scan([c]), scan([c]), scan([c]), scan([]), scan([])]

  it('watchesLoss: nội bộ, loopback, IP host đã thêm thì có; IP internet thì không; chưa biết tập IP thì theo dõi hết', () => {
    expect(watchesLoss('10.20.30.43', KNOWN)).toBe(true)
    expect(watchesLoss('127.0.0.1', KNOWN)).toBe(true)
    expect(watchesLoss('::1', KNOWN)).toBe(true)
    expect(watchesLoss('203.0.113.11', KNOWN)).toBe(true)
    expect(watchesLoss('203.0.113.10', KNOWN)).toBe(false)
    expect(watchesLoss('203.0.113.10', undefined)).toBe(true)
  })

  it('IP internet đổi theo DNS: IP cũ vắng không bị báo mất, nhưng vẫn được nhớ để vẽ sơ đồ', () => {
    const r = runWith(lostThenGone(EXT), KNOWN)
    expect(r.events).toEqual([])
    expect(lostFromHistory(r.history)).toEqual([])
    expect(r.history['out|203.0.113.10|443']).toMatchObject({ seen: 3, miss: 2, lostAt: null })
  })

  it('host đã thêm có IP public, và DB nội bộ: vẫn báo mất như cũ', () => {
    expect(runWith(lostThenGone(OWN), KNOWN).events.map((e) => [e.kind, e.peerIp])).toEqual([['lost', '203.0.113.11']])
    expect(runWith(lostThenGone(DB), KNOWN).events.map((e) => [e.kind, e.peerIp])).toEqual([['lost', '10.20.30.43']])
  })

  it('vault khoá (không có tập IP): giữ cách cũ, IP internet vẫn có thể báo mất', () => {
    expect(runWith(lostThenGone(EXT), undefined).events.map((e) => e.kind)).toEqual(['lost'])
  })

  it('báo mất giả cũ tới IP internet được gỡ im lặng ở lần quét kế, không bắn "nối lại"', () => {
    const old = runWith(lostThenGone(EXT), undefined)
    expect(lostFromHistory(old.history)).toHaveLength(1)
    const fixed = runWith([scan([EXT])], KNOWN, old.history, old.t)
    expect(fixed.events).toEqual([])
    expect(lostFromHistory(fixed.history)).toEqual([])
    const stillGone = runWith([scan([])], KNOWN, old.history, old.t)
    expect(stillGone.events).toEqual([])
    expect(lostFromHistory(stillGone.history)).toEqual([])
  })

  it('SYN-SENT kéo dài tới IP internet vẫn báo (đầu kia không trả lời là lỗi thật)', () => {
    const syn = conn('203.0.113.10', 443, 3, 'syn-sent')
    expect(runWith([scan([syn]), scan([syn])], KNOWN).events.map((e) => e.kind)).toEqual(['syn'])
  })
})

describe('updateConnHistory — máy tự gọi service của chính nó', () => {
  /** Reverse proxy gọi lại vhost trên chính máy này: IP trong `ips` của scan. */
  const SELF = conn('10.20.30.41', 443, 3, 'estab', 'httpd')
  const LOOP = conn('::1', 8080, 1, 'estab', 'httpd')
  const listen = (port: number, loopbackOnly = false): ScanListen => ({ port, loopbackOnly, process: null })
  const own = (conns: ScanConn[], listens: ScanListen[], truncated = false): ConnScanDto => ({ ...scan(conns, truncated), listens })
  const kinds = (r: ReturnType<typeof run>): string[] => r.events.map((e) => e.kind)

  it('kết nối ngắn nên nhiều lần quét liền không thấy, nhưng cổng vẫn đang nghe → không phải mất', () => {
    const web = [listen(443), listen(8080)]
    const r = run([
      ...Array.from({ length: 6 }, () => own([SELF, LOOP], web)),
      ...Array.from({ length: 5 }, () => own([], web)),
      own([SELF, LOOP], web)
    ])
    expect(r.events).toEqual([])
    expect(lostFromHistory(r.history)).toEqual([])
  })

  it('cổng đóng thật → vẫn báo mất; service nghe lại → báo nối lại dù lúc quét chưa có kết nối nào', () => {
    const up = own([SELF], [listen(443)])
    const down = own([], [])
    const r = run([up, up, up, down, down, down])
    expect(kinds(r)).toEqual(['lost'])
    expect(r.events[0]).toMatchObject({ peerIp: '10.20.30.41', port: 443, count: 3 })

    const back = run([own([], [listen(443)]), own([], [listen(443)]), up], r.history, r.t)
    expect(kinds(back)).toEqual(['recovered'])
    expect(back.events[0]!.lostAt).toBe(r.events[0]!.at)
    expect(lostFromHistory(back.history)).toEqual([])
  })

  it('đang vắng do kết nối ngắn rồi cổng mới đóng → báo mất ngay ở lần quét đó', () => {
    const up = own([SELF], [listen(443)])
    const idle = own([], [listen(443)])
    expect(run([up, up, up, idle, idle, own([], [])]).events.map((e) => [e.kind, e.at])).toEqual([['lost', 6 * MIN]])
  })

  it('output bị cắt thì dòng LISTEN có thể nằm ở phần bị cắt: không kết luận là cổng đã đóng', () => {
    const up = own([SELF], [listen(443)])
    const idle = own([], [listen(443)])
    expect(run([up, up, up, idle, idle, own([], [], true), idle]).events).toEqual([])
  })

  it('cổng chỉ nghe trên loopback không phục vụ được IP thật của máy → vẫn là mất', () => {
    const up = own([SELF], [listen(443)])
    const lo = own([], [listen(443, true)])
    expect(kinds(run([up, up, up, lo, lo]))).toEqual(['lost'])
    const loopUp = own([LOOP], [listen(8080, true)])
    const loopIdle = own([], [listen(8080, true)])
    expect(run([loopUp, loopUp, loopUp, loopIdle, loopIdle]).events).toEqual([])
  })

  it('máy này cũng nghe cổng 3306 không cứu được kết nối đã mất tới DB ở máy KHÁC', () => {
    const local = [listen(3306)]
    expect(kinds(run([own([DB], local), own([DB], local), own([DB], local), own([], local), own([], local)]))).toEqual(['lost'])
  })
})
