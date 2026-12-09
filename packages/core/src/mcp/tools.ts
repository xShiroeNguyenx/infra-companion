import {
  MCP_APPROVAL_TTL_MS,
  capOutputForMcp,
  formatMcpReason,
  redactCommand,
  redactOutput,
  type AppEventDto,
  type InventoryRowDto,
  type McpActivityDto,
  type McpActivityOutcome,
  type McpApprovalReason,
  type McpHostAccess,
  type MetricSampleDto
} from '@infra/shared'
import { classifyMcpCommand } from './commandPolicy'
import type { McpToolDef, McpToolResult } from './protocol'

/**
 * Bộ tool MCP của app — toàn bộ phần RA QUYẾT ĐỊNH (host nào được thấy, lệnh nào được chạy, có
 * phải hỏi không, trả về những trường nào) nằm ở đây dưới dạng hàm trên một `McpBackend` giả
 * lập được, để test không cần Electron, vault hay SSH.
 *
 * Bất biến:
 *  · host chưa được chia sẻ và host không tồn tại trả CÙNG một thông báo — AI không dò được id;
 *  · không tool nào trả hostname / IP / user / cổng của host;
 *  · vault khoá thì mọi tool đều từ chối.
 */

/** Host nhìn từ phía tool. `hostname` chỉ dùng để XOÁ địa chỉ khỏi chuỗi trả ra, không bao giờ được trả. */
export interface McpHostInfo {
  id: string
  label: string
  group: string | null
  protocol: string
  hostname: string
}

export interface McpExecResult {
  ok: boolean
  stdout: string
  stderr: string
  code: number | null
  error?: string
  truncated?: boolean
}

export interface McpBackend {
  vaultUnlocked(): boolean
  hosts(): McpHostInfo[]
  access(): Record<string, McpHostAccess>
  latestSample(hostId: string): MetricSampleDto | undefined
  events(query: { since: number; limit: number }): AppEventDto[]
  inventory(): InventoryRowDto[]
  /** Hỏi người dùng trong app. Hết giờ (2 phút) / không có cửa sổ → false. */
  approve(question: { client: string; hostId: string; hostLabel: string; command: string; reason: McpApprovalReason }): Promise<boolean>
  exec(hostId: string, command: string, opts: { timeoutMs: number; maxOutputBytes: number }): Promise<McpExecResult>
  log(entry: McpActivityDto): void
  now(): number
}

export const MCP_MAX_COMMAND_LENGTH = 2000
export const MCP_DEFAULT_TIMEOUT_S = 30
/**
 * Trần cho CẢ một lời gọi (chờ duyệt + chạy lệnh). Client MCP tự bỏ cuộc sau khoảng một phút
 * (đo thật với Claude Code: lệnh chờ duyệt lâu là "The operation timed out", lệnh vẫn chạy trên
 * server nhưng kết quả không ai nhận) — nên server phải trả lời TRƯỚC mốc đó, bằng kết quả hoặc
 * bằng câu "đang chờ duyệt, gọi lại".
 */
export const MCP_CALL_BUDGET_S = 50
export const MCP_MAX_TIMEOUT_S = MCP_CALL_BUDGET_S
/** Giữ lời gọi tối đa bấy lâu để chờ người dùng bấm duyệt; quá thì trả "đang chờ duyệt". */
export const MCP_APPROVAL_WAIT_MS = 20_000
export { MCP_APPROVAL_TTL_MS }
export const MCP_MAX_PENDING_APPROVALS = 5
export const MCP_MAX_CONCURRENT = 3
/** Trần thu từ server (byte) và trần trả cho AI (ký tự, sau khi che bí mật). */
export const MCP_MAX_OUTPUT_BYTES = 2_000_000
export const MCP_MAX_RESULT_CHARS = 20_000

/** Export để trợ lý trong app (dùng lại runner này) thay bằng câu đúng ngữ cảnh của nó. */
export const MCP_NOT_SHARED = 'Host not found, or not shared with MCP. Call list_hosts to see the hosts you can use.'
const NOT_SHARED = MCP_NOT_SHARED

const hostIdProperty = { type: 'string', description: 'Host id from list_hosts.' }

export const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: 'list_hosts',
    title: 'List shared hosts',
    description:
      'List the servers the user has shared with MCP in Infra Companion: id, label, group, protocol and what you may do on each ' +
      '("commands": "none" = data only, "ask" = every command needs approval in the app, "auto" = known read-only commands run without asking). ' +
      'Addresses, usernames and credentials are never exposed — refer to hosts by id.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'get_monitoring',
    title: 'Latest monitoring samples',
    description:
      'Latest resource sample (CPU, load, memory, disk, swap, network, TCP connections, top process, service uptimes) for shared hosts that are ' +
      'currently being monitored in the app. Hosts without a sample are reported as not monitored.',
    inputSchema: { type: 'object', properties: { host_id: { ...hostIdProperty, description: 'Optional: only this host.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'list_events',
    title: 'Recent alerts and events',
    description:
      'Recent alerts, recoveries and markers recorded by the app for shared hosts (newest first). Use it to see what went wrong and when.',
    inputSchema: {
      type: 'object',
      properties: {
        host_id: { ...hostIdProperty, description: 'Optional: only this host.' },
        since_hours: { type: 'number', description: 'Look back this many hours (default 24, max 720).' },
        limit: { type: 'integer', description: 'Maximum events to return (default 50, max 200).' }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'get_inventory',
    title: 'Fleet inventory facts',
    description:
      'Facts collected by the Fleet Inventory tool for shared hosts: OS, kernel, CPU count, memory, root disk usage, uptime, listening ports, ' +
      'virtualization, pending reboot and software versions. Returns what was last collected; it does not connect to the host.',
    inputSchema: { type: 'object', properties: { host_id: { ...hostIdProperty, description: 'Optional: only this host.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'run_command',
    title: 'Run a read-only command',
    description:
      'Run ONE read-only shell command on a shared SSH host and return its exit code, stdout and stderr. Commands that write, delete, restart or ' +
      'install are refused. Well-known read-only commands (cat, tail, grep, ls, df, free, ps, ss, journalctl, systemctl status, docker ps/logs, ' +
      'kubectl get…) run immediately on hosts set to "auto"; anything else — shells, interpreters, database clients, shell variables, wildcards ' +
      'outside /var/log, files that may hold credentials — needs the user to approve it in the app. If they have not answered within about ' +
      '20 seconds the tool returns "waiting for approval": call run_command again with exactly the same host_id and command to collect the ' +
      'result (the user is not asked twice). ' +
      'Prefer simple pipelines of plain commands. Secrets in the output are masked and long output is truncated.',
    inputSchema: {
      type: 'object',
      properties: {
        host_id: hostIdProperty,
        command: { type: 'string', description: `The command line to run (max ${MCP_MAX_COMMAND_LENGTH} characters, single line).` },
        timeout_seconds: { type: 'integer', description: `Seconds before the command is stopped (default ${MCP_DEFAULT_TIMEOUT_S}, max ${MCP_MAX_TIMEOUT_S}).` }
      },
      required: ['host_id', 'command'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
  }
]

export const MCP_INSTRUCTIONS =
  'Infra Companion exposes the servers its user chose to share. Start with list_hosts. Hosts are identified by id; their addresses and ' +
  'credentials are never available. Everything here is read-only: run_command refuses commands that change a server, and some commands ' +
  'wait for the user to approve them in the app.'

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g

/** Xoá địa chỉ khỏi một chuỗi sắp trả cho AI (thông báo lỗi kết nối, tiêu đề sự kiện…). */
export function scrubAddresses(text: string, hostnames: readonly string[]): string {
  let out = text
  // Dài trước ngắn sau, để `app-01.example.com` không bị `app-01` cắt đôi
  for (const hostname of [...hostnames].sort((a, b) => b.length - a.length)) {
    if (hostname.length >= 4) out = out.replaceAll(hostname, '[address]')
  }
  return out.replaceAll(IPV4, '[address]')
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value ?? fallback))
}

function json(value: unknown): McpToolResult {
  return { text: JSON.stringify(value, null, 1) }
}

function fail(text: string): McpToolResult {
  return { text, isError: true }
}

function commandsOf(access: McpHostAccess): 'none' | 'ask' | 'auto' {
  return access === 'ask' || access === 'auto' ? access : 'none'
}

interface Approval {
  settled: boolean
  approved: boolean
  /** Có nghĩa khi đã `settled`: sau mốc này câu trả lời hết hiệu lực. */
  expiresAt: number
  promise: Promise<boolean>
}

type ApprovalOutcome = 'approved' | 'denied' | 'pending' | 'full'

export interface McpToolRunnerOptions {
  approvalWaitMs?: number
  approvalTtlMs?: number
  /**
   * Thời gian chờ duyệt có trừ vào thời gian chạy lệnh không (mặc định CÓ — client MCP bỏ cuộc sau
   * khoảng một phút). Trợ lý trong app không có giới hạn đó: user duyệt sau 60 giây thì lệnh vẫn
   * phải được chạy đủ thời gian của nó, không bị cắt còn 5 giây.
   */
  chargeApprovalWait?: boolean
}

/** Tạo hàm chạy tool trên một backend. Giữ bộ đếm lệnh đang chạy nên mỗi server dùng MỘT instance. */
export function createMcpToolRunner(
  backend: McpBackend,
  options: McpToolRunnerOptions = {}
): (name: string, args: Record<string, unknown>, ctx: { client: string }) => Promise<McpToolResult> {
  const approvalWaitMs = options.approvalWaitMs ?? MCP_APPROVAL_WAIT_MS
  const approvalTtlMs = options.approvalTtlMs ?? MCP_APPROVAL_TTL_MS
  let running = 0
  /** host + lệnh → câu hỏi đang treo / câu trả lời còn hạn. Khoá là CHÍNH XÁC lệnh, không chuẩn hoá. */
  const approvals = new Map<string, Approval>()

  /**
   * Xin duyệt một lệnh mà KHÔNG giữ lời gọi lâu hơn `approvalWaitMs`.
   *
   * Người dùng có 2 phút để trả lời trong app, client thì bỏ cuộc sớm hơn nhiều. Nên câu hỏi sống
   * độc lập với lời gọi: hết thời gian chờ thì trả `pending`, AI gọi lại đúng lệnh đó thì nối vào
   * câu hỏi đang treo (không hỏi lần hai) hoặc nhận luôn câu trả lời đã có. Câu trả lời dùng MỘT
   * lần — duyệt một lệnh không phải là duyệt mọi lần chạy sau của nó. Từ chối cũng được nhớ, để
   * AI gọi lại không làm hộp hỏi bật lên lần nữa.
   */
  const requestApproval = async (question: Parameters<McpBackend['approve']>[0]): Promise<ApprovalOutcome> => {
    const key = `${question.hostId}\n${question.command}`
    const now = backend.now()
    for (const [candidate, entry] of approvals) {
      if (entry.settled && entry.expiresAt <= now) approvals.delete(candidate)
    }

    let entry = approvals.get(key)
    if (!entry) {
      let pending = 0
      for (const candidate of approvals.values()) if (!candidate.settled) pending += 1
      if (pending >= MCP_MAX_PENDING_APPROVALS) return 'full'
      const created: Approval = { settled: false, approved: false, expiresAt: 0, promise: Promise.resolve(false) }
      created.promise = backend
        .approve(question)
        .catch(() => false)
        .then((approved) => {
          created.settled = true
          created.approved = approved
          created.expiresAt = backend.now() + approvalTtlMs
          return approved
        })
      approvals.set(key, created)
      entry = created
    }

    if (!entry.settled) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timedOut = await Promise.race([
        entry.promise.then(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(true), approvalWaitMs)
        })
      ])
      clearTimeout(timer)
      if (timedOut && !entry.settled) return 'pending'
    }
    approvals.delete(key)
    return entry.approved ? 'approved' : 'denied'
  }

  /** Host được chia sẻ (mức khác `hidden`) kèm mức của nó. */
  const shared = (): Array<McpHostInfo & { access: McpHostAccess }> => {
    const access = backend.access()
    return backend
      .hosts()
      .map((host) => ({ ...host, access: access[host.id] ?? 'hidden' }))
      .filter((host) => host.access !== 'hidden')
  }

  /** Danh sách host một tool dữ liệu sẽ trả: tất cả host được chia sẻ, hoặc đúng một host. */
  const scope = (hostId: unknown): Array<McpHostInfo & { access: McpHostAccess }> | null => {
    const all = shared()
    if (hostId === undefined || hostId === null || hostId === '') return all
    const one = all.find((host) => host.id === hostId)
    return one ? [one] : null
  }

  const run = async (name: string, args: Record<string, unknown>, client: string): Promise<{ result: McpToolResult; log: Partial<McpActivityDto> }> => {
    const done = (result: McpToolResult, log: Partial<McpActivityDto> = {}): { result: McpToolResult; log: Partial<McpActivityDto> } => ({
      result,
      log: { outcome: result.isError ? 'error' : 'ok', ...log }
    })

    if (!backend.vaultUnlocked()) {
      return done(fail('The Infra Companion vault is locked. Ask the user to unlock the app, then try again.'), { detail: 'vault locked' })
    }

    switch (name) {
      case 'list_hosts':
        return done(
          json(shared().map((host) => ({ id: host.id, label: host.label, group: host.group, protocol: host.protocol, commands: commandsOf(host.access) })))
        )

      case 'get_monitoring': {
        const hosts = scope(args.host_id)
        if (!hosts) return done(fail(NOT_SHARED))
        return done(
          json(
            hosts.map((host) => {
              const sample = backend.latestSample(host.id)
              if (!sample) return { id: host.id, label: host.label, monitored: false }
              // `error` của sample là thông báo kết nối thô (có thể chứa địa chỉ) → chỉ báo là đang lỗi
              const { hostId: _hostId, error: _error, ...metrics } = sample
              return { id: host.id, label: host.label, monitored: true, ...metrics }
            })
          )
        )
      }

      case 'list_events': {
        const hosts = scope(args.host_id)
        if (!hosts) return done(fail(NOT_SHARED))
        const byId = new Map(hosts.map((host) => [host.id, host]))
        const hostnames = backend.hosts().map((host) => host.hostname)
        const sinceHours = clamp(num(args.since_hours), 24, 0.1, 720)
        const limit = Math.trunc(clamp(num(args.limit), 50, 1, 200))
        const events = backend
          .events({ since: backend.now() - sinceHours * 3_600_000, limit: 2000 })
          // Sự kiện không gắn host (toàn app) có thể nhắc tới host chưa chia sẻ → không trả
          .filter((event) => event.hostId !== null && byId.has(event.hostId))
          .slice(0, limit)
          .map((event) => ({
            time: new Date(event.ts).toISOString(),
            host_id: event.hostId,
            host: byId.get(event.hostId ?? '')?.label,
            kind: event.kind,
            source: event.source,
            severity: event.severity,
            title: scrubAddresses(event.title, hostnames),
            detail: event.detail ? scrubAddresses(redactOutput(event.detail).text, hostnames) : null,
            acknowledged: event.ackedAt !== null
          }))
        return done(json(events))
      }

      case 'get_inventory': {
        const hosts = scope(args.host_id)
        if (!hosts) return done(fail(NOT_SHARED))
        const rows = new Map(backend.inventory().map((row) => [row.hostId, row]))
        return done(
          json(
            hosts.map((host) => {
              const row = rows.get(host.id)
              if (!row) return { id: host.id, label: host.label, collected: false }
              // hostname + ipv4 là địa chỉ thật của máy → bỏ; phần còn lại là số liệu
              const { hostname: _hostname, ipv4: _ipv4, ...facts } = row.facts
              return { id: host.id, label: host.label, collected: true, collected_at: new Date(row.collectedAt).toISOString(), ...facts }
            })
          )
        )
      }

      case 'run_command': {
        const command = typeof args.command === 'string' ? args.command.trim() : ''
        const shownCommand = redactCommand(command.slice(0, MCP_MAX_COMMAND_LENGTH)).text
        const host = typeof args.host_id === 'string' ? shared().find((candidate) => candidate.id === args.host_id) : undefined
        if (!host) return done(fail(NOT_SHARED), { command: shownCommand || undefined })
        const base = { hostId: host.id, hostLabel: host.label, command: shownCommand }

        if (!command) return done(fail('The "command" argument is required.'), base)
        if (command.length > MCP_MAX_COMMAND_LENGTH) {
          return done(fail(`Command is too long (max ${MCP_MAX_COMMAND_LENGTH} characters).`), { ...base, outcome: 'blocked', detail: 'too long' })
        }
        if (host.access === 'data') {
          return done(fail('Command execution is not enabled for this host. The user shared it for data only.'), {
            ...base,
            outcome: 'blocked',
            detail: 'host is data-only'
          })
        }
        if (host.protocol !== 'ssh') {
          return done(fail('Commands can only run on SSH hosts.'), { ...base, outcome: 'blocked', detail: 'not an SSH host' })
        }

        const verdict = classifyMcpCommand(command)
        if (verdict.level === 'blocked') {
          return done(fail(`Refused: this is not a read-only command (${verdict.reason}). Only read-only commands can run through MCP.`), {
            ...base,
            outcome: 'blocked',
            detail: verdict.reason
          })
        }

        // Chờ duyệt KHÔNG chiếm suất chạy lệnh: câu hỏi treo 2 phút không được chặn lệnh khác
        const startedAt = backend.now()
        const reason: McpApprovalReason | null =
          verdict.level === 'approval' ? verdict.reason : host.access === 'ask' ? { code: 'host-ask' } : null
        // Nhật ký hoạt động giữ câu tiếng Việt như trước; hộp duyệt tự dịch theo ngôn ngữ của app
        const reasonText = reason === null ? null : formatMcpReason(reason, 'vi')
        if (reason !== null) {
          const approval = await requestApproval({ client, hostId: host.id, hostLabel: host.label, command, reason })
          if (approval === 'pending') {
            return done(
              fail(
                'Waiting for approval: the user has not answered the prompt in the Infra Companion app yet. The command has NOT run. ' +
                  'Call run_command again with exactly the same host_id and command to get the result — do not change the command, ' +
                  'and tell the user a prompt is waiting for them in the app.'
              ),
              { ...base, outcome: 'pending', detail: reasonText ?? undefined }
            )
          }
          if (approval === 'full') {
            return done(fail(`Too many commands are waiting for approval (max ${MCP_MAX_PENDING_APPROVALS}). Ask the user to answer the prompts in the app first.`), {
              ...base,
              detail: 'too many pending approvals'
            })
          }
          if (approval === 'denied') {
            return done(fail('The user declined this command (or did not answer in time). Do not retry it unless the user asks.'), {
              ...base,
              outcome: 'denied',
              detail: reasonText ?? undefined
            })
          }
        }

        if (running >= MCP_MAX_CONCURRENT) {
          return done(fail(`Too many commands are running (max ${MCP_MAX_CONCURRENT}). Wait for one to finish, then retry.`), { ...base, detail: 'busy' })
        }
        running += 1
        try {
          // Phần thời gian đã tiêu cho việc chờ duyệt trừ vào thời gian chạy, để cả lời gọi vẫn
          // xong trước khi client bỏ cuộc
          const waitedS = options.chargeApprovalWait === false ? 0 : Math.max(0, (backend.now() - startedAt) / 1000)
          const budgetS = Math.max(5, MCP_CALL_BUDGET_S - waitedS)
          const timeoutS = Math.trunc(Math.min(clamp(num(args.timeout_seconds), MCP_DEFAULT_TIMEOUT_S, 1, MCP_MAX_TIMEOUT_S), budgetS))
          const res = await backend.exec(host.id, command, { timeoutMs: timeoutS * 1000, maxOutputBytes: MCP_MAX_OUTPUT_BYTES })
          const hostnames = backend.hosts().map((candidate) => candidate.hostname)
          if (!res.ok) {
            const error = scrubAddresses(res.error ?? 'command could not be run', hostnames)
            return done(fail(`Could not run the command: ${error}`), { ...base, detail: error })
          }
          const stdout = redactOutput(res.stdout)
          const stderr = redactOutput(res.stderr)
          const notes = [
            res.truncated ? 'output exceeded the size limit — the command was stopped' : null,
            stdout.redacted || stderr.redacted ? 'some values that look like secrets were masked' : null
          ].filter((note): note is string => note !== null)
          const text = [
            `exit code: ${res.code ?? 'unknown'}`,
            ...(notes.length > 0 ? [`note: ${notes.join('; ')}`] : []),
            '--- stdout ---',
            capOutputForMcp(stdout.text.trimEnd(), MCP_MAX_RESULT_CHARS),
            ...(stderr.text.trim() ? ['--- stderr ---', capOutputForMcp(stderr.text.trimEnd(), Math.floor(MCP_MAX_RESULT_CHARS / 4))] : [])
          ].join('\n')
          return done({ text }, { ...base, outcome: 'ok', detail: `exit ${res.code ?? '?'}${reason === null ? '' : ' · đã duyệt'}` })
        } finally {
          running -= 1
        }
      }

      default:
        return done(fail(`Unknown tool: ${name}`))
    }
  }

  return async (name, args, ctx) => {
    let outcome: { result: McpToolResult; log: Partial<McpActivityDto> }
    try {
      outcome = await run(name, args, ctx.client)
    } catch (error) {
      // Lỗi ném ra từ tầng kết nối thường mang địa chỉ host ("connect ECONNREFUSED …") → xoá trước khi trả
      let hostnames: string[] = []
      try {
        hostnames = backend.hosts().map((host) => host.hostname)
      } catch {
        /* vault vừa khoá giữa chừng — vẫn còn bộ lọc IPv4 */
      }
      const message = scrubAddresses(error instanceof Error ? error.message : String(error), hostnames)
      outcome = { result: fail(`Tool failed: ${message}`), log: { outcome: 'error', detail: message } }
    }
    try {
      backend.log({
        ts: backend.now(),
        client: ctx.client,
        tool: name,
        outcome: (outcome.log.outcome ?? 'ok') as McpActivityOutcome,
        ...outcome.log
      } as McpActivityDto)
    } catch {
      /* ghi nhật ký hỏng không được làm hỏng câu trả lời */
    }
    return outcome.result
  }
}
