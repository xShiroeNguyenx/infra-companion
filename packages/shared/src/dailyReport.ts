/**
 * Báo cáo hằng ngày: cuối mỗi ngày (giờ người dùng đặt) app gom những việc đã làm trên tool thành
 * một báo cáo ngắn 3–4 dòng và lưu lại lịch sử. Dữ liệu dùng chung main ↔ renderer (renderer không
 * import `@infra/core`).
 *
 * Báo cáo ngày D gom việc trong khung (giờ chốt ngày D-1, giờ chốt ngày D] — khung nối tiếp nhau
 * nên làm việc sau giờ chốt thì vào báo cáo hôm sau, không rơi mất.
 *
 * Chỉ có việc NGƯỜI DÙNG chủ động làm (kể cả nhờ trợ lý AI qua MCP kiểm một server). Việc app tự
 * chạy — cảnh báo của giám sát, job hẹn giờ tới giờ tự chạy — không vào báo cáo.
 *
 * Báo cáo phải nói được VIỆC CỤ THỂ ("xem log httpd/error_log, khởi động lại httpd trên app-01"), nên
 * lệnh được đọc để suy ra việc. Lệnh luôn đi qua bộ che mật khẩu (`redactCommand`) trước khi vào báo
 * cáo — mật khẩu gõ inline, token, header xác thực không bao giờ có mặt. Báo cáo nằm mã hoá trong vault.
 */

import type { DailyWorkItem } from './dailyWork'

export type DailyActivityKind =
  | 'terminal'
  | 'commands'
  | 'sftp'
  | 'remote-desktop'
  | 'bulk'
  | 'job'
  | 'processes'
  | 'services'
  | 'logs'
  | 'docker'
  | 'db-locks'
  | 'disk'
  | 'cron'
  | 'updates'
  | 'replication'
  | 'inventory'
  | 'security'
  | 'key-rotate'
  | 'folder-sync'
  | 'plugin'
  | 'ai-chat'
  | 'mcp'
  | 'setup'
  | 'hosts'

export const DAILY_ACTIVITY_KINDS: readonly DailyActivityKind[] = [
  'terminal',
  'commands',
  'sftp',
  'remote-desktop',
  'bulk',
  'job',
  'processes',
  'services',
  'logs',
  'docker',
  'db-locks',
  'disk',
  'cron',
  'updates',
  'replication',
  'inventory',
  'security',
  'key-rotate',
  'folder-sync',
  'plugin',
  'ai-chat',
  'mcp',
  'setup',
  'hosts'
]

/** Một lần làm việc thô (nhật ký hoặc đọc từ bảng sẵn có). */
export interface DailyActivityEntry {
  ts: number
  kind: DailyActivityKind
  /** Tên host lúc đó (chép lại, host bị xoá vẫn đọc được báo cáo). */
  hostLabels: string[]
  /** Tên plugin / tên job / chữ đầu của lệnh… null = không có. Không bao giờ là nguyên lệnh. */
  detail: string | null
  /** Số lần gộp sẵn trong một bản ghi (vd 42 lệnh). Mặc định 1. */
  count?: number
  /** Số lần thất bại trong `count` (lệnh exit ≠ 0, job lỗi). */
  failed?: number
  /**
   * Nội dung cụ thể: lệnh ĐÃ CHE mật khẩu, câu hỏi gửi AI. Dùng để suy ra việc đã làm (`work`) và
   * hiện vài mẫu trong danh sách hoạt động.
   */
  samples?: string[]
}

/** Một việc cụ thể suy ra từ lệnh hoặc từ công cụ đã mở — câu chữ dựng lúc tóm tắt, theo ngôn ngữ. */
export interface DailyWorkStep {
  verb: string
  /** File log, tên dịch vụ, gói… null = không có. */
  target: string | null
}

/** Một dòng "Hoạt động trong ngày": các lần cùng loại + cùng chi tiết gộp lại. */
export interface DailyActivity {
  kind: DailyActivityKind
  detail: string | null
  firstTs: number
  lastTs: number
  count: number
  failed: number
  hostLabels: string[]
  /** Vài mẫu cụ thể (lệnh đã che, câu hỏi AI). Báo cáo cũ không có. */
  samples?: string[]
  /** Việc cụ thể suy ra được, đã bỏ trùng, theo thứ tự làm. Báo cáo cũ không có. */
  work?: DailyWorkStep[]
}

export interface DailyReportStats {
  activities: number
  hosts: number
  commands: number
  failedCommands: number
}

export interface DailyReportData {
  /** Vài dòng tóm tắt (người dùng sửa được). Có đầu việc thì mỗi đầu việc là một dòng, đứng trước. */
  summary: string[]
  /** Đầu việc do trợ lý AI ghi qua MCP hoặc người dùng tự thêm. Báo cáo cũ không có. */
  works?: DailyWorkItem[]
  activities: DailyActivity[]
  stats: DailyReportStats
  /** Tóm tắt lúc tạo do đâu viết. */
  summarySource: 'rules' | 'ai'
  /** Đã bật nhờ AI viết mà AI không viết được: lý do, để màn hình nói ra thay vì lặng lẽ dùng tóm tắt tự động. */
  aiIssue?: DailyAiIssue
  /** Ngôn ngữ của tóm tắt lúc tạo. */
  lang: DailyReportLang
  /** Bản rút gọn theo văn phong của người dùng (dán vào timesheet / logtime). Chỉ có khi đã bấm tạo. */
  short?: DailyShortVersion
}

/** AI viết báo cáo: theo Cài đặt AI chung của app, hay luôn dùng Codex CLI đang đăng nhập trong app. */
export type DailyAiEngine = 'provider' | 'codex'

export const DAILY_AI_ISSUES = ['not-configured', 'codex-missing', 'codex-login', 'codex-model', 'codex-limit', 'failed', 'empty'] as const
export type DailyAiIssue = (typeof DAILY_AI_ISSUES)[number]

/** Bản rút gọn của một báo cáo — AI viết theo mẫu văn phong của người dùng, người dùng sửa được. */
export interface DailyShortVersion {
  text: string
  createdAt: number
  /** Người dùng đã tự sửa. */
  edited: boolean
}

export type DailyReportLang = 'vi' | 'en' | 'ja'

export interface DailyReportDto {
  id: string
  /** 'YYYY-MM-DD' theo giờ máy. */
  dateKey: string
  windowStart: number
  windowEnd: number
  /** true = tự tạo đúng giờ; false = người dùng bấm "Tạo ngay". */
  auto: boolean
  /** Người dùng đã sửa tóm tắt — tự tạo lại sẽ không ghi đè. */
  edited: boolean
  createdAt: number
  updatedAt: number
  data: DailyReportData
}

export interface DailyReportListItem {
  id: string
  dateKey: string
  activityCount: number
  /** Tên vài loại việc nổi bật nhất, cho dòng phụ trong danh sách. */
  topKinds: DailyActivityKind[]
  /** Dòng tóm tắt đầu tiên, để tìm kiếm / hiện xem trước. */
  firstLine: string
  edited: boolean
}

export interface DailyReportSettings {
  enabled: boolean
  /** 'HH:MM' 24 giờ, giờ máy. */
  time: string
  /** Nhờ AI đã cấu hình viết tóm tắt (gửi danh sách việc và lệnh đã che lên nhà cung cấp AI). */
  aiSummary: boolean
  /** AI nào viết — dùng cho cả tóm tắt lẫn bản rút gọn. */
  aiEngine: DailyAiEngine
  /** Vài mục timesheet / logtime cũ của người dùng — mẫu văn phong cho bản rút gọn. */
  shortSamples: string
  /** Yêu cầu thêm cho bản rút gọn ("tiếng Anh, một dòng, nối bằng +"). */
  shortInstructions: string
  /** Cho trợ lý AI nối qua MCP ghi đầu việc vào báo cáo (công cụ `log_work`). */
  workNotes: boolean
  /** Ngôn ngữ của tóm tắt, đầu việc và bản để nộp; 'ui' = theo giao diện. */
  workLang: DailyWorkLang
}

export type DailyWorkLang = 'ui' | DailyReportLang

export const DAILY_REPORT_DEFAULT_SETTINGS: DailyReportSettings = {
  enabled: true,
  time: '18:00',
  aiSummary: false,
  aiEngine: 'provider',
  shortSamples: '',
  shortInstructions: '',
  workNotes: true,
  workLang: 'ui'
}

/** Trần độ dài mẫu văn phong / yêu cầu thêm / bản rút gọn. */
export const DAILY_SHORT_SAMPLES_MAX = 3000
export const DAILY_SHORT_INSTRUCTIONS_MAX = 500
export const DAILY_SHORT_TEXT_MAX = 1500
/** Số dòng tối đa của bản rút gọn. */
export const DAILY_SHORT_MAX_LINES = 8

/** Số ngày lùi lại tối đa để tạo bù báo cáo bị lỡ (app tắt / vault khoá lúc tới giờ). */
export const DAILY_REPORT_CATCHUP_DAYS = 7
/** Nhật ký thô giữ ngần này ngày; báo cáo thì giữ mãi. */
export const DAILY_ACTIVITY_RETENTION_DAYS = 90
export const DAILY_SUMMARY_MAX_LINES = 8
export const DAILY_SUMMARY_LINE_MAX = 300
/** Độ dài tối đa một mẫu (lệnh / câu hỏi) giữ trong báo cáo. */
export const DAILY_SAMPLE_MAX = 160

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isDailyReportTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value)
}

export function normalizeDailyReportSettings(raw: unknown): DailyReportSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DAILY_REPORT_DEFAULT_SETTINGS.enabled,
    time: isDailyReportTime(r.time) ? r.time : DAILY_REPORT_DEFAULT_SETTINGS.time,
    aiSummary: r.aiSummary === true,
    aiEngine: r.aiEngine === 'codex' ? 'codex' : 'provider',
    shortSamples: cleanDailyFreeText(r.shortSamples, DAILY_SHORT_SAMPLES_MAX),
    shortInstructions: cleanDailyFreeText(r.shortInstructions, DAILY_SHORT_INSTRUCTIONS_MAX),
    workNotes: typeof r.workNotes === 'boolean' ? r.workNotes : DAILY_REPORT_DEFAULT_SETTINGS.workNotes,
    workLang: r.workLang === 'vi' || r.workLang === 'en' || r.workLang === 'ja' ? r.workLang : 'ui'
  }
}

/** Văn bản người dùng nhập (giữ xuống dòng, bỏ ký tự điều khiển khác), cắt theo trần. */
function cleanDailyFreeText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max)
}

/** Làm sạch bản rút gọn (AI viết hoặc người dùng sửa): bỏ dòng trống, tối đa 8 dòng / 1500 ký tự. */
export function cleanDailyShort(raw: unknown): string {
  const lines = cleanDailyFreeText(raw, DAILY_SHORT_TEXT_MAX * 2)
    .split('\n')
    .map((l) => l.replace(/\t/g, ' ').trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(0, DAILY_SHORT_MAX_LINES)
  return lines.join('\n').slice(0, DAILY_SHORT_TEXT_MAX).trim()
}

/** Làm sạch tóm tắt người dùng sửa: bỏ dòng trống, bỏ gạch đầu dòng, tối đa 8 dòng × 300 ký tự. */
export function cleanDailySummary(lines: readonly unknown[]): string[] {
  return lines
    .filter((line): line is string => typeof line === 'string')
    .map((line) =>
      line
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '')
        .trim()
    )
    .filter(Boolean)
    .slice(0, DAILY_SUMMARY_MAX_LINES)
    .map((line) => (line.length > DAILY_SUMMARY_LINE_MAX ? `${line.slice(0, DAILY_SUMMARY_LINE_MAX - 1)}…` : line))
}

/** 'YYYY-MM-DD' của một thời điểm theo giờ máy. */
export function localDateKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** Ngày (giờ máy, 00:00) của một dateKey. */
export function dateKeyToLocalDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

/** dateKey lệch `days` ngày. */
export function shiftDateKey(key: string, days: number): string {
  const d = dateKeyToLocalDate(key)
  d.setDate(d.getDate() + days)
  return localDateKey(d.getTime())
}

/** Giờ chốt của ngày `key` (ms). Tính theo lịch nên đúng cả ngày đổi giờ mùa hè. */
export function dailyCutoff(key: string, time: string): number {
  const d = dateKeyToLocalDate(key)
  const [hh, mm] = (isDailyReportTime(time) ? time : DAILY_REPORT_DEFAULT_SETTINGS.time).split(':').map(Number)
  d.setHours(hh ?? 18, mm ?? 0, 0, 0)
  return d.getTime()
}

/** Khung của báo cáo ngày `key`: (giờ chốt hôm trước, giờ chốt hôm nay]. */
export function dailyWindow(key: string, time: string): { start: number; end: number } {
  return { start: dailyCutoff(shiftDateKey(key, -1), time), end: dailyCutoff(key, time) }
}

/**
 * Markdown của một báo cáo — dùng cho "Sao chép" và "Xuất Markdown". Nhãn của từng loại việc do
 * nơi gọi đưa vào (renderer dịch theo ngôn ngữ đang chọn).
 */
export function dailyReportMarkdown(
  report: Pick<DailyReportDto, 'dateKey' | 'data'>,
  text: {
    title: string
    summaryHeading: string
    activitiesHeading: string
    kindLabel: (kind: DailyActivityKind) => string
    time: (ts: number) => string
    hosts: (labels: string[]) => string
  }
): string {
  const lines = [`# ${text.title}`, '', `## ${text.summaryHeading}`, '']
  for (const line of report.data.summary) lines.push(`- ${line}`)
  if (report.data.activities.length > 0) {
    lines.push('', `## ${text.activitiesHeading}`, '')
    for (const a of report.data.activities) {
      const name = a.detail && (a.kind === 'plugin' || a.kind === 'job' || a.kind === 'mcp') ? `${text.kindLabel(a.kind)}: ${a.detail}` : text.kindLabel(a.kind)
      const target = text.hosts(a.hostLabels)
      lines.push(`- ${text.time(a.firstTs)} · **${name}**${a.count > 1 ? ` ×${a.count}` : ''}${target ? ` · ${target}` : ''}`)
    }
  }
  return `${lines.join('\n')}\n`
}

export interface DailyReportStateDto {
  settings: DailyReportSettings
  /** Đã chọn nhà cung cấp trong Cài đặt AI chưa. */
  aiConfigured: boolean
  /** AI đang chọn có dùng được không (để bật các nút AI). Codex thì luôn true: đăng nhập hay chưa phải mở CLI mới biết. */
  aiReady: boolean
  vaultLocked: boolean
  /** Đang tạo báo cáo (bộ hẹn giờ hoặc nút "Tạo ngay"). */
  generating: boolean
}

/**
 * Lệnh trên dòng terminal lúc bấm Enter, ở phiên CHƯA có shell integration — chỉ khi dòng đó trông
 * đúng là prompt shell: `[deploy@app-01 ~]$ lệnh`, `deploy@app-01:~$ lệnh`, `root@app-01:/# lệnh`,
 * `bash-4.2$ lệnh` (có thể có `(venv) ` phía trước). Không khớp thì null.
 *
 * Đọc từ chữ ĐÃ HIỆN trên màn hình chứ không từ phím gõ: mật khẩu gõ ở `Password:` / `[sudo]
 * password` không được echo nên không bao giờ nằm trên dòng này, và dòng đó cũng không khớp prompt.
 * Nơi gọi vẫn phải cho lệnh qua bộ che (`prepareForStore`) vì mật khẩu có thể nằm ngay trong lệnh.
 */
export function shellPromptCommand(line: string): string | null {
  if (typeof line !== 'string' || line.length > 4000) return null
  const m =
    /^(?:\([^)\n]{1,40}\)\s*)?(?:\[[^\]\n]{1,120}@[^\]\n]{1,120}\]|[\w.-]{1,64}@[\w.-]{1,128}(?::[^\n]{0,200}?)?|(?:ba|z|k)?sh-[\d.]{1,10})\s?[#$]\s+(.+)$/.exec(
      line.replace(/\s+$/, '')
    )
  const command = m?.[1]?.trim() ?? ''
  return command ? command : null
}
