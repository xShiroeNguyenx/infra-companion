import { describe, expect, it } from 'vitest'
import { groupByOutput, groupRows, uptimeBuckets } from '@infra/shared'

describe('groupRows', () => {
  it('keeps first-seen group order and stacks rows contiguously', () => {
    const groups = groupRows(
      [
        { id: 'a', host: 'gate-01' },
        { id: 'b', host: 'app-01' },
        { id: 'c', host: 'gate-01' },
        { id: 'd', host: 'gate-01' }
      ],
      (item) => item.host
    )
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id), g.firstRow, g.centerRow])).toEqual([
      ['gate-01', ['a', 'c', 'd'], 0, 1],
      ['app-01', ['b'], 3, 3]
    ])
  })

  it('centres an even-sized group between its two middle rows', () => {
    const [group] = groupRows(['x', 'y'], () => 'k')
    expect(group?.centerRow).toBe(0.5)
  })

  it('returns nothing for no items', () => {
    expect(groupRows([], () => 'k')).toEqual([])
  })
})

describe('uptimeBuckets', () => {
  it('classifies each bucket and leaves unmeasured ones empty', () => {
    const buckets = uptimeBuckets(
      [
        { ts: 5, ok: true },
        { ts: 12, ok: true },
        { ts: 18, ok: false },
        { ts: 35, ok: false }
      ],
      0,
      40,
      4
    )
    expect(buckets.map((b) => b.state)).toEqual(['ok', 'degraded', 'empty', 'down'])
    expect(buckets.map((b) => [b.total, b.fails])).toEqual([
      [1, 0],
      [2, 1],
      [0, 0],
      [1, 1]
    ])
    expect(buckets[1]).toMatchObject({ from: 10, to: 20 })
  })

  it('puts a sample exactly at the end into the last bucket and ignores out-of-range samples', () => {
    const buckets = uptimeBuckets(
      [
        { ts: 40, ok: false },
        { ts: -1, ok: false },
        { ts: 41, ok: false }
      ],
      0,
      40,
      4
    )
    expect(buckets.map((b) => b.total)).toEqual([0, 0, 0, 1])
  })

  it('never returns zero buckets or divides by a zero span', () => {
    const buckets = uptimeBuckets([{ ts: 7, ok: true }], 7, 7, 0)
    expect(buckets).toHaveLength(1)
    expect(buckets[0]?.state).toBe('ok')
  })
})

describe('groupByOutput', () => {
  const done = (id: string, stdout: string, code = 0, error?: string) => ({ id, phase: 'done', code, stdout, error })

  it('groups identical output, biggest group first, ignoring surrounding whitespace', () => {
    const groups = groupByOutput([done('a', 'v2\n'), done('b', 'v1'), done('c', ' v2'), done('d', 'v2')])
    expect(groups.map((g) => g.map((r) => r.id))).toEqual([['a', 'c', 'd'], ['b']])
  })

  it('separates the same stdout with a different exit code or error', () => {
    const groups = groupByOutput([done('a', 'x'), done('b', 'x', 1), { id: 'c', phase: 'error', code: null, stdout: '', error: 'timeout' }])
    expect(groups).toHaveLength(3)
  })

  it('leaves hosts that have not finished out of every group', () => {
    const groups = groupByOutput([done('a', 'x'), { id: 'b', phase: 'running', code: null, stdout: 'x' }, { id: 'c', phase: 'pending', code: null, stdout: '' }])
    expect(groups.map((g) => g.map((r) => r.id))).toEqual([['a']])
  })

  it('does not merge output that only differs across the field boundary', () => {
    const groups = groupByOutput([done('a', '0', 1), { id: 'b', phase: 'done', code: 10, stdout: '' }])
    expect(groups).toHaveLength(2)
  })
})
