import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  cleanDailyShort,
  cleanDailySummary,
  cleanDailyWorkEntry,
  cleanDailyWorks,
  DAILY_ACTIVITY_RETENTION_DAYS,
  DAILY_AI_ISSUES,
  isDateKey,
  redactCommand,
  DAILY_SAMPLE_MAX,
  type DailyActivity,
  type DailyActivityEntry,
  type DailyReportData,
  type DailyReportDto,
  type DailyReportListItem,
  type DailyReportStats,
  type DailyShortVersion,
  type DailyWorkEntry,
  type DailyWorkItem
} from '@infra/shared'
import { decryptField, encryptField } from '../vault/crypto'
import { commandTool, isDailyActivityKind, topDailyKinds } from './aggregate'

/**
 * Kho của Báo cáo hằng ngày trong vault (bảng của v29) + đọc việc đã làm từ các bảng lịch sử có
 * sẵn (lệnh, kết nối, chat AI, replication, quét bản vá, phân tích log).
 *
 * Mọi thứ đi qua đây đều cần DEK: tên host và chi tiết vẽ ra ai làm gì trên máy nào. Vault khoá thì
 * ném — nơi gọi bỏ qua (nhật ký) hoặc đợi mở khoá (bộ hẹn giờ).
 */

const MAX_ENTRY_LABELS = 50
const DETAIL_MAX = 80
const LIST_CAP = 5000
const MAX_ENTRY_SAMPLES = 20
/** `kind` của đầu việc trong `activity_log`. Không phải `DailyActivityKind`: bản app cũ đọc tới thì bỏ qua. */
const WORK_KIND = 'work-note'

/** Mẫu cụ thể đi vào vault: luôn qua bộ che mật khẩu, bỏ ký tự điều khiển, cắt độ dài. */
function cleanSamples(samples: unknown): string[] {
  if (!Array.isArray(samples)) return []
  const out: string[] = []
  for (const raw of samples) {
    if (typeof raw !== 'string') continue
    const text = redactCommand(raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).text.slice(0, DAILY_SAMPLE_MAX)
    if (text && !out.includes(text)) out.push(text)
    if (out.length >= MAX_ENTRY_SAMPLES) break
  }
  return out
}

interface ReportRow {
  id: string
  date_key: string
  window_start: number
  window_end: number
  activity_count: number
  auto: number
  edited: number
  data_enc: string
  created_at: number
  updated_at: number
}

const REPORT_COLS = 'id, date_key, window_start, window_end, activity_count, auto, edited, data_enc, created_at, updated_at'

function cleanLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) return []
  const out: string[] = []
  for (const l of labels) {
    if (typeof l !== 'string') continue
    const t = l.trim().slice(0, 120)
    if (t && !out.includes(t)) out.push(t)
    if (out.length >= MAX_ENTRY_LABELS) break
  }
  return out
}

function parseLabelsJson(raw: string | null | undefined): string[] {
  try {
    return cleanLabels(JSON.parse(raw ?? '[]'))
  } catch {
    return []
  }
}

function parseShort(raw: unknown): { short?: DailyShortVersion } {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Partial<DailyShortVersion>
  const text = cleanDailyShort(r.text)
  if (!text) return {}
  return { short: { text, createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0, edited: r.edited === true } }
}

function parseWorks(raw: unknown): { works?: DailyWorkItem[] } {
  const works = cleanDailyWorks(raw)
  return works.length > 0 ? { works } : {}
}

function parseData(raw: string | null): DailyReportData | null {
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as Partial<DailyReportData>
    if (!d || !Array.isArray(d.summary) || !Array.isArray(d.activities) || !d.stats) return null
    return {
      summary: cleanDailySummary(d.summary),
      activities: d.activities.filter((a): a is DailyActivity => !!a && isDailyActivityKind(a.kind)),
      stats: d.stats as DailyReportStats,
      summarySource: d.summarySource === 'ai' ? 'ai' : 'rules',
      lang: d.lang === 'en' || d.lang === 'ja' ? d.lang : 'vi',
      ...(d.aiIssue && DAILY_AI_ISSUES.includes(d.aiIssue) ? { aiIssue: d.aiIssue } : {}),
      ...parseWorks(d.works),
      ...parseShort(d.short)
    }
  } catch {
    return null
  }
}

export class DailyReportStore {
  constructor(
    private readonly db: () => DatabaseSync,
    private readonly dek: () => Buffer
  ) {}

  // --- Nhật ký -------------------------------------------------------------------------------

  recordActivity(entry: DailyActivityEntry): void {
    if (!isDailyActivityKind(entry.kind)) throw new Error('Invalid activity kind')
    const dek = this.dek()
    const data = {
      hostLabels: cleanLabels(entry.hostLabels),
      detail: typeof entry.detail === 'string' && entry.detail.trim() ? entry.detail.trim().slice(0, DETAIL_MAX) : null,
      count: Math.max(1, Math.floor(entry.count ?? 1)),
      failed: Math.max(0, Math.floor(entry.failed ?? 0)),
      samples: cleanSamples(entry.samples)
    }
    this.db()
      .prepare('INSERT INTO activity_log (id, ts, kind, data_enc) VALUES (?,?,?,?)')
      .run(randomUUID(), Math.floor(entry.ts), entry.kind, encryptField(dek, JSON.stringify(data)))
  }

  /** Nhật ký trong khung (start, end]. Dòng giải mã không được thì bỏ. */
  listActivity(start: number, end: number): DailyActivityEntry[] {
    const dek = this.dek()
    const rows = this.db()
      .prepare('SELECT ts, kind, data_enc FROM activity_log WHERE ts > ? AND ts <= ? ORDER BY ts LIMIT ?')
      .all(start, end, LIST_CAP) as Array<{ ts: number; kind: string; data_enc: string }>
    const out: DailyActivityEntry[] = []
    for (const r of rows) {
      if (!isDailyActivityKind(r.kind)) continue
      const raw = decryptField(dek, r.data_enc)
      if (!raw) continue
      try {
        const d = JSON.parse(raw) as { hostLabels?: unknown; detail?: unknown; count?: unknown; failed?: unknown; samples?: unknown }
        out.push({
          ts: r.ts,
          kind: r.kind,
          hostLabels: cleanLabels(d.hostLabels),
          detail: typeof d.detail === 'string' ? d.detail : null,
          count: typeof d.count === 'number' ? d.count : 1,
          failed: typeof d.failed === 'number' ? d.failed : 0,
          samples: cleanSamples(d.samples)
        })
      } catch {
        // bỏ dòng hỏng
      }
    }
    return out
  }

  /** Ghi một lần thêm / sửa / xoá đầu việc. Làm sạch và che bí mật trước khi mã hoá. */
  recordWork(entry: DailyWorkEntry): DailyWorkEntry {
    const clean = cleanDailyWorkEntry(entry)
    if (!clean) throw new Error('DAILY_WORK_EMPTY')
    const { ts, ...data } = clean
    this.db()
      .prepare('INSERT INTO activity_log (id, ts, kind, data_enc) VALUES (?,?,?,?)')
      .run(randomUUID(), Math.floor(ts), WORK_KIND, encryptField(this.dek(), JSON.stringify(data)))
    return clean
  }

  /** Các lần ghi đầu việc trong khung (start, end], cũ trước. Cùng một mili giây thì theo thứ tự ghi. */
  listWorkEntries(start: number, end: number): DailyWorkEntry[] {
    const dek = this.dek()
    const rows = this.db()
      .prepare('SELECT ts, data_enc FROM activity_log WHERE kind = ? AND ts > ? AND ts <= ? ORDER BY ts, rowid LIMIT ?')
      .all(WORK_KIND, start, end, LIST_CAP) as Array<{ ts: number; data_enc: string }>
    const out: DailyWorkEntry[] = []
    for (const r of rows) {
      const raw = decryptField(dek, r.data_enc)
      if (!raw) continue
      try {
        const entry = cleanDailyWorkEntry({ ...(JSON.parse(raw) as object), ts: r.ts })
        if (entry) out.push(entry)
      } catch {
        // bỏ dòng hỏng
      }
    }
    return out
  }

  /** Xoá nhật ký cũ hơn 90 ngày. Báo cáo thì giữ. */
  pruneActivity(now = Date.now()): number {
    const before = now - DAILY_ACTIVITY_RETENTION_DAYS * 86_400_000
    const r = this.db().prepare('DELETE FROM activity_log WHERE ts < ?').run(before)
    return Number(r.changes)
  }

  // --- Nguồn có sẵn ------------------------------------------------------------------------

  /**
   * Việc đã làm đọc từ các bảng lịch sử có sẵn trong khung (start, end]. Lệnh lấy kèm bản đã che
   * mật khẩu (để suy ra việc cụ thể); chat AI lấy tiêu đề (câu hỏi), chẩn đoán lấy triệu chứng.
   */
  collectSources(start: number, end: number): DailyActivityEntry[] {
    const db = this.db()
    const dek = this.dek()
    const out: DailyActivityEntry[] = []
    const labelOf = new Map<string, string>()
    for (const h of db.prepare('SELECT id, label FROM hosts').all() as Array<{ id: string; label: string }>) {
      labelOf.set(h.id, h.label)
    }

    for (const r of db
      .prepare('SELECT target, host_id, connected_at FROM history WHERE connected_at > ? AND connected_at <= ?')
      .all(start, end) as Array<{ target: string; host_id: string | null; connected_at: number }>) {
      const label = (r.host_id && labelOf.get(r.host_id)) || r.target
      out.push({ ts: r.connected_at, kind: 'terminal', hostLabels: [label], detail: null })
    }

    for (const r of db
      .prepare(
        'SELECT host_label, command_enc, exit_code, started_at FROM command_history WHERE started_at > ? AND started_at <= ? ORDER BY started_at LIMIT ?'
      )
      .all(start, end, LIST_CAP) as Array<{ host_label: string; command_enc: string; exit_code: number | null; started_at: number }>) {
      const command = decryptField(dek, r.command_enc)
      if (command === null) continue
      out.push({
        ts: r.started_at,
        kind: 'commands',
        hostLabels: r.host_label ? [r.host_label] : [],
        detail: commandTool(command),
        failed: r.exit_code !== null && r.exit_code !== 0 ? 1 : 0,
        samples: cleanSamples([command])
      })
    }

    // Chat AI: tiêu đề là câu hỏi của user — chính là "đã hỏi AI việc gì"
    for (const r of db
      .prepare('SELECT title_enc, host_labels, updated_at FROM ai_chats WHERE updated_at > ? AND updated_at <= ?')
      .all(start, end) as Array<{ title_enc: string; host_labels: string; updated_at: number }>) {
      const title = decryptField(dek, r.title_enc)
      out.push({ ts: r.updated_at, kind: 'ai-chat', hostLabels: parseLabelsJson(r.host_labels), detail: null, samples: cleanSamples(title ? [title] : []) })
    }
    for (const r of db
      .prepare('SELECT host_label, symptom, created_at FROM diagnoses WHERE created_at > ? AND created_at <= ?')
      .all(start, end) as Array<{ host_label: string; symptom: string; created_at: number }>) {
      out.push({ ts: r.created_at, kind: 'ai-chat', hostLabels: r.host_label ? [r.host_label] : [], detail: null, samples: cleanSamples([r.symptom]) })
    }

    for (const r of db
      .prepare('SELECT pair_name, replica_label, master_label, created_at FROM repl_runs WHERE created_at > ? AND created_at <= ?')
      .all(start, end) as Array<{ pair_name: string; replica_label: string; master_label: string; created_at: number }>) {
      out.push({
        ts: r.created_at,
        kind: 'replication',
        hostLabels: cleanLabels([r.master_label, r.replica_label]),
        detail: r.pair_name || null
      })
    }

    for (const r of db
      .prepare('SELECT failed, labels_json, created_at FROM patch_scans WHERE created_at > ? AND created_at <= ?')
      .all(start, end) as Array<{ failed: number; labels_json: string; created_at: number }>) {
      out.push({ ts: r.created_at, kind: 'updates', hostLabels: parseLabelsJson(r.labels_json), detail: null, failed: r.failed > 0 ? 1 : 0 })
    }

    for (const r of db
      .prepare('SELECT host_id, finished_at FROM log_reports WHERE finished_at > ? AND finished_at <= ?')
      .all(start, end) as Array<{ host_id: string; finished_at: number }>) {
      const label = labelOf.get(r.host_id)
      out.push({ ts: r.finished_at, kind: 'logs', hostLabels: label ? [label] : [], detail: null })
    }
    return out
  }

  // --- Báo cáo -----------------------------------------------------------------------------

  /**
   * Lưu báo cáo của một ngày (tạo mới hoặc cập nhật). Báo cáo người dùng đã sửa thì giữ nguyên
   * tóm tắt của họ — chỉ hoạt động và số liệu được làm mới.
   */
  saveReport(input: {
    dateKey: string
    windowStart: number
    windowEnd: number
    auto: boolean
    data: DailyReportData
    now?: number
  }): DailyReportDto {
    if (!isDateKey(input.dateKey)) throw new Error('Invalid date key')
    const db = this.db()
    const dek = this.dek()
    const now = input.now ?? Date.now()
    const current = this.getReport(input.dateKey)
    const base: DailyReportData = current?.edited
      ? { ...input.data, summary: current.data.summary, summarySource: current.data.summarySource, lang: current.data.lang }
      : { ...input.data, summary: cleanDailySummary(input.data.summary) }
    // Bản rút gọn người dùng đã tạo / sửa (có thể đã dán vào logtime) — tạo lại báo cáo không xoá nó
    const data: DailyReportData = current?.data.short ? { ...base, short: current.data.short } : base
    const enc = encryptField(dek, JSON.stringify(data))
    if (current) {
      db.prepare(
        'UPDATE daily_reports SET window_start = ?, window_end = ?, activity_count = ?, auto = ?, data_enc = ?, updated_at = ? WHERE id = ?'
      ).run(input.windowStart, input.windowEnd, data.stats.activities, input.auto ? 1 : 0, enc, now, current.id)
    } else {
      db.prepare(`INSERT INTO daily_reports (${REPORT_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
        randomUUID(),
        input.dateKey,
        input.windowStart,
        input.windowEnd,
        data.stats.activities,
        input.auto ? 1 : 0,
        0,
        enc,
        now,
        now
      )
    }
    return this.getReport(input.dateKey)!
  }

  getReport(dateKey: string): DailyReportDto | null {
    if (!isDateKey(dateKey)) return null
    const row = this.db().prepare(`SELECT ${REPORT_COLS} FROM daily_reports WHERE date_key = ?`).get(dateKey) as
      | ReportRow
      | undefined
    return row ? this.toDto(row) : null
  }

  /** Mọi báo cáo, mới nhất trước. Mỗi ngày một dòng nên vài năm cũng chỉ vài nghìn dòng. */
  listReports(): DailyReportListItem[] {
    const rows = this.db().prepare(`SELECT ${REPORT_COLS} FROM daily_reports ORDER BY date_key DESC`).all() as unknown as ReportRow[]
    const out: DailyReportListItem[] = []
    for (const row of rows) {
      const dto = this.toDto(row)
      if (!dto) continue
      out.push({
        id: dto.id,
        dateKey: dto.dateKey,
        activityCount: row.activity_count,
        topKinds: topDailyKinds(dto.data.activities),
        firstLine: dto.data.summary[0] ?? '',
        edited: dto.edited
      })
    }
    return out
  }

  /** dateKey → windowEnd, cho lịch tạo (không giải mã gì). */
  reportWindows(): Map<string, number> {
    const rows = this.db().prepare('SELECT date_key, window_end FROM daily_reports').all() as Array<{ date_key: string; window_end: number }>
    return new Map(rows.map((r) => [r.date_key, r.window_end]))
  }

  /** Người dùng sửa tóm tắt. Rỗng sau khi làm sạch thì từ chối (báo cáo không có dòng nào là vô nghĩa). */
  updateSummary(dateKey: string, summary: readonly unknown[], now = Date.now()): DailyReportDto {
    const current = this.getReport(dateKey)
    if (!current) throw new Error('DAILY_REPORT_NOT_FOUND')
    const lines = cleanDailySummary(summary)
    if (lines.length === 0) throw new Error('DAILY_REPORT_EMPTY')
    const data: DailyReportData = { ...current.data, summary: lines }
    this.db()
      .prepare('UPDATE daily_reports SET data_enc = ?, edited = 1, updated_at = ? WHERE id = ?')
      .run(encryptField(this.dek(), JSON.stringify(data)), now, current.id)
    return this.getReport(dateKey)!
  }

  /**
   * Lưu danh sách đầu việc đã đổi, kèm tóm tắt dựng lại. Tóm tắt người dùng đã tự sửa thì giữ — đổi
   * trạng thái một việc không được xoá chữ của họ.
   */
  updateWorks(dateKey: string, works: readonly DailyWorkItem[], summary: readonly string[] | null, now = Date.now()): DailyReportDto {
    const current = this.getReport(dateKey)
    if (!current) throw new Error('DAILY_REPORT_NOT_FOUND')
    const { works: _old, ...rest } = current.data
    const lines = summary && !current.edited ? cleanDailySummary(summary) : []
    const data: DailyReportData = {
      ...rest,
      ...(lines.length > 0 ? { summary: lines } : {}),
      ...(works.length > 0 ? { works: [...works] } : {})
    }
    this.db()
      .prepare('UPDATE daily_reports SET data_enc = ?, updated_at = ? WHERE id = ?')
      .run(encryptField(this.dek(), JSON.stringify(data)), now, current.id)
    return this.getReport(dateKey)!
  }

  /** Lưu bản rút gọn (AI vừa viết: `edited` false; người dùng sửa: true). null = xoá. */
  updateShort(dateKey: string, text: string | null, edited: boolean, now = Date.now()): DailyReportDto {
    const current = this.getReport(dateKey)
    if (!current) throw new Error('DAILY_REPORT_NOT_FOUND')
    const { short: _old, ...rest } = current.data
    let data: DailyReportData = rest
    if (text !== null) {
      const clean = cleanDailyShort(text)
      if (!clean) throw new Error('DAILY_REPORT_EMPTY')
      data = { ...rest, short: { text: clean, createdAt: now, edited } }
    }
    this.db()
      .prepare('UPDATE daily_reports SET data_enc = ? WHERE id = ?')
      .run(encryptField(this.dek(), JSON.stringify(data)), current.id)
    return this.getReport(dateKey)!
  }

  deleteReport(dateKey: string): void {
    this.db().prepare('DELETE FROM daily_reports WHERE date_key = ?').run(dateKey)
  }

  private toDto(row: ReportRow): DailyReportDto | null {
    const data = parseData(decryptField(this.dek(), row.data_enc))
    if (!data) return null
    return {
      id: row.id,
      dateKey: row.date_key,
      windowStart: row.window_start,
      windowEnd: row.window_end,
      auto: row.auto === 1,
      edited: row.edited === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      data
    }
  }
}
