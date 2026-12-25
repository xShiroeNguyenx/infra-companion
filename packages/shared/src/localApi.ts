/**
 * API cho công cụ ngoài (Local REST API): script, CMDB, Terraform, CI trên CHÍNH máy này gọi vào app
 * qua HTTP. Dữ liệu dùng chung giữa main và renderer (renderer không được import `@infra/core`).
 *
 * Ba điều cố ý:
 *  · Chỉ nghe trên 127.0.0.1, không bao giờ đi qua đường hầm của "Điều khiển từ điện thoại".
 *  · Mỗi token có bộ quyền riêng; KHÔNG có quyền chạy lệnh, sửa / xoá host hay đọc bí mật.
 *  · Thêm host chỉ là ĐỀ XUẤT: vào hàng chờ, người dùng duyệt trong app rồi mới lưu. API không bao
 *    giờ nhận mật khẩu / key: một token lộ mà thêm được host trỏ tới máy lạ kèm credential là đủ để
 *    lần kết nối đầu tiên gửi credential đi.
 */

export type LocalApiScope = 'hosts.read' | 'hosts.propose' | 'monitor.read' | 'events.read'

export const LOCAL_API_SCOPES: readonly LocalApiScope[] = ['hosts.read', 'hosts.propose', 'monitor.read', 'events.read']

/** Cổng mặc định — cố định để script phía người dùng không phải sửa mỗi lần mở app. */
export const LOCAL_API_DEFAULT_PORT = 47823
export const LOCAL_API_BASE_PATH = '/api/v1'
/** Tên biến môi trường gợi ý trong tài liệu: token đi qua env / file, không qua đối số dòng lệnh. */
export const LOCAL_API_TOKEN_ENV = 'INFRA_COMPANION_API_TOKEN'

export const LOCAL_API_LIMITS = {
  /** Số dòng tối đa của một lần đề xuất. */
  maxRows: 500,
  /** Đề xuất đang chờ tối đa cho mỗi token — chặn script lỗi đẩy vào hàng chờ vô hạn. */
  maxPendingPerToken: 20,
  /** Đề xuất chưa duyệt tự hết hạn sau ngần này. Đề xuất đã xử lý giữ lại cùng ngần đó để hỏi trạng thái. */
  proposalTtlMs: 7 * 24 * 3600_000,
  /** Lời gọi tối đa mỗi phút cho mỗi token. */
  ratePerMinute: 60,
  maxTokens: 20,
  tokenNameMax: 60,
  labelMax: 120,
  usernameMax: 64,
  groupNameMax: 80,
  sourceMax: 60,
  noteMax: 300,
  /** `GET /events` trả tối đa ngần này dòng. */
  eventsMax: 500
} as const

export function normalizeLocalApiPort(value: unknown): number {
  const port = typeof value === 'number' ? Math.trunc(value) : Number.NaN
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : LOCAL_API_DEFAULT_PORT
}

/** Lọc + bỏ trùng + xếp theo thứ tự chuẩn. Giá trị lạ bị bỏ, không bao giờ "đoán" ra quyền rộng hơn. */
export function normalizeLocalApiScopes(raw: unknown): LocalApiScope[] {
  if (!Array.isArray(raw)) return []
  const set = new Set(raw.filter((s): s is LocalApiScope => typeof s === 'string' && (LOCAL_API_SCOPES as readonly string[]).includes(s)))
  return LOCAL_API_SCOPES.filter((s) => set.has(s))
}

export function localApiBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}${LOCAL_API_BASE_PATH}`
}

// ─────────────────────────── cấu hình + trạng thái ───────────────────────────

export interface LocalApiTokenDto {
  id: string
  name: string
  scopes: LocalApiScope[]
  createdAt: number
  lastUsedAt: number | null
}

export interface LocalApiSettingsDto {
  enabled: boolean
  port: number
  /** Không có giá trị token: main chỉ giữ bản băm. */
  tokens: LocalApiTokenDto[]
}

export type LocalApiErrorCode = 'no-token' | 'port-in-use' | 'failed'

export interface LocalApiStatusDto {
  running: boolean
  baseUrl: string
  errorCode?: LocalApiErrorCode
  error?: string
}

export interface LocalApiStateDto {
  settings: LocalApiSettingsDto
  status: LocalApiStatusDto
  /** Số đề xuất host đang chờ duyệt. */
  pendingProposals: number
}

/** Một dòng nhật ký lời gọi — chỉ nằm trong bộ nhớ, không có body hay token. */
export interface LocalApiActivityDto {
  ts: number
  method: string
  path: string
  status: number
  /** Tên token đã dùng; null = không xác thực được. */
  tokenName: string | null
  /** Mã lỗi ngắn khi status ≥ 400. */
  error?: string
}

// ─────────────────────────── đề xuất host ───────────────────────────

export type HostProposalProtocol = 'ssh' | 'telnet' | 'vnc' | 'rdp'
export const HOST_PROPOSAL_PROTOCOLS: readonly HostProposalProtocol[] = ['ssh', 'telnet', 'vnc', 'rdp']

/** Một dòng đề xuất ĐÃ chuẩn hoá (đã qua kiểm ở core). */
export interface HostProposalRow {
  label: string
  hostname: string
  port: number
  username: string | null
  protocol: HostProposalProtocol
  tags: string[]
  /** Tên nhóm gợi ý; khớp nhóm có sẵn theo tên lúc duyệt. */
  group: string | null
}

export type HostProposalStatus = 'pending' | 'accepted' | 'rejected' | 'expired'

export interface HostProposalRecord {
  id: string
  tokenId: string
  tokenName: string
  source: string | null
  note: string | null
  createdAt: number
  expiresAt: number
  status: HostProposalStatus
  decidedAt: number | null
  rows: HostProposalRow[]
  /** Sau khi duyệt: host đã thêm (id + tên). */
  added: Array<{ id: string; label: string }>
  /** Sau khi duyệt: số dòng người dùng bỏ qua. */
  skipped: number
  /** Ai đề xuất: không có = token API (`tokenId` / `tokenName`); 'plugin' = plugin (`tokenId` là `plugin:<id>`). */
  origin?: 'plugin'
  /** Không có = đề xuất THÊM; 'remove' = đề xuất GỠ (chỉ plugin, chỉ host do chính nó thêm). */
  kind?: 'remove'
  /** Đề xuất gỡ: id host, cùng thứ tự với `rows` (rows là ảnh chụp tên / địa chỉ lúc đề xuất). */
  hostIds?: string[]
  /** Sau khi duyệt đề xuất gỡ: host đã gỡ. */
  removed?: Array<{ id: string; label: string }>
  /**
   * Số dòng plugin gửi kèm mật khẩu (đã mã hoá, chỉ main giải được). Chỉ là con số: giá trị không bao
   * giờ rời main, kể cả bản mã.
   */
  passwords?: number
}

/** Đề xuất của plugin dùng chung hàng chờ với token API; `tokenId` của nó có tiền tố này. */
export const PLUGIN_PROPOSAL_PREFIX = 'plugin:'

/** Dòng đề xuất kèm thông tin lúc duyệt — tính ở main khi vault đang mở. */
export interface HostProposalReviewRow extends HostProposalRow {
  index: number
  /** Host đã có cùng hostname + cổng + user (không phân biệt hoa thường). */
  duplicateOf: { id: string; label: string } | null
  /** Nhóm có sẵn trùng tên `group`; null = không có / không khớp. */
  groupId: string | null
  /**
   * Host đã có CÙNG TÊN nhưng KHÁC địa chỉ — dấu hiệu đề xuất giả một máy quen để người dùng bấm kết
   * nối rồi gửi mật khẩu sang máy lạ. Hộp duyệt cảnh báo và bỏ tick sẵn.
   */
  sameLabelAs?: { id: string; label: string; hostname: string } | null
  /** Đề xuất gỡ: những gì mất theo nếu gỡ host này (tính lúc mở hộp duyệt). */
  removal?: HostRemovalImpact
  /** Plugin gửi kèm mật khẩu cho dòng này (chỉ cờ, không có giá trị). */
  hasPassword?: boolean
}

/** Gỡ một host kéo theo gì. */
export interface HostRemovalImpact {
  /** Host còn tồn tại không (có thể đã bị người dùng xoá tay). */
  exists: boolean
  /** Còn đúng là do plugin này thêm không. */
  owned: boolean
  /** Tunnel của host (bị xoá theo). */
  tunnels: number
  /** Cặp replication dùng host này. */
  replPairs: number
  /** Host khác dùng host này làm jump host (sẽ không kết nối được). */
  jumpFor: string[]
}

export interface HostRemovalAcceptInput {
  id: string
  /** Chỉ số các dòng được tick. */
  rows: number[]
}

export interface HostRemovalAcceptResult {
  removed: number
  skipped: number
}

export interface HostProposalDetailDto extends Omit<HostProposalRecord, 'rows'> {
  rows: HostProposalReviewRow[]
}

/** Cách xác thực áp cho cả lượt. Không bao giờ có mật khẩu ở đây. */
export type HostProposalAuth =
  | { type: 'inherit' }
  | { type: 'password' }
  | { type: 'agent' }
  | { type: 'key'; keyId: string }

export interface HostProposalAcceptInput {
  id: string
  /** Chỉ số các dòng được tick. */
  rows: number[]
  /** Nhóm cho dòng không có / không khớp nhóm gợi ý. */
  groupId: string | null
  /** Dòng có nhóm gợi ý khớp nhóm có sẵn thì vào nhóm đó. */
  useSuggestedGroups: boolean
  auth: HostProposalAuth
  jumpHostId: string | null
  /** Dòng có mật khẩu plugin gửi kèm thì dùng mật khẩu đó (mặc định true). false = bỏ hết mật khẩu kèm theo. */
  usePluginPasswords?: boolean
}

export interface HostProposalAcceptResult {
  added: number
  skipped: number
}

// ─────────────────────────── tài liệu ───────────────────────────

export type LocalApiEndpointId = 'ping' | 'hosts' | 'groups' | 'proposalCreate' | 'proposalGet' | 'monitor' | 'events'

export interface LocalApiEndpoint {
  id: LocalApiEndpointId
  method: 'GET' | 'POST'
  /** Đường dẫn sau `/api/v1`; `{id}` là tham số. */
  path: string
  /** null = token hợp lệ nào cũng gọi được. */
  scope: LocalApiScope | null
}

/** Nguồn DUY NHẤT của danh sách endpoint: router ở core và trang tài liệu cùng đọc. */
export const LOCAL_API_ENDPOINTS: readonly LocalApiEndpoint[] = [
  { id: 'ping', method: 'GET', path: '/ping', scope: null },
  { id: 'hosts', method: 'GET', path: '/hosts', scope: 'hosts.read' },
  { id: 'groups', method: 'GET', path: '/groups', scope: 'hosts.read' },
  { id: 'proposalCreate', method: 'POST', path: '/host-proposals', scope: 'hosts.propose' },
  { id: 'proposalGet', method: 'GET', path: '/host-proposals/{id}', scope: 'hosts.propose' },
  { id: 'monitor', method: 'GET', path: '/monitor', scope: 'monitor.read' },
  { id: 'events', method: 'GET', path: '/events', scope: 'events.read' }
]

/** Ví dụ trả về của từng endpoint — chỉ dữ liệu mẫu (RFC 5737 / example.com). */
export const LOCAL_API_RESPONSE_EXAMPLES: Readonly<Record<LocalApiEndpointId, unknown>> = {
  ping: { app: 'Infra Companion', version: '0.17.0', token: 'cmdb-sync', scopes: ['hosts.read', 'hosts.propose'], vaultUnlocked: true },
  hosts: { hosts: [{ id: '3f6c…', label: 'app-01', group: 'Production', protocol: 'ssh', tags: ['production'] }] },
  groups: { groups: [{ id: '9a1b…', name: 'Production', parentId: null }] },
  proposalCreate: { id: 'p_7Hq2…', status: 'pending', total: 2, expiresAt: '2027-01-01T00:00:00.000Z' },
  proposalGet: { id: 'p_7Hq2…', status: 'accepted', total: 2, added: [{ id: '3f6c…', label: 'app-01' }], skipped: 1, decidedAt: '2026-12-24T09:30:00.000Z' },
  monitor: { samples: [{ hostId: '3f6c…', label: 'app-01', ts: '2026-12-24T09:30:00.000Z', ok: true, cpuPct: 12.5, load1: 0.4, memUsedPct: 61, diskUsedPct: 48 }] },
  events: { events: [{ id: 812, ts: '2026-12-24T09:30:00.000Z', kind: 'alert', severity: 'warning', source: 'monitor', hostId: '3f6c…', title: 'CPU 92%', detail: null }] }
}

/** Body mẫu của `POST /host-proposals`. */
export const LOCAL_API_PROPOSAL_EXAMPLE = {
  source: 'cmdb-sync',
  note: 'Nightly import',
  hosts: [
    { label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy', tags: ['production'], group: 'Production' },
    { label: 'web-01', hostname: 'web-01.example.net', username: 'deploy' }
  ]
}

export type LocalApiExampleLang = 'curl' | 'powershell' | 'node'
export const LOCAL_API_EXAMPLE_LANGS: readonly LocalApiExampleLang[] = ['curl', 'powershell', 'node']

/**
 * Ví dụ gọi API. Token KHÔNG bao giờ nằm trên dòng lệnh (`ps` cho mọi user đọc được): curl đọc
 * header từ file quyền 600, PowerShell / Node đọc biến môi trường trong tiến trình.
 */
export function localApiExamples(port: number): Record<LocalApiExampleLang, string> {
  const base = localApiBaseUrl(port)
  const body = JSON.stringify(LOCAL_API_PROPOSAL_EXAMPLE, null, 2)
  return {
    curl: [
      '# 1. Save the header once, mode 600 (printf is a shell builtin, so the token never shows in ps)',
      `umask 077; printf 'Authorization: Bearer %s\\n' "$${LOCAL_API_TOKEN_ENV}" > ~/.infra-api-header`,
      '',
      '# 2. Check the token',
      `curl -s -H @"$HOME/.infra-api-header" ${base}/ping`,
      '',
      '# 3. Propose hosts (the user reviews them in the app)',
      `curl -s -H @"$HOME/.infra-api-header" -H 'Content-Type: application/json' \\`,
      `  -d @hosts.json ${base}/host-proposals`
    ].join('\n'),
    powershell: [
      `$headers = @{ Authorization = "Bearer $env:${LOCAL_API_TOKEN_ENV}" }`,
      `Invoke-RestMethod -Headers $headers ${base}/ping`,
      '',
      `$body = @'`,
      body,
      `'@`,
      `$p = Invoke-RestMethod -Method Post -Headers $headers -ContentType 'application/json' -Body $body ${base}/host-proposals`,
      `Invoke-RestMethod -Headers $headers "${base}/host-proposals/$($p.id)"`
    ].join('\n'),
    node: [
      `const base = '${base}'`,
      `const headers = { Authorization: \`Bearer \${process.env.${LOCAL_API_TOKEN_ENV}}\`, 'Content-Type': 'application/json' }`,
      '',
      `const proposal = await fetch(\`\${base}/host-proposals\`, {`,
      `  method: 'POST',`,
      `  headers,`,
      `  body: JSON.stringify(${body.replace(/\n/g, '\n  ')})`,
      `}).then((r) => r.json())`,
      '',
      `// The user reviews the proposal in the app; ask for its status later`,
      `const status = await fetch(\`\${base}/host-proposals/\${proposal.id}\`, { headers }).then((r) => r.json())`
    ].join('\n')
  }
}

/** Mã lỗi API trả trong `{ error: { code, message } }` — tài liệu liệt kê đủ. */
export const LOCAL_API_ERROR_CODES = [
  'unauthorized',
  'forbidden',
  'forbidden_scope',
  'not_found',
  'method_not_allowed',
  'unsupported_media_type',
  'payload_too_large',
  'invalid_json',
  'invalid_request',
  'secret_field',
  'too_many_pending',
  'rate_limited',
  'vault_locked',
  'internal'
] as const
export type LocalApiErrorName = (typeof LOCAL_API_ERROR_CODES)[number]
