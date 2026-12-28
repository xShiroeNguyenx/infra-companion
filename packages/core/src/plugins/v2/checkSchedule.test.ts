import { describe, expect, test } from 'vitest'
import { CHECK_MAX_RUNNING, checkCoverage, checkReadiness, checkReasonFromCode, clampEveryMinutes, nextDueAt, pickDueChecks, type CheckPluginView, type CheckRunStamp, type CheckScheduleTiming } from './checkSchedule'
import { validateManifestV2 } from './manifest'
import { grantConsent } from './permissions'

const MIN = 60_000
const HOUR = 60 * MIN
const NOW = 1_700_000_000_000
const s = (id: string, over: Partial<CheckScheduleTiming> = {}): CheckScheduleTiming => ({
  id,
  target: { kind: 'host', id: `h-${id}` },
  everyMinutes: 30,
  enabled: true,
  enabledAt: NOW - 24 * HOUR,
  lastAttemptAt: NOW - HOUR,
  ...over
})

describe('pickDueChecks', () => {
  test('chỉ lịch đang bật và đã tới hạn, trễ nhất trước, mỗi nhịp một lượt', () => {
    const list = [s('a', { lastAttemptAt: NOW - 10 * MIN }), s('b', { lastAttemptAt: NOW - 31 * MIN }), s('c', { lastAttemptAt: NOW - 90 * MIN }), s('d', { enabled: false })]
    expect(pickDueChecks(list, new Set(), NOW).map((x) => x.id)).toEqual(['c'])
    expect(pickDueChecks(list, new Set(), NOW, 5).map((x) => x.id)).toEqual(['c', 'b'])
  })

  test('một mục tiêu một lượt, toàn app có trần', () => {
    const same = [s('a', { target: { kind: 'host', id: 'h1' } }), s('b', { target: { kind: 'host', id: 'h1' } }), s('c')]
    expect(pickDueChecks(same, new Set(), NOW, 5).map((x) => x.id)).toEqual(['a', 'c'])
    expect(pickDueChecks(same, new Set(['host:h1']), NOW, 5).map((x) => x.id)).toEqual(['c'])
    expect(pickDueChecks(same, new Set(Array.from({ length: CHECK_MAX_RUNNING }, (_, i) => `host:x${i}`)), NOW, 5)).toEqual([])
  })

  test('lịch vừa bật chạy ngay; sau một đêm tắt máy chỉ chạy bù một lần', () => {
    expect(nextDueAt(s('a', { lastAttemptAt: null, enabledAt: NOW }))).toBe(NOW)
    const night = s('a', { lastAttemptAt: NOW - 10 * HOUR })
    expect(pickDueChecks([night], new Set(), NOW)).toHaveLength(1)
    expect(pickDueChecks([{ ...night, lastAttemptAt: NOW }], new Set(), NOW + MIN)).toHaveLength(0)
  })

  test('chu kỳ bị kẹp theo mức tối thiểu của phép kiểm và của app', () => {
    expect(clampEveryMinutes(1, { minEveryMinutes: 1 })).toBe(5)
    expect(clampEveryMinutes(7, { minEveryMinutes: 10 })).toBe(10)
    expect(clampEveryMinutes(1e9, { minEveryMinutes: 10 })).toBe(7 * 24 * 60)
  })
})

describe('checkCoverage', () => {
  const runs = (n: number, over: Partial<CheckRunStamp> = {}, start = 0): CheckRunStamp[] =>
    Array.from({ length: n }, (_, i) => ({ startedAt: NOW - (start + i) * 30 * MIN, outcome: 'ok', reason: null, ...over }))

  test('đếm theo kết quả, phần thiếu là lúc app tắt', () => {
    const list = [...runs(20), ...runs(17, { outcome: 'skipped', reason: 'vault-locked' }, 20), ...runs(1, { outcome: 'failed', reason: 'timeout' }, 37)]
    expect(checkCoverage(s('a'), list, NOW)).toEqual({ expected: 48, ok: 20, failed: 1, skippedLocked: 17, skippedOther: 0, missed: 10 })
  })

  test('lệch một lượt do trễ vài giây thì coi như đủ; lượt cũ hơn 24 giờ không tính', () => {
    expect(checkCoverage(s('a'), runs(47), NOW)).toMatchObject({ expected: 47, ok: 47, missed: 0 })
    expect(checkCoverage(s('a'), runs(200), NOW).ok).toBe(49)
  })

  test('bật chưa đủ 24 giờ, hoặc đang tạm dừng', () => {
    expect(checkCoverage(s('a', { enabledAt: NOW - 2 * HOUR }), runs(4), NOW)).toMatchObject({ expected: 4, missed: 0 })
    expect(checkCoverage(s('a', { enabled: false }), runs(3), NOW)).toMatchObject({ expected: 3, missed: 0 })
  })
})

describe('checkReadiness', () => {
  const parsed = validateManifestV2(
    {
      apiVersion: 2,
      id: 'disk-report',
      name: 'Disk report',
      version: '1.0.0',
      engines: { infra: '>=0.21.0' },
      permissions: ['hosts.exec'],
      contributes: {
        scripts: [{ id: 'df', file: 'df.sh', interpreter: 'sh', description: 'df' }],
        checks: [{ id: 'disk', title: 'Disk', entry: 'check.html', target: 'host', scripts: ['df'] }]
      }
    },
    'disk-report'
  )
  if (!parsed.ok) throw new Error(parsed.errors.join('; '))
  const { manifest } = parsed
  const digests = { df: 'a'.repeat(64) }
  const view = (over: Partial<CheckPluginView> = {}): CheckPluginView => ({ manifest, scriptDigests: digests, themeDigests: {}, enabled: true, consent: grantConsent(manifest, digests, null), ...over })
  const of = (p: CheckPluginView | null, checkId = 'disk', exists = true, version = '0.21.0', kind: 'host' | 'db' = 'host'): string =>
    checkReadiness(p, checkId, kind, exists, version).readiness

  test('từng lý do', () => {
    expect(of(view())).toBe('ok')
    expect(of(null)).toBe('plugin-missing')
    expect(of(view({ enabled: false }))).toBe('plugin-disabled')
    expect(of(view(), 'disk', true, '0.20.0')).toBe('plugin-incompatible')
    expect(of(view(), 'gone')).toBe('check-missing')
    expect(of(view(), 'disk', true, '0.21.0', 'db')).toBe('check-missing')
    expect(of(view(), 'disk', false)).toBe('target-missing')
    // Cập nhật làm script đổi: phải duyệt lại, kể cả khi plugin vẫn đang bật
    expect(of(view({ scriptDigests: { df: 'b'.repeat(64) } }))).toBe('needs-consent')
    expect(of(view({ consent: null }))).toBe('needs-consent')
  })
})

test('checkReasonFromCode: mã SSH và mã MySQL', () => {
  expect(['hostkey', 'ssh-hostkey', 'auth', '1045', 'ssh-timeout', 'refused', 'ssh-tunnel', 'needs-password', 'vault-locked', 'host-not-found', 'login-script', '1146'].map(checkReasonFromCode)).toEqual([
    'host-key',
    'host-key',
    'auth',
    'auth',
    'timeout',
    'unreachable',
    'unreachable',
    'needs-user',
    'vault-locked',
    'target-missing',
    'connect',
    'connect'
  ])
})
