import type { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, test } from 'vitest'
import type { VaultService as VaultServiceType } from '../../vault/VaultService'
import { vaultTemplate } from '../../vault/testVaultTemplate'
import { applyCheckReport, emptyCheckState } from './checkState'
import { CHECK_RUN_RETENTION_MS } from './checkStore'

/** Kho kiểm tra định kỳ trong vault (v31). Dựng vault mẫu một lần (argon2id), mỗi ca một bản sao. */

let VaultService: typeof VaultServiceType | null = null
try {
  await import('node:sqlite')
  VaultService = (await import('../../vault/VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này → bỏ qua
}
const tpl = VaultService ? vaultTemplate(VaultService, 'plugin-checks') : null
afterAll(() => tpl?.dispose())

const rawDb = (v: VaultServiceType): DatabaseSync => (v as unknown as { ensureDb(): DatabaseSync }).ensureDb()
const NOW = 1_700_000_000_000
const MIN = 60_000

function setup(name: string) {
  const vault = tpl!.make(name)
  const host = vault.saveHost({ label: 'app-01', hostname: 'app-01.example.com', port: 22, username: 'deploy', authType: 'agent' })
  const store = vault.pluginChecks
  const make = (over: Partial<Parameters<typeof store.create>[0]> = {}) =>
    store.create({ pluginId: 'disk-check', checkId: 'disk', target: { kind: 'host', id: host.id }, everyMinutes: 30, enabled: true, ...over }, NOW)
  return { vault, host, store, make }
}
const run = (at: number) => ({ startedAt: at, durationMs: 1200.4, outcome: 'ok' as const, reason: null })
const sig = (title: string, level: 'danger' | 'info' = 'danger') => ({ key: 'space:/', level, title, detail: 'MARKER-DETAIL' })

describe.skipIf(VaultService === null)('PluginCheckStore (vault v31)', () => {
  test('một lịch cho mỗi phép kiểm + mục tiêu; tạm dừng rồi bật lại thì chạy ngay', () => {
    const { store, make } = setup('crud')
    const s = make()!
    expect(s).toMatchObject({ everyMinutes: 30, enabled: true, enabledAt: NOW, lastAttemptAt: null })
    expect(make()).toBeNull()
    store.markAttempt(s.id, NOW + MIN)
    expect(store.update(s.id, { everyMinutes: 60, enabled: true }, NOW + 2 * MIN)).toMatchObject({ everyMinutes: 60, enabledAt: NOW, lastAttemptAt: NOW + MIN })
    store.update(s.id, { everyMinutes: 60, enabled: false }, NOW + 3 * MIN)
    expect(store.update(s.id, { everyMinutes: 60, enabled: true }, NOW + 4 * MIN)).toMatchObject({ enabledAt: NOW + 4 * MIN, lastAttemptAt: null })
    expect(store.update('gone', { everyMinutes: 60, enabled: true }, NOW)).toBeNull()
  })

  test('tiêu đề và chi tiết vấn đề được MÃ HOÁ; trạng thái đọc lại đúng', () => {
    const { vault, store, make } = setup('enc')
    const s = make()!
    const { state } = applyCheckReport(emptyCheckState(), [sig('MARKER-TITLE')], NOW)
    store.saveState(s.id, state)
    store.addRun(s.id, run(NOW), [sig('MARKER-TITLE')])
    expect(store.state(s.id)).toEqual(state)
    expect(JSON.stringify([rawDb(vault).prepare('SELECT * FROM plugin_checks').all(), rawDb(vault).prepare('SELECT * FROM plugin_check_runs').all()])).not.toContain('MARKER')
  })

  test('dấu hiệu chỉ ghi lại khi tập vấn đề đổi, số đo đổi thì không', () => {
    const { vault, store, make } = setup('changed')
    const s = make()!
    const stored = (): number[] => (rawDb(vault).prepare('SELECT id, signals_enc FROM plugin_check_runs ORDER BY id').all() as Array<{ signals_enc: string | null }>).map((r) => (r.signals_enc ? 1 : 0))
    store.addRun(s.id, run(NOW), [])
    store.addRun(s.id, run(NOW + 1), [sig('97%')])
    store.addRun(s.id, run(NOW + 2), [sig('98%')])
    store.addRun(s.id, { ...run(NOW + 3), outcome: 'failed', reason: 'timeout' })
    store.addRun(s.id, run(NOW + 4), [sig('98%')])
    store.addRun(s.id, run(NOW + 5), [])
    expect(stored()).toEqual([0, 1, 0, 0, 0, 1])
    expect(store.runsSince(s.id, NOW + 3).map((r) => [r.outcome, r.reason, r.danger])).toEqual([['ok', null, 0], ['ok', null, 1], ['failed', 'timeout', 0]])
    expect(store.lastRun(s.id)).toMatchObject({ startedAt: NOW + 5, durationMs: 1200 })
  })

  test('vault khoá: đọc lịch và ghi lượt bỏ được, nội dung vấn đề thì không', () => {
    const { vault, store, make } = setup('locked')
    const s = make()!
    vault.lock()
    try {
      expect(store.list()).toHaveLength(1)
      store.markAttempt(s.id, NOW)
      store.addRun(s.id, { startedAt: NOW, durationMs: 0, outcome: 'skipped', reason: 'vault-locked' })
      expect(store.lastRun(s.id)).toMatchObject({ outcome: 'skipped', reason: 'vault-locked' })
      expect(() => store.state(s.id)).toThrow()
      expect(() => store.addRun(s.id, run(NOW), [sig('x')])).toThrow()
    } finally {
      vault.unlock(tpl!.password)
    }
  })

  test('xoá host, gỡ plugin, xoá kết nối DB → lịch và kết quả đi theo', () => {
    const { vault, host, store, make } = setup('cascade')
    const s = make()!
    store.addRun(s.id, run(NOW), [sig('x')])
    make({ target: { kind: 'db', id: 'c1' }, checkId: 'orders' })
    make({ target: { kind: 'db', id: 'c1' }, checkId: 'orders', pluginId: 'other' })
    vault.deleteHost(host.id)
    expect(store.list().map((x) => x.pluginId)).toEqual(['disk-check', 'other'])
    expect((rawDb(vault).prepare('SELECT COUNT(*) AS n FROM plugin_check_runs').get() as { n: number }).n).toBe(0)
    store.deleteForDbConnection('disk-check', 'c1')
    expect(store.list().map((x) => x.pluginId)).toEqual(['other'])
    store.deleteForPlugin('other')
    expect(store.list()).toEqual([])
  })

  test('lượt cũ hơn 90 ngày bị xoá', () => {
    const { store, make } = setup('prune')
    const s = make()!
    store.addRun(s.id, run(NOW - CHECK_RUN_RETENTION_MS - 1))
    store.addRun(s.id, run(NOW - MIN))
    store.prune(NOW)
    expect(store.runsSince(s.id, 0)).toHaveLength(1)
  })
})
