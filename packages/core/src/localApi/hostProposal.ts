import { isIP } from 'node:net'
import {
  HOST_PROPOSAL_PROTOCOLS,
  LOCAL_API_LIMITS,
  normalizeHostTags,
  type HostProposalProtocol,
  type HostProposalRow
} from '@infra/shared'

/**
 * Kiểm + chuẩn hoá body của `POST /api/v1/host-proposals`. Hàm thuần, không đụng vault.
 *
 * Kiểm CHẶT, cả lượt hoặc không gì cả: một dòng sai là trả lỗi cho cả request kèm danh sách chỗ
 * sai, để script phía người dùng sửa dữ liệu nguồn thay vì âm thầm mất vài host. Field lạ cũng bị
 * từ chối (gõ nhầm `hostName` thì biết ngay, không thành host thiếu địa chỉ).
 *
 * Field mang bí mật hoặc gán cách xác thực (password, key, token…) bị từ chối với mã riêng
 * `secret_field`: API không bao giờ nhận credential, người dùng chọn cách xác thực lúc duyệt.
 */

export type HostProposalProblem = 'required' | 'invalid' | 'too_long' | 'unknown_field' | 'secret_field' | 'duplicate' | 'too_many' | 'empty'

export interface HostProposalIssue {
  /** Chỉ số dòng trong `hosts`; null = lỗi ở cấp body. */
  row: number | null
  field: string | null
  problem: HostProposalProblem
}

export type HostProposalParse =
  | { ok: true; source: string | null; note: string | null; rows: HostProposalRow[] }
  | { ok: false; code: 'invalid_request' | 'secret_field'; message: string; issues: HostProposalIssue[] }

/** Báo tối đa ngần này chỗ sai — đủ để sửa, không thành câu trả lời vài MB. */
const MAX_ISSUES = 50

const TOP_FIELDS = new Set(['source', 'note', 'hosts'])
const ROW_FIELDS = new Set(['label', 'hostname', 'port', 'username', 'protocol', 'tags', 'group'])

/**
 * So sau khi bỏ `_` / `-` và hạ chữ thường: `private_key`, `privateKey`, `Private-Key` cùng bị bắt.
 * `keyid` / `authtype` không phải giá trị bí mật nhưng là GÁN credential — cũng thuộc phần duyệt.
 */
const SECRET_FIELDS = new Set([
  'password',
  'passwd',
  'pass',
  'pwd',
  'passphrase',
  'privatekey',
  'key',
  'keyid',
  'keyfile',
  'identityfile',
  'secret',
  'secretref',
  'token',
  'apikey',
  'totp',
  'totpsecret',
  'otp',
  'loginsteps',
  'loginscript',
  'env',
  'credential',
  'credentials',
  'auth',
  'authtype'
])

export function isSecretFieldName(name: string): boolean {
  return SECRET_FIELDS.has(name.toLowerCase().replace(/[_-]/g, ''))
}

const DNS_LABEL = '[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?'
const DNS_NAME = new RegExp(`^${DNS_LABEL}(?:\\.${DNS_LABEL})*\\.?$`)
/** Tên đăng nhập: chữ, số, `. _ @ -` và `\` (DOMAIN\user của RDP). Không khoảng trắng, không ký tự shell. */
const USERNAME = /^[A-Za-z0-9._@\\-]+$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

/** Hostname / IPv4 / IPv6 (cho phép bọc `[…]`). Trả về dạng lưu, hoặc null nếu không hợp lệ. */
export function normalizeProposalHostname(raw: string): string | null {
  const text = raw.trim()
  if (!text || text.length > 253) return null
  const unbracketed = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text
  if (isIP(unbracketed) === 6) return unbracketed.toLowerCase()
  if (isIP(text) === 4) return text
  // Trông như IPv4 mà isIP không nhận (203.0.113.999) → sai, không coi là tên miền
  if (/^[\d.]+$/.test(text)) return null
  return DNS_NAME.test(text) ? text.toLowerCase().replace(/\.$/, '') : null
}

function optionalText(value: unknown, max: number): { value: string | null; problem: HostProposalProblem | null } {
  if (value === undefined || value === null) return { value: null, problem: null }
  if (typeof value !== 'string' || CONTROL.test(value)) return { value: null, problem: 'invalid' }
  const text = value.trim()
  if (!text) return { value: null, problem: null }
  if (text.length > max) return { value: null, problem: 'too_long' }
  return { value: text, problem: null }
}

/** Khoá so trùng: hostname + cổng + user, không phân biệt hoa thường. */
export function hostProposalKey(row: { hostname: string; port: number; username: string | null }): string {
  return `${row.hostname.toLowerCase()}|${row.port}|${(row.username ?? '').toLowerCase()}`
}

export function parseHostProposal(body: unknown): HostProposalParse {
  const issues: HostProposalIssue[] = []
  const add = (issue: HostProposalIssue): void => {
    if (issues.length < MAX_ISSUES) issues.push(issue)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'invalid_request', message: 'Body must be a JSON object with a "hosts" array', issues: [{ row: null, field: null, problem: 'invalid' }] }
  }
  const top = body as Record<string, unknown>

  let secret = false
  for (const key of Object.keys(top)) {
    if (TOP_FIELDS.has(key)) continue
    if (isSecretFieldName(key)) secret = true
    add({ row: null, field: key, problem: isSecretFieldName(key) ? 'secret_field' : 'unknown_field' })
  }

  const source = optionalText(top.source, LOCAL_API_LIMITS.sourceMax)
  if (source.problem) add({ row: null, field: 'source', problem: source.problem })
  const note = optionalText(top.note, LOCAL_API_LIMITS.noteMax)
  if (note.problem) add({ row: null, field: 'note', problem: note.problem })

  const rows: HostProposalRow[] = []
  const hosts = top.hosts
  if (!Array.isArray(hosts)) {
    add({ row: null, field: 'hosts', problem: hosts === undefined ? 'required' : 'invalid' })
  } else if (hosts.length === 0) {
    add({ row: null, field: 'hosts', problem: 'empty' })
  } else if (hosts.length > LOCAL_API_LIMITS.maxRows) {
    add({ row: null, field: 'hosts', problem: 'too_many' })
  } else {
    const seen = new Map<string, number>()
    hosts.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        add({ row: index, field: null, problem: 'invalid' })
        return
      }
      const item = raw as Record<string, unknown>
      let rowOk = true
      const fail = (field: string, problem: HostProposalProblem): void => {
        rowOk = false
        add({ row: index, field, problem })
      }

      for (const key of Object.keys(item)) {
        if (ROW_FIELDS.has(key)) continue
        if (isSecretFieldName(key)) {
          secret = true
          fail(key, 'secret_field')
        } else {
          fail(key, 'unknown_field')
        }
      }

      let hostname: string | null = null
      if (typeof item.hostname !== 'string' || !item.hostname.trim()) fail('hostname', 'required')
      else {
        hostname = normalizeProposalHostname(item.hostname)
        if (!hostname) fail('hostname', 'invalid')
      }

      let port = 22
      if (item.port !== undefined && item.port !== null) {
        if (typeof item.port !== 'number' || !Number.isInteger(item.port) || item.port < 1 || item.port > 65535) fail('port', 'invalid')
        else port = item.port
      }

      let protocol: HostProposalProtocol = 'ssh'
      if (item.protocol !== undefined && item.protocol !== null) {
        if (typeof item.protocol !== 'string' || !(HOST_PROPOSAL_PROTOCOLS as readonly string[]).includes(item.protocol)) fail('protocol', 'invalid')
        else protocol = item.protocol as HostProposalProtocol
      }
      // Không ghi cổng → cổng mặc định theo giao thức
      if (item.port === undefined || item.port === null) port = protocol === 'telnet' ? 23 : protocol === 'vnc' ? 5900 : protocol === 'rdp' ? 3389 : 22

      const username = optionalText(item.username, LOCAL_API_LIMITS.usernameMax)
      if (username.problem) fail('username', username.problem)
      else if (username.value && !USERNAME.test(username.value)) fail('username', 'invalid')

      const label = optionalText(item.label, LOCAL_API_LIMITS.labelMax)
      if (label.problem) fail('label', label.problem)

      const group = optionalText(item.group, LOCAL_API_LIMITS.groupNameMax)
      if (group.problem) fail('group', group.problem)

      let tags: string[] = []
      if (item.tags !== undefined && item.tags !== null) {
        if (!Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== 'string')) fail('tags', 'invalid')
        else tags = normalizeHostTags(item.tags)
      }

      if (!rowOk || !hostname) return
      const row: HostProposalRow = { label: label.value ?? hostname, hostname, port, username: username.value, protocol, tags, group: group.value }
      const key = hostProposalKey(row)
      if (seen.has(key)) {
        add({ row: index, field: 'hostname', problem: 'duplicate' })
        return
      }
      seen.set(key, index)
      rows.push(row)
    })
  }

  if (issues.length > 0) {
    return secret
      ? { ok: false, code: 'secret_field', message: 'Credentials are never accepted through the API: the user chooses how to sign in when reviewing the proposal in the app', issues }
      : { ok: false, code: 'invalid_request', message: 'Some fields are missing or invalid; nothing was queued', issues }
  }
  return { ok: true, source: source.value, note: note.value, rows }
}

export interface ExistingHostRef {
  id: string
  label: string
  hostname: string
  port: number
  username: string | null
}

/**
 * Host đã có trùng với từng dòng đề xuất. Trùng = cùng hostname + cổng, và user giống nhau hoặc một
 * bên bỏ trống (host không ghi user thì lấy user của nhóm, nên không chắc là khác).
 */
export function findProposalDuplicates(
  rows: readonly Pick<HostProposalRow, 'hostname' | 'port' | 'username'>[],
  existing: readonly ExistingHostRef[]
): Array<{ id: string; label: string } | null> {
  const byAddress = new Map<string, ExistingHostRef[]>()
  for (const host of existing) {
    const key = `${host.hostname.trim().toLowerCase()}|${host.port}`
    const list = byAddress.get(key)
    if (list) list.push(host)
    else byAddress.set(key, [host])
  }
  return rows.map((row) => {
    const candidates = byAddress.get(`${row.hostname.toLowerCase()}|${row.port}`) ?? []
    const user = (row.username ?? '').toLowerCase()
    const match = candidates.find((host) => {
      const other = (host.username ?? '').toLowerCase()
      return !user || !other || user === other
    })
    return match ? { id: match.id, label: match.label } : null
  })
}

/**
 * Host đã có CÙNG TÊN (không phân biệt hoa thường) nhưng KHÁC địa chỉ với từng dòng đề xuất. Đề xuất
 * tên `app-01` trỏ sang máy lạ là cách lừa người dùng bấm kết nối rồi gửi mật khẩu đã lưu cho máy đó.
 */
export function findSameLabelConflicts(
  rows: readonly Pick<HostProposalRow, 'label' | 'hostname' | 'port'>[],
  existing: readonly ExistingHostRef[]
): Array<{ id: string; label: string; hostname: string } | null> {
  const byLabel = new Map<string, ExistingHostRef[]>()
  for (const host of existing) {
    const key = host.label.trim().toLowerCase()
    const list = byLabel.get(key)
    if (list) list.push(host)
    else byLabel.set(key, [host])
  }
  return rows.map((row) => {
    const same = byLabel.get(row.label.trim().toLowerCase()) ?? []
    const other = same.find((host) => host.hostname.trim().toLowerCase() !== row.hostname.toLowerCase() || host.port !== row.port)
    // Cùng tên VÀ có một host cùng địa chỉ thì là bản trùng bình thường (cột "trùng" đã báo)
    if (!other || same.some((host) => host.hostname.trim().toLowerCase() === row.hostname.toLowerCase() && host.port === row.port)) return null
    return { id: other.id, label: other.label, hostname: other.hostname }
  })
}

/** Nhóm có sẵn trùng tên nhóm gợi ý (không phân biệt hoa thường, bỏ khoảng trắng hai đầu). */
export function matchProposalGroups(
  rows: readonly Pick<HostProposalRow, 'group'>[],
  groups: readonly { id: string; name: string }[]
): Array<string | null> {
  const byName = new Map<string, string>()
  for (const group of groups) {
    const key = group.name.trim().toLowerCase()
    if (key && !byName.has(key)) byName.set(key, group.id)
  }
  return rows.map((row) => (row.group ? (byName.get(row.group.trim().toLowerCase()) ?? null) : null))
}
