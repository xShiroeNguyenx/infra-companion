import { normalizeSetupCommand, type SetupJobDto, type SetupJobStatus, type SetupPlanStepDto } from './setup'

/**
 * Tiến độ phiên cài đặt — tính thuần từ kế hoạch + danh sách lệnh, để thanh tiến độ, danh sách
 * bước và biên bản luôn nói cùng một điều.
 */

const ACTIVE: readonly SetupJobStatus[] = ['awaiting', 'queued', 'running']
const FAILED: readonly SetupJobStatus[] = ['failed', 'denied', 'stopped', 'timeout', 'blocked']

/**
 * Lệnh agent vừa gửi ứng với lệnh nào trong kế hoạch?
 *
 * Lấy lệnh đầu tiên trùng khớp (sau khi gộp khoảng trắng) mà CHƯA có lần chạy thành công và
 * CHƯA có lần chạy đang dở — nên cùng một lệnh xuất hiện hai lần trong kế hoạch thì lần gửi thứ
 * hai khớp với chỗ thứ hai, và chạy lại một lệnh vừa lỗi thì khớp lại đúng chỗ của nó.
 * `preferStep` (agent tự nói lệnh thuộc bước nào) được thử trước.
 */
export function matchPlanCommand(
  steps: readonly SetupPlanStepDto[],
  jobs: readonly Pick<SetupJobDto, 'step' | 'planIndex' | 'status'>[],
  command: string,
  preferStep: number | null = null
): { step: number; index: number } | null {
  const wanted = normalizeSetupCommand(command)
  const taken = new Set<string>()
  for (const job of jobs) {
    if (job.step === null || job.planIndex === null) continue
    if (job.status === 'done' || ACTIVE.includes(job.status)) taken.add(`${job.step}:${job.planIndex}`)
  }
  const order = steps.map((_, index) => index)
  if (preferStep !== null && preferStep >= 0 && preferStep < steps.length) {
    order.splice(order.indexOf(preferStep), 1)
    order.unshift(preferStep)
  }
  for (const step of order) {
    const commands = steps[step].commands
    for (let index = 0; index < commands.length; index++) {
      if (taken.has(`${step}:${index}`)) continue
      if (normalizeSetupCommand(commands[index]) === wanted) return { step, index }
    }
  }
  return null
}

export type SetupStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface SetupStepProgress {
  title: string
  status: SetupStepStatus
  /** Số lệnh của kế hoạch trong bước đã chạy thành công / tổng số. */
  done: number
  total: number
  /** Tổng thời gian các lệnh của bước đã chạy (ms). */
  durationMs: number
}

export interface SetupProgress {
  steps: SetupStepProgress[]
  /** 0–100. Không có kế hoạch thì 0 khi đang chạy, 100 khi đã xong. */
  percent: number
  /** Bước đang làm / sắp làm (đếm từ 0); null = không có kế hoạch hoặc đã xong hết. */
  current: number | null
  doneCommands: number
  totalCommands: number
}

function duration(job: SetupJobDto, now: number): number {
  if (job.startedAt === undefined) return 0
  return Math.max(0, (job.endedAt ?? now) - job.startedAt)
}

export function computeSetupProgress(
  steps: readonly SetupPlanStepDto[],
  jobs: readonly SetupJobDto[],
  opts: { ended: boolean; now: number }
): SetupProgress {
  const result: SetupStepProgress[] = steps.map((step, index) => {
    const own = jobs.filter((job) => job.step === index)
    const succeeded = new Set(own.filter((job) => job.status === 'done' && job.planIndex !== null).map((job) => job.planIndex))
    const done = succeeded.size
    const total = step.commands.length
    const durationMs = own.reduce((sum, job) => sum + duration(job, opts.now), 0)
    // Lần chạy gần nhất của từng lệnh trong kế hoạch: lệnh lỗi rồi chạy lại được thì không tính là lỗi
    const latest = new Map<number, SetupJobDto>()
    for (const job of own) if (job.planIndex !== null) latest.set(job.planIndex, job)
    const failed = [...latest.values()].some((job) => FAILED.includes(job.status)) || (own.length > 0 && FAILED.includes(own[own.length - 1].status))
    let status: SetupStepStatus
    if (own.some((job) => ACTIVE.includes(job.status))) status = 'running'
    else if (total > 0 ? done >= total : own.length > 0 && own.every((job) => job.status === 'done')) status = 'done'
    else if (failed) status = 'failed'
    else if (opts.ended) status = 'skipped'
    else if (own.length > 0) status = 'running'
    else status = 'pending'
    return { title: step.title, status, done, total, durationMs }
  })

  const totalCommands = result.reduce((sum, step) => sum + step.total, 0)
  const doneCommands = result.reduce((sum, step) => sum + step.done, 0)
  let percent: number
  if (totalCommands > 0) percent = Math.round((doneCommands / totalCommands) * 100)
  else percent = opts.ended ? 100 : 0
  if (opts.ended && percent < 100 && result.every((step) => step.status === 'done')) percent = 100

  const currentIndex = result.findIndex((step) => step.status === 'running' || step.status === 'failed' || step.status === 'pending')
  return { steps: result, percent, current: currentIndex >= 0 ? currentIndex : null, doneCommands, totalCommands }
}

/** Kiểm + làm sạch kế hoạch agent gửi. Lỗi thì trả câu tiếng Anh để agent sửa. */
export function sanitizeSetupPlan(
  raw: unknown,
  limits: { maxSteps: number; maxCommands: number; maxCommandLength: number }
): { ok: true; steps: SetupPlanStepDto[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '"steps" must be a non-empty array.' }
  if (raw.length > limits.maxSteps) return { ok: false, error: `Too many steps (max ${limits.maxSteps}).` }
  const steps: SetupPlanStepDto[] = []
  let count = 0
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== 'object') return { ok: false, error: `Step ${index + 1} must be an object with "title" and "commands".` }
    const { title, commands } = item as { title?: unknown; commands?: unknown }
    if (typeof title !== 'string' || !title.trim()) return { ok: false, error: `Step ${index + 1} needs a "title".` }
    if (!Array.isArray(commands) || commands.some((command) => typeof command !== 'string')) {
      return { ok: false, error: `Step ${index + 1} needs "commands" as an array of strings.` }
    }
    const cleaned = (commands as string[]).map((command) => command.trim()).filter((command) => command !== '')
    for (const command of cleaned) {
      if (command.length > limits.maxCommandLength) return { ok: false, error: `A command in step ${index + 1} is too long (max ${limits.maxCommandLength} characters).` }
    }
    count += cleaned.length
    if (count > limits.maxCommands) return { ok: false, error: `Too many commands in the plan (max ${limits.maxCommands}).` }
    steps.push({ title: title.trim().slice(0, 120), commands: cleaned })
  }
  return { ok: true, steps }
}
