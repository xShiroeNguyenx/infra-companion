import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SetupLogLineDto, SetupRootMode, SetupSessionDto } from '@infra/shared'
import { newSetupAgentKey, SetupManager, setupKeyMatches, type SetupBackend, type SetupExecResult, type SetupStartOptions, type SetupStreamHandlers } from './SetupManager'

const SNAP_BEFORE = ['@@OS', 'ID="almalinux"', 'NAME="AlmaLinux"', 'VERSION_ID="9.4"', 'PRETTY_NAME="AlmaLinux 9.4 (Seafoam Ocelot)"', '@@RPM', 'bash\t(none):5.1.8-9.el9', '@@SVC', 'sshd.service enabled enabled', '@@PORTS', 'tcp LISTEN 0 128 0.0.0.0:22 0.0.0.0:*', '@@USERS', 'root:x:0:0:root:/root:/bin/bash', '@@END'].join('\n')
const SNAP_AFTER = SNAP_BEFORE.replace('@@SVC', 'nginx\t1:1.20.1-14.el9\n@@SVC').replace('sshd.service enabled enabled', 'sshd.service enabled enabled\nnginx.service enabled disabled').replace('@@USERS', 'tcp LISTEN 0 511 0.0.0.0:80 0.0.0.0:*\n@@USERS').replace('@@END', 'nginx:x:991:991::/var/lib/nginx:/sbin/nologin\n@@END')

interface FakeStream {
  /** Lệnh của agent (bỏ 2 dòng ghi pgid + trap mà manager thêm vào đầu). */
  command: string
  script: string
  handlers: SetupStreamHandlers
  stopped: boolean
  /** Dữ liệu gửi qua stdin (nội dung file, script có bí mật). */
  stdin?: Buffer
}

class FakeBackend implements SetupBackend {
  rootMode: SetupRootMode = 'root'
  prepareError: Error | null = null
  runs: string[] = []
  streams: FakeStream[] = []
  states: (SetupSessionDto | null)[] = []
  logs: SetupLogLineDto[] = []
  attentions = 0
  released: string[] = []
  reports: { hostLabel: string; startedAt: number; markdown: string }[] = []
  changed = ''
  /** Lệnh dừng có trả lời ngay (true) hay để test tự đóng (false). */
  stopCloses = true
  /** Tiến trình trên "máy" chết khi nhận tín hiệu này; null = lờ mọi tín hiệu. */
  diesOn: 'TERM' | 'KILL' | null = 'TERM'
  signals: string[] = []
  /** Kết quả đọc file (`setup_write_file`) theo đường dẫn; không có = file chưa tồn tại. */
  files: Record<string, string> = {}

  async prepare(): Promise<{ rootMode: SetupRootMode }> {
    if (this.prepareError) throw this.prepareError
    return { rootMode: this.rootMode }
  }

  async run(_hostId: string, command: string): Promise<SetupExecResult> {
    this.runs.push(command)
    const ok = (stdout: string): SetupExecResult => ({ ok: true, stdout, stderr: '', code: 0 })
    if (command.includes('echo @@OS')) return ok(command.startsWith('touch ') ? SNAP_BEFORE : SNAP_AFTER)
    if (command.startsWith('find ')) return ok(this.changed)
    const probe = /^if ! test -d '[^']*'; then echo INFRA_NO_DIR; elif test -e '([^']+)'/.exec(command)
    if (probe) return ok(this.files[probe[1]] ?? 'INFRA_NEW_FILE\n')
    const kill = /^grep -xE '\[0-9\]\{2,\}' (\S+) .*xargs -r kill -(TERM|KILL) --/.exec(command)
    if (kill) {
      this.signals.push(kill[2])
      const target = this.streams.find((stream) => stream.script.includes(kill[1]) && !stream.stopped)
      if (target && (kill[2] === 'KILL' || this.diesOn === 'TERM') && this.diesOn !== null) target.handlers.onClose({ code: kill[2] === 'TERM' ? 143 : 137 })
    }
    return ok('')
  }

  stream(_hostId: string, command: string, handlers: SetupStreamHandlers, stdin?: Buffer): { stop(): void } {
    const entry: FakeStream = { command: command.split('\n').slice(2).join('\n'), script: command, handlers, stopped: false, stdin }
    this.streams.push(entry)
    return {
      stop: () => {
        entry.stopped = true
        if (this.stopCloses) handlers.onClose({ code: null })
      }
    }
  }

  release(hostId: string): void {
    this.released.push(hostId)
  }
  hostnames(): string[] {
    return ['203.0.113.10', 'app-01.example.com']
  }
  emitState(session: SetupSessionDto | null): void {
    this.states.push(session)
  }
  emitLog(lines: SetupLogLineDto[]): void {
    this.logs.push(...lines)
  }
  attention(): void {
    this.attentions += 1
  }
  async writeReport(hostLabel: string, startedAt: number, markdown: string): Promise<string> {
    this.reports.push({ hostLabel, startedAt, markdown })
    return `C:\\Users\\me\\Documents\\Infra Companion\\Setup\\${hostLabel}\\report.md`
  }
  lang(): 'en' {
    return 'en'
  }
  appVersion(): string {
    return '0.10.0'
  }
  now(): number {
    return Date.now()
  }
}

const START: SetupStartOptions = { hostId: 'h1', hostLabel: 'app-01', request: 'Install nginx', approvalMode: 'each', durationMinutes: 120, jobTimeoutMinutes: 30 }

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** Mã phiên mà "agent" của test nhận được trong lời nhắn giao việc — giữ lại cả sau khi phiên xong. */
const KEYS = new WeakMap<SetupManager, string>()

async function ready(backend = new FakeBackend(), options: Partial<SetupStartOptions> = {}): Promise<{ backend: FakeBackend; manager: SetupManager }> {
  const manager = new SetupManager(backend)
  const dto = manager.start({ ...START, ...options })
  if (dto.agentKey) KEYS.set(manager, dto.agentKey)
  await settle()
  return { backend, manager }
}

/** Lời gọi tool của agent đã được giao việc (kèm mã phiên). */
function call(manager: SetupManager, name: string, args: Record<string, unknown>, client = 'Codex'): ReturnType<SetupManager['callTool']> {
  return manager.callTool(name, { session_key: KEYS.get(manager), ...args }, client)
}

function session(manager: SetupManager): SetupSessionDto {
  const s = manager.getState().session
  if (!s) throw new Error('no session')
  return s
}

async function run(manager: SetupManager, command: string, extra: Record<string, unknown> = {}): Promise<{ text: string; jobId: string; isError?: boolean }> {
  const out = await call(manager, 'setup_run', { host_id: 'h1', command, wait_seconds: 0, ...extra })
  const jobId = /job_id: (\S+)/.exec(out.result.text)?.[1] ?? ''
  return { text: out.result.text, jobId, isError: out.result.isError }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SetupManager — starting a session', () => {
  it('checks root, drops a marker file and takes the "before" snapshot', async () => {
    const { backend, manager } = await ready()
    const s = session(manager)
    expect(s.status).toBe('ready')
    expect(s.rootMode).toBe('root')
    expect(s.os?.id).toBe('almalinux')
    expect(backend.runs[0]).toMatch(/^touch \/var\/tmp\/infra-companion-setup-[a-z0-9]+\.mark; echo @@OS/)
    expect(manager.activeHostIds()).toEqual(['h1'])
  })

  it('fails with a readable reason (addresses removed) when root is not available', async () => {
    const backend = new FakeBackend()
    backend.prepareError = new Error('sudo on 203.0.113.10 asks for a password that is not stored')
    const { manager } = await ready(backend)
    const s = session(manager)
    expect(s.status).toBe('failed')
    expect(s.error).not.toContain('203.0.113.10')
    expect(backend.released).toEqual(['h1'])
    expect(manager.activeHostIds()).toEqual([])
  })

  it('allows only one live session', async () => {
    const { manager } = await ready()
    expect(() => manager.start(START)).toThrow(/already active/)
  })

  it('refuses commands while root access is still being checked', async () => {
    const backend = new FakeBackend()
    const manager = new SetupManager(backend)
    KEYS.set(manager, manager.start(START).agentKey ?? '')
    const out = await run(manager, 'dnf install -y nginx')
    expect(out.isError).toBe(true)
    expect(out.text).toMatch(/still checking/)
  })
})

describe('SetupManager — approve each command', () => {
  it('waits for the user, then runs only while the monitoring screen is open', async () => {
    const { backend, manager } = await ready()
    const first = await run(manager, 'dnf install -y nginx')
    expect(first.text).toContain('status: waiting_for_approval')
    expect(backend.attentions).toBe(1)
    expect(session(manager).jobs[0].pendingCommand).toBe('dnf install -y nginx')

    expect(manager.decide(first.jobId, true)).toEqual({ ok: true })
    expect(backend.streams).toHaveLength(0)
    expect(session(manager).jobs[0].status).toBe('queued')
    const queued = await call(manager, 'setup_status', { job_id: first.jobId, wait_seconds: 0 })
    expect(queued.result.text).toMatch(/monitoring screen .* is closed/)

    manager.setWatching(true)
    expect(backend.streams.map((stream) => stream.command)).toEqual(['dnf install -y nginx'])
    expect(session(manager).jobs[0].status).toBe('running')
    expect(session(manager).jobs[0].pendingCommand).toBeUndefined()
  })

  it('returns output to the agent with secrets masked, addresses removed and paging', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    backend.streams[0].handlers.onLines(['Installing nginx from 203.0.113.10', 'password=hunter2xyz'], 'stdout')
    backend.streams[0].handlers.onClose({ code: 0 })

    const status = await call(manager, 'setup_status', { job_id: job.jobId, wait_seconds: 0 })
    expect(status.result.text).toContain('status: done')
    expect(status.result.text).toContain('exit_code: 0')
    expect(status.result.text).toContain('next_line: 2')
    expect(status.result.text).not.toContain('203.0.113.10')
    expect(status.result.text).not.toContain('hunter2xyz')

    const later = await call(manager, 'setup_status', { job_id: job.jobId, from_line: 2, wait_seconds: 0 })
    expect(later.result.text.split('--- output ---')[1].trim()).toBe('')
  })

  it('runs approved commands one at a time, in order', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const a = await run(manager, 'dnf install -y nginx')
    const b = await run(manager, 'systemctl enable --now nginx')
    manager.decide(a.jobId, true)
    manager.decide(b.jobId, true)
    expect(backend.streams).toHaveLength(1)
    backend.streams[0].handlers.onClose({ code: 0 })
    expect(backend.streams.map((stream) => stream.command)).toEqual(['dnf install -y nginx', 'systemctl enable --now nginx'])
    expect(session(manager).status).toBe('running')
    backend.streams[1].handlers.onClose({ code: 1 })
    const s = session(manager)
    expect(s.status).toBe('ready')
    expect(s.jobs.map((job) => job.status)).toEqual(['done', 'failed'])
    expect(s.jobs[1].exitCode).toBe(1)
  })

  it('runs the command the user edited, and tells the agent', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install nginx')
    expect(manager.decide(job.jobId, true, 'dnf install -y nginx')).toEqual({ ok: true })
    expect(backend.streams[0].command).toBe('dnf install -y nginx')
    backend.streams[0].handlers.onClose({ code: 0 })
    const status = await call(manager, 'setup_status', { job_id: job.jobId, wait_seconds: 0 })
    expect(status.result.text).toContain('The user edited the command')
    expect(session(manager).jobs[0].editedCommand).toBe('dnf install -y nginx')
  })

  it('will not accept an edit into a command that is always refused', async () => {
    const { backend, manager } = await ready()
    const job = await run(manager, 'dnf install -y nginx')
    expect(manager.decide(job.jobId, true, 'rm -rf /')).toEqual({ ok: false, error: 'blocked' })
    expect(session(manager).jobs[0].status).toBe('awaiting')
    expect(backend.streams).toHaveLength(0)
  })

  it('tells the agent a declined command was declined', async () => {
    const { manager } = await ready()
    const job = await run(manager, 'dnf install -y nginx')
    const pending = call(manager, 'setup_status', { job_id: job.jobId, wait_seconds: 20 })
    manager.decide(job.jobId, false)
    const out = await pending
    expect(out.result.text).toContain('status: denied')
    expect(out.result.text).toMatch(/declined/)
  })

  it('refuses blocked commands without asking the user', async () => {
    const { backend, manager } = await ready()
    const out = await run(manager, 'rm -rf /')
    expect(out.isError).toBe(true)
    expect(out.text).toMatch(/^Refused/)
    expect(backend.attentions).toBe(0)
    expect(session(manager).jobs[0].status).toBe('blocked')
  })

  it('caps how many commands can wait for approval at once', async () => {
    const { manager } = await ready()
    for (let i = 0; i < 5; i++) await run(manager, `echo ${i}`)
    const sixth = await run(manager, 'echo 6')
    expect(sixth.isError).toBe(true)
    expect(sixth.text).toMatch(/Too many commands/)
  })

  it('long-polls: setup_run returns as soon as the command finishes', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const pending = call(manager, 'setup_run', { host_id: 'h1', command: 'uptime', wait_seconds: 30 })
    await settle()
    const jobId = session(manager).jobs[0].id
    manager.decide(jobId, true)
    backend.streams[0].handlers.onLines(['up 3 days'], 'stdout')
    backend.streams[0].handlers.onClose({ code: 0 })
    const out = await pending
    expect(out.result.text).toContain('status: done')
    expect(out.result.text).toContain('up 3 days')
    expect(out.log.outcome).toBe('ok')
  })
})

describe('SetupManager — approve a plan', () => {
  const STEPS = [
    { title: 'Install', commands: ['dnf install -y nginx'] },
    { title: 'Firewall', commands: ['firewall-cmd --permanent --add-service=http', 'firewall-cmd --reload'] },
    { title: 'Cleanup', commands: ['rm -rf /var/cache/dnf/*'] }
  ]

  it('runs matching commands without asking again once the plan is approved', async () => {
    const { backend, manager } = await ready(undefined, { approvalMode: 'plan' })
    manager.setWatching(true)
    const submitted = await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: STEPS, wait_seconds: 0 })
    expect(submitted.log.outcome).toBe('pending')
    expect(session(manager).plan.status).toBe('awaiting')
    expect(session(manager).plan.pending?.[1].commands).toEqual(STEPS[1].commands)

    const early = await run(manager, 'dnf install -y nginx', { step: 1 })
    expect(session(manager).jobs[0].waitingPlan).toBe(true)
    expect(early.text).toMatch(/plan, which the user has not approved/)

    manager.decidePlan(true)
    expect(session(manager).jobs[0]).toMatchObject({ status: 'running', approvedBy: 'plan', step: 0, planIndex: 0 })
    expect(session(manager).plan.pending).toBeUndefined()
    backend.streams[0].handlers.onClose({ code: 0 })

    const next = await run(manager, 'firewall-cmd --permanent --add-service=http')
    expect(session(manager).jobs[1]).toMatchObject({ approvedBy: 'plan', step: 1, planIndex: 0 })
    expect(next.text).not.toContain('waiting_for_approval')
  })

  it('still asks for risky commands even when they are in the approved plan', async () => {
    const { manager } = await ready(undefined, { approvalMode: 'plan' })
    await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: STEPS, wait_seconds: 0 })
    manager.decidePlan(true)
    const risky = await run(manager, 'rm -rf /var/cache/dnf/*')
    expect(risky.text).toContain('status: waiting_for_approval')
    expect(session(manager).jobs[0].hazards).toContain('destructive')
  })

  it('asks for commands that are not in the plan', async () => {
    const { manager } = await ready(undefined, { approvalMode: 'plan' })
    await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: STEPS, wait_seconds: 0 })
    manager.decidePlan(true)
    const extra = await run(manager, 'dnf install -y php')
    expect(extra.text).toContain('status: waiting_for_approval')
    expect(session(manager).jobs[0].planIndex).toBeNull()
  })

  it('falls back to asking each command when the plan is rejected', async () => {
    const { backend, manager } = await ready(undefined, { approvalMode: 'plan' })
    const pending = call(manager, 'setup_submit_plan', { host_id: 'h1', steps: STEPS, wait_seconds: 20 })
    await settle()
    await run(manager, 'dnf install -y nginx')
    manager.decidePlan(false)
    const out = await pending
    expect(out.result.isError).toBe(true)
    expect(out.result.text).toMatch(/rejected the plan/)
    const job = session(manager).jobs[0]
    expect(job.status).toBe('awaiting')
    expect(job.waitingPlan).toBeUndefined()
    expect(backend.streams).toHaveLength(0)
  })

  it('records the plan without approval in "each" mode', async () => {
    const { manager } = await ready()
    const out = await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: STEPS, wait_seconds: 0 })
    expect(out.result.text).toMatch(/^Plan recorded/)
    expect(session(manager).plan.status).toBe('recorded')
    const job = await run(manager, 'dnf install -y nginx')
    expect(job.text).toContain('status: waiting_for_approval')
  })
})

describe('SetupManager — pause, stop, timeout', () => {
  it('holds approved commands while paused', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    manager.pause()
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    expect(backend.streams).toHaveLength(0)
    expect(session(manager).status).toBe('paused')
    manager.resume()
    expect(backend.streams).toHaveLength(1)
    expect(session(manager).status).toBe('running')
  })

  it('stops a command that runs past its timeout', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf update -y', { timeout_minutes: 10 })
    manager.decide(job.jobId, true)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await settle()
    expect(backend.signals).toEqual(['TERM'])
    expect(backend.streams[0].stopped).toBe(true)
    expect(session(manager).jobs[0].status).toBe('timeout')
  })

  it('lets the user stop a running command', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf update -y')
    manager.decide(job.jobId, true)
    manager.stopJob(job.jobId)
    await settle()
    expect(backend.streams[0].stopped).toBe(true)
    expect(session(manager).jobs[0]).toMatchObject({ status: 'stopped', detail: 'stopped by the user' })
  })

  it('kills the process group on the host, escalating to KILL when TERM is ignored', async () => {
    const backend = new FakeBackend()
    backend.diesOn = 'KILL'
    const { manager } = await ready(backend)
    manager.setWatching(true)
    const job = await run(manager, 'dnf update -y')
    manager.decide(job.jobId, true)
    expect(backend.streams[0].script).toMatch(/^cut -d' ' -f5 \/proc\/self\/stat > \/var\/tmp\/infra-companion-setup-[a-z0-9]+-1\.pgid\ntrap /)
    manager.stopJob(job.jobId)
    await settle()
    expect(backend.signals).toEqual(['TERM'])
    expect(session(manager).jobs[0].status).toBe('running')
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(backend.signals).toEqual(['TERM', 'KILL'])
    expect(session(manager).jobs[0].status).toBe('stopped')
  })

  it('closes the channel anyway when the host ignores every signal', async () => {
    const backend = new FakeBackend()
    backend.diesOn = null
    const { manager } = await ready(backend)
    manager.setWatching(true)
    const job = await run(manager, 'dnf update -y')
    manager.decide(job.jobId, true)
    manager.stopJob(job.jobId)
    await vi.advanceTimersByTimeAsync(10_000)
    await settle()
    expect(backend.signals).toEqual(['TERM', 'KILL'])
    expect(backend.streams[0].stopped).toBe(true)
    expect(session(manager).jobs[0].status).toBe('stopped')
  })

  it('does not start the next queued command when the session is stopped', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const a = await run(manager, 'dnf update -y')
    const b = await run(manager, 'dnf install -y nginx')
    manager.decide(a.jobId, true)
    manager.decide(b.jobId, true)
    await manager.stop()
    expect(backend.streams).toHaveLength(1)
    const s = session(manager)
    expect(s.status).toBe('stopped')
    expect(s.jobs.map((job) => job.status)).toEqual(['stopped', 'stopped'])
    expect(backend.reports).toHaveLength(1)
    expect(backend.released).toEqual(['h1'])
    expect(manager.activeHostIds()).toEqual([])
  })

  it('ends the session (with a report) when it expires', async () => {
    const { backend, manager } = await ready(undefined, { durationMinutes: 60 })
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(session(manager).status).toBe('stopped')
    expect(session(manager).error).toBe('expired')
    expect(backend.reports).toHaveLength(1)
  })
})

describe('SetupManager — session key', () => {
  it('makes a fresh 128-bit key per session and compares it exactly', () => {
    const a = newSetupAgentKey()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(newSetupAgentKey()).not.toBe(a)
    expect(setupKeyMatches(a, a)).toBe(true)
    expect(setupKeyMatches(a, ` ${a} `)).toBe(true)
    expect(setupKeyMatches(a, a.slice(0, -1))).toBe(false)
    expect(setupKeyMatches(a, a.toUpperCase())).toBe(false)
    expect(setupKeyMatches(a, undefined)).toBe(false)
    expect(setupKeyMatches(a, 42)).toBe(false)
  })

  it('refuses every setup tool without the key, and shows nothing of the session', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    backend.streams[0].handlers.onLines(['secret output line'], 'stdout')

    const calls: Array<[string, Record<string, unknown>]> = [
      ['setup_get_task', {}],
      ['setup_submit_plan', { host_id: 'h1', steps: [{ title: 'x', commands: ['uptime'] }], wait_seconds: 0 }],
      ['setup_run', { host_id: 'h1', command: 'uptime', wait_seconds: 0 }],
      ['setup_status', { job_id: job.jobId, wait_seconds: 0 }],
      ['setup_stop', { job_id: job.jobId }],
      ['setup_finish', { host_id: 'h1', summary_markdown: 'done' }]
    ]
    for (const [name, args] of calls) {
      for (const key of [undefined, '', 'nope', newSetupAgentKey()]) {
        const out = await manager.callTool(name, { ...args, session_key: key }, 'Other agent')
        expect(out.result.isError, name).toBe(true)
        expect(out.result.text, name).toMatch(/handed to another agent/)
        expect(out.result.text, name).not.toMatch(/app-01|Install nginx|secret output/)
        expect(out.log.outcome, name).toBe('denied')
      }
    }
    // Không có gì bị đổi: lệnh vẫn chạy, không có lệnh mới, kế hoạch không có, phiên vẫn sống
    const s = session(manager)
    expect(s.jobs).toHaveLength(1)
    expect(s.jobs[0].status).toBe('running')
    expect(backend.streams[0].stopped).toBe(false)
    expect(s.plan.status).toBe('none')
    expect(s.status).toBe('running')
    expect(backend.reports).toHaveLength(0)
  })

  it('does not let a refused client pose as the agent, and logs it once per name', async () => {
    const { manager } = await ready()
    await call(manager, 'setup_get_task', {})
    expect(session(manager).agentClient).toBe('Codex')

    await manager.callTool('setup_get_task', {}, 'Other agent')
    await manager.callTool('setup_get_task', { session_key: 'x' }, 'Other agent')
    await manager.callTool('setup_get_task', {}, 'Third agent')
    const s = session(manager)
    expect(s.agentClient).toBe('Codex')
    expect(s.rejectedClients).toEqual(['Other agent', 'Third agent'])
    expect(manager.getState().log.filter((line) => line.event === 'rejected').map((line) => line.text)).toEqual(['Other agent', 'Third agent'])
  })

  it('hides the key once the session is over, and answers "no session" to callers without it', async () => {
    const { manager } = await ready()
    const job = await run(manager, 'uptime')
    await manager.stop()
    expect(session(manager).agentKey).toBeUndefined()

    const stranger = await manager.callTool('setup_status', { job_id: job.jobId, wait_seconds: 0 }, 'Other agent')
    expect(stranger.result.text).toMatch(/no active setup session/)
    // Agent giữ mã vẫn đọc được kết cục lệnh của mình
    const owner = await call(manager, 'setup_status', { job_id: job.jobId, wait_seconds: 0 })
    expect(owner.result.text).toMatch(/status: stopped/)
  })

  it('handing the session to another agent kills the old key and withdraws what the old agent sent', async () => {
    const { backend, manager } = await ready(undefined, { approvalMode: 'plan' })
    const oldKey = session(manager).agentKey ?? ''
    await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: [{ title: 'Nginx', commands: ['dnf install -y nginx'] }], wait_seconds: 0 })
    const awaiting = await run(manager, 'uptime')
    expect(session(manager).plan.status).toBe('awaiting')

    const dto = manager.rotateKey()
    expect(dto?.agentKey).toMatch(/^[0-9a-f]{32}$/)
    expect(dto?.agentKey).not.toBe(oldKey)
    expect(dto?.agentClient).toBeUndefined()
    const s = session(manager)
    expect(s.jobs.find((job) => job.id === awaiting.jobId)?.status).toBe('stopped')
    expect(s.plan.status).toBe('rejected')
    expect(manager.getState().log.some((line) => line.event === 'rekeyed')).toBe(true)

    const old = await manager.callTool('setup_run', { session_key: oldKey, host_id: 'h1', command: 'uptime', wait_seconds: 0 }, 'Codex')
    expect(old.result.text).toMatch(/handed to another agent/)
    const fresh = await manager.callTool('setup_get_task', { session_key: dto?.agentKey }, 'Claude Code')
    expect(fresh.result.isError).toBeUndefined()
    expect(session(manager).agentClient).toBe('Claude Code')
    expect(backend.streams).toHaveLength(0)
  })

  it('keeps a running command running when the session changes hands', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    manager.rotateKey()
    expect(session(manager).jobs[0].status).toBe('running')
    expect(backend.streams[0].stopped).toBe(false)
  })

  it('cannot rotate the key of a session that is over', async () => {
    const { manager } = await ready()
    await manager.stop()
    expect(manager.rotateKey()).toBeNull()
  })

  it('never writes the key into the report', async () => {
    const { backend, manager } = await ready()
    const key = KEYS.get(manager) ?? ''
    await call(manager, 'setup_finish', { host_id: 'h1', summary_markdown: `key ${key}` })
    expect(backend.reports).toHaveLength(1)
    expect(backend.reports[0].markdown).not.toContain(key)
  })
})

describe('SetupManager — finishing', () => {
  it('refuses to finish while a command is still running', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    const out = await call(manager, 'setup_finish', { host_id: 'h1' })
    expect(out.result.isError).toBe(true)
    expect(backend.reports).toHaveLength(0)
  })

  it('compares before/after, lists changed files and writes the report', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf install -y nginx')
    manager.decide(job.jobId, true)
    backend.changed = '/etc/nginx/nginx.conf\n/root/.bash_history\n'
    backend.streams[0].handlers.onClose({ code: 0 })

    const out = await call(manager, 'setup_finish', { host_id: 'h1', summary_markdown: 'Nginx is installed on 203.0.113.10.' })
    expect(out.result.isError).toBeUndefined()
    expect(out.result.text).toMatch(/Root access for this host is withdrawn/)

    const s = session(manager)
    expect(s.status).toBe('finished')
    expect(s.changedFiles).toEqual(['/etc/nginx/nginx.conf'])
    expect(s.agentSummary).not.toContain('203.0.113.10')
    expect(s.reportPath).toMatch(/report\.md$/)
    expect(backend.runs.some((command) => command.startsWith('rm -f /var/tmp/infra-companion-setup-'))).toBe(true)
    expect(backend.released).toEqual(['h1'])

    const md = backend.reports[0].markdown
    expect(md).toContain('dnf install -y nginx')
    expect(md).toContain('nginx')
    expect(md).toContain('/etc/nginx/nginx.conf')

    const after = await run(manager, 'uptime')
    expect(after.isError).toBe(true)
    expect(after.text).toMatch(/no active setup session/)
  })

  it('answers setup_get_task with the request and the state of the session', async () => {
    const { manager } = await ready()
    const out = await call(manager, 'setup_get_task', {})
    const task = JSON.parse(out.result.text) as Record<string, unknown>
    expect(task).toMatchObject({ host_id: 'h1', host: 'app-01', request: 'Install nginx', root: 'root', monitoring_screen_open: false })
    expect(session(manager).agentClient).toBe('Codex')
  })

  it('shutdown without a report withdraws root at once', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const job = await run(manager, 'dnf update -y')
    manager.decide(job.jobId, true)
    await manager.shutdown('vault locked', false)
    expect(backend.streams[0].stopped).toBe(true)
    expect(backend.released).toEqual(['h1'])
    expect(backend.reports).toHaveLength(0)
    expect(session(manager)).toMatchObject({ status: 'stopped', error: 'vault locked' })
  })
})

describe('SetupManager — setup_write_file', () => {
  const OLD = 'server {\n  listen 80;\n  root /var/www/html;\n}\n'
  const probeOf = (content: string, mode = '644'): string => `${Buffer.byteLength(content)} ${mode} root:root regular file\n${Buffer.from(content).toString('base64')}\n`

  async function writeFile(manager: SetupManager, args: Record<string, unknown>): Promise<{ text: string; jobId: string; isError?: boolean }> {
    const out = await call(manager, 'setup_write_file', { host_id: 'h1', wait_seconds: 0, ...args })
    return { text: out.result.text, jobId: /job_id: (\S+)/.exec(out.result.text)?.[1] ?? '', isError: out.result.isError }
  }

  it('reads the current file, shows the diff, and writes through stdin only after approval', async () => {
    const backend = new FakeBackend()
    backend.files['/etc/nginx/conf.d/app.conf'] = probeOf(OLD)
    const { manager } = await ready(backend)
    manager.setWatching(true)
    const next = OLD.replace('listen 80;', 'listen 443 ssl;')
    const out = await writeFile(manager, { path: '/etc/nginx/conf.d/app.conf', content: next })
    expect(out.text).toContain('status: waiting_for_approval')
    const job = session(manager).jobs[0]
    expect(job).toMatchObject({ kind: 'file', status: 'awaiting', file: { path: '/etc/nginx/conf.d/app.conf', newFile: false, added: 1, removed: 1 } })
    expect(job.file?.diff.map((l) => `${l.kind}${l.text}`)).toContain('+  listen 443 ssl;')
    expect(job.pendingCommand).toBeUndefined()
    expect(backend.streams).toHaveLength(0)

    manager.decide(out.jobId, true)
    expect(backend.streams).toHaveLength(1)
    const stream = backend.streams[0]
    expect(stream.stdin?.toString('utf8')).toBe(next)
    // Nội dung KHÔNG nằm trong lệnh, và chỉ ghi khi file vẫn y như lúc duyệt
    expect(stream.script).not.toContain('listen 443')
    expect(stream.script).toMatch(/grep -qx [0-9a-f]{64}/)
    expect(stream.script).toContain("cp -p -- '/etc/nginx/conf.d/app.conf' '/etc/nginx/conf.d/app.conf.infra-bak-")
    stream.handlers.onLines(['backup: /etc/nginx/conf.d/app.conf.infra-bak-20261210-090000'], 'stdout')
    stream.handlers.onClose({ code: 0 })
    expect(session(manager).jobs[0]).toMatchObject({ status: 'done', file: { backupPath: '/etc/nginx/conf.d/app.conf.infra-bak-20261210-090000' } })
  })

  it('always asks, even when the plan was approved', async () => {
    const { manager } = await ready(new FakeBackend(), { approvalMode: 'plan' })
    await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: [{ title: 'Config', commands: ['write /etc/app.conf'] }], wait_seconds: 0 })
    manager.decidePlan(true)
    const out = await writeFile(manager, { path: '/etc/app.conf', content: 'a=1\n' })
    expect(out.text).toContain('status: waiting_for_approval')
    expect(session(manager).jobs[0].file?.newFile).toBe(true)
  })

  it('refuses bad paths, missing directories, symlinks and binary files before asking anyone', async () => {
    const backend = new FakeBackend()
    backend.files['/etc/link.conf'] = '0 777 root:root symbolic link\n'
    backend.files['/opt/bin.dat'] = probeOf('\u0000ELF')
    backend.files['/srv/x/a.conf'] = 'INFRA_NO_DIR\n'
    const { manager } = await ready(backend)
    expect((await writeFile(manager, { path: 'etc/x', content: 'a' })).text).toMatch(/absolute/)
    expect((await writeFile(manager, { path: '/etc/link.conf', content: 'a' })).text).toMatch(/symbolic link/)
    expect((await writeFile(manager, { path: '/opt/bin.dat', content: 'a' })).text).toMatch(/not a text file/)
    expect((await writeFile(manager, { path: '/srv/x/a.conf', content: 'a' })).text).toMatch(/does not exist/)
    expect((await writeFile(manager, { path: '/etc/a.conf', content: 'a', mode: 'rwx' })).text).toMatch(/octal/)
    expect(session(manager).jobs).toHaveLength(0)
    expect(backend.attentions).toBe(0)
  })

  it('does nothing when the file already has this content', async () => {
    const backend = new FakeBackend()
    backend.files['/etc/app.conf'] = probeOf(OLD)
    const { manager } = await ready(backend)
    const out = await writeFile(manager, { path: '/etc/app.conf', content: OLD })
    expect(out.text).toMatch(/already has exactly this content/)
    expect(session(manager).jobs).toHaveLength(0)
  })

  it('marks SSH and sudo files as able to lock you out', async () => {
    const { manager } = await ready()
    await writeFile(manager, { path: '/etc/ssh/sshd_config.d/10-app.conf', content: 'PasswordAuthentication no\n' })
    expect(session(manager).jobs[0].hazards).toContain('lockout')
  })
})

describe('SetupManager — secret placeholders', () => {
  it('waits for the value, fills it in through stdin and masks it everywhere after', async () => {
    const { backend, manager } = await ready()
    manager.setWatching(true)
    const out = await run(manager, "mysql -uroot -e \"ALTER USER root@localhost IDENTIFIED BY '{{secret:db_root}}'\"")
    expect(out.text).toMatch(/Waiting for the user to enter a value for \{\{secret:db_root\}\}/)
    expect(session(manager).jobs[0].missingSecrets).toEqual(['db_root'])
    expect(session(manager).secrets).toEqual([{ name: 'db_root', set: false, source: undefined, locked: false }])

    // Chưa có giá trị thì không duyệt được
    expect(manager.decide(out.jobId, true)).toEqual({ ok: false, error: 'missing-secret' })
    expect(manager.setSecret('db_root', 'short')).toEqual({ ok: false, error: 'too-short' })
    expect(manager.setSecret('db_root', "has'quote99")).toEqual({ ok: false, error: 'bad-chars' })
    expect(manager.setSecret('db_root', 'Corr3ctHorseBattery')).toEqual({ ok: true })
    expect(manager.decide(out.jobId, true)).toEqual({ ok: true })

    const stream = backend.streams[0]
    expect(stream.script).not.toContain('Corr3ctHorseBattery')
    expect(stream.script).not.toContain('{{secret:')
    expect(stream.stdin?.toString('utf8')).toContain("IDENTIFIED BY 'Corr3ctHorseBattery'")

    stream.handlers.onLines(['set password to Corr3ctHorseBattery'], 'stdout')
    stream.handlers.onClose({ code: 0 })
    const status = await call(manager, 'setup_status', { job_id: out.jobId, wait_seconds: 0 })
    expect(status.result.text).not.toContain('Corr3ctHorseBattery')
    expect(status.result.text).toContain('{{secret:db_root}}')
    expect(backend.logs.some((line) => line.text.includes('Corr3ctHorseBattery'))).toBe(false)
    expect(JSON.stringify(manager.getState())).not.toContain('Corr3ctHorseBattery')

    // Đã dùng để chạy → khoá, không đổi được nữa
    expect(manager.setSecret('db_root', 'An0therValue1234')).toEqual({ ok: false, error: 'locked' })
    expect(manager.secretValue('db_root')).toBe('Corr3ctHorseBattery')
  })

  it('generates a value on request, and the plan cannot skip a missing secret', async () => {
    const { backend, manager } = await ready(new FakeBackend(), { approvalMode: 'plan' })
    manager.setWatching(true)
    const cmd = "useradd app && echo 'app:{{secret:app_pw}}' | chpasswd"
    await call(manager, 'setup_submit_plan', { host_id: 'h1', steps: [{ title: 'User', commands: [cmd] }], wait_seconds: 0 })
    manager.decidePlan(true)
    const out = await run(manager, cmd, { step: 1 })
    expect(session(manager).jobs[0].status).toBe('awaiting')
    expect(manager.setSecret('app_pw', null)).toEqual({ ok: true })
    expect(session(manager).secrets[0]).toMatchObject({ name: 'app_pw', set: true, source: 'generated' })
    expect(manager.secretValue('app_pw')).toMatch(/^[A-Za-z0-9]{24}$/)
    manager.decide(out.jobId, true)
    expect(backend.streams).toHaveLength(1)
  })

  it('rejects malformed placeholders and forgets values when the vault locks', async () => {
    const { manager } = await ready()
    const bad = await run(manager, "mysql -p'{{secret:my-pw}}'")
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/Malformed secret placeholder/)
    manager.setSecret('keep_me', 'ValueValue123')
    await manager.shutdown('vault locked', false)
    expect(manager.secretValue('keep_me')).toBeNull()
  })

  it('placeholders are shown as they are, not masked as passwords', async () => {
    const { manager } = await ready()
    await run(manager, "mysql -uroot -p'{{secret:db_root}}' -e 'SELECT 1'")
    const job = session(manager).jobs[0]
    expect(job.command).toContain("-p'{{secret:db_root}}'")
    expect(job.hazards).not.toContain('secret')
  })
})
