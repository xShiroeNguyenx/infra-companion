import type { DailyReportLang } from './dailyReport'
import { redactOutput } from './mcp'

/**
 * "Đầu việc" của Báo cáo hằng ngày: MỘT việc đã làm (chủ đề + trạng thái + kết quả), không phải một
 * máy hay một lệnh. Đây là thứ người dùng nộp được cho người khác đọc.
 *
 * App chỉ thấy lệnh chạy trên từng máy nên không tự suy ra được chủ đề hay "đã sửa xong chưa". Hai
 * nguồn biết điều đó: trợ lý AI đang làm việc cùng người dùng (ghi qua công cụ MCP `log_work`) và
 * chính người dùng (thêm / sửa ngay trong báo cáo).
 *
 * Tiêu đề là cụm danh từ ("table locks on db-01"), động từ do app ghép theo trạng thái — nhờ vậy đổi
 * "điều tra" thành "điều tra và sửa" chỉ là một lần bấm, không phải viết lại câu.
 */

export const DAILY_WORK_STATUSES = ['investigated', 'proposed', 'fixed', 'checked', 'done'] as const
export type DailyWorkStatus = (typeof DAILY_WORK_STATUSES)[number]

export interface DailyWorkItem {
  /** Khoá nối các lần ghi của cùng một việc (tiêu đề gốc đã chuẩn hoá). Người dùng đổi tiêu đề thì khoá giữ nguyên. */
  key: string
  title: string
  status: DailyWorkStatus
  /** Nguyên nhân / kết quả, một câu ngắn. */
  result: string | null
  hostLabels: string[]
  /** Ngôn ngữ của tiêu đề — động từ ghép theo đúng ngôn ngữ này. */
  lang: DailyReportLang
  /** Trợ lý AI đã ghi; null = người dùng tự thêm. */
  by: string | null
  firstTs: number
  updatedTs: number
  /** Người dùng đã đổi tiêu đề: lần ghi sau của trợ lý không đè lại. */
  titleEdited?: boolean
}

/** Một lần ghi / sửa / xoá, nằm trong nhật ký. Ghép các lần theo `key` ra danh sách đầu việc. */
export interface DailyWorkEntry {
  ts: number
  key: string
  title: string
  status: DailyWorkStatus
  /** null = không nói tới (giữ kết quả cũ); '' = xoá kết quả. */
  result: string | null
  hostLabels: string[]
  lang: DailyReportLang
  /** Tên trợ lý AI; null = chính người dùng. */
  by: string | null
  removed?: boolean
}

/** Người dùng thêm (`key` null) / sửa / xoá một đầu việc trong báo cáo. */
export interface DailyWorkEdit {
  key: string | null
  title: string
  status: DailyWorkStatus
  result: string
  removed?: boolean
}

export const DAILY_WORK_TITLE_MAX = 140
export const DAILY_WORK_RESULT_MAX = 300
/** Trần số đầu việc một ngày: báo cáo dài hơn thì không ai đọc, và trợ lý ghi lặp cũng không làm phình vault. */
export const DAILY_WORK_MAX_ITEMS = 30
const MAX_LABELS = 50

export function isDailyWorkStatus(value: unknown): value is DailyWorkStatus {
  return typeof value === 'string' && (DAILY_WORK_STATUSES as readonly string[]).includes(value)
}

/** Một dòng chữ sạch: bỏ ký tự điều khiển, gộp khoảng trắng, che thứ trông như bí mật. */
function cleanLine(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return redactOutput(raw.replace(/[\u0000-\u001f\u007f]/g, ' ')).text.replace(/\s+/g, ' ').trim()
}

const LEADING_VERB: Record<'investigate' | 'fix' | 'check', RegExp> = {
  investigate: /^(?:investigat(?:e|ed|ing)(?:\s+(?:and|&)\s+fix(?:ed)?)?|điều tra(?:\s+(?:và|&)\s+(?:sửa|fix))?)\s+/iu,
  fix: /^(?:fix(?:ed|ing)?|sửa|đã sửa)\s+/iu,
  check: /^(?:check(?:ed|ing)?|kiểm tra)\s+/iu
}

/**
 * Làm sạch tiêu đề. Trợ lý (hay người dùng) lỡ viết sẵn động từ ("Investigate slow pages") thì bỏ,
 * kẻo ghép ra "Investigate Investigate slow pages". Chỉ bỏ động từ trùng nghĩa với trạng thái:
 * "check constraint error" ở trạng thái "đã sửa" vẫn nguyên.
 */
export function cleanDailyWorkTitle(raw: unknown, status: DailyWorkStatus): string {
  let title = cleanLine(raw)
    .replace(/^\s*[-*•·]\s+/, '')
    .replace(/[.。]+$/, '')
  if (status === 'investigated' || status === 'proposed' || status === 'fixed') title = title.replace(LEADING_VERB.investigate, '')
  if (status === 'fixed') title = title.replace(LEADING_VERB.fix, '')
  if (status === 'checked') title = title.replace(LEADING_VERB.check, '')
  return title.trim().slice(0, DAILY_WORK_TITLE_MAX)
}

export function cleanDailyWorkResult(raw: unknown): string {
  return cleanLine(raw).slice(0, DAILY_WORK_RESULT_MAX)
}

/** Khoá không phụ thuộc động từ: "Check slow pages" rồi "Fix slow pages" vẫn là một việc. */
export function dailyWorkKey(title: string): string {
  const plain = title.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  const bare = plain.replace(LEADING_VERB.investigate, '').replace(LEADING_VERB.fix, '').replace(LEADING_VERB.check, '')
  return bare.slice(0, DAILY_WORK_TITLE_MAX)
}

function cleanLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const l of raw) {
    const label = typeof l === 'string' ? l.trim().slice(0, 120) : ''
    if (label && !out.includes(label)) out.push(label)
    if (out.length >= MAX_LABELS) break
  }
  return out
}

const langOf = (raw: unknown): DailyReportLang => (raw === 'en' || raw === 'ja' ? raw : 'vi')
const byOf = (raw: unknown): string | null => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 60) : null)

/** Đọc một lần ghi (từ nhật ký đã giải mã, hoặc sắp ghi). Không dùng được → null. */
export function cleanDailyWorkEntry(raw: unknown): DailyWorkEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.ts !== 'number' || !Number.isFinite(r.ts) || !isDailyWorkStatus(r.status)) return null
  const title = cleanDailyWorkTitle(r.title, r.status)
  const key = typeof r.key === 'string' && r.key.trim() ? dailyWorkKey(r.key) : dailyWorkKey(title)
  if (!title || !key) return null
  return {
    ts: r.ts,
    key,
    title,
    status: r.status,
    result: typeof r.result === 'string' ? cleanDailyWorkResult(r.result) : null,
    hostLabels: cleanLabels(r.hostLabels),
    lang: langOf(r.lang),
    by: byOf(r.by),
    ...(r.removed === true ? { removed: true } : {})
  }
}

/** Đọc danh sách đầu việc lưu trong báo cáo (báo cáo cũ không có → rỗng). */
export function cleanDailyWorks(raw: unknown): DailyWorkItem[] {
  if (!Array.isArray(raw)) return []
  const out: DailyWorkItem[] = []
  for (const item of raw as Array<Record<string, unknown> | null>) {
    const e = item ? cleanDailyWorkEntry({ ...item, ts: item.updatedTs }) : null
    if (!e || out.some((w) => w.key === e.key)) continue
    out.push({
      key: e.key,
      title: e.title,
      status: e.status,
      result: e.result || null,
      hostLabels: e.hostLabels,
      lang: e.lang,
      by: e.by,
      firstTs: typeof item!.firstTs === 'number' ? item!.firstTs : e.ts,
      updatedTs: e.ts,
      ...(item!.titleEdited === true ? { titleEdited: true } : {})
    })
    if (out.length >= DAILY_WORK_MAX_ITEMS) break
  }
  return out
}

/** Áp một lần ghi vào danh sách. Trả danh sách mới, không sửa danh sách cũ. */
export function applyDailyWork(items: readonly DailyWorkItem[], e: DailyWorkEntry): DailyWorkItem[] {
  if (e.removed) return items.filter((w) => w.key !== e.key)
  const cur = items.find((w) => w.key === e.key)
  if (!cur) {
    if (items.length >= DAILY_WORK_MAX_ITEMS) return [...items]
    return [
      ...items,
      {
        key: e.key,
        title: e.title,
        status: e.status,
        result: e.result || null,
        hostLabels: e.hostLabels,
        lang: e.lang,
        by: e.by,
        firstTs: e.ts,
        updatedTs: e.ts
      }
    ]
  }
  const byUser = e.by === null
  const keepTitle = !byUser && cur.titleEdited === true
  const next: DailyWorkItem = {
    ...cur,
    title: keepTitle ? cur.title : e.title,
    lang: keepTitle ? cur.lang : e.lang,
    status: e.status,
    result: e.result === null ? cur.result : e.result || null,
    hostLabels: e.hostLabels.length > 0 ? cleanLabels([...cur.hostLabels, ...e.hostLabels]) : cur.hostLabels,
    by: cur.by ?? e.by,
    updatedTs: Math.max(cur.updatedTs, e.ts),
    ...(byUser && e.title !== cur.title ? { titleEdited: true } : {})
  }
  return items.map((w) => (w === cur ? next : w))
}

/**
 * Các lần ghi (đã theo thứ tự thời gian) → danh sách đầu việc. Việc người dùng đã xoá thì trợ lý ghi
 * lại cũng không hiện nữa; chỉ chính người dùng thêm lại được.
 */
export function mergeDailyWorks(entries: readonly DailyWorkEntry[]): DailyWorkItem[] {
  const dropped = new Set<string>()
  let items: DailyWorkItem[] = []
  for (const e of entries) {
    if (e.by === null) {
      if (e.removed) dropped.add(e.key)
      else dropped.delete(e.key)
    } else if (dropped.has(e.key)) continue
    items = applyDailyWork(items, e)
  }
  return items
}

const upperFirst = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s)

/** Một đầu việc thành một câu nộp được: "Investigate and fix table locks on db-01". */
export function dailyWorkLine(w: Pick<DailyWorkItem, 'title' | 'status' | 'lang'>): string {
  const t = w.title
  if (w.status === 'done') return upperFirst(t)
  if (w.lang === 'ja') {
    return { investigated: `${t}の調査`, proposed: `${t}の調査と修正案の提示`, fixed: `${t}の調査・修正`, checked: `${t}の確認` }[w.status]
  }
  if (w.lang === 'en') {
    return {
      investigated: `Investigate ${t}`,
      proposed: `Investigate ${t} and propose fixes`,
      fixed: `Investigate and fix ${t}`,
      checked: `Check ${t}`
    }[w.status]
  }
  return {
    investigated: `Điều tra ${t}`,
    proposed: `Điều tra ${t} và đề xuất cách sửa`,
    fixed: `Điều tra và sửa ${t}`,
    checked: `Kiểm tra ${t}`
  }[w.status]
}

/** Câu trong phần tóm tắt: thêm nguyên nhân / kết quả nếu có. */
export function dailyWorkSummaryLine(w: Pick<DailyWorkItem, 'title' | 'status' | 'lang' | 'result'>): string {
  const line = dailyWorkLine(w)
  const end = w.lang === 'ja' ? '。' : '.'
  if (!w.result) return `${line}${end}`
  const result = w.result.replace(/[.。]+$/, '')
  return `${line}${w.lang === 'ja' ? '：' : ': '}${result}${end}`
}

/** Bản dán được ngay vào timesheet: mỗi đầu việc một gạch đầu dòng, không kèm kết quả, không cần AI. */
export function dailyWorkText(works: readonly DailyWorkItem[]): string {
  return works.map((w) => `- ${dailyWorkLine(w)}${w.lang === 'ja' ? '' : '.'}`).join('\n')
}
