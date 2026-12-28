import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { PluginCheckOutcome, PluginCheckReason, PluginCheckRunDto, PluginCheckSignal, PluginCheckTargetKind } from '@infra/shared'
import { decryptField, encryptField } from '../../vault/crypto'
import { isCheckReason, type CheckScheduleTiming } from './checkSchedule'
import { emptyCheckState, parseCheckState, type CheckState } from './checkState'

/**
 * Kho của kiểm tra định kỳ (vault v31). Lịch và lượt chạy đọc / ghi được cả lúc vault khoá (chỉ có id, mốc
 * giờ, mã lý do); trạng thái vấn đề và dấu hiệu thì cần DEK, vault khoá là ném.
 */

export const CHECK_RUN_RETENTION_MS = 90 * 24 * 60 * 60_000

export interface PluginCheckSchedule extends CheckScheduleTiming {
  pluginId: string
  checkId: string
  createdAt: number
}

interface ScheduleRow {
  id: string
  plugin_id: string
  check_id: string
  target_kind: PluginCheckTargetKind
  target_id: string
  every_minutes: number
  enabled: number
  created_at: number
  enabled_at: number
  last_attempt_at: number | null
}

interface RunRow {
  id: number
  started_at: number
  duration_ms: number
  outcome: PluginCheckOutcome
  reason: string | null
  danger: number
  warn: number
  info: number
}

const SCHEDULE_COLS = 'id, plugin_id, check_id, target_kind, target_id, every_minutes, enabled, created_at, enabled_at, last_attempt_at'
const RUN_COLS = 'id, started_at, duration_ms, outcome, reason, danger, warn, info'

const toSchedule = (r: ScheduleRow): PluginCheckSchedule => ({
  id: r.id,
  pluginId: r.plugin_id,
  checkId: r.check_id,
  target: { kind: r.target_kind, id: r.target_id },
  everyMinutes: r.every_minutes,
  enabled: r.enabled === 1,
  createdAt: r.created_at,
  enabledAt: r.enabled_at,
  lastAttemptAt: r.last_attempt_at
})

const toRun = (r: RunRow): PluginCheckRunDto => ({
  id: r.id,
  startedAt: r.started_at,
  durationMs: r.duration_ms,
  outcome: r.outcome,
  reason: isCheckReason(r.reason) ? r.reason : null,
  danger: r.danger,
  warn: r.warn,
  info: r.info
})

export class PluginCheckStore {
  constructor(
    private readonly db: () => DatabaseSync,
    private readonly dek: () => Buffer
  ) {}

  list(): PluginCheckSchedule[] {
    return (this.db().prepare(`SELECT ${SCHEDULE_COLS} FROM plugin_checks ORDER BY created_at, rowid`).all() as unknown as ScheduleRow[]).map(toSchedule)
  }

  get(id: string): PluginCheckSchedule | null {
    const row = this.db().prepare(`SELECT ${SCHEDULE_COLS} FROM plugin_checks WHERE id = ?`).get(id) as unknown as ScheduleRow | undefined
    return row ? toSchedule(row) : null
  }

  /** null = đã có lịch cho đúng phép kiểm và mục tiêu này. */
  create(input: { pluginId: string; checkId: string; target: { kind: PluginCheckTargetKind; id: string }; everyMinutes: number; enabled: boolean }, now: number): PluginCheckSchedule | null {
    const id = randomUUID()
    const res = this.db()
      .prepare(
        `INSERT OR IGNORE INTO plugin_checks (id, plugin_id, check_id, target_kind, target_id, host_id, every_minutes, enabled, created_at, enabled_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(id, input.pluginId, input.checkId, input.target.kind, input.target.id, input.target.kind === 'host' ? input.target.id : null, input.everyMinutes, input.enabled ? 1 : 0, now, now)
    return Number(res.changes) === 1 ? this.get(id) : null
  }

  /** Bật lại thì tính độ phủ từ lúc bật, và chạy ngay lượt đầu. */
  update(id: string, input: { everyMinutes: number; enabled: boolean }, now: number): PluginCheckSchedule | null {
    const prev = this.get(id)
    if (!prev) return null
    const resumed = input.enabled && !prev.enabled
    this.db()
      .prepare('UPDATE plugin_checks SET every_minutes = ?, enabled = ?, enabled_at = ?, last_attempt_at = ? WHERE id = ?')
      .run(input.everyMinutes, input.enabled ? 1 : 0, resumed ? now : prev.enabledAt, resumed ? null : prev.lastAttemptAt, id)
    return this.get(id)
  }

  delete(id: string): void {
    this.db().prepare('DELETE FROM plugin_checks WHERE id = ?').run(id)
  }

  deleteForPlugin(pluginId: string): void {
    this.db().prepare('DELETE FROM plugin_checks WHERE plugin_id = ?').run(pluginId)
  }

  deleteForDbConnection(pluginId: string, connectionId: string): void {
    this.db().prepare(`DELETE FROM plugin_checks WHERE plugin_id = ? AND target_kind = 'db' AND target_id = ?`).run(pluginId, connectionId)
  }

  /** Ghi lúc BẮT ĐẦU một lượt: app tắt giữa chừng thì lượt đó không chạy lại ngay khi mở. */
  markAttempt(id: string, now: number): void {
    this.db().prepare('UPDATE plugin_checks SET last_attempt_at = ? WHERE id = ?').run(now, id)
  }

  state(id: string): CheckState {
    const dek = this.dek()
    const row = this.db().prepare('SELECT state_enc FROM plugin_checks WHERE id = ?').get(id) as { state_enc: string | null } | undefined
    if (!row?.state_enc) return emptyCheckState()
    const raw = decryptField(dek, row.state_enc)
    try {
      return parseCheckState(JSON.parse(raw ?? 'null'))
    } catch {
      return emptyCheckState()
    }
  }

  saveState(id: string, state: CheckState): void {
    this.db().prepare('UPDATE plugin_checks SET state_enc = ? WHERE id = ?').run(encryptField(this.dek(), JSON.stringify(state)), id)
  }

  addRun(scheduleId: string, run: { startedAt: number; durationMs: number; outcome: PluginCheckOutcome; reason: PluginCheckReason | null }, signals: readonly PluginCheckSignal[] = []): void {
    const count = (level: PluginCheckSignal['level']): number => signals.filter((s) => s.level === level).length
    this.db()
      .prepare(
        `INSERT INTO plugin_check_runs (schedule_id, started_at, duration_ms, outcome, reason, danger, warn, info, signals_enc) VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .run(scheduleId, run.startedAt, Math.round(run.durationMs), run.outcome, run.reason, count('danger'), count('warn'), count('info'), run.outcome === 'ok' ? this.changedSignals(scheduleId, signals) : null)
  }

  /** Dấu hiệu của lượt này, hoặc null nếu cùng tập vấn đề (key + mức) với lần ghi gần nhất. */
  private changedSignals(scheduleId: string, signals: readonly PluginCheckSignal[]): string | null {
    const dek = this.dek()
    const last = this.db()
      .prepare('SELECT signals_enc FROM plugin_check_runs WHERE schedule_id = ? AND signals_enc IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1')
      .get(scheduleId) as { signals_enc: string } | undefined
    const shape = (list: readonly PluginCheckSignal[]): string => JSON.stringify(list.map((s) => `${s.level} ${s.key}`).sort())
    if (last) {
      try {
        if (shape(JSON.parse(decryptField(dek, last.signals_enc) ?? '[]') as PluginCheckSignal[]) === shape(signals)) return null
      } catch {
        // Bản ghi cũ hỏng: ghi mới
      }
    } else if (signals.length === 0) return null
    return encryptField(dek, JSON.stringify(signals))
  }

  runsSince(scheduleId: string, since: number): PluginCheckRunDto[] {
    return (this.db().prepare(`SELECT ${RUN_COLS} FROM plugin_check_runs WHERE schedule_id = ? AND started_at >= ? ORDER BY started_at DESC, id DESC`).all(scheduleId, since) as unknown as RunRow[]).map(toRun)
  }

  lastRun(scheduleId: string): PluginCheckRunDto | null {
    const row = this.db().prepare(`SELECT ${RUN_COLS} FROM plugin_check_runs WHERE schedule_id = ? ORDER BY started_at DESC, id DESC LIMIT 1`).get(scheduleId) as unknown as RunRow | undefined
    return row ? toRun(row) : null
  }

  prune(now: number): void {
    this.db().prepare('DELETE FROM plugin_check_runs WHERE started_at < ?').run(now - CHECK_RUN_RETENTION_MS)
  }
}
