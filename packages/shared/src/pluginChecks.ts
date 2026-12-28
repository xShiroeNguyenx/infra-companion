/**
 * Kiểm tra định kỳ của plugin (v0.21.0) — kiểu dữ liệu và hằng số dùng chung cho main lẫn renderer.
 * Thiết kế: docs/plugin-checks.md. Phần quyết định (khi nào báo, lượt nào tới hạn) ở
 * `packages/core/src/plugins/v2/checkState.ts` và `checkSchedule.ts`.
 */

/** `info` chỉ hiện trong bảng, không bao giờ báo. */
export type PluginCheckLevel = 'danger' | 'warn' | 'info'
export type PluginCheckTargetKind = 'host' | 'db'

/** Một dấu hiệu plugin trả về. `key` là danh tính của vấn đề, không chứa số đo. */
export interface PluginCheckSignal {
  key: string
  level: PluginCheckLevel
  title: string
  detail: string | null
}

export type PluginCheckOutcome = 'ok' | 'failed' | 'skipped'

/**
 * Vì sao một lượt không cho kết quả. Mã cố định, không bao giờ là câu lỗi thô (câu lỗi SSH chứa địa chỉ).
 * Các mã kết nối (`auth`, `timeout`, `refused`…) là mã đã phân loại của lần chạy lệnh / nối DB.
 */
export type PluginCheckReason =
  | 'vault-locked'
  | 'no-window'
  /** Đang chạy thì plugin bị tắt / thay bản mới, trang app nạp lại, hoặc người dùng tạm dừng lịch. */
  | 'interrupted'
  | 'not-ready'
  | 'target-missing'
  | 'deadline'
  | 'plugin-error'
  | 'frame'
  | 'needs-user'
  | 'host-key'
  | 'auth'
  | 'timeout'
  | 'unreachable'
  | 'connect'

export const PLUGIN_CHECK_REASONS: readonly PluginCheckReason[] = [
  'vault-locked',
  'no-window',
  'interrupted',
  'not-ready',
  'target-missing',
  'deadline',
  'plugin-error',
  'frame',
  'needs-user',
  'host-key',
  'auth',
  'timeout',
  'unreachable',
  'connect'
]

/** App không cho lịch dày hơn mức này, dù plugin khai thấp hơn. */
export const PLUGIN_CHECK_MIN_EVERY_MINUTES = 5
export const PLUGIN_CHECK_MAX_EVERY_MINUTES = 7 * 24 * 60
export const PLUGIN_CHECK_DEFAULT_EVERY_MINUTES = 30

/** Một phép kiểm plugin khai trong manifest (`contributes.checks`). */
export interface PluginCheckDefDto {
  id: string
  title: string
  titles: Partial<Record<'vi' | 'en' | 'ja', string>>
  target: PluginCheckTargetKind
  /** Đúng những script lượt chạy nền được dùng, để hộp bật lịch hiện ra. */
  scripts: Array<{ id: string; file: string; interpreter: 'sh' | 'awk' | 'sql'; description: string }>
  defaultEveryMinutes: number
  minEveryMinutes: number
}

/** Một vấn đề đang mở. */
export interface PluginCheckIncidentDto {
  key: string
  level: 'danger' | 'warn'
  title: string
  detail: string | null
  since: number
  lastSeenAt: number
  /** false = lượt gần nhất không còn thấy, đang chờ đủ yên mới coi là hết. */
  present: boolean
  /** false = mới thấy, chưa đủ điều kiện để báo. */
  notified: boolean
}

export interface PluginCheckCoverageDto {
  /** Số lượt đáng lẽ có trong 24 giờ qua (tính từ lúc bật nếu bật chưa đủ 24 giờ). */
  expected: number
  ok: number
  failed: number
  /** Bỏ vì vault khoá. */
  skippedLocked: number
  /** Bỏ vì lý do khác (app chưa sẵn cửa sổ, plugin đang tắt…). */
  skippedOther: number
  /** Phần còn thiếu: app không chạy lúc tới hạn. */
  missed: number
}

export interface PluginCheckRunDto {
  id: number
  startedAt: number
  durationMs: number
  outcome: PluginCheckOutcome
  reason: PluginCheckReason | null
  danger: number
  warn: number
  info: number
}

/** Lịch này có chạy được không, xét theo plugin và mục tiêu lúc này. */
export type PluginCheckReadiness =
  | 'ok'
  | 'plugin-missing'
  | 'plugin-disabled'
  | 'plugin-incompatible'
  /** Plugin cập nhật mà người dùng chưa duyệt lại. */
  | 'needs-consent'
  /** Bản plugin mới không còn phép kiểm này (hoặc đổi loại mục tiêu). */
  | 'check-missing'
  | 'target-missing'
  /** Plugin chưa mở khoá được trên máy này. */
  | 'plugin-locked'

export interface PluginCheckScheduleDto {
  id: string
  pluginId: string
  pluginName: string
  checkId: string
  title: string
  titles: Partial<Record<'vi' | 'en' | 'ja', string>>
  target: { kind: PluginCheckTargetKind; id: string; label: string }
  everyMinutes: number
  enabled: boolean
  readiness: PluginCheckReadiness
  running: boolean
  lastAttemptAt: number | null
  /** Lần gần nhất có kết quả thật. */
  lastOkAt: number | null
  lastRun: PluginCheckRunDto | null
  nextDueAt: number | null
  /** null = vault đang khoá, không đọc được. */
  incidents: PluginCheckIncidentDto[] | null
  /** Lượt hỏng gần nhất nếu sau nó chưa có lượt nào kiểm được. */
  lastFailure: { reason: PluginCheckReason; message: string | null; at: number } | null
  /** Dấu hiệu mức `info` của lượt gần nhất. */
  notes: PluginCheckSignal[]
  coverage: PluginCheckCoverageDto
}

export interface PluginChecksOverviewDto {
  schedules: PluginCheckScheduleDto[]
  vaultLocked: boolean
  /** "Ghi nhớ trên máy này" đang bật → vault không tự khoá, đêm vẫn kiểm được. */
  remember: boolean
}

export interface PluginCheckSaveInput {
  id?: string
  pluginId: string
  checkId: string
  targetId: string
  everyMinutes: number
  enabled: boolean
}

export type PluginCheckSaveResult =
  | { ok: true; id: string }
  | { ok: false; error: 'not-ready' | 'check-missing' | 'target-missing' | 'duplicate' | 'invalid' | 'too-many' }

export type PluginCheckRunNowResult = { ok: true } | { ok: false; error: 'vault-locked' | 'running' | 'not-ready' | 'busy' | 'no-window' | 'not-found' }

/** Main → renderer: dựng iframe ẩn cho một lượt. */
export interface PluginCheckFrameDto {
  runId: string
  pluginId: string
  entry: string
}

/** Lịch có vấn đề nguy hiểm đang mở và đã báo → mục cho dải "Cần chú ý" của Dashboard. */
export function pluginCheckAttention(schedules: readonly PluginCheckScheduleDto[]): Array<{ id: string; label: string; detail: string }> {
  return schedules.flatMap((s) => {
    const open = s.enabled ? (s.incidents ?? []).filter((i) => i.level === 'danger' && i.notified && i.present) : []
    if (open.length === 0) return []
    return [{ id: s.id, label: s.target.label, detail: open.length === 1 ? open[0]!.title : `${open[0]!.title} (+${open.length - 1})` }]
  })
}

/** Mức nặng nhất của một lịch, để xếp thứ tự và tô màu. */
export function pluginCheckWorst(s: Pick<PluginCheckScheduleDto, 'incidents'>): 'danger' | 'warn' | null {
  if (!s.incidents) return null
  if (s.incidents.some((i) => i.level === 'danger')) return 'danger'
  return s.incidents.length > 0 ? 'warn' : null
}
