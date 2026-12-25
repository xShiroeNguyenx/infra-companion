import { randomBytes } from 'node:crypto'
import {
  HOST_PROPOSAL_PROTOCOLS,
  LOCAL_API_LIMITS,
  PLUGIN_PROPOSAL_PREFIX,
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

/**
 * Bản ghi main giữ (và ghi ra file hàng chờ). `secrets` = mật khẩu plugin gửi kèm, ĐÃ mã hoá bằng DEK
 * của vault (cùng dạng với `password_enc`), cùng thứ tự với `rows`. Không bao giờ gửi ra renderer
 * hay plugin: mọi đường ra đi qua `publicProposal`. Bị xoá khi đề xuất được duyệt / từ chối / hết hạn.
 */
export interface StoredHostProposal extends HostProposalRecord {
  secrets?: Array<string | null>
}

/** Bỏ `secrets`, chỉ để lại số dòng có mật khẩu. Dùng cho MỌI đường ra khỏi main. */
export function publicProposal(record: StoredHostProposal): HostProposalRecord {
  const { secrets, ...rest } = record
  const count = secrets ? secrets.filter((s) => s !== null).length : 0
  return count > 0 ? { ...rest, passwords: count } : rest
}

/** Bỏ mật khẩu kèm theo (đề xuất đã xử lý xong thì không giữ lại dù là bản mã). */
export function withoutSecrets<T extends StoredHostProposal>(record: T): T {
  if (!record.secrets) return record
  const { secrets: _secrets, ...rest } = record
  return rest as T
}

/**
 * Gắn mật khẩu với đúng đề xuất + dòng trước khi mã hoá: sửa file hàng chờ để chuyển bản mã sang dòng
 * khác (host khác) thì giải ra sẽ không khớp và bị từ chối.
 */
export function bindProposalSecret(proposalId: string, index: number, password: string): string {
  return JSON.stringify({ b: `${proposalId}#${index}`, p: password })
}

export function unbindProposalSecret(proposalId: string, index: number, text: string | null): string | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as { b?: unknown; p?: unknown }
    return v.b === `${proposalId}#${index}` && typeof v.p === 'string' && v.p.length > 0 ? v.p : null
  } catch {
    return null
  }
}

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
  origin?: 'plugin'
}): HostProposalRecord {
  return {
    ...(input.origin ? { origin: input.origin } : {}),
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

/** Host plugin muốn gỡ (đã kiểm là do chính plugin đó thêm) — ảnh chụp lúc đề xuất. */
export interface RemovalTarget {
  id: string
  label: string
  hostname: string
  port: number
  username: string | null
  protocol: string
}

/**
 * Đề xuất GỠ host của một plugin. `rows` là ảnh chụp tên / địa chỉ để hộp duyệt và danh sách hiện
 * được cả khi host đã bị xoá tay; `hostIds` cùng thứ tự. Host có giao thức ngoài danh sách đề xuất
 * (không thể là do plugin thêm) bị bỏ.
 */
export function createRemovalRecord(input: {
  pluginId: string
  pluginName: string
  note: string | null
  targets: readonly RemovalTarget[]
  now: number
  id?: string
}): HostProposalRecord | null {
  const targets = input.targets.filter((t) => (HOST_PROPOSAL_PROTOCOLS as readonly string[]).includes(t.protocol))
  if (targets.length === 0) return null
  const record = createProposalRecord({
    tokenId: `${PLUGIN_PROPOSAL_PREFIX}${input.pluginId}`,
    tokenName: input.pluginName,
    source: null,
    note: input.note,
    rows: targets.map((t) => ({
      label: t.label,
      hostname: t.hostname,
      port: t.port,
      username: t.username,
      protocol: t.protocol as HostProposalRow['protocol'],
      tags: [],
      group: null
    })),
    now: input.now,
    id: input.id,
    origin: 'plugin'
  })
  return { ...record, kind: 'remove', hostIds: targets.map((t) => t.id), removed: [] }
}

/** Trạng thái đề xuất trả cho plugin: không có địa chỉ (plugin tự gửi lên rồi), không có dữ liệu của token khác. */
export interface PluginProposalView {
  id: string
  kind: 'add' | 'remove'
  status: HostProposalStatus
  total: number
  createdAt: number
  expiresAt: number
  decidedAt: number | null
  /** Đề xuất thêm: host người dùng đã thêm. */
  added: Array<{ id: string; label: string }>
  /** Đề xuất gỡ: host người dùng đã gỡ. */
  removed: Array<{ id: string; label: string }>
  skipped: number
}

export function pluginProposalView(record: HostProposalRecord): PluginProposalView {
  return {
    id: record.id,
    kind: record.kind === 'remove' ? 'remove' : 'add',
    status: record.status,
    total: record.rows.length,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    decidedAt: record.decidedAt,
    added: record.added.map((a) => ({ id: a.id, label: a.label })),
    removed: (record.removed ?? []).map((r) => ({ id: r.id, label: r.label })),
    skipped: record.skipped
  }
}

export type RemovalPlan = { ok: true; hostIds: string[]; skipped: number } | { ok: false; reason: 'no-rows' | 'bad-row' | 'not-owned' }

/**
 * Host sẽ gỡ khi người dùng duyệt: dòng được tick, host còn tồn tại và VẪN là do plugin đề xuất thêm
 * (kiểm lại lúc duyệt — giữa lúc đề xuất và lúc duyệt người dùng có thể đã xoá / thêm lại host).
 * Một dòng không còn thuộc plugin → từ chối cả lượt, không gỡ lặng lẽ một phần.
 */
export function planRemovalAccept(
  record: Pick<HostProposalRecord, 'rows' | 'hostIds'>,
  rows: readonly number[],
  owned: ReadonlySet<string>
): RemovalPlan {
  const ids = record.hostIds ?? []
  const picked = [...new Set(rows)]
  if (picked.length === 0) return { ok: false, reason: 'no-rows' }
  if (picked.some((index) => !Number.isInteger(index) || index < 0 || index >= ids.length)) return { ok: false, reason: 'bad-row' }
  const hostIds = picked.sort((a, b) => a - b).map((index) => ids[index] as string)
  if (hostIds.some((id) => !owned.has(id))) return { ok: false, reason: 'not-owned' }
  return { ok: true, hostIds, skipped: ids.length - hostIds.length }
}

/**
 * Chuyển đề xuất quá hạn sang `expired` và bỏ bản đã xử lý quá lâu (giữ thêm một TTL nữa để script
 * còn hỏi được trạng thái). Trả về mảng mới và cờ có thay đổi hay không.
 */
export function sweepProposals<T extends StoredHostProposal>(records: readonly T[], now: number): { records: T[]; changed: boolean } {
  let changed = false
  const next: T[] = []
  for (const record of records) {
    if (record.status === 'pending' && record.expiresAt <= now) {
      changed = true
      next.push(withoutSecrets({ ...record, status: 'expired', decidedAt: record.expiresAt }))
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
export function normalizeStoredProposals(raw: unknown): StoredHostProposal[] {
  if (!Array.isArray(raw)) return []
  const out: StoredHostProposal[] = []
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
    const fromPlugin = r.origin === 'plugin' && r.tokenId.startsWith(PLUGIN_PROPOSAL_PREFIX)
    const remove = r.kind === 'remove'
    if (remove) {
      // Chỉ plugin mới đề xuất gỡ được: bản ghi gỡ mang token API là file bị sửa tay → bỏ
      if (!fromPlugin) continue
      // Đề xuất gỡ: rows và hostIds phải khớp từng dòng, không thì bỏ cả bản ghi (không đoán)
      const hostIds = Array.isArray(r.hostIds) ? r.hostIds : []
      if (hostIds.length !== r.rows.length || !hostIds.every((id) => typeof id === 'string') || !r.rows.every(isRow)) continue
    }
    const rows = r.rows.filter(isRow).map((row) => ({ ...row, tags: normalizeHostTags(row.tags) }))
    if (rows.length === 0) continue
    // Mật khẩu kèm theo: chỉ đề xuất THÊM của plugin còn chờ, khớp từng dòng (dòng hỏng bị lọc → bỏ hết)
    const secrets =
      fromPlugin &&
      !remove &&
      r.status === 'pending' &&
      Array.isArray(r.secrets) &&
      rows.length === r.rows.length &&
      r.secrets.length === rows.length &&
      r.secrets.every((s) => s === null || (typeof s === 'string' && s.startsWith('v1:') && s.length <= 4000)) &&
      r.secrets.some((s) => s !== null)
        ? (r.secrets as Array<string | null>).slice()
        : null
    const pairs = (v: unknown): Array<{ id: string; label: string }> =>
      Array.isArray(v)
        ? v.filter((a): a is { id: string; label: string } => !!a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string' && typeof (a as { label?: unknown }).label === 'string')
        : []
    out.push({
      ...(fromPlugin ? { origin: 'plugin' as const } : {}),
      ...(remove ? { kind: 'remove' as const, hostIds: (r.hostIds as string[]).slice(), removed: pairs(r.removed) } : {}),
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
      added: pairs(r.added),
      skipped: typeof r.skipped === 'number' ? r.skipped : 0,
      ...(secrets ? { secrets } : {})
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
  input: Pick<HostProposalAcceptInput, 'rows' | 'groupId' | 'useSuggestedGroups' | 'auth' | 'jumpHostId'> & {
    /** Mật khẩu plugin gửi kèm, ĐÃ giải (chỉ ở main), cùng thứ tự với rows. */
    passwords?: ReadonlyArray<string | null>
  },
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
      // Mật khẩu plugin gửi kèm thắng cách đăng nhập chung của lượt (nó dành riêng cho host này)
      const password = input.passwords?.[index] ?? null
      if (password) {
        host.password = password
        if (ssh) {
          host.authType = 'password'
          host.keyId = null
        }
      }
      return host
    })
  return { ok: true, hosts, skipped: record.rows.length - hosts.length }
}
