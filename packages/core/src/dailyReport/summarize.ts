import {
  cleanDailySummary,
  DAILY_SUMMARY_MAX_LINES,
  dailyWorkSummaryLine,
  type DailyActivity,
  type DailyActivityEntry,
  type DailyActivityKind,
  type DailyReportData,
  type DailyReportLang,
  type DailyReportStats,
  type DailyWorkItem,
  type DailyWorkStep
} from '@infra/shared'
import { aggregateDailyActivities, dailyReportStats } from './aggregate'
import { addWork, orderWork, workPhrase } from './work'

/**
 * Tóm tắt 3–4 dòng viết bằng luật (không cần AI): mỗi dòng là một đầu việc CỤ THỂ — máy nào, đã làm
 * gì (suy từ lệnh và công cụ đã mở, xem `work.ts`), hỏi AI câu gì, nhờ trợ lý MCP kiểm gì.
 *
 * Có đầu việc ghi sẵn (`DailyWorkItem`: trợ lý AI ghi qua MCP hoặc người dùng tự thêm) thì chúng đứng
 * trước và thay cho các dòng theo máy: người đọc cần biết việc gì, xong chưa — không cần biết file nào.
 *
 * Văn bản sinh ra một lần lúc tạo báo cáo và lưu lại (người dùng sửa được), nên mẫu câu ở đây
 * chứ không ở i18n của renderer. Ngôn ngữ theo giao diện lúc tạo.
 */

/** Tên ngắn của từng loại việc, dùng giữa câu. */
const NOUN: Record<DailyReportLang, Record<DailyActivityKind, string>> = {
  vi: {
    terminal: 'phiên SSH',
    commands: 'lệnh',
    sftp: 'SFTP',
    'remote-desktop': 'màn hình từ xa',
    bulk: 'lệnh hàng loạt',
    job: 'job hẹn giờ',
    processes: 'tiến trình',
    services: 'dịch vụ',
    logs: 'log',
    docker: 'Docker',
    'db-locks': 'khoá DB',
    disk: 'dung lượng đĩa',
    cron: 'cron',
    updates: 'bản vá',
    replication: 'replication',
    inventory: 'kiểm kê',
    security: 'quét bảo mật',
    'key-rotate': 'đổi SSH key',
    'folder-sync': 'đồng bộ thư mục',
    plugin: 'plugin',
    'ai-chat': 'hỏi AI',
    mcp: 'trợ lý AI qua MCP',
    setup: 'cài đặt server',
    hosts: 'thêm host'
  },
  en: {
    terminal: 'SSH sessions',
    commands: 'commands',
    sftp: 'SFTP',
    'remote-desktop': 'remote desktop',
    bulk: 'bulk commands',
    job: 'scheduled jobs',
    processes: 'processes',
    services: 'services',
    logs: 'logs',
    docker: 'Docker',
    'db-locks': 'DB locks',
    disk: 'disk usage',
    cron: 'cron',
    updates: 'patches',
    replication: 'replication',
    inventory: 'inventory',
    security: 'security scan',
    'key-rotate': 'SSH key rotation',
    'folder-sync': 'folder sync',
    plugin: 'plugins',
    'ai-chat': 'AI questions',
    mcp: 'AI assistant over MCP',
    setup: 'server setup',
    hosts: 'new hosts'
  },
  ja: {
    terminal: 'SSH 接続',
    commands: 'コマンド',
    sftp: 'SFTP',
    'remote-desktop': 'リモートデスクトップ',
    bulk: '一括コマンド',
    job: '定期ジョブ',
    processes: 'プロセス',
    services: 'サービス',
    logs: 'ログ',
    docker: 'Docker',
    'db-locks': 'DB ロック',
    disk: 'ディスク使用量',
    cron: 'cron',
    updates: 'パッチ',
    replication: 'レプリケーション',
    inventory: 'インベントリ',
    security: 'セキュリティスキャン',
    'key-rotate': 'SSH 鍵ローテーション',
    'folder-sync': 'フォルダ同期',
    plugin: 'プラグイン',
    'ai-chat': 'AI への質問',
    mcp: 'MCP 経由の AI アシスタント',
    setup: 'サーバー構築',
    hosts: 'ホスト追加'
  }
}

export function dailyKindNoun(kind: DailyActivityKind, lang: DailyReportLang): string {
  return NOUN[lang][kind]
}

function hostList(labels: readonly string[], lang: DailyReportLang, max = 3): string {
  if (labels.length === 0) return ''
  const shown = labels.slice(0, max).join(', ')
  const more = labels.length - max
  if (more <= 0) return shown
  const n = labels.length
  return lang === 'ja' ? `${n} 台（${shown}…）` : lang === 'en' ? `${n} servers (${shown}…)` : `${n} máy (${shown}…)`
}

/** Một "đầu việc" của báo cáo = một dòng tóm tắt: việc tự làm trên một máy, một lượt chạy hàng loạt, một lần nhờ AI… */
interface WorkUnit {
  type: 'host' | 'multi' | 'bulk' | 'mcp' | 'ai'
  hosts: string[]
  who: string | null
  steps: DailyWorkStep[]
  questions: string[]
  failed: number
  /** Có mở phiên SSH mà không ghi được lệnh nào (phiên trước bản có ghi lệnh, hoặc prompt lạ không nhận ra). */
  sessionOnly: boolean
  firstTs: number
}

const MAX_PHRASES = 5
/** Không có đầu việc ghi sẵn: tối đa ngần này dòng theo máy, dài hơn là thành danh sách máy. */
const HOST_LINES = 4

/** Tên trợ lý không kèm số phiên bản: "claude-code 2.1.0" → "claude-code". */
const assistantName = (who: string): string => who.replace(/\s+v?\d[\w.+-]*$/i, '') || who

function unitWeight(u: WorkUnit): number {
  return u.steps.length + u.questions.length * 2 + (u.failed > 0 ? 1 : 0) + (u.sessionOnly ? 0.5 : 0)
}

/** Gom các dòng hoạt động thành đầu việc. */
export function dailyWorkUnits(activities: readonly DailyActivity[]): WorkUnit[] {
  const units = new Map<string, WorkUnit>()
  const get = (key: string, init: () => WorkUnit): WorkUnit => {
    let u = units.get(key)
    if (!u) {
      u = init()
      units.set(key, u)
    }
    return u
  }
  const blank = (type: WorkUnit['type'], hosts: string[], firstTs: number, who: string | null = null): WorkUnit => ({
    type,
    hosts,
    who,
    steps: [],
    questions: [],
    failed: 0,
    sessionOnly: false,
    firstTs
  })
  const hostsWithCommands = new Set(activities.filter((a) => a.kind === 'commands').flatMap((a) => a.hostLabels))

  for (const a of activities) {
    const steps = a.work ?? []
    if (a.kind === 'ai-chat') {
      const key = `ai\u0000${[...a.hostLabels].sort().join('\u0001')}`
      const u = get(key, () => blank('ai', a.hostLabels, a.firstTs))
      u.firstTs = Math.min(u.firstTs, a.firstTs)
      for (const q of a.samples ?? []) if (!u.questions.includes(q) && u.questions.length < 3) u.questions.push(q)
      continue
    }
    if (a.kind === 'mcp') {
      const key = `mcp\u0000${a.detail ?? ''}\u0000${[...a.hostLabels].sort().join('\u0001')}`
      const u = get(key, () => blank('mcp', a.hostLabels, a.firstTs, a.detail))
      u.firstTs = Math.min(u.firstTs, a.firstTs)
      for (const s of steps) addWork(u.steps, s)
      u.failed += a.failed
      continue
    }
    if (a.kind === 'bulk') {
      const key = `bulk\u0000${[...a.hostLabels].sort().join('\u0001')}`
      const u = get(key, () => blank('bulk', a.hostLabels, a.firstTs))
      u.firstTs = Math.min(u.firstTs, a.firstTs)
      for (const s of steps) addWork(u.steps, s)
      u.failed += a.failed
      continue
    }
    if (a.hostLabels.length === 1) {
      const host = a.hostLabels[0]!
      const u = get(`host\u0000${host}`, () => blank('host', [host], a.firstTs))
      u.firstTs = Math.min(u.firstTs, a.firstTs)
      for (const s of steps) addWork(u.steps, s)
      if (a.kind === 'commands') u.failed += a.failed
      if (a.kind === 'terminal' && !hostsWithCommands.has(host)) u.sessionOnly = true
      continue
    }
    // Công cụ chạy trên nhiều máy (hoặc không gắn máy nào): quét bảo mật, kiểm kê, job…
    const key = `multi\u0000${a.kind}\u0000${a.detail ?? ''}\u0000${[...a.hostLabels].sort().join('\u0001')}`
    const u = get(key, () => blank('multi', a.hostLabels, a.firstTs))
    for (const s of steps) addWork(u.steps, s)
    u.failed += a.kind === 'commands' ? 0 : a.failed
  }
  for (const u of units.values()) {
    u.steps = orderWork(u.steps)
    if (u.steps.length > 0) u.sessionOnly = false
  }
  return [...units.values()].filter((u) => u.steps.length > 0 || u.questions.length > 0 || u.sessionOnly || u.type === 'ai' || u.type === 'mcp')
}

function phrases(u: WorkUnit, lang: DailyReportLang): string {
  const sep = lang === 'ja' ? '、' : ', '
  const list = u.steps.slice(0, MAX_PHRASES).map((s) => workPhrase(s, lang))
  const more = u.steps.length - list.length
  let text = list.join(sep)
  if (more > 0) text += lang === 'ja' ? ` ほか ${more} 件` : lang === 'en' ? ` and ${more} more` : ` và ${more} việc khác`
  if (u.failed > 0) text += lang === 'ja' ? `（エラー ${u.failed} 件）` : lang === 'en' ? ` (${u.failed} failed)` : ` (${u.failed} lệnh lỗi)`
  return text
}

const quote = (q: string, lang: DailyReportLang): string => (lang === 'ja' ? `「${q}」` : `“${q}”`)

function unitSentence(u: WorkUnit, lang: DailyReportLang): string {
  const hosts = hostList(u.hosts, lang)
  const end = lang === 'ja' ? '。' : '.'
  const body = phrases(u, lang)
  switch (u.type) {
    case 'ai': {
      const qs = u.questions.map((q) => quote(q, lang)).join(lang === 'ja' ? '、' : '; ')
      if (lang === 'ja') return `${hosts ? `${hosts} について` : ''}AI に質問${qs ? `: ${qs}` : ''}${end}`
      if (lang === 'en') return `Asked AI${hosts ? ` about ${hosts}` : ''}${qs ? `: ${qs}` : ''}${end}`
      return `Hỏi AI${hosts ? ` về ${hosts}` : ''}${qs ? `: ${qs}` : ''}${end}`
    }
    case 'mcp': {
      const what = body || (lang === 'ja' ? 'サーバー情報の確認' : lang === 'en' ? 'looked up server information' : 'xem thông tin máy')
      if (lang === 'ja') return `${u.who ? assistantName(u.who) : 'AI アシスタント'}（MCP）に${hosts ? ` ${hosts} を` : ''}確認させた: ${what}${end}`
      if (lang === 'en') return `Had ${u.who ? assistantName(u.who) : 'an AI assistant'} (MCP) check${hosts ? ` ${hosts}` : ''}: ${what}${end}`
      return `Nhờ ${u.who ? assistantName(u.who) : 'trợ lý AI'} (MCP) kiểm tra${hosts ? ` ${hosts}` : ''}: ${what}${end}`
    }
    case 'bulk':
      if (lang === 'ja') return `${hosts} で一括実行: ${body}${end}`
      if (lang === 'en') return `Bulk run on ${hosts}: ${body}${end}`
      return `Chạy hàng loạt trên ${hosts}: ${body}${end}`
    default: {
      if (u.sessionOnly && u.steps.length === 0) {
        if (lang === 'ja') return `${hosts}: SSH 接続（コマンドは記録されていません）${end}`
        if (lang === 'en') return `${hosts}: SSH session (no commands recorded)${end}`
        return `${hosts}: mở phiên SSH (không ghi nhận được lệnh nào)${end}`
      }
      return hosts ? `${hosts}: ${body}${end}` : `${capitalize(body)}${end}`
    }
  }
}

/** Bản rút gọn của một đầu việc cho dòng "Ngoài ra": vẫn nói máy nào, làm gì, hỏi gì. */
function shortSentence(u: WorkUnit, lang: DailyReportLang): string {
  const hosts = hostList(u.hosts, lang, 2)
  const first = u.steps[0] ? workPhrase(u.steps[0], lang) : ''
  switch (u.type) {
    case 'ai': {
      const q = u.questions[0] ? ` ${quote(u.questions[0], lang)}` : ''
      if (lang === 'ja') return `${hosts ? `${hosts} について` : ''}AI に質問${q}`
      if (lang === 'en') return `asked AI${hosts ? ` about ${hosts}` : ''}${q}`
      return `hỏi AI${hosts ? ` về ${hosts}` : ''}${q}`
    }
    case 'mcp':
      if (lang === 'ja') return `MCP で${hosts ? ` ${hosts} を` : ''}確認${first ? `（${first}）` : ''}`
      if (lang === 'en') return `MCP check${hosts ? ` of ${hosts}` : ''}${first ? ` (${first})` : ''}`
      return `nhờ AI (MCP) kiểm tra${hosts ? ` ${hosts}` : ''}${first ? ` (${first})` : ''}`
    case 'bulk':
      if (lang === 'ja') return `${hosts} で一括実行${first ? `（${first}）` : ''}`
      if (lang === 'en') return `bulk run on ${hosts}${first ? ` (${first})` : ''}`
      return `chạy hàng loạt trên ${hosts}${first ? ` (${first})` : ''}`
    default: {
      const what = first || (u.sessionOnly ? (lang === 'ja' ? 'SSH 接続' : lang === 'en' ? 'SSH session' : 'mở phiên SSH') : '')
      return hosts && what ? `${hosts}: ${what}` : hosts || what
    }
  }
}

function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s
}

/**
 * Tóm tắt bằng luật: mỗi dòng là một đầu việc cụ thể (máy nào, làm gì). Nhiều hơn 4 đầu việc thì 3
 * việc nặng nhất có dòng riêng, phần còn lại gộp vào dòng "Ngoài ra".
 */
export function summarizeDailyRules(
  activities: readonly DailyActivity[],
  _stats: DailyReportStats,
  lang: DailyReportLang,
  works: readonly DailyWorkItem[] = []
): string[] {
  const units = dailyWorkUnits(activities)
  if (works.length > 0) {
    const covered = new Set(works.flatMap((w) => w.hostLabels))
    const rest = units.filter((u) => u.hosts.length === 0 ? u.type !== 'mcp' : u.hosts.some((h) => !covered.has(h)))
    const room = DAILY_SUMMARY_MAX_LINES - (rest.length > 0 ? 1 : 0)
    const lines = works.slice(0, room).map(dailyWorkSummaryLine)
    if (rest.length > 0) lines.push(alsoLine(rest, lang))
    return cleanDailySummary(lines)
  }
  if (units.length === 0) {
    return [lang === 'ja' ? 'ツールでの作業はありませんでした。' : lang === 'en' ? 'No work was done in the tool.' : 'Không có thao tác nào trên tool.']
  }
  const ranked = [...units].sort((a, b) => unitWeight(b) - unitWeight(a) || a.firstTs - b.firstTs)
  const main = units.length <= HOST_LINES ? ranked : ranked.slice(0, HOST_LINES - 1)
  const rest = units.length <= HOST_LINES ? [] : ranked.slice(HOST_LINES - 1)
  const lines = [...main].sort((a, b) => a.firstTs - b.firstTs).map((u) => unitSentence(u, lang))
  if (rest.length > 0) lines.push(alsoLine(rest, lang))
  return cleanDailySummary(lines)
}

/** Dòng "Ngoài ra": vài đầu việc nhỏ còn lại, theo thứ tự làm. */
function alsoLine(rest: readonly WorkUnit[], lang: DailyReportLang): string {
  const bits = [...rest].sort((a, b) => a.firstTs - b.firstTs).slice(0, 4).map((u) => shortSentence(u, lang))
  const more = rest.length - bits.length
  const tail = more > 0 ? (lang === 'ja' ? ` ほか ${more} 件` : lang === 'en' ? ` and ${more} more` : ` và ${more} việc khác`) : ''
  const sep = lang === 'ja' ? '、' : '; '
  return lang === 'ja' ? `その他: ${bits.join(sep)}${tail}。` : lang === 'en' ? `Also: ${bits.join(sep)}${tail}.` : `Ngoài ra: ${bits.join(sep)}${tail}.`
}

/** Dựng phần dữ liệu của một báo cáo từ các lần làm việc thô (tóm tắt bằng luật). */
export function buildDailyReportData(
  entries: readonly DailyActivityEntry[],
  window: { start: number; end: number },
  lang: DailyReportLang,
  works: readonly DailyWorkItem[] = []
): DailyReportData {
  const activities = aggregateDailyActivities(entries, window)
  const stats = dailyReportStats(activities)
  return {
    summary: summarizeDailyRules(activities, stats, lang, works),
    ...(works.length > 0 ? { works: [...works] } : {}),
    activities,
    stats,
    summarySource: 'rules',
    lang
  }
}
