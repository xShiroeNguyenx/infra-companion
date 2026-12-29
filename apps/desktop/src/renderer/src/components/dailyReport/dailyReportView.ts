import {
  dailyCutoff,
  dailyReportMarkdown,
  dateKeyToLocalDate,
  localDateKey,
  shiftDateKey,
  type DailyActivity,
  type DailyActivityKind,
  type DailyAiIssue,
  type DailyReportDto,
  type DailyReportListItem
} from '@infra/shared'
import type { I18nKey } from '../../i18n'
import type { MonGlyphId } from '../MonitorGlyphs'

/** Phần hiển thị của Báo cáo hằng ngày: nhãn, icon, định dạng ngày — không có state. */

export const KIND_LABEL: Record<DailyActivityKind, I18nKey> = {
  terminal: 'drep.kind.terminal',
  commands: 'drep.kind.commands',
  sftp: 'drep.kind.sftp',
  'remote-desktop': 'drep.kind.remoteDesktop',
  bulk: 'drep.kind.bulk',
  job: 'drep.kind.job',
  processes: 'drep.kind.processes',
  services: 'drep.kind.services',
  logs: 'drep.kind.logs',
  docker: 'drep.kind.docker',
  'db-locks': 'drep.kind.dbLocks',
  disk: 'drep.kind.disk',
  cron: 'drep.kind.cron',
  updates: 'drep.kind.updates',
  replication: 'drep.kind.replication',
  inventory: 'drep.kind.inventory',
  security: 'drep.kind.security',
  'key-rotate': 'drep.kind.keyRotate',
  'folder-sync': 'drep.kind.folderSync',
  plugin: 'drep.kind.plugin',
  'ai-chat': 'drep.kind.aiChat',
  mcp: 'drep.kind.mcp',
  setup: 'drep.kind.setup',
  hosts: 'drep.kind.hosts'
}

/** Vì sao AI không viết được tóm tắt dù đã bật. */
export const AI_ISSUE_TEXT: Record<DailyAiIssue, I18nKey> = {
  'not-configured': 'drep.issueNotConfigured',
  'codex-missing': 'drep.issueCodexMissing',
  'codex-login': 'drep.issueCodexLogin',
  'codex-model': 'drep.issueCodexModel',
  'codex-limit': 'drep.issueCodexLimit',
  failed: 'drep.issueFailed',
  empty: 'drep.issueEmpty'
}

export const KIND_GLYPH: Record<DailyActivityKind, MonGlyphId> = {
  terminal: 'term',
  commands: 'term',
  sftp: 'folder',
  'remote-desktop': 'external',
  bulk: 'bolt',
  job: 'calendar',
  processes: 'cpu',
  services: 'layers',
  logs: 'list',
  docker: 'server',
  'db-locks': 'lock',
  disk: 'disk',
  cron: 'clock',
  updates: 'download',
  replication: 'refresh',
  inventory: 'grid',
  security: 'shield',
  'key-rotate': 'lock',
  'folder-sync': 'folder',
  plugin: 'spark',
  'ai-chat': 'agent',
  mcp: 'webhook',
  setup: 'gear',
  hosts: 'plus'
}

/** Màu ô icon theo nhóm việc (các biến màu theme đều có sẵn). */
export function kindTone(kind: DailyActivityKind): string {
  if (kind === 'security' || kind === 'key-rotate' || kind === 'db-locks') return 'border-danger/40 bg-danger/10 text-danger'
  if (kind === 'terminal' || kind === 'commands' || kind === 'sftp' || kind === 'remote-desktop')
    return 'border-[var(--tone-blue)]/40 bg-[var(--tone-blue)]/10 text-[var(--tone-blue)]'
  if (kind === 'plugin' || kind === 'ai-chat' || kind === 'mcp') return 'border-accent/40 bg-accent-soft/40 text-accent'
  return 'border-success/40 bg-success/10 text-success'
}

export type DailyLang = 'vi' | 'en' | 'ja'

const LOCALE: Record<DailyLang, string> = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' }

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s)

export function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** "Thứ Năm, 24/12/2026" — tiêu đề báo cáo. */
export function longDate(key: string, lang: DailyLang): string {
  return cap(new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(dateKeyToLocalDate(key)))
}

/** "24/12/2026" — dùng trong tiêu đề Markdown. */
export function shortDate(key: string, lang: DailyLang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric' }).format(dateKeyToLocalDate(key))
}

/** "Tháng 12, 2026" — thanh chuyển tháng. `month` = 'YYYY-MM'. */
export function monthLabel(month: string, lang: DailyLang): string {
  return cap(new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', year: 'numeric' }).format(dateKeyToLocalDate(`${month}-01`)))
}

export function weekdayShort(key: string, lang: DailyLang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'short' }).format(dateKeyToLocalDate(key))
}

/** Hôm nay / Hôm qua / thứ trong tuần. */
export function relativeDay(key: string, now: number, lang: DailyLang, t: (k: I18nKey) => string): string {
  const today = localDateKey(now)
  if (key === today) return t('drep.today')
  if (key === shiftDateKey(today, -1)) return t('drep.yesterday')
  return cap(new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long' }).format(dateKeyToLocalDate(key)))
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y!, m! - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Báo cáo chưa đủ khung (bấm "Tạo ngay" giữa ngày) — tới giờ chốt sẽ tự làm mới. */
export function isPartial(report: Pick<DailyReportDto, 'dateKey' | 'windowEnd'>, time: string): boolean {
  return report.windowEnd < dailyCutoff(report.dateKey, time)
}

/** Lọc danh sách: có ô tìm thì tìm trên mọi tháng (dòng tóm tắt đầu + nhãn loại việc), không thì theo tháng. */
export function filterReports(
  list: readonly DailyReportListItem[],
  query: string,
  month: string,
  kindText: (kind: DailyActivityKind) => string
): DailyReportListItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return list.filter((r) => r.dateKey.startsWith(month))
  return list.filter(
    (r) => r.firstLine.toLowerCase().includes(q) || r.dateKey.includes(q) || r.topKinds.some((k) => kindText(k).toLowerCase().includes(q))
  )
}

export function activityName(a: Pick<DailyActivity, 'kind' | 'detail'>, t: (k: I18nKey) => string): string {
  const label = t(KIND_LABEL[a.kind])
  if (!a.detail) return label
  // Lệnh gõ tay: chi tiết là tên công cụ — hiện ở dòng phụ thì gọn hơn
  if (a.kind === 'commands') return label
  return `${label}: ${a.detail}`
}

export function hostsText(labels: readonly string[], max = 3): string {
  if (labels.length <= max) return labels.join(', ')
  return `${labels.slice(0, max).join(', ')} +${labels.length - max}`
}

export function reportMarkdown(report: DailyReportDto, lang: DailyLang, t: (k: I18nKey, p?: Record<string, string | number>) => string): string {
  return dailyReportMarkdown(report, {
    title: t('drep.mdTitle', { date: shortDate(report.dateKey, lang) }),
    summaryHeading: t('drep.summaryTitle'),
    activitiesHeading: t('drep.activityTitle'),
    kindLabel: (k) => t(KIND_LABEL[k]),
    time: hhmm,
    hosts: (l) => hostsText(l, 10)
  })
}
