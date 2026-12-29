import type { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, test } from 'vitest'
import { applyDailyWork, dailyWindow, mergeDailyWorks, type DailyWorkEntry } from '@infra/shared'
import type { VaultService as VaultServiceType } from '../vault/VaultService'
import { vaultTemplate } from '../vault/testVaultTemplate'
import { buildDailyReportData } from './summarize'

/**
 * Kho Báo cáo hằng ngày trong vault (v29): nhật ký mã hoá, đọc nguồn có sẵn không lộ lệnh, báo cáo
 * đã sửa không bị tạo lại ghi đè. Dựng vault mẫu một lần (argon2id), mỗi ca một bản sao.
 */

let VaultService: typeof VaultServiceType | null = null
try {
  await import('node:sqlite')
  VaultService = (await import('../vault/VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này → bỏ qua
}
const tpl = VaultService ? vaultTemplate(VaultService, 'daily') : null
afterAll(() => tpl?.dispose())

const rawDb = (v: VaultServiceType): DatabaseSync => (v as unknown as { ensureDb(): DatabaseSync }).ensureDb()

const at = (key: string, hh: number, mm = 0): number => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y!, m! - 1, d!, hh, mm).getTime()
}
const win = dailyWindow('2026-12-24', '18:00')

describe.skipIf(VaultService === null)('DailyReportStore (vault v29)', () => {
  test('nhật ký: ghi rồi đọc theo khung; host và chi tiết được MÃ HOÁ', () => {
    const v = tpl!.make('journal')
    const s = v.dailyReports
    s.recordActivity({ ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['MARKER-HOST'], detail: 'MARKER-DETAIL' })
    s.recordActivity({ ts: at('2026-12-24', 20), kind: 'docker', hostLabels: ['web-01'], detail: null })
    expect(s.listActivity(win.start, win.end)).toEqual([
      { ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['MARKER-HOST'], detail: 'MARKER-DETAIL', count: 1, failed: 0, samples: [] }
    ])
    // Mẫu ghi vào nhật ký cũng qua bộ che, kể cả khi nơi gọi quên che
    s.recordActivity({ ts: at('2026-12-24', 10), kind: 'bulk', hostLabels: ['app-01'], detail: null, samples: ['curl -u deploy:MARKER-PASS https://example.com'] })
    expect(s.listActivity(win.start, win.end)[1]?.samples).toEqual(['curl -u deploy:__đã_che__ https://example.com'])
    const dump = JSON.stringify(rawDb(v).prepare('SELECT * FROM activity_log').all())
    expect(dump).not.toContain('MARKER')
    expect(() => s.recordActivity({ ts: 1, kind: 'nope' as never, hostLabels: [], detail: null })).toThrow()
  })

  test('nhật ký cũ hơn 90 ngày bị xoá', () => {
    const s = tpl!.make('prune').dailyReports
    const now = at('2026-12-24', 12)
    s.recordActivity({ ts: now - 91 * 86_400_000, kind: 'sftp', hostLabels: [], detail: null })
    s.recordActivity({ ts: now - 10 * 86_400_000, kind: 'sftp', hostLabels: [], detail: null })
    expect(s.pruneActivity(now)).toBe(1)
    expect(s.listActivity(0, now)).toHaveLength(1)
  })

  test('nguồn có sẵn: lệnh kèm bản đã che mật khẩu; mật khẩu không bao giờ lọt', () => {
    const v = tpl!.make('sources')
    const host = v.saveHost({ label: 'db-01', hostname: '203.0.113.10', port: 22, username: 'deploy', authType: 'agent', groupId: null })
    v.addCommandHistory({ hostId: host.id, hostLabel: 'db-01', command: 'mysql -uroot -pSECRET-PASS', exitCode: 1, durationMs: 5, startedAt: at('2026-12-24', 10) })
    v.addCommandHistory({ hostId: host.id, hostLabel: 'db-01', command: 'tail -f /var/log/x', exitCode: 0, durationMs: 5, startedAt: at('2026-12-24', 11) })
    v.addCommandHistory({ hostId: host.id, hostLabel: 'db-01', command: 'ls', exitCode: 0, durationMs: 5, startedAt: at('2026-12-25', 11) })
    rawDb(v).prepare('INSERT INTO history (id, target, host_id, connected_at) VALUES (?,?,?,?)').run('h1', 'deploy@203.0.113.10', host.id, at('2026-12-24', 9))
    const entries = v.dailyReports.collectSources(win.start, win.end)
    expect(JSON.stringify(entries)).not.toContain('SECRET')
    expect(entries.filter((e) => e.kind === 'commands').map((e) => [e.detail, e.failed])).toEqual([
      ['mysql', 1],
      ['tail', 0]
    ])
    // Lệnh vào báo cáo dưới dạng ĐÃ CHE mật khẩu — đủ để suy ra việc, không lộ mật khẩu
    expect(entries.find((e) => e.detail === 'mysql')?.samples).toEqual(['mysql -uroot -p__đã_che__'])
    expect(entries.find((e) => e.detail === 'tail')?.samples).toEqual(['tail -f /var/log/x'])
    // Kết nối hiện tên host chứ không phải địa chỉ
    expect(entries.find((e) => e.kind === 'terminal')?.hostLabels).toEqual(['db-01'])
  })

  test('chat AI: câu hỏi (tiêu đề) đi suốt tới báo cáo đã lưu', () => {
    const v = tpl!.make('aichat')
    v.saveAiChat({
      id: 'c1',
      title: 'Vì sao worker tốn CPU?',
      hostLabels: ['app-02'],
      messages: [{ role: 'user', text: 'Vì sao worker tốn CPU?' } as never]
    })
    const now = Date.now()
    const range = { start: now - 60_000, end: now + 60_000 }
    const entries = v.dailyReports.collectSources(range.start, range.end)
    expect(entries.find((e) => e.kind === 'ai-chat')?.samples).toEqual(['Vì sao worker tốn CPU?'])
    const data = buildDailyReportData(entries, range, 'vi')
    const saved = v.dailyReports.saveReport({ dateKey: '2026-12-24', windowStart: range.start, windowEnd: range.end, auto: false, data })
    expect(saved.data.activities.find((a) => a.kind === 'ai-chat')?.samples).toEqual(['Vì sao worker tốn CPU?'])
    expect(v.dailyReports.getReport('2026-12-24')?.data.summary.join(' ')).toContain('“Vì sao worker tốn CPU?”')
  })

  test('bản rút gọn: lưu mã hoá, tạo lại báo cáo vẫn giữ, sửa / xoá được', () => {
    const v = tpl!.make('short')
    const s = v.dailyReports
    const data = buildDailyReportData([{ ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['web-01'], detail: null }], win, 'vi')
    s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: at('2026-12-24', 10), auto: false, data, now: 1 })
    expect(() => s.updateShort('2026-12-23', 'x', false)).toThrow('DAILY_REPORT_NOT_FOUND')
    expect(() => s.updateShort('2026-12-24', '  \n ', true)).toThrow('DAILY_REPORT_EMPTY')
    const a = s.updateShort('2026-12-24', 'MARKER-SHORT upload files to web-01', false, 5)
    expect(a.data.short).toEqual({ text: 'MARKER-SHORT upload files to web-01', createdAt: 5, edited: false })
    expect(a.updatedAt).toBe(1) // rút gọn không tính là báo cáo đổi
    expect(JSON.stringify(rawDb(v).prepare('SELECT * FROM daily_reports').all())).not.toContain('MARKER')
    const b = s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data, now: 9 })
    expect(b.data.short?.text).toBe('MARKER-SHORT upload files to web-01')
    expect(b.updatedAt).toBeGreaterThan(b.data.short!.createdAt) // giao diện báo "báo cáo đã cập nhật sau lần rút gọn"
    expect(s.updateShort('2026-12-24', 'edited', true, 10).data.short).toEqual({ text: 'edited', createdAt: 10, edited: true })
    expect(s.updateShort('2026-12-24', null, true).data.short).toBeUndefined()
  })

  test('đầu việc: nhật ký mã hoá theo khung, không lẫn vào hoạt động; sửa trong báo cáo giữ tóm tắt người dùng tự viết', () => {
    const v = tpl!.make('works')
    const s = v.dailyReports
    const note = (h: number, over: Partial<DailyWorkEntry> = {}): DailyWorkEntry => ({
      ts: at('2026-12-24', h),
      key: 'marker-topic',
      title: 'MARKER-TOPIC',
      status: 'investigated',
      result: 'token=MARKER-SECRET',
      hostLabels: ['db-01'],
      lang: 'en',
      by: 'claude-code',
      ...over
    })
    // Cùng một mili giây: lần ghi sau thắng
    s.recordWork(note(9))
    s.recordWork(note(9, { status: 'fixed', result: null }))
    s.recordWork(note(20, { key: 'later', title: 'later topic' }))
    expect(() => s.recordWork(note(9, { title: ' ' }))).toThrow('DAILY_WORK_EMPTY')
    expect(s.listActivity(win.start, win.end)).toEqual([])
    const entries = s.listWorkEntries(win.start, win.end)
    expect(entries).toHaveLength(2)
    expect(JSON.stringify(entries)).not.toContain('MARKER-SECRET')
    expect(JSON.stringify(rawDb(v).prepare('SELECT * FROM activity_log').all())).not.toContain('MARKER')

    const works = mergeDailyWorks(entries)
    expect(works).toMatchObject([{ status: 'fixed', title: 'MARKER-TOPIC' }])
    const data = buildDailyReportData([], win, 'en', works)
    const saved = s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data, now: 1 })
    expect(saved.data.works).toEqual(works)

    const next = applyDailyWork(works, note(10, { by: null, status: 'proposed', result: '' }))
    const updated = s.updateWorks('2026-12-24', next, ['Investigate MARKER-TOPIC and propose fixes.'], 5)
    expect(updated.data.works).toMatchObject([{ status: 'proposed', result: null }])
    expect(updated.data.summary).toEqual(['Investigate MARKER-TOPIC and propose fixes.'])
    expect(updated).toMatchObject({ edited: false, updatedAt: 5 })
    s.updateSummary('2026-12-24', ['Của tôi'])
    expect(s.updateWorks('2026-12-24', [], ['x']).data).toMatchObject({ summary: ['Của tôi'] })
    expect(s.getReport('2026-12-24')?.data.works).toBeUndefined()
    expect(() => s.updateWorks('2026-01-01', [], null)).toThrow('DAILY_REPORT_NOT_FOUND')
  })

  test('báo cáo: lưu, đọc, liệt kê mới nhất trước; tạo lại cùng ngày là cập nhật', () => {
    const s = tpl!.make('reports').dailyReports
    const data = buildDailyReportData([{ ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['web-01'], detail: null }], win, 'vi')
    const a = s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: at('2026-12-24', 10), auto: false, data, now: 1 })
    s.saveReport({ dateKey: '2026-12-23', ...dailyWindowFields('2026-12-23'), auto: true, data, now: 2 })
    const b = s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data, now: 3 })
    expect(b.id).toBe(a.id)
    expect(b).toMatchObject({ windowEnd: win.end, auto: true, createdAt: 1, updatedAt: 3 })
    expect(s.listReports().map((r) => [r.dateKey, r.activityCount, r.topKinds])).toEqual([
      ['2026-12-24', 1, ['sftp']],
      ['2026-12-23', 1, ['sftp']]
    ])
    expect(s.reportWindows().get('2026-12-24')).toBe(win.end)
    s.deleteReport('2026-12-23')
    expect(s.getReport('2026-12-23')).toBeNull()
  })

  test('người dùng sửa tóm tắt → tạo lại chỉ làm mới hoạt động, giữ tóm tắt của họ', () => {
    const s = tpl!.make('edited').dailyReports
    const d1 = buildDailyReportData([{ ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['web-01'], detail: null }], win, 'vi')
    s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data: d1 })
    const edited = s.updateSummary('2026-12-24', ['- Sửa tay dòng một', '', 'Dòng hai'])
    expect(edited.data.summary).toEqual(['Sửa tay dòng một', 'Dòng hai'])
    expect(edited.edited).toBe(true)
    const d2 = buildDailyReportData(
      [
        { ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['web-01'], detail: null },
        { ts: at('2026-12-24', 10), kind: 'docker', hostLabels: ['app-01'], detail: null }
      ],
      win,
      'en'
    )
    const again = s.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data: d2 })
    expect(again.data.summary).toEqual(['Sửa tay dòng một', 'Dòng hai'])
    expect(again.data.lang).toBe('vi')
    expect(again.data.activities).toHaveLength(2)
    expect(again.edited).toBe(true)
    expect(() => s.updateSummary('2026-12-24', ['', '  '])).toThrow('DAILY_REPORT_EMPTY')
    expect(() => s.updateSummary('2026-01-01', ['x'])).toThrow('DAILY_REPORT_NOT_FOUND')
  })

  test('tóm tắt báo cáo được MÃ HOÁ; vault khoá thì đọc ném', () => {
    const v = tpl!.make('locked')
    const data = buildDailyReportData([{ ts: at('2026-12-24', 9), kind: 'sftp', hostLabels: ['MARKER-HOST'], detail: null }], win, 'vi')
    v.dailyReports.saveReport({ dateKey: '2026-12-24', windowStart: win.start, windowEnd: win.end, auto: true, data })
    expect(JSON.stringify(rawDb(v).prepare('SELECT * FROM daily_reports').all())).not.toContain('MARKER')
    v.lock()
    expect(() => v.dailyReports.listReports()).toThrow()
  })
})

function dailyWindowFields(key: string): { windowStart: number; windowEnd: number } {
  const w = dailyWindow(key, '18:00')
  return { windowStart: w.start, windowEnd: w.end }
}
