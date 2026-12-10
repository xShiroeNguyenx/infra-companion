import { computeSetupProgress, matchPlanCommand, sanitizeSetupPlan, type SetupJobDto, type SetupPlanStepDto } from '@infra/shared'
import { describe, expect, it } from 'vitest'

const PLAN: SetupPlanStepDto[] = [
  { title: 'Cài Nginx', commands: ['dnf install -y nginx', 'systemctl enable --now nginx'] },
  { title: 'Mở cổng 443', commands: ['firewall-cmd --permanent --add-port=443/tcp', 'firewall-cmd --reload'] },
  { title: 'Kiểm tra', commands: [] }
]

let seq = 0
function job(partial: Partial<SetupJobDto> & Pick<SetupJobDto, 'status'>): SetupJobDto {
  seq += 1
  return {
    id: `j${seq}`,
    seq,
    step: null,
    planIndex: null,
    command: 'true',
    hazards: [],
    approvedBy: 'user',
    requestedAt: 1_000,
    lines: 0,
    timeoutMinutes: 30,
    ...partial
  }
}

describe('matchPlanCommand', () => {
  it('khớp sau khi gộp khoảng trắng', () => {
    expect(matchPlanCommand(PLAN, [], '  dnf   install -y nginx ')).toEqual({ step: 0, index: 0 })
  })

  it('lệnh đã chạy xong rồi thì không khớp lại chỗ cũ; lệnh lỗi thì chạy lại khớp đúng chỗ của nó', () => {
    const done = [job({ status: 'done', step: 0, planIndex: 0 })]
    expect(matchPlanCommand(PLAN, done, 'dnf install -y nginx')).toBeNull()
    const failed = [job({ status: 'failed', step: 0, planIndex: 0 })]
    expect(matchPlanCommand(PLAN, failed, 'dnf install -y nginx')).toEqual({ step: 0, index: 0 })
  })

  it('cùng lệnh xuất hiện 2 lần trong kế hoạch → lần gửi thứ hai khớp chỗ thứ hai', () => {
    const plan: SetupPlanStepDto[] = [
      { title: 'A', commands: ['systemctl daemon-reload'] },
      { title: 'B', commands: ['systemctl daemon-reload'] }
    ]
    const first = [job({ status: 'running', step: 0, planIndex: 0 })]
    expect(matchPlanCommand(plan, first, 'systemctl daemon-reload')).toEqual({ step: 1, index: 0 })
  })

  it('agent nói rõ bước → thử bước đó trước', () => {
    const plan: SetupPlanStepDto[] = [
      { title: 'A', commands: ['systemctl daemon-reload'] },
      { title: 'B', commands: ['systemctl daemon-reload'] }
    ]
    expect(matchPlanCommand(plan, [], 'systemctl daemon-reload', 1)).toEqual({ step: 1, index: 0 })
  })

  it('lệnh ngoài kế hoạch → null', () => {
    expect(matchPlanCommand(PLAN, [], 'dnf install -y git')).toBeNull()
  })
})

describe('computeSetupProgress', () => {
  it('chưa chạy gì → 0%, bước đầu là bước hiện tại', () => {
    const progress = computeSetupProgress(PLAN, [], { ended: false, now: 2_000 })
    expect(progress.percent).toBe(0)
    expect(progress.current).toBe(0)
    expect(progress.totalCommands).toBe(4)
    expect(progress.steps.map((step) => step.status)).toEqual(['pending', 'pending', 'pending'])
  })

  it('bước 1 xong, bước 2 đang chạy → 75%', () => {
    const jobs = [
      job({ status: 'done', step: 0, planIndex: 0, startedAt: 1_000, endedAt: 31_000 }),
      job({ status: 'done', step: 0, planIndex: 1, startedAt: 31_000, endedAt: 33_000 }),
      job({ status: 'done', step: 1, planIndex: 0, startedAt: 33_000, endedAt: 34_000 }),
      job({ status: 'running', step: 1, planIndex: 1, startedAt: 34_000 })
    ]
    const progress = computeSetupProgress(PLAN, jobs, { ended: false, now: 40_000 })
    expect(progress.steps[0]).toMatchObject({ status: 'done', done: 2, total: 2, durationMs: 32_000 })
    expect(progress.steps[1]).toMatchObject({ status: 'running', done: 1, total: 2, durationMs: 7_000 })
    expect(progress.percent).toBe(75)
    expect(progress.current).toBe(1)
  })

  it('lệnh cuối của bước lỗi → bước lỗi', () => {
    const jobs = [job({ status: 'failed', step: 0, planIndex: 0, startedAt: 1, endedAt: 2, exitCode: 1 })]
    expect(computeSetupProgress(PLAN, jobs, { ended: false, now: 3 }).steps[0].status).toBe('failed')
  })

  it('một lệnh giữa bước lỗi dù lệnh cuối xong → bước lỗi, không phải "bỏ qua"', () => {
    const jobs = [
      job({ status: 'failed', step: 0, planIndex: 0, exitCode: 1 }),
      job({ status: 'done', step: 0, planIndex: 1 })
    ]
    expect(computeSetupProgress(PLAN, jobs, { ended: true, now: 3 }).steps[0].status).toBe('failed')
    expect(computeSetupProgress(PLAN, jobs, { ended: false, now: 3 }).steps[0].status).toBe('failed')
  })

  it('lệnh lỗi rồi chạy lại thành công → bước xong', () => {
    const jobs = [
      job({ status: 'failed', step: 0, planIndex: 0, exitCode: 1 }),
      job({ status: 'done', step: 0, planIndex: 1 }),
      job({ status: 'done', step: 0, planIndex: 0 })
    ]
    expect(computeSetupProgress(PLAN, jobs, { ended: true, now: 3 }).steps[0].status).toBe('done')
  })

  it('phiên kết thúc → bước chưa làm thành "bỏ qua"', () => {
    const jobs = [
      job({ status: 'done', step: 0, planIndex: 0 }),
      job({ status: 'done', step: 0, planIndex: 1 })
    ]
    const progress = computeSetupProgress(PLAN, jobs, { ended: true, now: 3 })
    expect(progress.steps.map((step) => step.status)).toEqual(['done', 'skipped', 'skipped'])
    expect(progress.percent).toBe(50)
  })

  it('không có kế hoạch → 0% khi đang chạy, 100% khi xong', () => {
    expect(computeSetupProgress([], [], { ended: false, now: 1 }).percent).toBe(0)
    expect(computeSetupProgress([], [], { ended: true, now: 1 }).percent).toBe(100)
  })
})

describe('sanitizeSetupPlan', () => {
  const limits = { maxSteps: 3, maxCommands: 4, maxCommandLength: 50 }

  it('làm sạch tiêu đề và lệnh rỗng', () => {
    expect(sanitizeSetupPlan([{ title: '  Cài Nginx ', commands: [' dnf install -y nginx ', '  '] }], limits)).toEqual({
      ok: true,
      steps: [{ title: 'Cài Nginx', commands: ['dnf install -y nginx'] }]
    })
  })

  it.each([
    [[], '"steps" must be a non-empty array.'],
    ['x', '"steps" must be a non-empty array.'],
    [[{ commands: [] }], 'Step 1 needs a "title".'],
    [[{ title: 'A', commands: [1] }], 'Step 1 needs "commands" as an array of strings.'],
    [[{ title: 'A', commands: ['x'.repeat(51)] }], 'A command in step 1 is too long (max 50 characters).'],
    [[{ title: 'A', commands: [] }, { title: 'B', commands: [] }, { title: 'C', commands: [] }, { title: 'D', commands: [] }], 'Too many steps (max 3).'],
    [[{ title: 'A', commands: ['a', 'b', 'c'] }, { title: 'B', commands: ['d', 'e'] }], 'Too many commands in the plan (max 4).']
  ])('lỗi rõ ràng cho agent: %j', (raw, error) => {
    expect(sanitizeSetupPlan(raw, limits)).toEqual({ ok: false, error })
  })
})
