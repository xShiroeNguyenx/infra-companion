import { randomBytes } from 'node:crypto'
import {
  HOST_PROPOSAL_PROTOCOLS,
  LOCAL_API_LIMITS,
  normalizeHostTags,
  type HostInput,
  type HostProposalAcceptInput,
  type HostProposalRecord,
  type HostProposalRow,
  type HostProposalStatus
} from '@infra/shared'
import { normalizeProposalHostname } from './hostProposal'

/**
 * Hàng chờ đề xuất host — hàm thuần; main giữ mảng bản ghi và ghi ra file. Đề xuất nằm NGOÀI vault
 * (nhận được cả khi vault khoá) và không chứa bí mật nào: chỉ tên, địa chỉ, cổng, user, nhãn.
 */

const STATUSES: readonly HostProposalStatus[] = ['pending', 'accepted', 'rejected', 'expired']

export function newProposalId(): string {
  return `p_${randomBytes(12).toString('base64url')}`
}

export function pendingCountFor(records: readonly HostProposalRecord[], tokenId: string): number {
  return records.filter((record) => record.status === 'pending' && record.tokenId === tokenId).length
}

export function createProposalRecord(input: {
  tokenId: string
  tokenName: string
  source: string | null
  note: string | null
  rows: HostProposalRow[]
  now: number
  id?: string
}): HostProposalRecord {
  return {
    id: input.id ?? newProposalId(),
    tokenId: input.tokenId,
    tokenName: input.tokenName,
    source: input.source,
    note: input.note,
    createdAt: input.now,
    expiresAt: input.now + LOCAL_API_LIMITS.proposalTtlMs,
    status: 'pending',
    decidedAt: null,
    rows: input.rows,
    added: [],
    skipped: 0
  }
}

/**
 * Chuyển đề xuất quá hạn sang `expired` và bỏ bản đã xử lý quá lâu (giữ thêm một TTL nữa để script
 * còn hỏi được trạng thái). Trả về mảng mới và cờ có thay đổi hay không.
 */
export function sweepProposals(records: readonly HostProposalRecord[], now: number): { records: HostProposalRecord[]; changed: boolean } {
  let changed = false
  const next: HostProposalRecord[] = []
  for (const record of records) {
    if (record.status === 'pending' && record.expiresAt <= now) {
      changed = true
      next.push({ ...record, status: 'expired', decidedAt: record.expiresAt })
      continue
    }
    if (record.status !== 'pending' && (record.decidedAt ?? record.createdAt) + LOCAL_API_LIMITS.proposalTtlMs <= now) {
      changed = true
      continue
    }
    next.push(record)
  }
  return { records: next, changed }
}

function isRow(raw: unknown): raw is HostProposalRow {
  if (!raw || typeof raw !== 'object') return false
  const row = raw as Record<string, unknown>
  return (
    typeof row.label === 'string' &&
    typeof row.hostname === 'string' &&
    normalizeProposalHostname(row.hostname) !== null &&
    typeof row.port === 'number' &&
    Number.isInteger(row.port) &&
    row.port >= 1 &&
    row.port <= 65535 &&
    (row.username === null || typeof row.username === 'string') &&
    typeof row.protocol === 'string' &&
    (HOST_PROPOSAL_PROTOCOLS as readonly string[]).includes(row.protocol) &&
    Array.isArray(row.tags) &&
    (row.group === null || typeof row.group === 'string')
  )
}

/** Đọc file hàng chờ một cách phòng thủ: bản ghi hỏng bị bỏ, không ném. */
export function normalizeStoredProposals(raw: unknown): HostProposalRecord[] {
  if (!Array.isArray(raw)) return []
  const out: HostProposalRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    if (
      typeof r.id !== 'string' ||
      typeof r.tokenId !== 'string' ||
      typeof r.tokenName !== 'string' ||
      typeof r.createdAt !== 'number' ||
      typeof r.expiresAt !== 'number' ||
      typeof r.status !== 'string' ||
      !(STATUSES as readonly string[]).includes(r.status) ||
      !Array.isArray(r.rows)
    ) {
      continue
    }
    const rows = r.rows.filter(isRow).map((row) => ({ ...row, tags: normalizeHostTags(row.tags) }))
    if (rows.length === 0) continue
    out.push({
      id: r.id,
      tokenId: r.tokenId,
      tokenName: r.tokenName,
      source: typeof r.source === 'string' ? r.source : null,
      note: typeof r.note === 'string' ? r.note : null,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      status: r.status as HostProposalStatus,
      decidedAt: typeof r.decidedAt === 'number' ? r.decidedAt : null,
      rows,
      added: Array.isArray(r.added)
        ? r.added.filter((a): a is { id: string; label: string } => !!a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string' && typeof (a as { label?: unknown }).label === 'string')
        : [],
      skipped: typeof r.skipped === 'number' ? r.skipped : 0
    })
  }
  return out
}

export type AcceptPlan = { ok: true; hosts: HostInput[]; skipped: number } | { ok: false; reason: 'no-rows' | 'bad-row' | 'bad-key' | 'bad-group' | 'bad-jump' }

/**
 * Dựng danh sách host sẽ lưu từ lựa chọn của người dùng trong hộp duyệt. Kiểm lại mọi id renderer
 * gửi (nhóm, key, jump host) với dữ liệu thật — renderer chỉ là nơi chọn, không phải nơi tin.
 */
export function planProposalAccept(
  record: Pick<HostProposalRecord, 'rows'>,
  input: Pick<HostProposalAcceptInput, 'rows' | 'groupId' | 'useSuggestedGroups' | 'auth' | 'jumpHostId'>,
  ctx: { groupIds: ReadonlySet<string>; keyIds: ReadonlySet<string>; hostIds: ReadonlySet<string>; suggestedGroupIds: ReadonlyArray<string | null> }
): AcceptPlan {
  const picked = [...new Set(input.rows)]
  if (picked.length === 0) return { ok: false, reason: 'no-rows' }
  if (picked.some((index) => !Number.isInteger(index) || index < 0 || index >= record.rows.length)) return { ok: false, reason: 'bad-row' }
  if (input.groupId !== null && !ctx.groupIds.has(input.groupId)) return { ok: false, reason: 'bad-group' }
  if (input.jumpHostId !== null && !ctx.hostIds.has(input.jumpHostId)) return { ok: false, reason: 'bad-jump' }
  if (input.auth.type === 'key' && !ctx.keyIds.has(input.auth.keyId)) return { ok: false, reason: 'bad-key' }

  const hosts: HostInput[] = picked
    .sort((a, b) => a - b)
    .map((index) => {
      const row = record.rows[index] as HostProposalRow
      const suggested = input.useSuggestedGroups ? (ctx.suggestedGroupIds[index] ?? null) : null
      const groupId = suggested && ctx.groupIds.has(suggested) ? suggested : input.groupId
      const ssh = row.protocol === 'ssh'
      const host: HostInput = {
        groupId,
        label: row.label,
        protocol: row.protocol,
        hostname: row.hostname,
        port: row.port,
        username: row.username,
        tags: row.tags,
        jumpChain: input.jumpHostId ? [input.jumpHostId] : null
      }
      // Cách xác thực chỉ có nghĩa với SSH; host loại khác giữ mặc định (null = kế thừa nhóm)
      if (ssh && input.auth.type === 'password') host.authType = 'password'
      else if (ssh && input.auth.type === 'agent') host.authType = 'agent'
      else if (ssh && input.auth.type === 'key') {
        host.authType = 'key'
        host.keyId = input.auth.keyId
      } else host.authType = null
      return host
    })
  return { ok: true, hosts, skipped: record.rows.length - hosts.length }
}
