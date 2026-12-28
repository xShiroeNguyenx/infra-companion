import type { PluginCheckSignal } from '@infra/shared'
import { describe, expect, test } from 'vitest'
import { CHECK_QUIET_MS, applyCheckFailure, applyCheckReport, emptyCheckState, parseCheckState, type CheckEvent, type CheckState } from './checkState'

const MIN = 60_000
const T0 = 1_700_000_000_000
const sig = (key: string, level: PluginCheckSignal['level'] = 'danger', title = key): PluginCheckSignal => ({ key, level, title, detail: null })

/** Chạy một chuỗi lượt cách nhau `stepMin` phút. `'x'` = lượt không kiểm được. */
function play(runs: Array<PluginCheckSignal[] | 'x'>, stepMin = 30, from: { state: CheckState; at: number } = { state: emptyCheckState(), at: T0 }) {
  let { state, at } = from
  const log: CheckEvent[][] = []
  for (const r of runs) {
    const res = r === 'x' ? applyCheckFailure(state, 'timeout', at, 'df failed') : applyCheckReport(state, r, at)
    state = res.state
    log.push(res.events)
    at += stepMin * MIN
  }
  return { state, at, log, kinds: log.map((e) => e.map((x) => x.kind).join('+')) }
}

const baseline = play([[]])

describe('applyCheckReport — khi nào báo', () => {
  test('lượt đầu là mốc: gom thành một dòng, sạch thì không báo gì', () => {
    expect(play([[sig('a'), sig('b', 'warn'), sig('c', 'warn')]]).log[0]).toEqual([{ kind: 'baseline', danger: 1, warn: 2 }])
    expect(baseline.log[0]).toEqual([])
    expect(play([[sig('a', 'info')]]).log[0]).toEqual([])
  })

  test('vấn đề có từ mốc: không báo lại, nhưng hết thì vẫn báo', () => {
    const r = play([[sig('a')], [sig('a')], [sig('a')], [], [], []])
    expect(r.kinds).toEqual(['baseline', '', '', '', '', 'resolved'])
  })

  test('danger mới báo ngay, đúng một lần dù số trong tiêu đề đổi', () => {
    const r = play([[sig('disk_low', 'danger', 'Còn 4%')], [sig('disk_low', 'danger', 'Còn 3%')], [sig('disk_low', 'danger', 'Còn 2%')]], 30, baseline)
    expect(r.kinds).toEqual(['new', '', ''])
    expect(r.log[0]![0]).toMatchObject({ level: 'danger', title: 'Còn 4%' })
    expect(r.state.incidents[0]).toMatchObject({ title: 'Còn 2%', since: baseline.at })
  })

  test('warn mới phải thấy hai lượt liền', () => {
    expect(play([[sig('a', 'warn')], [sig('a', 'warn')], [sig('a', 'warn')]], 30, baseline).kinds).toEqual(['', 'new', ''])
    // Lúc có lúc không: không bao giờ đủ hai lượt liền
    expect(play([[sig('a', 'warn')], [], [sig('a', 'warn')], [], [sig('a', 'warn')]], 30, baseline).kinds).toEqual(['', '', '', '', ''])
  })

  test('nặng lên thì báo lại, nhẹ đi rồi nặng lại thì không', () => {
    const r = play([[sig('a', 'warn')], [sig('a', 'warn')], [sig('a')], [sig('a', 'warn')], [sig('a')]], 30, baseline)
    expect(r.kinds).toEqual(['', 'new', 'worse', '', ''])
    // warn chưa kịp báo mà thành danger: là vấn đề mới, không phải "nặng lên"
    expect(play([[sig('a', 'warn')], [sig('a')]], 30, baseline).kinds).toEqual(['', 'new'])
  })

  test('chỉ báo "đã hết" khi đã yên đủ một giờ, và chỉ cho thứ từng báo', () => {
    const r = play([[sig('a')], [], [], []], 30, baseline)
    expect(r.kinds).toEqual(['new', '', '', 'resolved'])
    expect(r.log[3]![0]).toMatchObject({ key: 'a', since: baseline.at })
    expect(r.state.incidents).toEqual([])
    // warn thấy đúng một lần rồi mất: chưa từng báo nên cũng không báo hết
    const quiet = play([[sig('a', 'warn')], [], []], 30, baseline)
    expect(quiet.kinds).toEqual(['', '', ''])
    expect(quiet.state.incidents).toEqual([])
  })

  test('chu kỳ dài: vẫn phải vắng đủ hai lượt', () => {
    expect(play([[sig('a')], [], []], 6 * 60, baseline).kinds).toEqual(['new', '', 'resolved'])
  })

  test('chập chờn 5 phút một lần: một đợt, một lần báo', () => {
    const runs = Array.from({ length: 60 }, (_, i) => (i % 5 < 2 ? [sig('a')] : []))
    const r = play(runs, 5, baseline)
    expect(r.kinds.filter((k) => k !== '')).toEqual(['new'])
    expect(CHECK_QUIET_MS).toBeGreaterThan(3 * 5 * MIN)
  })

  test('hạ xuống info tính như hết', () => {
    expect(play([[sig('a')], [sig('a', 'info')], [sig('a', 'info')], [sig('a', 'info')]], 30, baseline).kinds).toEqual(['new', '', '', 'resolved'])
  })
})

describe('applyCheckFailure — không kiểm được', () => {
  test('không đụng vào vấn đề đang mở, không tính là vắng', () => {
    const r = play([[sig('a')], 'x', 'x', [sig('a')]], 30, baseline)
    expect(r.kinds).toEqual(['new', '', '', ''])
    expect(r.state.incidents[0]).toMatchObject({ missed: 0, since: baseline.at })
  })

  test('ba lượt liền thì báo một lần, chạy lại được thì báo một lần', () => {
    const r = play(['x', 'x', 'x', 'x', 'x', [], []], 30, baseline)
    expect(r.kinds).toEqual(['', '', 'failing', '', '', 'working', ''])
    expect(r.log[2]![0]).toMatchObject({ reason: 'timeout', streak: 3 })
    expect(play(['x']).state.lastFailure).toEqual({ reason: 'timeout', message: 'df failed', at: T0 })
    expect(r.state.lastFailure).toBeNull()
  })

  test('hỏng từ trước khi có mốc: lượt chạy được đầu tiên vẫn là mốc', () => {
    expect(play(['x', 'x', 'x', [sig('a')]]).kinds).toEqual(['', '', 'failing', 'baseline+working'])
  })
})

describe('parseCheckState', () => {
  test('ghi ra JSON rồi đọc lại không mất gì', () => {
    const { state } = play([[sig('a'), sig('n', 'info')], [], 'x'])
    expect(parseCheckState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  test('hỏng → trạng thái trống; mục hỏng bị bỏ riêng', () => {
    for (const bad of [null, 'x', {}, { incidents: 'x' }]) expect(parseCheckState(bad)).toEqual(emptyCheckState())
    const { state } = play([[sig('a')]])
    expect(parseCheckState({ ...state, incidents: [{ key: 'z' }, ...state.incidents] }).incidents).toHaveLength(1)
  })
})
