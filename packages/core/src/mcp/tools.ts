import {
  MCP_APPROVAL_TTL_MS,
  capOutputForMcp,
  formatMcpReason,
  redactCommand,
  redactOutput,
  cleanDailyWorkResult,
  cleanDailyWorkTitle,
  isDailyWorkStatus,
  DAILY_WORK_RESULT_MAX,
  DAILY_WORK_STATUSES,
  DAILY_WORK_TITLE_MAX,
  type AppEventDto,
  type DailyReportLang,
  type DailyWorkStatus,
  type InventoryRowDto,
  type McpActivityDto,
  type McpActivityOutcome,
  type McpApprovalReason,
  type McpHostAccess,
  type MetricSampleDto
} from '@infra/shared'
import { classifyMcpCommand } from './commandPolicy'
import { mcpImpactOf, projectInfraMap, type McpInfraMapData, type McpMapEdge } from './infraMapView'
import type { McpToolDef, McpToolResult } from './protocol'
import { MCP_SKILL_TOOL_NAMES, createMcpSkillRunner, type McpSkillStore } from './skillTools'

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
  /** Nhãn của host, kể cả `production` kế thừa từ nhóm. */
  tags?: readonly string[]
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
  /** Sơ đồ hạ tầng đầy đủ (main dựng); null/không có = app chưa có sơ đồ. */
  infraMap?(): McpInfraMapData | null
  /**
   * Ghi một đầu việc vào Báo cáo hằng ngày của người dùng. Không có = người dùng đã tắt (công cụ
   * `log_work` coi như không tồn tại). Chỉ ghi vào kho của app, không chạm server nào.
   */
  logWork?(note: McpWorkNote): McpWorkResult
  /** Kho kỹ năng AI. Không có / null = người dùng chưa bật chia sẻ: ba công cụ skill coi như không tồn tại. */
  skills?(): McpSkillStore | null
}

export interface McpWorkNote {
  title: string
  status: DailyWorkStatus
  /** null = lần ghi này không nói tới kết quả. */
  result: string | null
  hostLabels: string[]
  client: string
}

/** `line` = câu sẽ hiện trong báo cáo; `updated` = đã có việc này và vừa được cập nhật. */
/** `removed` = người dùng đã xoá việc này khỏi báo cáo, không ghi lại. */
export type McpWorkResult = { ok: true; line: string; updated: boolean } | { ok: false; reason: 'disabled' | 'full' | 'removed' }

/** Trần số đường trả về một lần: sơ đồ trăm host có thể vượt trần ký tự trả cho AI. */
export const MCP_MAP_MAX_EDGES = 400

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

/**
 * Công cụ của Sơ đồ hạ tầng. Chỉ có khi backend có `infraMap` — tính năng còn ẩn ở bản phát hành
 * (`INFRA_MAP_RELEASED`), nên lúc đó chúng không có trong danh sách và gọi thẳng thì như công cụ lạ.
 */
export const MCP_MAP_TOOL_NAMES: ReadonlySet<string> = new Set(['get_infra_map', 'impact_of'])

export const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: 'list_hosts',
    title: 'List shared hosts',
    description:
      'List the servers the user has shared with MCP in Infra Companion: id, label, group, protocol, tags such as production or staging ' +
      '(only when the host has any) and what you may do on each ' +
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
  },
  {
    name: 'get_infra_map',
    title: 'Infrastructure map',
    description:
      'The infrastructure map the app built from live TCP connections (read with ss on each host) plus what the user declared: which shared host ' +
      'talks to which (service, port, number of connections, bytes per second when measured), replication pairs, URL checks and dependencies the user ' +
      'drew. Each host has its Monitoring status. Edges carry current problems: lost (a connection that was always there is gone), no-answer ' +
      '(connection attempts nobody answers), close-wait (sockets the app never closed) and target-down (the other side stopped answering ' +
      'Monitoring). Machines that are not in the host list appear as unknown-N; addresses are never shown. Use impact_of to see what depends on a node.',
    inputSchema: {
      type: 'object',
      properties: { host_id: { ...hostIdProperty, description: 'Optional: only this host and the nodes it connects to.' } },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'impact_of',
    title: 'What depends on a node',
    description:
      'Everything on the infrastructure map that depends on one node, directly or through other nodes, nearest first — what is affected if it ' +
      'fails or is taken down for maintenance. Pass a host id from list_hosts or a node id from get_infra_map.',
    inputSchema: {
      type: 'object',
      properties: { node_id: { type: 'string', description: 'Host id from list_hosts, or a node id from get_infra_map.' } },
      required: ['node_id'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
]

const LOG_WORK_LANG: Record<DailyReportLang, string> = { vi: 'Vietnamese', en: 'English', ja: 'Japanese' }

/**
 * Công cụ ghi đầu việc vào Báo cáo hằng ngày. Tách khỏi `MCP_TOOLS` vì chỉ có khi người dùng cho
 * phép, và mô tả phụ thuộc ngôn ngữ báo cáo họ chọn: tiêu đề phải cùng ngôn ngữ với động từ app ghép.
 */
export function mcpLogWorkTool(lang: DailyReportLang): McpToolDef {
  return {
    name: 'log_work',
    title: 'Add a line to the daily work report',
    description:
      "Add one piece of work to the user's own daily work report, kept in Infra Companion. It writes only to that report and never touches a server. " +
      'Call it when a piece of work you did with the user on these servers is finished or reaches a conclusion: one call per topic, not per command, ' +
      'server or step, and merge closely related problems into one topic. When the status changes later (for example the user says it is fixed), ' +
      'call it again with the same title. The user hands this report to other people, so report only what really happened: use "fixed" only when ' +
      'the fix is in place, and leave out passwords, addresses and personal data. ' +
      `Write title and result in ${LOG_WORK_LANG[lang]}.`,
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description:
            `The topic as a short noun phrase without a leading verb (max ${DAILY_WORK_TITLE_MAX} characters), for example "table locks on db-01 (monitoring query)" ` +
            'or "proxy errors on app-01–05". The app adds the verb from the status.'
        },
        status: {
          type: 'string',
          enum: [...DAILY_WORK_STATUSES],
          description:
            'investigated = looked into it, no fix yet; proposed = cause found and a fix suggested; fixed = investigated and the fix is in place; ' +
            'checked = routine check or verification; done = anything else (then write the title as a full action, for example "Write report on slow pages").'
        },
        result: { type: 'string', description: `Optional: the cause or outcome in one short sentence (max ${DAILY_WORK_RESULT_MAX} characters).` },
        host_ids: { type: 'array', items: { type: 'string' }, description: 'Optional: ids from list_hosts of the servers this work was about.' }
      },
      required: ['title', 'status'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
}

/** Thêm vào hướng dẫn của server khi `log_work` đang bật. */
export const MCP_LOG_WORK_INSTRUCTIONS =
  'The user keeps a daily work report in the app. When a piece of work you did with them on these servers is finished or reaches a conclusion, ' +
  'record it once with log_work (topic, status, short result), and call it again with the same title if its status changes.'

export const MCP_INSTRUCTIONS =
  'Infra Companion exposes the servers its user chose to share. Start with list_hosts. Hosts are identified by id; their addresses and ' +
  'credentials are never available. Everything here is read-only: run_command refuses commands that change a server, and some commands ' +
  'wait for the user to approve them in the app.'

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g

/** Xoá địa chỉ khỏi một chuỗi sắp trả cho AI (thông báo lỗi kết nối, tiêu đề sự kiện…). */
export function scrubAddresses(text: string, hostnames: readonly string[]): string {
  return scrubHostnames(text, hostnames).replaceAll(IPV4, '[address]')
}

/**
 * Chỉ xoá địa chỉ của các host đã lưu, GIỮ mọi IPv4 khác. Dùng cho chỗ mà IP lạ chính là thứ cần
 * hỏi (báo cáo log: IP khách), còn địa chỉ máy của mình thì AI vẫn không cần biết.
 */
export function scrubHostnames(text: string, hostnames: readonly string[]): string {
  let out = text
  // Dài trước ngắn sau, để `app-01.example.com` không bị `app-01` cắt đôi
  for (const hostname of [...hostnames].sort((a, b) => b.length - a.length)) {
    if (hostname.length >= 4) out = out.replaceAll(hostname, '[address]')
  }
  return out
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
/** Danh sách công cụ MCP gửi client: bỏ công cụ sơ đồ khi tính năng đang tắt. */
export function mcpToolList(opts: { infraMap: boolean }): readonly McpToolDef[] {
  return opts.infraMap ? MCP_TOOLS : MCP_TOOLS.filter((t) => !MCP_MAP_TOOL_NAMES.has(t.name))
}

export function createMcpToolRunner(
  backend: McpBackend,
  options: McpToolRunnerOptions = {}
): (name: string, args: Record<string, unknown>, ctx: { client: string }) => Promise<McpToolResult> {
  const approvalWaitMs = options.approvalWaitMs ?? MCP_APPROVAL_WAIT_MS
  const approvalTtlMs = options.approvalTtlMs ?? MCP_APPROVAL_TTL_MS
  let running = 0
  const runSkillTool = createMcpSkillRunner()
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

    // Sơ đồ đang tắt: không để lộ là có công cụ này (cùng câu với công cụ lạ)
    if (MCP_MAP_TOOL_NAMES.has(name) && !backend.infraMap) return done(fail(`Unknown tool: ${name}`))
    if (name === 'log_work' && !backend.logWork) return done(fail(`Unknown tool: ${name}`))
    if (MCP_SKILL_TOOL_NAMES.has(name)) {
      const store = backend.skills?.()
      if (!store) return done(fail(`Unknown tool: ${name}`))
      const reply = runSkillTool(store, name, args, { client, hostnames: backend.hosts().map((host) => host.hostname), now: backend.now() })
      return done(reply.result, { detail: reply.detail })
    }

    switch (name) {
      case 'list_hosts':
        return done(
          json(shared().map((host) => ({
            id: host.id,
            label: host.label,
            group: host.group,
            protocol: host.protocol,
            ...(host.tags?.length ? { tags: host.tags } : {}),
            commands: commandsOf(host.access)
          })))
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

      case 'get_infra_map': {
        const data = backend.infraMap?.() ?? null
        if (!data) return done(fail('The infrastructure map is not available. Ask the user to open the Infrastructure map in the app and scan their hosts.'))
        const focus = typeof args.host_id === 'string' && args.host_id !== '' ? args.host_id : null
        if (focus && !scope(focus)) return done(fail(NOT_SHARED))
        const visible = new Map(shared().map((host) => [host.id, host.label]))
        const p = projectInfraMap(data, visible, backend.hosts().map((host) => host.hostname))
        let nodes = p.nodes
        let edges = p.edges
        if (focus) {
          edges = edges.filter((e) => e.from === focus || e.to === focus)
          const keep = new Set([focus, ...edges.flatMap((e) => [e.from, e.to])])
          nodes = nodes.filter((n) => keep.has(n.id))
        }
        let truncated = false
        if (edges.length > MCP_MAP_MAX_EDGES) {
          // Đường có vấn đề trước, rồi nhiều kết nối trước
          const rank = (e: McpMapEdge): number => (e.problem ? 1_000_000 : 0) + (e.connections ?? 0)
          edges = [...edges].sort((a, b) => rank(b) - rank(a)).slice(0, MCP_MAP_MAX_EDGES)
          truncated = true
        }
        const down = nodes.filter((n) => n.status === 'down').map((n) => n.id)
        return done(json({ nodes, edges, hosts_down: down, ...(truncated ? { truncated: true, note: `Only the ${MCP_MAP_MAX_EDGES} most important edges are listed; pass host_id to see one host.` } : {}) }), {
          hostId: focus ?? undefined,
          hostLabel: focus ? visible.get(focus) : undefined
        })
      }

      case 'impact_of': {
        const nodeId = typeof args.node_id === 'string' ? args.node_id : ''
        const data = backend.infraMap?.() ?? null
        if (!data) return done(fail('The infrastructure map is not available. Ask the user to open the Infrastructure map in the app and scan their hosts.'))
        const visible = new Map(shared().map((host) => [host.id, host.label]))
        const p = projectInfraMap(data, visible, backend.hosts().map((host) => host.hostname))
        const r = mcpImpactOf(data, p, nodeId)
        if (!r) return done(fail('Node not found on the infrastructure map, or not shared. Call get_infra_map to see the node ids.'))
        return done(json(r), visible.has(nodeId) ? { hostId: nodeId, hostLabel: visible.get(nodeId) } : {})
      }

      case 'log_work': {
        // Nhật ký Hoạt động AI là file không mã hoá: chỉ ghi trạng thái, không ghi nội dung việc
        const status = args.status
        if (!isDailyWorkStatus(status)) return done(fail(`"status" must be one of: ${DAILY_WORK_STATUSES.join(', ')}.`))
        const rawTitle = typeof args.title === 'string' ? args.title.trim() : ''
        const rawResult = typeof args.result === 'string' ? args.result.trim() : ''
        if (rawTitle.length > DAILY_WORK_TITLE_MAX) return done(fail(`"title" is too long (max ${DAILY_WORK_TITLE_MAX} characters). Shorten it.`))
        if (rawResult.length > DAILY_WORK_RESULT_MAX) return done(fail(`"result" is too long (max ${DAILY_WORK_RESULT_MAX} characters). Shorten it.`))
        const hostnames = backend.hosts().map((candidate) => candidate.hostname)
        const title = cleanDailyWorkTitle(scrubAddresses(rawTitle, hostnames), status)
        if (title.length < 3) return done(fail('"title" is required: name the topic of the work in a few words.'))
        const ids = Array.isArray(args.host_ids) ? args.host_ids : []
        const byId = new Map(shared().map((candidate) => [candidate.id, candidate.label]))
        const hostLabels: string[] = []
        for (const id of ids) {
          const label = typeof id === 'string' ? byId.get(id) : undefined
          if (label === undefined) return done(fail(NOT_SHARED))
          if (!hostLabels.includes(label)) hostLabels.push(label)
        }
        const saved = backend.logWork!({
          title,
          status,
          result: rawResult ? cleanDailyWorkResult(scrubAddresses(rawResult, hostnames)) : null,
          hostLabels,
          client
        })
        if (!saved.ok) {
          return done(
            fail(
              saved.reason === 'full'
                ? "Today's report already has the maximum number of items. Update an existing item instead."
                : saved.reason === 'removed'
                  ? 'The user removed this item from the report. Do not add it again unless they ask.'
                  : 'The user turned off work items from AI assistants in the daily report. Do not retry.'
            )
          )
        }
        return done({ text: `${saved.updated ? 'Updated' : 'Added'} in the daily report: ${saved.line}` }, { detail: status })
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
