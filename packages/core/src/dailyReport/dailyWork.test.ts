import { describe, expect, test } from 'vitest'
import {
  applyDailyWork,
  cleanDailyWorkEntry,
  cleanDailyWorks,
  cleanDailyWorkTitle,
  DAILY_WORK_MAX_ITEMS,
  dailyWindow,
  dailyWorkKey,
  dailyWorkLine,
  dailyWorkSummaryLine,
  dailyWorkText,
  mergeDailyWorks,
  type DailyActivityEntry,
  type DailyWorkEntry
} from '@infra/shared'
import { dailyAiPrompt } from './schedule'
import { dailyShortPrompt } from './short'
import { buildDailyReportData } from './summarize'
import { placeDailyWork, planDailyWork } from './workNote'

/** Đầu việc của Báo cáo hằng ngày: ghép các lần ghi, câu chữ, và báo cáo viết theo việc thay vì theo máy. */

const at = (hh: number, mm = 0): number => new Date(2026, 11, 24, hh, mm).getTime()
const win = dailyWindow('2026-12-24', '18:00')

const note = (title: string, over: Partial<DailyWorkEntry> = {}): DailyWorkEntry => ({
  ts: at(10),
  key: dailyWorkKey(title),
  title,
  status: 'investigated',
  result: null,
  hostLabels: [],
  lang: 'en',
  by: 'claude-code',
  ...over
})

describe('Câu chữ của đầu việc', () => {
  test('động từ theo trạng thái và ngôn ngữ của tiêu đề', () => {
    const w = (status: DailyWorkEntry['status'], lang: DailyWorkEntry['lang'], title: string): string => dailyWorkLine({ title, status, lang })
    expect(w('investigated', 'en', 'slow pages on web-01')).toBe('Investigate slow pages on web-01')
    expect(w('fixed', 'en', 'slow pages on web-01')).toBe('Investigate and fix slow pages on web-01')
    expect(w('proposed', 'en', 'payment errors')).toBe('Investigate payment errors and propose fixes')
    expect(w('checked', 'vi', 'dung lượng đĩa')).toBe('Kiểm tra dung lượng đĩa')
    expect(w('fixed', 'vi', 'bảng bị khoá trên db-01')).toBe('Điều tra và sửa bảng bị khoá trên db-01')
    expect(w('fixed', 'ja', 'db-01 のテーブルロック')).toBe('db-01 のテーブルロックの調査・修正')
    expect(w('done', 'en', 'write report on slow pages')).toBe('Write report on slow pages')
  })

  test('tiêu đề lỡ có sẵn động từ thì bỏ, chỉ khi trùng nghĩa với trạng thái', () => {
    expect(cleanDailyWorkTitle('- Investigate and fix table locks on db-01.', 'fixed')).toBe('table locks on db-01')
    expect(cleanDailyWorkTitle('Fixed table locks', 'fixed')).toBe('table locks')
    expect(cleanDailyWorkTitle('Điều tra và sửa bảng bị khoá', 'fixed')).toBe('bảng bị khoá')
    expect(cleanDailyWorkTitle('check constraint error on db-01', 'fixed')).toBe('check constraint error on db-01')
    expect(cleanDailyWorkTitle('Write report', 'done')).toBe('Write report')
  })

  test('khoá không phụ thuộc động từ, hoa thường, khoảng trắng', () => {
    expect(dailyWorkKey('Check  Slow pages')).toBe(dailyWorkKey('fix slow pages'))
  })

  test('kết quả nối vào câu tóm tắt; bản để dán thì không', () => {
    const w = mergeDailyWorks([note('table locks on db-01', { status: 'fixed', result: 'the monitoring query held the lock.' })])
    expect(dailyWorkSummaryLine(w[0]!)).toBe('Investigate and fix table locks on db-01: the monitoring query held the lock.')
    expect(dailyWorkText(w)).toBe('- Investigate and fix table locks on db-01.')
    expect(dailyWorkText([])).toBe('')
  })

  test('mật khẩu trong tiêu đề / kết quả bị che, ký tự điều khiển bị bỏ', () => {
    const e = cleanDailyWorkEntry(note('login\u0007 errors', { result: 'password=MARKER-PASS was wrong' }))!
    expect(e.title).toBe('login errors')
    expect(e.result).not.toContain('MARKER')
    expect(cleanDailyWorkEntry(note('   '))).toBeNull()
    expect(cleanDailyWorkEntry({ ...note('x y'), status: 'nope' })).toBeNull()
  })
})

describe('Ghép các lần ghi', () => {
  test('ghi lại cùng tiêu đề là cập nhật: đổi trạng thái, giữ kết quả cũ khi không nói tới', () => {
    const w = mergeDailyWorks([
      note('slow pages', { result: 'review query took 6 s', hostLabels: ['web-01'] }),
      note('proxy errors', { ts: at(11) }),
      note('Slow pages', { ts: at(12), status: 'fixed', hostLabels: ['db-01'] })
    ])
    expect(w.map((x) => [x.title, x.status, x.result])).toEqual([
      ['Slow pages', 'fixed', 'review query took 6 s'],
      ['proxy errors', 'investigated', null]
    ])
    expect(w[0]).toMatchObject({ hostLabels: ['web-01', 'db-01'], firstTs: at(10), updatedTs: at(12) })
  })

  test('người dùng đổi tiêu đề → trợ lý cập nhật sau không đè; người dùng xoá được kết quả', () => {
    const w = mergeDailyWorks([
      note('slow pages', { result: 'x' }),
      note('slow product pages', { key: dailyWorkKey('slow pages'), by: null, result: '', ts: at(11) }),
      note('slow pages', { status: 'fixed', ts: at(12) })
    ])
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ title: 'slow product pages', status: 'fixed', result: null, by: 'claude-code' })
  })

  test('việc người dùng đã xoá thì trợ lý ghi lại không hiện nữa, người dùng thêm lại thì có', () => {
    const removed = [note('noise'), note('noise', { by: null, removed: true, ts: at(11) }), note('noise', { status: 'fixed', ts: at(12) })]
    expect(mergeDailyWorks(removed)).toEqual([])
    expect(mergeDailyWorks([...removed, note('noise', { by: null, ts: at(13) })])).toHaveLength(1)
  })

  test('có trần số đầu việc; danh sách hỏng trong báo cáo cũ không làm vỡ', () => {
    let items = mergeDailyWorks([])
    for (let i = 0; i < DAILY_WORK_MAX_ITEMS + 5; i++) items = applyDailyWork(items, note(`topic ${i}`))
    expect(items).toHaveLength(DAILY_WORK_MAX_ITEMS)
    expect(cleanDailyWorks(items)).toEqual(items)
    expect(cleanDailyWorks([null, 3, { title: 'x' }])).toEqual([])
    expect(cleanDailyWorks(undefined)).toEqual([])
  })
})

describe('Đầu việc thuộc báo cáo nào', () => {
  const slow = mergeDailyWorks([note('slow pages')])
  const place = (now: number, todayWorks: typeof slow | null) => placeDailyWork({ now, time: '18:00', key: dailyWorkKey('slow pages'), todayWorks })

  test('trước (và đúng) giờ chốt: báo cáo hôm nay', () => {
    expect(place(at(15), null)).toEqual({ closedReport: false, ts: at(15), window: win })
    expect(place(at(18), slow)).toMatchObject({ closedReport: false, ts: at(18), window: win })
  })

  test('sau giờ chốt: việc đã có trong báo cáo hôm nay thì sửa báo cáo ấy, việc mới thì sang báo cáo mai', () => {
    const closed = place(at(18, 30), slow)
    expect(closed).toEqual({ closedReport: true, ts: win.end, window: win })
    expect(closed.ts > closed.window.start && closed.ts <= closed.window.end).toBe(true)
    expect(place(at(18, 30), null)).toEqual({ closedReport: false, ts: at(18, 30), window: dailyWindow('2026-12-25', '18:00') })
  })

  test('ghi thử: mới / cập nhật / người dùng đã xoá / đủ trần', () => {
    const fixed = note('slow pages', { status: 'fixed', ts: at(12) })
    expect(planDailyWork([], fixed)).toMatchObject({ ok: true, updated: false })
    expect(planDailyWork([note('slow pages', { result: 'r' })], fixed)).toMatchObject({ ok: true, updated: true, item: { status: 'fixed', result: 'r' } })
    expect(planDailyWork([note('slow pages'), note('slow pages', { by: null, removed: true, ts: at(11) })], fixed)).toEqual({ ok: false, reason: 'removed' })
    const full = Array.from({ length: DAILY_WORK_MAX_ITEMS }, (_, i) => note(`topic ${i}`))
    expect(planDailyWork(full, fixed)).toEqual({ ok: false, reason: 'full' })
    expect(planDailyWork(full, note('topic 3', { status: 'fixed' }))).toMatchObject({ ok: true, updated: true })
  })
})

describe('Báo cáo viết theo đầu việc', () => {
  const mcp = (h: number, host: string, ...samples: string[]): DailyActivityEntry => ({
    ts: at(h),
    kind: 'mcp',
    hostLabels: host ? [host] : [],
    detail: 'claude-code 2.1.0',
    samples
  })
  const entries = [
    mcp(9, 'db-01', 'mysql -e "SHOW PROCESSLIST"'),
    mcp(10, 'app-01', 'tail -n 50 /var/log/httpd/error_log'),
    mcp(11, 'app-02', 'tail -n 50 /var/log/httpd/error_log'),
    mcp(12, 'web-09', 'df -h')
  ]
  const works = mergeDailyWorks([
    note('table locks on db-01', { status: 'fixed', result: 'a monitoring query held the lock', hostLabels: ['db-01'] }),
    note('proxy errors on app-01–02', { ts: at(11), status: 'proposed', hostLabels: ['app-01', 'app-02'] })
  ])

  test('đầu việc đứng trước, máy đã nằm trong đầu việc không có dòng riêng, phần còn lại vào "Ngoài ra"', () => {
    const d = buildDailyReportData(entries, win, 'en', works)
    expect(d.summary).toEqual([
      'Investigate and fix table locks on db-01: a monitoring query held the lock.',
      'Investigate proxy errors on app-01–02 and propose fixes.',
      'Also: MCP check of web-09 (checked disk usage).'
    ])
    expect(d.works).toEqual(works)
    expect(d.activities).toHaveLength(4)
  })

  test('mọi máy đều nằm trong đầu việc thì không có dòng "Ngoài ra"', () => {
    expect(buildDailyReportData(entries.slice(0, 3), win, 'en', works).summary).toHaveLength(2)
  })

  test('không có đầu việc: vẫn tối đa 4 dòng theo máy, tên trợ lý không kèm số phiên bản', () => {
    const d = buildDailyReportData([...entries, mcp(13, 'app-07', 'uptime')], win, 'vi')
    expect(d.works).toBeUndefined()
    expect(d.summary).toHaveLength(4)
    expect(d.summary.join(' ')).toContain('Nhờ claude-code (MCP) kiểm tra')
    expect(d.summary.join(' ')).not.toContain('2.1.0')
  })

  test('nhiều đầu việc: tối đa 8 dòng, chừa một dòng cho phần còn lại', () => {
    const many = mergeDailyWorks(Array.from({ length: 12 }, (_, i) => note(`topic ${i}`, { ts: at(9, i) })))
    const lines = buildDailyReportData(entries, win, 'en', many).summary
    expect(lines).toHaveLength(8)
    expect(lines[7]).toMatch(/^Also: /)
  })

  test('lời nhắn AI: đưa đầu việc lên trước, đòi viết theo việc và giữ trạng thái', () => {
    const d = buildDailyReportData(entries, win, 'en', works)
    const p = dailyAiPrompt(d.activities, d.stats, 'en', () => '09:00', works)
    expect(p.system).toContain('Organize it by piece of work')
    expect(p.system).toContain('one line per piece of work, at most 8 lines, in English')
    expect(p.input).toContain('- Investigate and fix table locks on db-01: a monitoring query held the lock. | servers: db-01')
    expect(p.input.indexOf('Recorded work items:')).toBeLessThan(p.input.indexOf('Activities:'))
    const without = dailyAiPrompt(d.activities, d.stats, 'en', () => '09:00')
    expect(without.system).toContain('exactly 3 or 4 lines in English')
    expect(without.input).not.toContain('Recorded work items')
  })

  test('bản rút gọn bằng AI: có đầu việc thì bắt giữ đủ và giữ trạng thái', () => {
    const d = buildDailyReportData(entries, win, 'en', works)
    const p = dailyShortPrompt(d, { shortSamples: '', shortInstructions: '' }, 'en')
    expect(p.system).toContain('cover every one of them')
    expect(p.input).toContain('Recorded work items:\n- Investigate and fix table locks on db-01')
    expect(p.input).not.toContain('SHOW PROCESSLIST')
    expect(dailyShortPrompt({ ...d, works: undefined }, { shortSamples: '', shortInstructions: '' }, 'en').system).not.toContain('cover every one')
  })
})
