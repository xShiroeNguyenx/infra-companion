import {
  LOCAL_API_ENDPOINTS,
  LOCAL_API_LIMITS,
  type AppEventDto,
  type HostProposalRecord,
  type LocalApiEndpoint,
  type LocalApiErrorName,
  type LocalApiScope,
  type MetricSampleDto
} from '@infra/shared'
import { parseHostProposal, type HostProposalIssue } from './hostProposal'

/**
 * Router của API cho công cụ ngoài: request đã qua xác thực → câu trả lời JSON. Không biết gì về
 * HTTP hay Electron, nên test được bằng backend giả.
 *
 * Danh sách endpoint lấy từ `LOCAL_API_ENDPOINTS` (shared) — cùng nguồn với trang tài liệu trong
 * app, nên tài liệu không lệch khỏi thứ server thật sự phục vụ.
 */

export interface LocalApiCaller {
  tokenId: string
  tokenName: string
  scopes: readonly LocalApiScope[]
}

export interface LocalApiRequest {
  method: string
  /** Đường dẫn SAU `/api/v1`, vd `/hosts`. */
  path: string
  query: URLSearchParams
  /** Body đã parse (chỉ có với POST). */
  body: unknown
  caller: LocalApiCaller
}

export interface LocalApiResponse {
  status: number
  body: unknown
  headers?: Record<string, string>
}

export interface LocalApiHostView {
  id: string
  label: string
  group: string | null
  protocol: string
  tags: string[]
}

export type LocalApiSubmitResult = { ok: true; record: HostProposalRecord } | { ok: false; code: 'too_many_pending' }

export interface LocalApiBackend {
  appVersion: string
  vaultUnlocked(): boolean
  /** KHÔNG có hostname / cổng / user: token chỉ-đọc lộ ra cũng không thành danh bạ địa chỉ của fleet. */
  hosts(): LocalApiHostView[]
  groups(): Array<{ id: string; name: string; parentId: string | null }>
  samples(): Array<{ label: string; sample: MetricSampleDto }>
  events(query: { since?: number; limit: number }): AppEventDto[]
  submitProposal(caller: LocalApiCaller, input: { source: string | null; note: string | null; rows: HostProposalRecord['rows'] }): LocalApiSubmitResult
  /** Chỉ trả đề xuất do CHÍNH token này gửi. */
  getProposal(caller: LocalApiCaller, id: string): HostProposalRecord | null
}

export function apiError(status: number, code: LocalApiErrorName, message: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>): LocalApiResponse {
  return { status, body: { error: { code, message, ...extra } }, ...(headers ? { headers } : {}) }
}

function matchTemplate(template: string, path: string): Record<string, string> | null {
  const a = template.split('/')
  const b = path.split('/')
  if (a.length !== b.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i += 1) {
    const part = a[i] ?? ''
    const value = b[i] ?? ''
    if (part.startsWith('{') && part.endsWith('}')) {
      if (!value) return null
      params[part.slice(1, -1)] = decodeURIComponent(value)
    } else if (part !== value) return null
  }
  return params
}

/** Endpoint khớp đường dẫn + phương thức, hoặc lý do không khớp. */
export function resolveLocalApiEndpoint(
  method: string,
  path: string
): { endpoint: LocalApiEndpoint; params: Record<string, string> } | { error: 'not_found' } | { error: 'method_not_allowed'; allow: string[] } {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path
  const allow: string[] = []
  for (const endpoint of LOCAL_API_ENDPOINTS) {
    let params: Record<string, string> | null
    try {
      params = matchTemplate(endpoint.path, clean)
    } catch {
      params = null
    }
    if (!params) continue
    if (endpoint.method === method) return { endpoint, params }
    allow.push(endpoint.method)
  }
  return allow.length > 0 ? { error: 'method_not_allowed', allow } : { error: 'not_found' }
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

function proposalStatusBody(record: HostProposalRecord): Record<string, unknown> {
  return {
    id: record.id,
    status: record.status,
    source: record.source,
    total: record.rows.length,
    createdAt: iso(record.createdAt),
    expiresAt: iso(record.expiresAt),
    decidedAt: iso(record.decidedAt),
    added: record.added,
    skipped: record.skipped
  }
}

/** `since` nhận cả số ms lẫn chuỗi ISO-8601. */
function parseSince(raw: string | null): number | undefined | null {
  if (raw === null || raw === '') return undefined
  if (/^\d+$/.test(raw)) return Number(raw)
  const ms = Date.parse(raw)
  return Number.isNaN(ms) ? null : ms
}

function issuesForResponse(issues: readonly HostProposalIssue[]): Array<Record<string, unknown>> {
  return issues.map((issue) => ({ row: issue.row, field: issue.field, problem: issue.problem }))
}

export function routeLocalApi(req: LocalApiRequest, backend: LocalApiBackend): LocalApiResponse {
  const resolved = resolveLocalApiEndpoint(req.method, req.path)
  if ('error' in resolved) {
    return resolved.error === 'not_found'
      ? apiError(404, 'not_found', `No endpoint ${req.method} ${req.path}`)
      : apiError(405, 'method_not_allowed', `Use ${resolved.allow.join(', ')}`, {}, { Allow: resolved.allow.join(', ') })
  }
  const { endpoint, params } = resolved
  if (endpoint.scope && !req.caller.scopes.includes(endpoint.scope)) {
    return apiError(403, 'forbidden_scope', `This token does not have the "${endpoint.scope}" permission`, { required: endpoint.scope })
  }
  // Dữ liệu đọc từ vault / monitoring chỉ trả khi vault mở. Đề xuất host thì nhận cả khi khoá:
  // nó nằm ngoài vault và chỉ thành host khi người dùng mở khoá rồi duyệt.
  const needsVault = endpoint.id === 'hosts' || endpoint.id === 'groups' || endpoint.id === 'monitor' || endpoint.id === 'events'
  if (needsVault && !backend.vaultUnlocked()) {
    return apiError(423, 'vault_locked', 'Infra Companion is locked. Ask the user to unlock it.')
  }

  switch (endpoint.id) {
    case 'ping':
      return {
        status: 200,
        body: { app: 'Infra Companion', version: backend.appVersion, token: req.caller.tokenName, scopes: req.caller.scopes, vaultUnlocked: backend.vaultUnlocked() }
      }
    case 'hosts':
      return { status: 200, body: { hosts: backend.hosts() } }
    case 'groups':
      return { status: 200, body: { groups: backend.groups() } }
    case 'monitor':
      return {
        status: 200,
        body: {
          samples: backend.samples().map(({ label, sample }) => ({
            hostId: sample.hostId,
            label,
            ts: iso(sample.ts),
            ok: sample.ok,
            cpuPct: sample.cpuPct,
            load1: sample.load1,
            memUsedPct: sample.memUsedPct,
            diskUsedPct: sample.diskUsedPct,
            diskMount: sample.diskMount,
            uptimeSec: sample.uptimeSec,
            netRxKbps: sample.netRxKbps,
            netTxKbps: sample.netTxKbps
          }))
        }
      }
    case 'events': {
      const since = parseSince(req.query.get('since'))
      if (since === null) return apiError(400, 'invalid_request', '"since" must be milliseconds or an ISO-8601 time', { field: 'since' })
      const limitRaw = req.query.get('limit')
      const limit = limitRaw === null || limitRaw === '' ? 100 : Number(limitRaw)
      if (!Number.isInteger(limit) || limit < 1 || limit > LOCAL_API_LIMITS.eventsMax) {
        return apiError(400, 'invalid_request', `"limit" must be 1–${LOCAL_API_LIMITS.eventsMax}`, { field: 'limit' })
      }
      const events = backend.events({ ...(since !== undefined ? { since } : {}), limit })
      return {
        status: 200,
        body: {
          events: events.map((event) => ({
            id: event.id,
            ts: iso(event.ts),
            kind: event.kind,
            severity: event.severity,
            source: event.source,
            hostId: event.hostId,
            title: event.title,
            detail: event.detail
          }))
        }
      }
    }
    case 'proposalCreate': {
      const parsed = parseHostProposal(req.body)
      if (!parsed.ok) return apiError(400, parsed.code, parsed.message, { issues: issuesForResponse(parsed.issues) })
      const result = backend.submitProposal(req.caller, { source: parsed.source, note: parsed.note, rows: parsed.rows })
      if (!result.ok) {
        return apiError(429, 'too_many_pending', `This token already has ${LOCAL_API_LIMITS.maxPendingPerToken} proposals waiting for review`)
      }
      return { status: 202, body: proposalStatusBody(result.record) }
    }
    case 'proposalGet': {
      const record = backend.getProposal(req.caller, params.id ?? '')
      return record ? { status: 200, body: proposalStatusBody(record) } : apiError(404, 'not_found', 'No such proposal for this token')
    }
  }
}
