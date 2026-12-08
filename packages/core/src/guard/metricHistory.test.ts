import { describe, expect, test } from 'vitest'
import {
  METRIC_MINUTE_KEEP_MS,
  METRIC_TEN_MIN_KEEP_MS,
  checkMetricHistoryRange,
  isLocalMidnight,
  latestMetric,
  maxMetric,
  metricHistoryResolution,
  metricTimeTicks,
  niceAxis,
  type MetricHistoryPointDto
} from '@infra/shared'
import { localStamp, metricHistoryFileName, metricHistoryToCsv } from '../monitor/historyCsv'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** Giờ Việt Nam: UTC+7 → getTimezoneOffset() = -420. */
const VN = -420
/** 2026-12-08 00:00 giờ VN = 2026-12-07 17:00 UTC. */
const VN_MIDNIGHT = Date.UTC(2026, 11, 7, 17, 0)

function point(ts: number, over: Partial<MetricHistoryPointDto> = {}): MetricHistoryPointDto {
  return { ts, loadPct: null, cpuPct: null, stealPct: null, memPct: null, diskPct: null, conns: null, okRatio: 1, ...over }
}

describe('niceAxis', () => {
  test('bước tròn, đỉnh vừa trùm dữ liệu', () => {
    expect(niceAxis(25.5, 10)).toEqual({ top: 30, step: 10, ticks: [0, 10, 20, 30] })
    expect(niceAxis(9.5, 10).top).toBe(10)
    expect(niceAxis(760, 10)).toMatchObject({ top: 800, step: 200 })
  })

  test('RAM/Disk: thang 0–100 chia 25', () => {
    expect(niceAxis(100, 100)).toEqual({ top: 100, step: 25, ticks: [0, 25, 50, 75, 100] })
    expect(niceAxis(64, 100).top).toBe(100)
  })

  test('dữ liệu toàn 0 (CPU steal) giữ đáy tối thiểu, không phóng nhiễu lên kín khung', () => {
    expect(niceAxis(0, 4)).toEqual({ top: 4, step: 1, ticks: [0, 1, 2, 3, 4] })
    expect(niceAxis(0.03, 4).top).toBe(4)
  })

  test('không có số lẻ dấu phẩy động trong nhãn', () => {
    for (const max of [0.3, 0.7, 1.1, 3.3, 7.7, 33, 0.07]) {
      for (const tick of niceAxis(max, 0).ticks) expect(String(tick)).not.toMatch(/0000|9999/)
    }
  })

  test('dữ liệu hỏng (NaN, âm) không làm vỡ trục', () => {
    expect(niceAxis(Number.NaN, 10).top).toBe(10)
    expect(niceAxis(-5, 10).top).toBe(10)
  })
})

describe('metricTimeTicks', () => {
  test('1 giờ → mốc 10 phút, căn theo giờ địa phương', () => {
    const from = VN_MIDNIGHT + 12 * HOUR + 35 * MIN // 12:35 VN
    const { step, ticks } = metricTimeTicks(from, from + HOUR, VN)
    expect(step).toBe(10 * MIN)
    expect(ticks.map((t) => localStamp(t, VN).slice(11))).toEqual(['12:40', '12:50', '13:00', '13:10', '13:20', '13:30'])
  })

  test('7 ngày → mốc mỗi ngày đúng nửa đêm địa phương (không phải nửa đêm UTC)', () => {
    const to = VN_MIDNIGHT + 15 * HOUR
    const { step, ticks } = metricTimeTicks(to - 7 * DAY, to, VN)
    expect(step).toBe(DAY)
    expect(ticks.length).toBe(7)
    for (const tick of ticks) {
      expect(isLocalMidnight(tick, VN)).toBe(true)
      expect(localStamp(tick, VN).slice(11)).toBe('00:00')
    }
  })

  test('số mốc không vượt trần ở mọi khoảng có sẵn', () => {
    for (const span of [HOUR, 6 * HOUR, DAY, 7 * DAY, 30 * DAY, 10 * MIN]) {
      const { ticks } = metricTimeTicks(VN_MIDNIGHT, VN_MIDNIGHT + span, VN)
      expect(ticks.length).toBeLessThanOrEqual(7)
      expect(ticks.length).toBeGreaterThan(0)
      for (const tick of ticks) expect(tick >= VN_MIDNIGHT && tick <= VN_MIDNIGHT + span).toBe(true)
    }
  })

  test('múi giờ khác ra mốc khác — không ngầm dùng múi giờ của máy chạy test', () => {
    const from = Date.UTC(2026, 11, 8, 0, 0)
    const to = from + 7 * DAY - HOUR
    expect(metricTimeTicks(from, to, 0).ticks[0]).toBe(from)
    expect(metricTimeTicks(from, to, VN).ticks[0]).toBe(Date.UTC(2026, 11, 8, 17, 0))
  })

  test('24 giờ → mốc 4 giờ (6 mốc), không thưa tới 6 giờ', () => {
    const to = VN_MIDNIGHT + 13 * HOUR
    expect(metricTimeTicks(to - DAY, to, VN).step).toBe(4 * HOUR)
  })
})

describe('metricHistoryResolution + checkMetricHistoryRange', () => {
  const now = VN_MIDNIGHT + 13 * HOUR

  test('khoảng ngắn gần đây → bucket phút; dài hoặc quá 48 giờ trước → bucket 10 phút', () => {
    expect(metricHistoryResolution(now - HOUR, now, now)).toBe(1)
    expect(metricHistoryResolution(now - 6 * HOUR, now, now)).toBe(1)
    expect(metricHistoryResolution(now - DAY, now, now)).toBe(10)
    expect(metricHistoryResolution(now - 7 * DAY, now, now)).toBe(10)
    // 1 giờ nhưng cách đây 3 ngày: dữ liệu phút đã bị xoá → phải hỏi bucket 10 phút
    expect(metricHistoryResolution(now - 3 * DAY, now - 3 * DAY + HOUR, now)).toBe(10)
    // sát mốc 48 giờ: chừa biên vì việc xoá chạy theo chu kỳ
    expect(metricHistoryResolution(now - METRIC_MINUTE_KEEP_MS + 10 * MIN, now - METRIC_MINUTE_KEEP_MS + HOUR, now)).toBe(10)
  })

  test('kiểm khoảng tự chọn', () => {
    expect(checkMetricHistoryRange(now - HOUR, now, now)).toBeNull()
    expect(checkMetricHistoryRange(now - HOUR, now + DAY, now)).toBeNull() // cuối ở tương lai: nơi gọi cắt về now
    expect(checkMetricHistoryRange(now, now - HOUR, now)).toBe('order')
    expect(checkMetricHistoryRange(now - HOUR, now - HOUR, now)).toBe('order')
    expect(checkMetricHistoryRange(now + HOUR, now + 2 * HOUR, now)).toBe('future')
    expect(checkMetricHistoryRange(now - 5 * MIN, now, now)).toBe('too-short')
    expect(checkMetricHistoryRange(now - METRIC_TEN_MIN_KEEP_MS - HOUR, now, now)).toBe('too-old')
    expect(checkMetricHistoryRange(Number.NaN, now, now)).toBe('invalid')
  })
})

describe('latestMetric / maxMetric', () => {
  const points = [point(1, { cpuPct: 12, conns: 700 }), point(2, { cpuPct: 40 }), point(3, { cpuPct: null, conns: 751.1 })]

  test('giá trị gần nhất bỏ qua bucket trống', () => {
    expect(latestMetric(points, 'cpuPct')).toBe(40)
    expect(latestMetric(points, 'conns')).toBe(751.1)
    expect(latestMetric(points, 'diskPct')).toBeNull()
    expect(latestMetric([], 'cpuPct')).toBeNull()
  })

  test('max bỏ null', () => {
    expect(maxMetric(points, 'cpuPct')).toBe(40)
    expect(maxMetric(points, 'stealPct')).toBe(0)
  })
})

describe('metricHistoryToCsv', () => {
  test('giờ địa phương + mốc tuyệt đối, ô trống cho bucket không đo', () => {
    const ts = VN_MIDNIGHT + 12 * HOUR + 35 * MIN
    const csv = metricHistoryToCsv(
      [point(ts, { loadPct: 9.4444, cpuPct: 8.6, stealPct: 0, memPct: 64.04, diskPct: 85, conns: 751.149, okRatio: 1 }), point(ts + MIN, { okRatio: 0 })],
      VN
    )
    expect(csv.split('\n')).toEqual([
      'time,timestamp_ms,load_pct_per_cpu,cpu_pct,steal_pct,mem_pct,disk_pct,tcp_conns,ok_ratio',
      `2026-12-08 12:35,${ts},9.4,8.6,0,64,85,751.1,1`,
      `2026-12-08 12:36,${ts + MIN},,,,,,,0`,
      ''
    ])
  })
})

describe('metricHistoryFileName', () => {
  const now = VN_MIDNIGHT + 13 * HOUR

  test('nhãn có dấu / ký tự cấm thành tên file an toàn, kèm ngày địa phương', () => {
    expect(metricHistoryFileName('app-01', now, VN)).toBe('metrics-app-01-2026-12-08.csv')
    expect(metricHistoryFileName('Máy chủ Đà Nẵng', now, VN)).toBe('metrics-May-chu-Da-Nang-2026-12-08.csv')
    expect(metricHistoryFileName('web/01:prod', now, VN)).toBe('metrics-web-01-prod-2026-12-08.csv')
    expect(metricHistoryFileName('../..', now, VN)).toBe('metrics-host-2026-12-08.csv')
    expect(metricHistoryFileName('', now, VN)).toBe('metrics-host-2026-12-08.csv')
  })
})
