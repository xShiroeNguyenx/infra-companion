import { describe, expect, it } from 'vitest'
import { cronRunMinutes, cronSlots, folderBreakdown, loadByUser, patchTone, rotateSteps, serviceTone, squarify, tally } from '@infra/shared'

describe('squarify', () => {
  it('gives every positive value a cell whose area matches its share', () => {
    const values = [60, 25, 10, 5]
    const rects = squarify(values, 1000, 400)
    expect(rects.map((r) => r.index)).toEqual([0, 1, 2, 3])
    for (const rect of rects) {
      expect(rect.w * rect.h).toBeCloseTo((values[rect.index]! / 100) * 400_000, 3)
    }
  })

  it('tiles the whole box without overlap or overflow', () => {
    const rects = squarify([9, 7, 6, 4, 3, 3, 2, 1, 1], 800, 300)
    const area = rects.reduce((n, r) => n + r.w * r.h, 0)
    expect(area).toBeCloseTo(800 * 300, 3)
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-1e-9)
      expect(r.y).toBeGreaterThanOrEqual(-1e-9)
      expect(r.x + r.w).toBeLessThanOrEqual(800 + 1e-6)
      expect(r.y + r.h).toBeLessThanOrEqual(300 + 1e-6)
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!
        const b = rects[j]!
        const overlapW = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapH = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(overlapW > 1e-6 && overlapH > 1e-6).toBe(false)
      }
    }
  })

  it('keeps equal cells close to square instead of slicing strips', () => {
    const rects = squarify([1, 1, 1, 1], 400, 400)
    for (const r of rects) expect(Math.max(r.w / r.h, r.h / r.w)).toBeLessThan(1.01)
  })

  it('skips zero, negative and non-finite values and keeps original indexes', () => {
    const rects = squarify([0, 5, -3, Number.NaN, 15], 100, 100)
    expect(rects.map((r) => r.index)).toEqual([4, 1])
    expect(squarify([], 100, 100)).toEqual([])
    expect(squarify([1, 2], 0, 100)).toEqual([])
  })
})

describe('cronRunMinutes', () => {
  // 2026-12-07 là thứ Hai
  const on = (schedule: string, day = 7, month = 12): number[] | null => cronRunMinutes(schedule, 2026, month, day)

  it('expands plain, step, range and list fields', () => {
    expect(on('30 2 * * *')).toEqual([150])
    expect(on('*/20 3 * * *')).toEqual([180, 200, 220])
    expect(on('0 9-11 * * *')).toEqual([540, 600, 660])
    expect(on('0,30 6 * * *')).toEqual([360, 390])
    expect(on('5/25 0 * * *')).toEqual([5, 30, 55])
    expect(on('* * * * *')).toHaveLength(1440)
  })

  it('understands the @ shortcuts', () => {
    expect(on('@hourly')).toHaveLength(24)
    expect(on('@daily')).toEqual([0])
    expect(on('@weekly')).toEqual([]) // Chủ nhật, mà hôm nay thứ Hai
    expect(on('@weekly', 6)).toEqual([0])
    expect(on('@monthly', 1)).toEqual([0])
    expect(on('@reboot')).toEqual([])
  })

  it('filters by weekday, month and day of month', () => {
    expect(on('0 4 * * 1')).toEqual([240])
    expect(on('0 4 * * mon')).toEqual([240])
    expect(on('0 4 * * 2')).toEqual([])
    expect(on('0 4 * * 7', 6)).toEqual([240]) // 7 = Chủ nhật
    expect(on('0 4 7 * *')).toEqual([240])
    expect(on('0 4 8 * *')).toEqual([])
    expect(on('0 4 * 11 *')).toEqual([])
    expect(on('0 4 * dec *')).toEqual([240])
  })

  it('runs when EITHER day-of-month or weekday matches if both are restricted', () => {
    expect(on('0 4 15 * 1')).toEqual([240]) // thứ Hai khớp, ngày 15 thì không
    expect(on('0 4 7 * 5')).toEqual([240]) // ngày 7 khớp, thứ Sáu thì không
    expect(on('0 4 15 * 5')).toEqual([])
  })

  it('returns null for expressions it cannot read instead of guessing', () => {
    expect(on('0 4 * *')).toBeNull()
    expect(on('61 4 * * *')).toBeNull()
    expect(on('0 25 * * *')).toBeNull()
    expect(on('0 4 L * *')).toBeNull()
    expect(on('0 4 * * 1#2')).toBeNull()
    expect(on('*/0 * * * *')).toBeNull()
    expect(on('@fortnightly')).toBeNull()
  })
})

describe('cronSlots', () => {
  it('counts runs per slot across 24 hours', () => {
    expect(cronSlots([0, 59, 60, 1439], 24)).toEqual([2, 1, ...new Array<number>(21).fill(0), 1])
    expect(cronSlots([0, 14, 15], 96).slice(0, 2)).toEqual([2, 1])
  })

  it('ignores minutes outside the day', () => {
    expect(cronSlots([-1, 1440], 4)).toEqual([0, 0, 0, 0])
  })
})

describe('patchTone', () => {
  const pkg = (name: string, security = false) => ({ name, current: '1', candidate: '2', security })

  it('ranks error over security over reboot over plain updates', () => {
    expect(patchTone({ updates: [pkg('openssl', true)], error: 'timeout' })).toBe('error')
    expect(patchTone({ updates: [pkg('linux-image-generic'), pkg('openssl', true)] })).toBe('security')
    expect(patchTone({ updates: [pkg('linux-image-generic')] })).toBe('reboot')
    expect(patchTone({ updates: [pkg('nginx')] })).toBe('pending')
    expect(patchTone({ updates: [] })).toBe('clean')
  })
})

describe('rotateSteps', () => {
  it('maps the final stage back onto the three steps', () => {
    expect(rotateSteps('rotated', true)).toEqual(['ok', 'ok', 'ok'])
    expect(rotateSteps('installed', false)).toEqual(['ok', 'ok', 'skipped'])
    expect(rotateSteps('installed', true)).toEqual(['ok', 'ok', 'fail'])
    expect(rotateSteps('not-verified', true)).toEqual(['ok', 'fail', 'skipped'])
    expect(rotateSteps('error', true)).toEqual(['fail', 'skipped', 'skipped'])
  })
})

describe('folderBreakdown', () => {
  it('groups by top-level folder and puts the folder with the most differences first', () => {
    const rows = folderBreakdown([
      { path: 'src/a.ts', status: 'same' },
      { path: 'src/b.ts', status: 'local-newer' },
      { path: 'public/img/x.png', status: 'local-only' },
      { path: 'public/img/y.png', status: 'conflict' },
      { path: 'public/z.css', status: 'remote-newer' },
      { path: 'README.md', status: 'same' }
    ])
    expect(rows.map((r) => [r.folder, r.total, r.changed])).toEqual([
      ['public', 3, 3],
      ['src', 2, 1],
      ['', 1, 0]
    ])
    expect(rows[0]!.counts).toMatchObject({ 'local-only': 1, conflict: 1, 'remote-newer': 1, same: 0 })
  })

  it('treats backslashes and a leading slash like forward slashes', () => {
    const rows = folderBreakdown([
      { path: 'src\\a.ts', status: 'same' },
      { path: '/src/b.ts', status: 'same' }
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ folder: 'src', total: 2, changed: 0 })
  })
})

describe('serviceTone', () => {
  it('separates running, active-without-a-process, failed and stopped', () => {
    expect(serviceTone({ active: 'active', sub: 'running' })).toBe('running')
    expect(serviceTone({ active: 'active', sub: 'exited' })).toBe('active')
    expect(serviceTone({ active: 'failed', sub: 'failed' })).toBe('failed')
    expect(serviceTone({ active: 'activating', sub: 'failed' })).toBe('failed')
    expect(serviceTone({ active: 'inactive', sub: 'dead' })).toBe('stopped')
    expect(serviceTone({ active: 'activating', sub: 'start' })).toBe('stopped')
  })
})

describe('loadByUser', () => {
  const procs = [
    { user: 'deploy', cpuPct: 40, memPct: 5 },
    { user: 'admin', cpuPct: 10, memPct: 30 },
    { user: 'deploy', cpuPct: 15.5, memPct: 2 }
  ]

  it('sums each user and sorts by the chosen column', () => {
    expect(loadByUser(procs, 'cpu')).toEqual([
      { user: 'deploy', count: 2, cpuPct: 55.5, memPct: 7 },
      { user: 'admin', count: 1, cpuPct: 10, memPct: 30 }
    ])
    expect(loadByUser(procs, 'mem').map((r) => r.user)).toEqual(['admin', 'deploy'])
  })

  it('ignores non-finite readings instead of poisoning the sum', () => {
    expect(loadByUser([{ user: 'deploy', cpuPct: Number.NaN, memPct: 1 }], 'cpu')[0]).toMatchObject({ cpuPct: 0, memPct: 1, count: 1 })
  })
})

describe('tally', () => {
  it('counts by key, skips empty keys, most frequent first then by key', () => {
    const items = [{ h: 'app-02' }, { h: 'app-01' }, { h: null }, { h: 'app-02' }, { h: 'web-01' }, { h: '' }]
    expect(tally(items, (i) => i.h)).toEqual([
      { key: 'app-02', count: 2 },
      { key: 'app-01', count: 1 },
      { key: 'web-01', count: 1 }
    ])
  })
})
