import {
  PLUGIN_CHECK_MAX_EVERY_MINUTES,
  PLUGIN_CHECK_MIN_EVERY_MINUTES,
  PLUGIN_CHECK_REASONS,
  type PluginCheckCoverageDto,
  type PluginCheckOutcome,
  type PluginCheckReadiness,
  type PluginCheckReason,
  type PluginCheckTargetKind
} from '@infra/shared'
import type { PluginCheckV2, PluginManifestV2 } from './manifest'
import { isCompatibleWithApp } from './manifest'
import { consentStatus, type PluginConsent } from './permissions'

/**
 * Lịch kiểm tra định kỳ: lượt nào tới hạn, lịch nào còn chạy được, độ phủ 24 giờ, mã lỗi. Hàm thuần;
 * bộ đếm giờ và SSH ở main (`ipc/pluginChecks.ts`).
 */

/** Số lượt chạy cùng lúc trên toàn app. */
export const CHECK_MAX_RUNNING = 2
export const CHECK_SCHEDULES_MAX = 200
/** Hạn của một lượt. */
export const CHECK_DEADLINE_MS = 3 * 60_000
export const CHECK_COVERAGE_WINDOW_MS = 24 * 60 * 60_000

export interface CheckScheduleTiming {
  id: string
  target: { kind: PluginCheckTargetKind; id: string }
  everyMinutes: number
  enabled: boolean
  enabledAt: number
  lastAttemptAt: number | null
}

export function clampEveryMinutes(minutes: number, check: Pick<PluginCheckV2, 'minEveryMinutes'>): number {
  const low = Math.max(PLUGIN_CHECK_MIN_EVERY_MINUTES, check.minEveryMinutes)
  return Math.min(PLUGIN_CHECK_MAX_EVERY_MINUTES, Math.max(low, Math.round(minutes)))
}

/** Lịch vừa bật chạy ngay lượt đầu (chưa có `lastAttemptAt`): người dùng thấy kết quả liền. */
export function nextDueAt(s: CheckScheduleTiming): number | null {
  if (!s.enabled) return null
  return s.lastAttemptAt === null ? s.enabledAt : s.lastAttemptAt + s.everyMinutes * 60_000
}

/**
 * Lượt nên bắt đầu ở nhịp này, trễ nhất trước. Mỗi mục tiêu một lượt, toàn app tối đa
 * `CHECK_MAX_RUNNING`. Mỗi nhịp chỉ mở `maxStart` lượt nên sau một đêm tắt máy các lịch tự rải ra, và mỗi
 * lịch chỉ chạy bù một lần (hạn kế tiếp tính từ lần thử, không từ các mốc đã lỡ).
 */
export function pickDueChecks<T extends CheckScheduleTiming>(schedules: readonly T[], runningTargets: ReadonlySet<string>, now: number, maxStart = 1): T[] {
  const busy = new Set(runningTargets)
  const free = Math.min(maxStart, CHECK_MAX_RUNNING - runningTargets.size)
  const out: T[] = []
  const due = schedules
    .map((s) => ({ s, at: nextDueAt(s) }))
    .filter((x): x is { s: T; at: number } => x.at !== null && x.at <= now)
    .sort((a, b) => a.at - b.at)
  for (const { s } of due) {
    if (out.length >= free) break
    const key = checkTargetKey(s.target)
    if (busy.has(key)) continue
    busy.add(key)
    out.push(s)
  }
  return out
}

export const checkTargetKey = (t: { kind: PluginCheckTargetKind; id: string }): string => `${t.kind}:${t.id}`

export interface CheckPluginView {
  manifest: PluginManifestV2
  scriptDigests: Record<string, string>
  themeDigests: Record<string, string>
  enabled: boolean
  consent: PluginConsent | null
}

/** Lịch này chạy được không, và phép kiểm tương ứng trong bản plugin đang cài. */
export function checkReadiness(
  plugin: CheckPluginView | null,
  checkId: string,
  targetKind: PluginCheckTargetKind,
  targetExists: boolean,
  appVersion: string
): { readiness: PluginCheckReadiness; check: PluginCheckV2 | null } {
  if (!plugin) return { readiness: 'plugin-missing', check: null }
  const found = plugin.manifest.contributes.checks.find((c) => c.id === checkId) ?? null
  const check = found && found.target === targetKind ? found : null
  if (!isCompatibleWithApp(plugin.manifest, appVersion)) return { readiness: 'plugin-incompatible', check }
  // Bản cập nhật chưa duyệt lại thì plugin không chạy gì cả: nói đúng lý do đó, trước cả "đang tắt"
  if (consentStatus(plugin.manifest, plugin.scriptDigests, plugin.consent, plugin.themeDigests).state !== 'ok') return { readiness: 'needs-consent', check }
  if (!plugin.enabled) return { readiness: 'plugin-disabled', check }
  if (!check) return { readiness: 'check-missing', check: null }
  if (!targetExists) return { readiness: 'target-missing', check }
  return { readiness: 'ok', check }
}

export interface CheckRunStamp {
  startedAt: number
  outcome: PluginCheckOutcome
  reason: PluginCheckReason | null
}

/** Đếm lượt trong 24 giờ qua so với số lượt đáng lẽ có. Phần thiếu là lúc app không chạy. */
export function checkCoverage(s: Pick<CheckScheduleTiming, 'everyMinutes' | 'enabledAt' | 'enabled'>, runs: readonly CheckRunStamp[], now: number): PluginCheckCoverageDto {
  const from = Math.max(now - CHECK_COVERAGE_WINDOW_MS, s.enabledAt)
  const recent = runs.filter((r) => r.startedAt >= from)
  const count = (match: (r: CheckRunStamp) => boolean): number => recent.filter(match).length
  const ok = count((r) => r.outcome === 'ok')
  const failed = count((r) => r.outcome === 'failed')
  const skippedLocked = count((r) => r.outcome === 'skipped' && r.reason === 'vault-locked')
  const skippedOther = count((r) => r.outcome === 'skipped' && r.reason !== 'vault-locked')
  const planned = s.enabled ? Math.floor((now - from) / (s.everyMinutes * 60_000)) : 0
  // Lượt "Kiểm ngay" và lượt đầu có thể làm số đã chạy nhỉnh hơn kế hoạch: khi đó không thiếu lượt nào
  const expected = Math.max(planned, recent.length)
  // Mỗi lượt trễ vài giây, cộng lại lệch một lượt mỗi ngày: thiếu đúng một lượt thì không đáng nói
  const missed = expected - recent.length
  return { expected: missed <= 1 ? recent.length : expected, ok, failed, skippedLocked, skippedOther, missed: missed <= 1 ? 0 : missed }
}

/** Mã lỗi của lần chạy lệnh / nối DB → lý do hiện cho người dùng. */
export function checkReasonFromCode(code: string): PluginCheckReason {
  const c = code.replace(/^ssh-/, '')
  if (c === 'vault-locked') return 'vault-locked'
  if (c === 'needs-user' || c === 'canceled' || c === 'needs-password' || c === 'needs-login-secret') return 'needs-user'
  if (c === 'hostkey' || c === 'host-key') return 'host-key'
  // 1044 / 1045: MySQL từ chối tài khoản; 1698: auth plugin từ chối
  if (c === 'auth' || c === 'agent' || c === '1044' || c === '1045' || c === '1698') return 'auth'
  if (c === 'timeout') return 'timeout'
  // 'tunnel': gate vào được nhưng không nối tiếp được tới máy đích
  if (c === 'refused' || c === 'unreachable' || c === 'dns' || c === 'tunnel') return 'unreachable'
  if (c === 'host-not-found') return 'target-missing'
  return 'connect'
}

export const isCheckReason = (v: unknown): v is PluginCheckReason => typeof v === 'string' && (PLUGIN_CHECK_REASONS as readonly string[]).includes(v)
