import { randomUUID } from 'node:crypto'
import type { PluginCheckFrameDto, PluginCheckReason, PluginCheckSignal, PluginCheckTargetKind } from '@infra/shared'
import type { CheckRunContext } from './broker'
import { CHECK_DEADLINE_MS, checkReasonFromCode, checkTargetKey } from './checkSchedule'

/**
 * Vòng đời một lượt kiểm tra định kỳ: dựng iframe ẩn → plugin chạy script qua broker → plugin báo dấu
 * hiệu (hoặc hết giờ, iframe mất, vault khoá) → kết thúc ĐÚNG MỘT LẦN rồi dọn iframe và lệnh còn chạy.
 *
 * Đồng hồ nằm ở đây (main), không ở iframe: cửa sổ ẩn bị Chromium hãm timer.
 */

export interface CheckRunRequest {
  scheduleId: string
  pluginId: string
  checkId: string
  entry: string
  scripts: readonly string[]
  target: { kind: PluginCheckTargetKind; id: string; label: string }
  /** Người dùng bấm "Kiểm ngay". */
  manual: boolean
}

export type CheckRunResult = { scheduleId: string; runId: string; startedAt: number; durationMs: number; manual: boolean } & (
  | { outcome: 'ok'; signals: PluginCheckSignal[] }
  | { outcome: 'failed' | 'skipped'; reason: PluginCheckReason; message: string | null }
)

export interface CheckRunnerAdapters {
  /** false = không có cửa sổ để dựng iframe. */
  openFrame(frame: PluginCheckFrameDto): boolean
  closeFrame(runId: string): void
  /** Dừng lệnh / câu SQL lượt này còn đang chạy trên server. */
  stopWork(runId: string): void
  onFinish(result: CheckRunResult): void
  now?(): number
  deadlineMs?: number
}

interface Run {
  req: CheckRunRequest
  runId: string
  startedAt: number
  timer: ReturnType<typeof setTimeout>
  /** Số script chạy được tới nơi. */
  reached: number
  /** Mã lỗi kết nối gần nhất. */
  connectError: string | null
}

export class CheckRunner {
  private readonly runs = new Map<string, Run>()

  constructor(private readonly a: CheckRunnerAdapters) {}

  /** null = không dựng được iframe (không có cửa sổ). */
  start(req: CheckRunRequest): string | null {
    // `_` không có trong id plugin nên id lượt không bao giờ trùng một id plugin
    const runId = `chk_${randomUUID()}`
    const run: Run = {
      req,
      runId,
      startedAt: this.now(),
      timer: setTimeout(() => this.finishFailed(runId, 'deadline', null), this.a.deadlineMs ?? CHECK_DEADLINE_MS),
      reached: 0,
      connectError: null
    }
    this.runs.set(runId, run)
    if (this.a.openFrame({ runId, pluginId: req.pluginId, entry: req.entry })) return runId
    clearTimeout(run.timer)
    this.runs.delete(runId)
    return null
  }

  /** Ngữ cảnh cho broker. null = lượt đã xong, hoặc `runId` không thuộc plugin này. */
  context(pluginId: string, runId: string): CheckRunContext | null {
    const run = this.runs.get(runId)
    if (!run || run.req.pluginId !== pluginId) return null
    return {
      runId,
      checkId: run.req.checkId,
      target: { ...run.req.target },
      scripts: run.req.scripts,
      onScriptDone: (code) => {
        if (code === null) run.reached += 1
        else run.connectError = code
      },
      report: (signals) => {
        // Không script nào tới được server mà vẫn báo (thường là danh sách rỗng) thì không phải "ổn"
        if (run.reached === 0 && run.connectError !== null) this.finishFailed(runId, 'plugin-error', null)
        else this.finish(run, { outcome: 'ok', signals })
      },
      fail: (message) => this.finishFailed(runId, 'plugin-error', message)
    }
  }

  /** Iframe của lượt nạp lỗi hoặc không qua kiểm cách ly. */
  frameLost(runId: string): void {
    this.finishFailed(runId, 'frame', null)
  }

  /** Dừng các lượt khớp điều kiện (vault khoá, plugin bị tắt, lịch bị xoá, trang app nạp lại). */
  abort(match: (req: CheckRunRequest) => boolean, reason: PluginCheckReason): void {
    for (const run of [...this.runs.values()]) if (match(run.req)) this.finish(run, { outcome: 'skipped', reason, message: null })
  }

  runningTargets(): Set<string> {
    return new Set([...this.runs.values()].map((r) => checkTargetKey(r.req.target)))
  }

  isRunning(scheduleId: string): boolean {
    return [...this.runs.values()].some((r) => r.req.scheduleId === scheduleId)
  }

  get size(): number {
    return this.runs.size
  }

  private finishFailed(runId: string, reason: PluginCheckReason, message: string | null): void {
    const run = this.runs.get(runId)
    if (!run) return
    // Lỗi kết nối là nguyên nhân thật: "đăng nhập thất bại" nói được nhiều hơn "plugin báo lỗi" hay "hết giờ"
    const why = run.reached === 0 && run.connectError !== null ? checkReasonFromCode(run.connectError) : reason
    this.finish(run, { outcome: why === 'vault-locked' ? 'skipped' : 'failed', reason: why, message: why === reason ? message : null })
  }

  private finish(
    run: Run,
    end: { outcome: 'ok'; signals: PluginCheckSignal[] } | { outcome: 'failed' | 'skipped'; reason: PluginCheckReason; message: string | null }
  ): void {
    if (!this.runs.delete(run.runId)) return
    clearTimeout(run.timer)
    this.a.stopWork(run.runId)
    this.a.closeFrame(run.runId)
    this.a.onFinish({ scheduleId: run.req.scheduleId, runId: run.runId, startedAt: run.startedAt, durationMs: Math.max(0, this.now() - run.startedAt), manual: run.req.manual, ...end })
  }

  private now(): number {
    return this.a.now?.() ?? Date.now()
  }
}
