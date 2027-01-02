import type { ServiceWatchConfig } from './serviceWatch'
import type { DbLockReportDto, DbLocksScanInput } from './dbLocks'
import type { HostScanDto, InfraMapConfigDto, InfraMapExportResult, InfraMapListDto, InfraMapScanProgressDto } from './infraMap'
import type { DockerActionDto, DockerDiskResultDto, DockerListResultDto } from './docker'
import type { HostTagChangeResult } from './hostTags'
import type { AiListModelsInput, AiModelOptionDto } from './aiModels'
import type { AiChatAssistantMessageDto, AiChatDetailDto, AiChatEventDto, AiChatRecordDto, AiChatSaveInput, AiChatSendInput } from './aiChat'
import type {
  AgentSkillDetailDto,
  AgentSkillDto,
  AgentSkillLearnInput,
  AgentSkillLearnResultDto,
  AgentSkillProposalDto,
  AgentSkillSaveInput,
  AgentSkillStatus,
  AgentSkillVersionDto,
  SkillDraft,
  SkillFinding
} from './agentSkills'

export type ShellIcon = 'powershell' | 'cmd' | 'bash' | 'wsl' | 'zsh' | 'fish' | 'shell'

/** Một loại shell local phát hiện được trên máy (PowerShell, cmd, Git Bash, WSL…). */
export interface ShellProfile {
  id: string
  label: string
  shellPath: string
  args?: string[]
  cwd?: string
  icon: ShellIcon
}

// ---------------------------------------------------------------------------
// Vault
// ---------------------------------------------------------------------------

export type VaultState = 'uninitialized' | 'locked' | 'unlocked'

export interface VaultStatus {
  state: VaultState
  /** DEK đang được ghi nhớ qua OS keychain (Electron safeStorage). */
  remembered: boolean
}

// ---------------------------------------------------------------------------
// Hosts / Groups / Keys / Snippets / History
// ---------------------------------------------------------------------------

/** 'none' = server cho vào không cần xác thực. 'secret' = lấy password từ secret manager (op/bw/vault).
 *  'key+password' = MFA: server bắt buộc CẢ publickey LẪN password (AuthenticationMethods publickey,password). */
export type AuthType = 'password' | 'key' | 'agent' | 'none' | 'secret' | 'key+password'

/** Giao thức của host. serial: hostname = COM port, port = baud rate.
 *  vnc/rdp (F13): remote desktop — hostname:port của máy đích, có thể xuyên jump host. */
export type HostProtocol = 'ssh' | 'telnet' | 'serial' | 'vnc' | 'rdp'

/** Group với các field cấu hình kế thừa — null nghĩa là "kế thừa tiếp từ group cha". */
export interface GroupDto {
  id: string
  parentId: string | null
  name: string
  username: string | null
  authType: AuthType | null
  keyId: string | null
  env: Record<string, string> | null
  startupSnippetId: string | null
  jumpChain: string[] | null
  /** Màu nhận diện (hex) — tô tab/pane/sidebar của host trong group (vd production đỏ). null = không màu. */
  color: string | null
  /**
   * F27 — nhóm này là PRODUCTION: guard lệnh nguy hiểm siết chặt hơn (bắt gõ xác nhận thay vì
   * bấm một nút). Host kế thừa qua chuỗi group giống username/keyId.
   */
  production: boolean
}

export interface GroupInput {
  id?: string
  parentId?: string | null
  name: string
  username?: string | null
  authType?: AuthType | null
  keyId?: string | null
  env?: Record<string, string> | null
  startupSnippetId?: string | null
  jumpChain?: string[] | null
  color?: string | null
  production?: boolean
}

/**
 * Host trả về renderer — KHÔNG bao giờ chứa secret (password/private key).
 * username/authType/keyId/jumpChain/startupSnippetId = null → kế thừa từ group.
 */
export interface HostDto {
  id: string
  groupId: string | null
  label: string
  protocol: HostProtocol
  hostname: string
  port: number
  username: string | null
  authType: AuthType | null
  keyId: string | null
  hasPassword: boolean
  /** authType=secret: tham chiếu (op://… / bw://… / vault://…). */
  secretRef: string | null
  favorite: boolean
  lastConnectedAt: number | null
  jumpChain: string[] | null
  env: Record<string, string> | null
  startupSnippetId: string | null
  agentForward: boolean
  /** Bật: sau login tự chạy `tmux new-session -A` để phiên sống sót/khôi phục khi rớt mạng. */
  tmux: boolean
  /** Ghi chú Markdown (đã giải mã khi vault mở) — null nếu trống. */
  notes: string | null
  /** F41: đã lưu TOTP seed (seed thật không rời main — login script dùng token {{totp}}). */
  hasTotp: boolean
  /** Bước secret có send='' (giá trị thật không rời main process). */
  loginSteps: LoginStep[] | null
  /** Nhãn đã chuẩn hoá (production, staging, nhãn tự đặt…) — xem hostTags. */
  tags?: string[]
  /** Host được thêm từ đề xuất (token API / plugin) — null = người dùng tự thêm. */
  origin?: HostOriginDto | null
}

/** Ai đề xuất host này (người dùng đã duyệt). Plugin chỉ được đề xuất GỠ host có origin là chính nó. */
export interface HostOriginDto {
  kind: 'api' | 'plugin'
  /** Tên token API / tên plugin lúc thêm. */
  name: string
}

/** Payload lưu host. password: undefined = giữ nguyên, null = xoá, string = đặt mới. */
export interface HostInput {
  id?: string
  groupId?: string | null
  label: string
  protocol?: HostProtocol
  hostname: string
  port: number
  username?: string | null
  authType?: AuthType | null
  password?: string | null
  keyId?: string | null
  secretRef?: string | null
  favorite?: boolean
  jumpChain?: string[] | null
  env?: Record<string, string> | null
  startupSnippetId?: string | null
  agentForward?: boolean
  tmux?: boolean
  /** Ghi chú: undefined = giữ nguyên, null/'' = xoá, string = đặt mới. */
  notes?: string | null
  /** F41 TOTP seed (base32): undefined = giữ nguyên, null/'' = xoá, string = đặt mới. */
  totpSecret?: string | null
  /** Bước secret với send='' = giữ nguyên giá trị cũ (merge theo vị trí). */
  loginSteps?: LoginStep[] | null
  /** undefined = giữ nguyên nhãn đang có, null / [] = bỏ hết. */
  tags?: string[] | null
}

/** Vì sao "Thử kết nối" không được — mã, để renderer dịch theo ngôn ngữ đang chọn. */
export type HostTestErrorCode =
  | 'agent'
  | 'auth'
  | 'timeout'
  | 'refused'
  | 'dns'
  | 'unreachable'
  | 'hostkey'
  | 'tunnel'
  /** Không đọc được private key (sai passphrase, định dạng lạ). */
  | 'key'
  /** Không có cổng serial này trên máy. */
  | 'no-port'
  /** User đóng hộp hỏi mật khẩu. */
  | 'cancelled'
  /** Thông tin chưa đủ để nối (thiếu username, jump host đã xoá, secret manager lỗi…) — xem `detail`. */
  | 'config'
  | 'other'

/** Kết quả nút "Thử kết nối" trong hộp Thêm / Sửa host. Không bao giờ chứa bí mật. */
export interface HostTestResult {
  ok: boolean
  /** login = đã đăng nhập SSH; port = chỉ bắt tay TCP (Telnet/VNC/RDP); serial = thấy cổng COM. */
  kind: 'login' | 'port' | 'serial'
  /** Thời gian nối, không tính lúc chờ user trả lời hộp hỏi. */
  ms: number
  /** Tên các jump host đã đi qua. */
  via: string[]
  /** Số bước login script của host: KHÔNG được thử, UI phải nói ra. */
  loginSteps: number
  error?: { code: HostTestErrorCode; at?: string; detail?: string }
}

/**
 * Một bước trong login script chạy sau khi shell mở (vd: su sang user khác rồi ssh tiếp).
 * Engine chờ `expect` xuất hiện trong output rồi gửi `send` + Enter.
 */
export interface LoginStep {
  /** Chuỗi chờ trong output trước khi gửi. Bỏ trống = gửi sau ~800ms. */
  expect?: string
  /** Nội dung gửi (kèm Enter). Với secret: renderer luôn nhận '' — giá trị thật chỉ ở main. */
  send: string
  /** Là mật khẩu: lưu mã hoá trong vault, không trả về renderer. */
  secret?: boolean
}

export interface SshKeyDto {
  id: string
  label: string
  keyType: string
  /** Dòng public key dạng OpenSSH ("ssh-ed25519 AAAA… label") — dán thẳng vào authorized_keys. */
  publicKey: string
  hasPassphrase: boolean
  source: 'generated' | 'imported'
  createdAt: number
  /** `SHA256:…` như `ssh-keygen -lf` — tính từ public key ở main; null khi dòng public key hỏng. */
  fingerprint: string | null
  /** Độ dài theo bit (RSA 4096, ed25519 256…) — null khi không đọc được. */
  bits: number | null
  /** Ghi chú trong dòng public key (lúc sinh/nhập là tên key; đổi tên key không đổi ghi chú). */
  comment: string
}

export interface KeyImportInput {
  label: string
  privateKey: string
  passphrase?: string
}

export interface SnippetDto {
  id: string
  label: string
  /** Script có thể chứa biến dạng {{ten_bien}} — được hỏi giá trị lúc chạy. */
  script: string
  /**
   * Danh mục user chọn tay (một trong `SNIPPET_CATEGORIES`). Thiếu / null = suy ra từ lệnh — xem
   * `effectiveSnippetCategory`. Kiểu `string` vì giá trị đến từ vault / file nhập, phải kiểm lại.
   */
  category?: string | null
  /** Thẻ tự do (đã chuẩn hoá: không trùng, không rỗng). */
  tags?: string[]
  description?: string
}

/**
 * Kết quả xuất/nhập file snippet. `reason` cho renderer tự viết câu (i18n), không trả câu sẵn:
 * `canceled` = user đóng hộp chọn file, `locked` = vault khoá, `json`/`kind` = file hỏng / không phải
 * file snippet, `empty` = không có gì để xuất, `io` = lỗi đọc/ghi (`message` mang chi tiết).
 */
export interface SnippetFileResult {
  ok: boolean
  /** Xuất: số snippet đã ghi. Nhập: số snippet đã thêm. */
  count: number
  duplicates?: number
  invalid?: number
  path?: string
  reason?: 'canceled' | 'locked' | 'json' | 'kind' | 'empty' | 'io'
  message?: string
}

export interface SnippetInput {
  id?: string
  label: string
  script: string
  /** null = để app tự suy ra từ lệnh. */
  category?: string | null
  tags?: string[]
  description?: string
}

export interface HistoryEntry {
  id: string
  /** Chuỗi hiển thị, vd "root@1.2.3.4:22". */
  target: string
  hostId: string | null
  connectedAt: number
}

// ---------------------------------------------------------------------------
// Tunnels (port forwarding)
// ---------------------------------------------------------------------------

export type TunnelType = 'L' | 'R' | 'D'

export interface TunnelRuleDto {
  id: string
  hostId: string
  type: TunnelType
  label: string
  bindHost: string
  bindPort: number
  /** Không dùng với type=D. */
  destHost: string | null
  destPort: number | null
  autoStart: boolean
}

export interface TunnelRuleInput {
  id?: string
  hostId: string
  type: TunnelType
  label?: string
  bindHost?: string
  bindPort: number
  destHost?: string | null
  destPort?: number | null
  autoStart?: boolean
}

// ---------------------------------------------------------------------------
// F55 — Theo dõi bất đồng bộ master ↔ slave (MySQL/MariaDB)
// ---------------------------------------------------------------------------

/** `auto` = thử driver mysql2 trước, hỏng thì rơi sang chạy `mysql` CLI qua SSH. */
export type ReplProbeMode = 'auto' | 'driver' | 'cli'

/**
 * Một slave trong cụm. `hostId` luôn có (dùng làm nhãn + để biết máy nào); `tunnelId` có giá trị
 * nghĩa là đọc MySQL qua tunnel đó thay vì bắc cầu tới `127.0.0.1:dbPort` trên host.
 */
export interface ReplReplicaDto {
  id: string
  /** Nhãn tự đặt; rỗng thì UI lấy tên host/tunnel. */
  label: string
  hostId: string
  /**
   * Có giá trị = đọc MySQL của slave này **qua tunnel đã lưu** (nối vào đầu local của tunnel).
   *
   * Cần khi MySQL nằm ở MÁY KHÁC trong mạng trong (vd `10.20.30.40:3306`) — tunnel đã có logic
   * định tuyến đúng cho ca đó (`nc` trên máy sâu trước, xem `chooseLocalForwardRoute`), còn cách
   * bắc cầu thẳng từ host chỉ là `direct-tcpip` phát từ gate và sẽ đi sai mạng.
   */
  tunnelId: string | null
  dbPort: number
  /** Rỗng = dùng user của cụm. Có giá trị = máy này đăng nhập bằng tài khoản riêng. */
  dbUser: string
  /** Chỉ báo có mật khẩu RIÊNG hay không — mật khẩu thật không bao giờ ra khỏi main process. */
  hasDbPassword: boolean
}

/**
 * Một CỤM replication: 1 master + N slave.
 *
 * Vì sao không phải "cặp 1-1": thực tế gần như luôn là một master nhiều slave. Gom vào một cụm
 * thì master chỉ khai MỘT lần, mỗi chu kỳ chỉ đọc master MỘT lần rồi so cho mọi slave — nhẹ cho
 * master và các slave được so trên CÙNG một mốc vị trí binlog (so lệch nhau mới có nghĩa).
 */
export interface ReplPairDto {
  id: string
  name: string
  /** null = chỉ theo dõi slave (không có quyền/đường tới master). */
  masterHostId: string | null
  masterTunnelId: string | null
  /** Ít nhất 1 slave; thứ tự do user sắp. */
  replicas: ReplReplicaDto[]
  /** Cổng mặc định: dùng cho master và điền sẵn khi thêm slave mới. */
  dbPort: number
  /**
   * Credential MẶC ĐỊNH của cụm — dùng cho mọi đầu không khai riêng.
   *
   * Rỗng = dùng credential sẵn trên server (~/.my.cnf hoặc unix_socket auth). Thực tế thường là
   * một tài khoản giám sát chung, nhưng master và từng slave đều ghi đè được (xem `masterDbUser`
   * và `ReplReplicaDto.dbUser`) cho trường hợp mỗi máy một tài khoản.
   */
  dbUser: string
  /** Chỉ báo có mật khẩu hay không — mật khẩu thật KHÔNG BAO GIỜ ra khỏi main process. */
  hasDbPassword: boolean
  /** Credential riêng của master. Rỗng = dùng của cụm. */
  masterDbUser: string
  masterHasDbPassword: boolean
  /** Binary client cho chế độ CLI: `mysql` (mặc định) hoặc `mariadb`. */
  cliBinary: string
  probeMode: ReplProbeMode
  pollIntervalSec: number
  /** Theo dõi nền: vẫn chạy khi đóng tab, sống sót cả khi vault tự khoá. */
  watchEnabled: boolean
}

export interface ReplReplicaInput {
  /** Thiếu = slave mới, main tự sinh id. */
  id?: string
  label?: string
  hostId: string
  tunnelId?: string | null
  dbPort?: number
  /** Rỗng = dùng user của cụm. */
  dbUser?: string
  /** undefined = giữ nguyên · null hoặc '' = xoá (về dùng của cụm) · chuỗi = đặt mới. */
  dbPassword?: string | null
}

export interface ReplPairInput {
  id?: string
  name: string
  masterHostId?: string | null
  masterTunnelId?: string | null
  /** Thay TOÀN BỘ danh sách slave (slave không còn trong danh sách = bị xoá khỏi cụm). */
  replicas: ReplReplicaInput[]
  dbPort?: number
  /** Credential mặc định của cụm. */
  dbUser?: string
  /** undefined = giữ nguyên · null hoặc '' = xoá · chuỗi = đặt mới. */
  dbPassword?: string | null
  /** Credential riêng của master; rỗng = dùng của cụm. Semantics mật khẩu như trên. */
  masterDbUser?: string
  masterDbPassword?: string | null
  cliBinary?: string
  probeMode?: ReplProbeMode
  pollIntervalSec?: number
  watchEnabled?: boolean
}

export type ReplThreadState = 'yes' | 'no' | 'connecting' | 'unknown'

export interface ReplFiltersDto {
  doDb: string
  ignoreDb: string
  doTable: string
  ignoreTable: string
  wildDoTable: string
  wildIgnoreTable: string
  any: boolean
}

export interface ReplicaStatusDto {
  ioState: string | null
  masterHost: string | null
  masterPort: number | null
  masterServerId: number | null
  ioRunning: ReplThreadState
  sqlRunning: ReplThreadState
  readFile: string | null
  readPos: number | null
  execFile: string | null
  execPos: number | null
  secondsBehind: number | null
  sqlRunningState: string | null
  relayLogSpace: number | null
  lastErrno: number
  lastError: string | null
  lastIoErrno: number
  lastIoError: string | null
  lastSqlErrno: number
  lastSqlError: string | null
  sqlDelaySec: number
  remainingDelaySec: number | null
  usingGtid: string | null
  filters: ReplFiltersDto
}

export interface MasterStatusDto {
  file: string | null
  position: number | null
  doDb: string
  ignoreDb: string
}

export interface ReplVarsDto {
  serverId: number | null
  readOnly: boolean | null
  superReadOnly: boolean | null
  binlogFormat: string | null
  logBin: boolean | null
  logSlaveUpdates: boolean | null
  gtidMode: string | null
  version: string | null
  slaveParallelWorkers: number | null
  binlogExpireSeconds: number | null
}

export interface ReplDriftDto {
  lagSec: number | null
  /** Trễ thật sau khi trừ phần trễ CỐ Ý (MASTER_DELAY). */
  effectiveLagSec: number | null
  fetchGapBytes: number | null
  applyGapBytes: number | null
  fetchFilesBehind: number | null
  applyFilesBehind: number | null
  healthy: boolean
}

export interface ReplSampleDto {
  pairId: string
  /** Slave nào trong cụm — mỗi chu kỳ phát N sample, một cái cho mỗi slave. */
  replicaId: string
  replicaLabel: string
  ts: number
  ok: boolean
  mode: 'driver' | 'cli' | null
  master: MasterStatusDto | null
  replica: ReplicaStatusDto | null
  masterVars: ReplVarsDto | null
  replicaVars: ReplVarsDto | null
  drift: ReplDriftDto | null
  error?: string
  /** Đọc được replica nhưng không đọc được master — lần đo vẫn hợp lệ. */
  masterError?: string
}

export type ReplSeverity = 'critical' | 'warn' | 'info'
/** safe = đảo ngược được · caution = đổi trạng thái · destructive = mất dữ liệu hoặc downtime. */
export type ReplDanger = 'safe' | 'caution' | 'destructive'

export interface ReplCmdDto {
  label: string
  kind: 'sql' | 'shell'
  on: 'master' | 'replica'
  text: string
  danger: ReplDanger
  note?: string
}

export interface ReplDiagnosisDto {
  id: string
  severity: ReplSeverity
  title: string
  why: string
  checks: ReplCmdDto[]
  fixes: ReplCmdDto[]
}

export interface ReplTestResultDto {
  ok: boolean
  /** Đường đã dùng được — hiện trên UI để user biết đang chạy driver hay CLI. */
  mode: 'driver' | 'cli' | null
  message: string
}

/**
 * Những gì renderer nhận sau mỗi lần đo. Chẩn đoán tính ở MAIN chứ không phải renderer:
 * bảng luật nằm trong `@infra/core` (package Node-only), và tính một lần ở main thì cửa sổ
 * tách rời cũng dùng chung kết quả.
 */
export interface ReplSnapshotDto {
  sample: ReplSampleDto
  diagnoses: ReplDiagnosisDto[]
}

// --- So lệch thực tế (chạy theo yêu cầu) ---

export interface ReplTableInfoDto {
  schema: string
  name: string
  engine: string | null
  /** ƯỚC LƯỢNG với InnoDB — chỉ để khoanh vùng, không dùng để kết luận. */
  rowsEstimate: number | null
  dataBytes: number | null
  indexBytes: number | null
  collation: string | null
}

export type ReplTableDiffStatus =
  | 'missing-on-replica'
  | 'missing-on-master'
  | 'engine-differs'
  | 'collation-differs'
  | 'rows-suspect'
  | 'same'

export interface ReplTableDiffDto {
  schema: string
  name: string
  status: ReplTableDiffStatus
  master: ReplTableInfoDto | null
  replica: ReplTableInfoDto | null
  rowDelta: number | null
  /** Nằm ngoài phạm vi replication → chênh lệch là CỐ Ý. */
  filtered: boolean
}

export interface ReplSchemaDiffDto {
  table: string
  item: string
  status: 'missing-on-replica' | 'missing-on-master' | 'differs'
  masterSignature: string | null
  replicaSignature: string | null
}

export interface ReplVarDiffDto {
  name: string
  master: string
  replica: string
  /** Khác nhau ở biến này là bình thường (server_id, read_only…). */
  expected: boolean
  note: string
}

export interface ReplCompareResultDto {
  ok: boolean
  error?: string
  tables: ReplTableDiffDto[]
  columns: ReplSchemaDiffDto[]
  indexes: ReplSchemaDiffDto[]
  variables: ReplVarDiffDto[]
  /** Có bộ lọc replication → một số chênh lệch là cố ý. */
  hasFilters: boolean
}

export interface ReplChecksumRowDto {
  schema: string
  name: string
  masterCount: number | null
  replicaCount: number | null
  masterChecksum: number | null
  replicaChecksum: number | null
  /** Tên bảng có ký tự ngoài [A-Za-z0-9_] → không kiểm tự động được (không im lặng bỏ qua). */
  error?: string
}

// --- Lịch sử so lệch (F59) ---

/** `scan` = quét nhanh information_schema · `count` = COUNT(*) · `checksum` = CHECKSUM TABLE. */
export type ReplRunKind = 'scan' | 'count' | 'checksum'

/**
 * Một lần so lệch ĐÃ LƯU. Phần metadata nằm ở cột thường (danh sách hiện được ngay), chi tiết
 * nằm trong payload mã hoá và chỉ đọc khi user bung dòng đó ra.
 *
 * Nhãn cụm/slave/master lưu SAO CHÉP tại thời điểm chạy: cụm bị xoá hay đổi tên thì bản ghi cũ
 * vẫn nói đúng lúc đó nó so cái gì với cái gì.
 */
export interface ReplRunDto {
  id: string
  /** Cụm lúc chạy — có thể đã bị xoá, nên KHÔNG có FK. */
  pairId: string
  pairName: string
  replicaId: string
  replicaLabel: string
  /** Rỗng = cụm chỉ theo dõi slave, không khai master. */
  masterLabel: string
  kind: ReplRunKind
  /** Bảng lệch, không tính bảng ngoài phạm vi replication. */
  tableDiffs: number
  columnDiffs: number
  indexDiffs: number
  /** Không tính các biến vốn phải khác nhau (server_id, read_only…). */
  varDiffs: number
  /** Số bảng đã đếm/checksum (kind ≠ 'scan'). */
  checked: number
  /** Số bảng lệch thật trong lần đếm/checksum đó. */
  mismatches: number
  createdAt: number
}

export interface ReplRunDetailDto extends ReplRunDto {
  /** CHỈ chứa mục lệch — bảng khớp không được lưu, để vault không phình sau mỗi lần quét. */
  tables: ReplTableDiffDto[]
  columns: ReplSchemaDiffDto[]
  indexes: ReplSchemaDiffDto[]
  variables: ReplVarDiffDto[]
  rows: ReplChecksumRowDto[]
  hasFilters: boolean
  /** Kết quả vượt trần nên đã cắt bớt — hiện thẳng, đừng để tưởng danh sách là đầy đủ. */
  truncated: boolean
  /** Vault đang khoá → không giải mã được chi tiết (metadata vẫn đúng). */
  locked?: boolean
}

export type ReplAlertMetricDto = 'lag' | 'applyGap' | 'threads' | 'error' | 'writable' | 'probe'

export interface ReplThresholdsDto {
  /** Trễ thật (giây). null = tắt. */
  lagSec: number | null
  /** Byte đã tải về mà chưa apply. null = tắt. */
  applyGapBytes: number | null
  threads: boolean
  error: boolean
  writable: boolean
  probe: boolean
}

export interface ReplSettingsDto {
  defaults: ReplThresholdsDto
  /** Override từng cặp — thiếu field nào thì kế thừa defaults. */
  perPair: Record<string, Partial<ReplThresholdsDto>>
  webhookUrl: string
  osNotify: boolean
  /**
   * Bảng **cố ý không đồng bộ** — so lệch bỏ qua, mỗi cụm một danh sách.
   *
   * Dạng `schema.table`, hỗ trợ `%`/`_` như MySQL (`app.tmp_%`, `logs.%`); gõ mỗi tên database
   * là hiểu "cả database đó".
   *
   * Cần riêng, không dựa vào `Replicate_Ignore_Table` đọc từ slave: rất nhiều người sync tay một
   * số bảng mà **không** khai filter trong MySQL, nên không có gì để đọc — và họ chính là người
   * thấy tool báo lệch những bảng họ biết thừa là sẽ lệch.
   *
   * Để ở đây (file settings ngoài vault) chứ không phải cột mới trong `repl_pairs`: đây là cấu
   * hình hiển thị, không phải bí mật, và migration vault là append-only nên thêm cột là tốn kém
   * hơn giá trị nhận lại.
   */
  skipTables: Record<string, string[]>
}

export interface ReplAlertDto {
  pairId: string
  replicaId: string
  replicaLabel: string
  /** "<tên cụm> · <tên slave>" — ghi lúc bắt đầu theo dõi để dựng thông báo không cần mở vault. */
  label: string
  metric: ReplAlertMetricDto
  kind: 'breach' | 'recover'
  value: number | null
  threshold: number | null
  detail: string | null
  /**
   * Text hiển thị, dựng sẵn ở main. Renderer KHÔNG tự dựng lại: bảng thông điệp nằm trong
   * `@infra/core` (Node-only) và một bản thứ hai ở renderer chắc chắn sẽ trôi lệch.
   */
  text: string
  ts: number
}

export type TunnelStatus = 'stopped' | 'starting' | 'active' | 'error'

export interface TunnelStateDto {
  ruleId: string
  status: TunnelStatus
  detail?: string
}

// ---------------------------------------------------------------------------
// SFTP & file system local
// ---------------------------------------------------------------------------

export interface FileEntryDto {
  name: string
  kind: 'file' | 'dir' | 'symlink' | 'other'
  size: number
  mtimeMs: number
  /** Mode dạng octal "755" (chỉ có với SFTP). */
  mode?: string
}

export interface SftpOpenResponse {
  sessionId: string
  title: string
  /** Thư mục home trên server. */
  home: string
}

export interface TransferEvent {
  id: string
  kind: 'upload' | 'download' | 'edit-upload'
  /** Tên hiển thị, vd "nginx.conf → /etc/nginx". */
  label: string
  transferred: number
  total: number
  status: 'running' | 'done' | 'error'
  error?: string
}

/**
 * Trạng thái một file trong hàng đợi truyền SFTP.
 *  · `queued`  — đang chờ tới lượt;
 *  · `running` — đang truyền;
 *  · `waiting` — vừa lỗi, đang chờ tới giờ tự thử lại (`retryAt`);
 *  · `done` / `error` — đã kết thúc (error = hết lượt thử hoặc lỗi không đáng thử lại).
 */
export type TransferJobStatus = 'queued' | 'running' | 'waiting' | 'done' | 'error'

export interface TransferJobDto {
  id: string
  sessionId: string
  kind: TransferEvent['kind']
  /** Tên hiển thị, vd "nginx.conf → /etc/nginx". */
  label: string
  transferred: number
  total: number
  status: TransferJobStatus
  /** Lượt đang chạy / vừa chạy, đếm từ 1 (0 = chưa chạy lần nào). */
  attempt: number
  maxAttempts: number
  error?: string
  /** Mốc thời gian (ms) sẽ tự thử lại — chỉ có khi `status === 'waiting'`. */
  retryAt?: number
}

export interface TransferQueueSummaryDto {
  queued: number
  running: number
  waiting: number
  done: number
  failed: number
  /** Byte đã truyền / tổng byte của các mục đang có trong hàng đợi. */
  bytesDone: number
  bytesTotal: number
  /** Tốc độ gộp của phiên (byte/giây), trung bình trượt vài giây gần nhất. */
  bytesPerSec: number
  /** Thời gian còn lại ước tính (ms); null khi chưa đo được tốc độ hoặc không còn gì để truyền. */
  etaMs: number | null
  /**
   * Bộ đếm CỘNG DỒN số file đã xong theo chiều, không giảm khi dọn danh sách — renderer so với
   * lần trước để biết pane nào cần refresh.
   */
  completedDownloads: number
  completedUploads: number
}

export interface TransferQueueSessionDto {
  summary: TransferQueueSummaryDto
  /** Các mục đáng hiện (đang chạy → chờ thử lại → đang chờ → đã xong), đã cắt bớt. */
  jobs: TransferJobDto[]
  /** Số mục có trong hàng đợi nhưng không nằm trong `jobs` vì danh sách bị cắt. */
  hidden: number
}

export interface TransferQueueSnapshotDto {
  sessions: Record<string, TransferQueueSessionDto>
}

/** Kết quả xếp một file/thư mục vào hàng đợi. */
export interface TransferEnqueueResult {
  /** Số file mới vào hàng đợi. */
  queued: number
  /** Số file bị bỏ qua vì đã nằm trong hàng đợi (cùng nguồn, cùng đích, chưa xong). */
  duplicates: number
}

// ---------------------------------------------------------------------------
// Bulk execution (chạy 1 lệnh trên nhiều host)
// ---------------------------------------------------------------------------

export type BulkPhase = 'pending' | 'running' | 'done' | 'error'

export interface BulkHostResult {
  hostId: string
  label: string
  phase: BulkPhase
  stdout: string
  stderr: string
  code: number | null
  error?: string
  durationMs?: number
}

export interface BulkRunEvent {
  runId: string
  hostId: string
  phase: BulkPhase
  stdout?: string
  stderr?: string
  code?: number | null
  error?: string
  durationMs?: number
}

// ---------------------------------------------------------------------------
// AI assistant
// ---------------------------------------------------------------------------

/** `codex` = Codex CLI đang đăng nhập trong app (gói ChatGPT) — không có khoá API. */
export type AiProviderDto = 'claude' | 'openai' | 'gemini' | 'ollama' | 'codex'
export type AiModeDto = 'generate' | 'explain' | 'explain-error'

export interface AiConfigDto {
  provider: AiProviderDto
  model: string
  baseUrl: string
  hasApiKey: boolean
  /** 4 ký tự cuối của key đã lưu (`apiKeyHint`), để biết đang dùng key nào. Không bao giờ là key đầy đủ. */
  apiKeyHint?: string
}

export interface AiConfigInput {
  provider: AiProviderDto
  model: string
  baseUrl: string
  /** undefined = giữ nguyên, '' = xoá, string = đặt mới. */
  apiKey?: string
}

export interface AiAskResultDto {
  text: string
  command?: string
  /** Hết trần token: câu trả lời cụt (hoặc rỗng — model suy luận nghĩ hết phần). */
  truncated?: boolean
  /** Lý do dừng nguyên văn của nhà cung cấp (`STOP`, `MAX_TOKENS`, `SAFETY`…). */
  finish?: string
}

/** F48 — trạng thái kết thúc của một phiên chẩn đoán được lưu lại. */
export type AiDiagnoseStatusDto = 'done' | 'stopped' | 'error'

/** F48 — một bước trong phiên chẩn đoán (mirror của DiagnoseStep ở renderer để lưu/khôi phục). */
export interface AiDiagnoseStepDto {
  reasoning: string
  command: string
  status: 'proposed' | 'running' | 'done' | 'skipped' | 'blocked' | 'error'
  blockedReason?: string
  output?: string
  code?: number | null
  error?: string
}

/** F48 — payload lưu một phiên chẩn đoán vào lịch sử (steps + conclusion mã hoá bằng DEK ở vault). */
export interface AiDiagnoseSaveInput {
  hostId: string
  hostLabel: string
  symptom: string
  status: AiDiagnoseStatusDto
  steps: AiDiagnoseStepDto[]
  conclusion?: string
  error?: string
}

/** F48 — mục danh sách lịch sử chẩn đoán (nhẹ: chỉ metadata + trích kết luận để xem nhanh). */
export interface AiDiagnoseRecordDto {
  id: string
  hostLabel: string
  symptom: string
  status: AiDiagnoseStatusDto
  /** Vài trăm ký tự đầu của kết luận (đã giải mã) để hiển thị preview. */
  conclusionSnippet: string
  stepCount: number
  createdAt: number
}

/** F48 — chi tiết đầy đủ một phiên chẩn đoán đã lưu (để xem lại read-only). */
export interface AiDiagnoseDetailDto extends AiDiagnoseSaveInput {
  id: string
  createdAt: number
}

// ---------------------------------------------------------------------------
// Remote desktop — VNC + RDP (F13)
// ---------------------------------------------------------------------------

/** VNC nhúng: main mở cầu WebSocket↔TCP (qua jump host), noVNC ở renderer nối vào. */
export interface VncOpenResultDto {
  sessionId: string
  /** Cổng WebSocket local (127.0.0.1) để noVNC nối: ws://127.0.0.1:<wsPort>/?token=… */
  wsPort: number
  /** Token 1 phiên — ws server chỉ nhận kết nối có token đúng. */
  token: string
  title: string
}

/** RDP qua tunnel: main forward cổng 3389 rồi mở client RDP hệ điều hành trỏ vào cổng local. */
export interface RdpOpenResultDto {
  sessionId: string
  /** Cổng local (127.0.0.1) đã forward tới 3389 của đích. */
  localPort: number
  label: string
  /** true = đã tự mở client RDP (mstsc…); false = không mở được, user tự nối vào localPort. */
  launched: boolean
  /** Hướng dẫn khi launched=false (vd macOS/Linux không có client). */
  hint?: string
}

/** Một phiên RDP đang mở (tunnel còn sống) — cho danh sách quản lý/Dừng. */
export interface RdpSessionDto {
  sessionId: string
  label: string
  localPort: number
}

// ---------------------------------------------------------------------------
// Sync E2EE
// ---------------------------------------------------------------------------

/** Trạng thái MỘT kênh đồng bộ (từ v0.2.15 nhiều kênh chạy song song). */
export interface SyncChannelStatusDto {
  id: string
  backend: string
  /** backend 'folder': đường dẫn thư mục. */
  folder?: string
  /** backend 'gdrive': email tài khoản đang kết nối (chỉ để hiển thị). */
  gdriveEmail?: string | null
  /** backend 'webdav'/'s3': mô tả đích (URL / bucket@host) — chỉ để hiển thị. */
  detail?: string
  lastSyncAt?: number
  lastMessage?: string
}

export interface SyncStatusDto {
  /** Có ít nhất một kênh đang bật. */
  configured: boolean
  channels: SyncChannelStatusDto[]
  /** Tự đồng bộ mỗi N phút — lịch chung cho mọi kênh; 0 = tắt. */
  autoMinutes?: number
}

/** Trạng thái kết nối Google (token thật không bao giờ qua IPC — chỉ có cờ + email). */
export interface GdriveStatusDto {
  connected: boolean
  email: string | null
  /** Ảnh đại diện tài khoản dạng `data:image/…` (main tải + kiểm); null = chưa có / không có ảnh. */
  avatar?: string | null
}

/** Kết quả đăng nhập Google — lỗi dạng MÃ để renderer dịch lúc render. */
export type GdriveLoginResult =
  | { ok: true; email: string | null }
  | {
      ok: false
      error: 'clientNotConfigured' | 'vaultLocked' | 'timeout' | 'denied' | 'stateMismatch' | 'network' | 'badResponse' | 'noDriveScope'
      detail?: string
    }

export interface SyncRunResult {
  ok: boolean
  pulled: number
  message: string
  /**
   * Đã bị chặn vì nghi ngờ ghi đè mất dữ liệu (không thấy blob nhưng có dấu hiệu nó phải có
   * ở đó). Renderer hỏi lại user rồi gọi lại với `force`.
   */
  needsConfirm?: boolean
}

// ---------------------------------------------------------------------------
// Network toolbox
// ---------------------------------------------------------------------------

export interface PingResultDto {
  alive: boolean
  output: string
  avgMs: number | null
}

export interface DnsResultDto {
  a: string[]
  aaaa: string[]
  reverse: string[]
  error?: string
}

/** Một hop của traceroute. `address` null = hop không trả lời; mỗi phần tử `ms` là một lần thử (null = *). */
export interface TracerouteHopDto {
  hop: number
  address: string | null
  ms: (number | null)[]
}

export interface TracerouteResultDto {
  hops: TracerouteHopDto[]
  /** Output gốc của lệnh — để user xem khi parse không ra hop. */
  output: string
  /** Mã lỗi để renderer dịch: host không hợp lệ / máy không có lệnh / quá giờ / không đọc được hop. */
  error: 'invalid-host' | 'no-command' | 'timeout' | 'no-hops' | null
}

/** Một lần GET nhanh từ Network Toolbox (không lưu, không theo redirect). */
export interface HttpQuickResultDto {
  url: string
  status: number | null
  latencyMs: number | null
  certDaysLeft: number | null
  /** 'invalid-url' hoặc lỗi mạng/TLS dạng câu — null khi có phản hồi HTTP. */
  error: string | null
}

export interface PortScanEntryDto {
  port: number
  service: string
  open: boolean
}

// ---------------------------------------------------------------------------
// Monitoring
// ---------------------------------------------------------------------------

export interface MetricSampleDto {
  hostId: string
  ts: number
  ok: boolean
  load1: number | null
  loadText: string | null
  memUsedPct: number | null
  /** % dùng cao nhất trong các mount thật (bỏ tmpfs…) — mount tương ứng ở diskMount. */
  diskUsedPct: number | null
  diskMount: string | null
  inodeUsedPct: number | null
  uptimeSec: number | null
  cpuCount: number | null
  /** CPU thật từ delta /proc/stat (null ở lần poll đầu). cpuPct = 100 − idle − iowait. */
  cpuPct: number | null
  cpuUserPct: number | null
  cpuSystemPct: number | null
  cpuIowaitPct: number | null
  /** % CPU bị hypervisor lấy (VPS) — ≥10% kéo dài là bất thường. */
  cpuStealPct: number | null
  /** Số tiến trình chờ CPU (cột r của vmstat). */
  runQueue: number | null
  swapUsedMb: number | null
  swapTotalMb: number | null
  netRxKbps: number | null
  netTxKbps: number | null
  tcpConns: number | null
  tcpTimeWait: number | null
  topProc: string | null
  /** Uptime service quen thuộc (httpd/nginx/java…) — tiến trình lâu đời nhất mỗi tên,
   *  sort giảm dần. Khác uptimeSec: service restart không đụng uptime server. */
  services: { name: string; uptimeSec: number }[] | null
  error?: string
}

export type MonitorAlertMetric = 'load' | 'mem' | 'disk' | 'steal' | 'conn' | 'offline' | 'service'

/** Ngưỡng cảnh báo — null = tắt metric đó. loadPct chuẩn hoá theo core: load1/cpuCount*100
 *  (KHÔNG chặn 100 — server bận thường trực 300-400%+). connCount là số tuyệt đối. */
export interface MonitorThresholdsDto {
  loadPct: number | null
  memPct: number | null
  diskPct: number | null
  /** % CPU steal (VPS bị oversubscribe). */
  stealPct: number | null
  /** Số kết nối TCP ESTABLISHED. */
  connCount: number | null
  offline: boolean
}

/** Cài đặt cảnh báo monitoring — lưu file JSON userData (KHÔNG vault: alert phải chạy cả khi vault khoá). */
export interface MonitorSettingsDto {
  defaults: MonitorThresholdsDto
  /** Override từng host — thiếu field nào dùng defaults. Key của host đã xoá là vô hại (bị bỏ qua). */
  perHost: Record<string, Partial<MonitorThresholdsDto>>
  /** '' = tắt webhook. Tự nhận diện Google Chat/Slack/Discord/Telegram/generic theo URL. */
  webhookUrl: string
  /** Thông báo hệ điều hành (Windows toast) khi breach. */
  osNotify: boolean
  /**
   * F71 — service bắt buộc phải chạy, dùng CHUNG cho mọi host đang theo dõi.
   * Thiếu field (settings cũ) = chưa bật gì cả.
   */
  serviceWatch?: ServiceWatchConfig
}

export interface MonitorAlertDto {
  hostId: string
  label: string
  metric: MonitorAlertMetric
  kind: 'breach' | 'recover'
  /** Giá trị đo được lúc chốt cảnh báo (%; null với offline/service). */
  value: number | null
  /** Ngưỡng hiệu lực (null với offline/service). */
  threshold: number | null
  ts: number
  /** Chỉ với metric 'service' — tên service (nhiều service cùng host là nhiều cảnh báo riêng). */
  service?: string
}

/** 1 host có dữ liệu lịch sử metrics (từng được monitor, còn trong hạn giữ 30 ngày). */
export interface MetricHistoryHostDto {
  hostId: string
  firstTs: number
  lastTs: number
}

/** Kết quả nút xuất CSV của popup Lịch sử. */
export type MetricHistoryExportResult = { ok: true; path: string } | { ok: false; error: 'canceled' | 'empty' | 'failed'; detail?: string }

/** Một bucket lịch sử metrics (đầu bucket, giá trị trung bình trong bucket). */
export interface MetricHistoryPointDto {
  ts: number
  loadPct: number | null
  cpuPct: number | null
  stealPct: number | null
  memPct: number | null
  diskPct: number | null
  conns: number | null
  /** ok_count/total_count trong bucket (0..1). */
  okRatio: number
}

export interface SshConfigImportResult {
  hostsImported: number
  keysImported: number
  groupName: string
  warnings: string[]
}

/**
 * F05 — một máy ảo trên cloud (droplet/EC2 instance/GCE instance/Azure VM) sau khi parse,
 * đã quy về MỘT hình dạng chung: mọi provider đi qua cùng danh sách xem trước + cùng đường
 * import (`importDroplets`), thêm provider mới chỉ là thêm một parser.
 */
export interface CloudInstanceDto {
  /** Id bên provider — chuỗi (DO là số → String hoá; AWS `i-…`, GCP id số dạng chuỗi, Azure vmId). */
  id: string
  name: string
  /** IPv4 public đầu tiên — null nếu máy không có (chỉ nằm trong VPC/VNet). */
  publicIp: string | null
  /** IPv4 private đầu tiên. Import dùng public trước, không có mới rơi về private. */
  privateIp: string | null
  region: string
  /** 'active'/'running' | 'off'/'stopped' | '' (không biết) — hiển thị thôi, máy off vẫn import được. */
  status: string
  tags: string[]
  image: string
  sizeSlug: string
  /** Vault đã có host trùng địa chỉ (main điền sau khi liệt kê) — UI khoá chọn để khỏi nhân đôi. */
  exists: boolean
}

/** Tên cũ thời chỉ có DigitalOcean — giữ làm alias cho code sẵn có. */
export type DoDropletDto = CloudInstanceDto

/** F05 — provider của cloud import (DigitalOcean đi bộ IPC riêng có sẵn). */
export type CloudProvider = 'aws' | 'gcp' | 'azure'

/** Tài khoản cloud đã lưu — config là phần KHÔNG bí mật (region, subscription id…). */
export interface CloudAccountDto {
  id: string
  label: string
  provider: string
  config: Record<string, string>
}

/** secretJson: undefined = giữ credentials cũ (đổi tên/label), chuỗi JSON = đặt mới. */
export interface CloudAccountInput {
  id?: string
  label: string
  provider: CloudProvider
  config: Record<string, string>
  secretJson?: string
}

export type CloudListResult =
  | { ok: true; instances: CloudInstanceDto[]; warnings: string[] }
  | { ok: false; error: 'noAccount' | 'badCreds' | 'auth' | 'http' | 'timeout' | 'network' | 'badResponse'; detail?: string }

/** Bật kênh sync WebDAV — mật khẩu mã hoá DEK theo kênh, không vào SyncChannel JSON. */
export interface WebdavConfigInput {
  url: string
  username: string
  password: string
  passphrase: string
}

/** Bật kênh sync S3 (AWS/MinIO/R2/B2… — mọi endpoint nhận SigV4). */
export interface S3ConfigInput {
  endpoint: string
  region: string
  bucket: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
  passphrase: string
}

/** Một tài khoản DigitalOcean đã lưu — chỉ có nhãn, token thật không bao giờ vào DTO. */
export interface DoAccountDto {
  id: string
  label: string
}

export interface DoConfigDto {
  accounts: DoAccountDto[]
}

/** token: undefined = giữ nguyên token cũ (đổi tên tài khoản), string = đặt mới. */
export interface DoAccountInput {
  id?: string
  label: string
  token?: string
}

export interface DoListRequest {
  /** Dùng token đã lưu của tài khoản này… */
  accountId?: string
  /** …hoặc token vừa nhập, chưa lưu (thắng accountId nếu có cả hai). */
  tokenOverride?: string
}

/** Lỗi liệt kê droplet trả về dạng MÃ — renderer dịch lúc render (đổi ngôn ngữ là đổi theo). */
export type DoListErrorKind = 'noToken' | 'unauthorized' | 'http' | 'timeout' | 'network' | 'badResponse'

export type DoListResult =
  | { ok: true; droplets: DoDropletDto[]; warnings: string[] }
  | { ok: false; error: DoListErrorKind; detail?: string }

export interface DoImportOptions {
  /** Import vào group có sẵn. Không có (null/undefined) → dùng newGroupName. */
  groupId?: string | null
  /** Tên group khi không chọn group có sẵn — group CÙNG TÊN đã có thì tái dùng, không tạo bản thứ hai. */
  newGroupName?: string
  /** null/để trống = kế thừa từ group. */
  username?: string | null
  /** Gắn key có sẵn trong vault cho các host tạo mới → authType 'key'. */
  keyId?: string | null
  /** Nhãn nguồn ghi vào notes của host (vd 'AWS EC2', 'GCP', 'Azure') — mặc định DigitalOcean. */
  source?: string
}

export interface DoImportResult {
  imported: number
  /** Bỏ qua vì vault đã có host trùng địa chỉ. */
  skipped: number
  /** Bỏ qua vì droplet không có địa chỉ IPv4 nào. */
  noIp: number
  groupName: string
  warnings: string[]
}

/** F36 — một mục con trong thư mục đang xem. */
export interface DiskEntryDto {
  path: string
  name: string
  sizeKb: number
  percent: number
}

export interface DiskUsageDto {
  path: string
  totalKb: number
  entries: DiskEntryDto[]
}

export interface FilesystemDto {
  filesystem: string
  sizeKb: number
  usedKb: number
  availKb: number
  usePercent: number
  mountedOn: string
  /** % inode đã dùng. null = filesystem không có inode cố định; thiếu = `df -i` không đọc được. */
  inodeUsePercent?: number | null
  inodesFree?: number
}

export interface DiskUsageResultDto {
  ok: boolean
  usage: DiskUsageDto | null
  filesystems: FilesystemDto[]
  /**
   * `du` bị dừng vì hết thời gian đo: `usage` chỉ gồm các thư mục con ĐÃ đo xong, `totalKb` là
   * tổng của chúng (thiếu file rời và các thư mục chưa tới lượt).
   */
  partial?: boolean
  /** Thời gian đo đã dùng, giây (một trong `DISK_BUDGETS_SEC`). */
  budgetSec?: number
  error?: string
}

/** Một file lớn dưới thư mục đang xem (`find -size +50M`). */
export interface DiskFileDto {
  path: string
  name: string
  sizeKb: number
  mtimeMs: number
}

export interface DiskFilesResultDto {
  ok: boolean
  files: DiskFileDto[]
  /** Ngưỡng đã lọc, để UI nói "không có file nào ≥ X". */
  minKb: number
  /** `find` bị dừng vì hết thời gian: danh sách chỉ gồm phần đã tìm thấy. */
  partial?: boolean
  error?: string
}

/** F37 — bản cập nhật của một host. `manager` = 'unknown' khi không dò ra công cụ nào. */
export type PackageManagerDto = 'apt' | 'dnf' | 'yum' | 'apk' | 'unknown'

/** Mức độ theo nhà phân phối (thang của Red Hat / Rocky / Alma / Fedora). */
export type PatchSeverityDto = 'critical' | 'important' | 'moderate' | 'low'

export interface PackageUpdateDto {
  name: string
  current: string | null
  candidate: string
  security: boolean
  /**
   * Chỉ có ở dnf/yum (đọc `updateinfo`), chỉ trên gói bảo mật. Tuỳ chọn: apt không nói được
   * khi đọc offline, và main của bản cũ (pnpm dev HMR) không gửi — nơi đọc phải chịu được thiếu.
   */
  severity?: PatchSeverityDto | null
  advisories?: string[]
  cves?: string[]
}

/** Một lỗ hổng (mã CVE) trên một máy, kèm các gói vá nó. Chỉ dnf/yum. */
export interface VulnDto {
  id: string
  severity: PatchSeverityDto | null
  /** Gói bị ảnh hưởng + bản vá (`version-release`). */
  packages: Array<{ name: string; fixed: string }>
}

export interface HostUpdatesDto {
  hostId: string
  manager: PackageManagerDto
  updates: PackageUpdateDto[]
  error?: string
  /** Tên hệ điều hành (`PRETTY_NAME` của /etc/os-release, bỏ tên mã). Tuỳ chọn như mọi trường mới. */
  os?: string | null
  /** Lúc quét xong (epoch ms). */
  scannedAt?: number
  /** Lỗ hổng theo mã CVE — chỉ dnf/yum có; apt không nói được khi đọc offline. */
  vulns?: VulnDto[]
}

/** Một dòng trong lịch sử quét bản vá: chỉ các con số, không giải mã gì. */
export interface PatchScanDto {
  id: string
  createdAt: number
  /** Số máy đã thử quét (kể cả máy lỗi). */
  hosts: number
  failed: number
  needPatch: number
  /** Tổng gói cần cập nhật / gói bảo mật trên các máy quét được. */
  packages: number
  securityPackages: number
  /** Số CVE khác nhau theo mức (cùng thang với "Tóm tắt rủi ro"). */
  critical: number
  important: number
  moderate: number
  low: number
  /** Nhãn máy lúc quét (sao chép — máy đổi tên hay bị xoá thì bản ghi cũ vẫn đọc được). */
  labels: string[]
}

export interface PatchScanDetailDto extends PatchScanDto {
  results: HostUpdatesDto[]
  /** hostId → nhãn lúc quét. */
  labelOf: Record<string, string>
  /** Vault đang khoá → không giải mã được chi tiết (số liệu tóm tắt vẫn đúng). */
  locked?: boolean
}

/** Mô tả ngắn của từng CVE trên một máy, đọc từ `updateinfo info` (chỉ khi người dùng mở bảng). */
export interface CveInfoDto {
  descriptions: Record<string, string>
  /** Output quá dài, đã cắt — một số CVE có thể thiếu mô tả. */
  truncated?: boolean
  error?: string
}

/**
 * F35 — cron nằm ở ba chỗ; đọc nhầm chỗ thì thấy trống trong khi máy vẫn đang chạy job.
 * `system` là định dạng 6 trường (có cột user) và CHỈ ĐỌC (gồm nhiều file).
 */
export type CronScopeDto = 'user' | 'root' | 'system'

/** F35 — đọc/ghi crontab của một host. */
export interface CronReadResult {
  ok: boolean
  content: string
  error?: string
}

export interface CronWriteResult {
  ok: boolean
  error?: string
}

/** Sự kiện của một phiên lệnh chạy dài đẩy dòng về (vd `docker logs -f`). */
export type LogTailEvent =
  | { id: string; kind: 'lines'; lines: Array<{ text: string; source: 'stdout' | 'stderr' }> }
  | { id: string; kind: 'closed'; code: number | null; error?: string }

export type LogTailStartResult = { ok: true; id: string } | { ok: false; error: string }

/** F44 — một fingerprint đã TOFU. `hostPattern` dạng `host` hoặc `[host]:port`. */
export interface KnownHostDto {
  id: string
  hostPattern: string
  keyType: string
  fingerprintSha256: string
  firstSeen: number
  lastSeen: number
  /** Lần cuối fingerprint ĐỔI (user chấp nhận key mới hoặc thêm tay đè lên). null = chưa đổi từ khi ghi nhận (vault v22+). */
  changedAt: number | null
  /** Fingerprint trước lần đổi đó — để đối chiếu "đổi từ cái gì sang cái gì". */
  prevFingerprint: string | null
}

/** Thêm tay một fingerprint đã đối chiếu ngoài luồng (`ssh-keygen -lf` trên console server). */
export interface KnownHostAddInput {
  host: string
  port: number
  keyType: string
  fingerprint: string
}

/** F43 — đẩy public key lên authorized_keys của một host. */
export interface CopyIdRequest {
  hostId: string
  keyId: string
}

export interface CopyIdResult {
  ok: boolean
  /** 'added' | 'already-present' khi ok; 'not-verified' = ghi được nhưng login bằng key vẫn hỏng. */
  outcome: 'added' | 'already-present' | 'not-verified' | 'error'
  message: string
}

/** F42 — xoay vòng SSH key trên MỘT host. Renderer lặp qua từng host để có tiến độ. */
export interface RotateRequest {
  hostId: string
  newKeyId: string
  /** null = chỉ đẩy key mới, không gỡ gì. */
  oldKeyId: string | null
  /** Chép `authorized_keys` ra `authorized_keys.infra-bak-<thời gian>` trước khi ghi. Thiếu = không chép (main cũ). */
  backup?: boolean
  /** Sau khi key mới đăng nhập được: đổi host đã lưu sang dùng key mới (xem `rotateHostKeyAction`). */
  updateHost?: boolean
  /** Nhãn thời gian file sao lưu (`rotateBackupStamp`) — chốt một lần cho cả lượt, mọi máy cùng tên file. */
  backupStamp?: string
}

/** Các bước xoay key trên một máy, theo thứ tự. */
export type RotateStep = 'connect' | 'backup' | 'install' | 'verify' | 'remove'

/** Main báo máy đang ở bước nào (sự kiện `key:rotate-progress`). */
export interface RotateProgress {
  hostId: string
  step: RotateStep
}

export interface RotateResult {
  hostId: string
  host: string
  /**
   * `rotated` = đã đẩy + xác minh + gỡ key cũ · `installed` = đã đẩy + xác minh, key cũ CÒN
   * · `not-verified` = key mới ghi được nhưng không đăng nhập được, **key cũ giữ nguyên**
   * · `error` = hỏng trước đó.
   */
  stage: 'rotated' | 'installed' | 'not-verified' | 'error'
  message: string
  /** Bước bị hỏng (với `error`, và `remove` khi gỡ key cũ thất bại). Thiếu ở main cũ. */
  failedStep?: RotateStep
  /** Đường dẫn file sao lưu trên máy (vd `~/.ssh/authorized_keys.infra-bak-20261215-201500`). */
  backupPath?: string | null
  /** Host đã lưu đã được đổi sang đăng nhập bằng key mới. */
  hostUpdated?: boolean
}

/** Loại bí mật xem lại được. TOTP seed CỐ Ý không có mặt — nó không rời main process. */
export type RevealKind = 'host-password' | 'key-passphrase'

export interface RevealRequest {
  kind: RevealKind
  /** id của host hoặc của key, tuỳ `kind`. */
  id: string
  /** Xác thực lại — luôn bắt buộc, kể cả khi vault đang mở. */
  masterPassword: string
}

export interface RevealResult {
  ok: boolean
  /** CHỈ có ở đường `reveal`; đường `copy` không bao giờ trả giá trị về renderer. */
  value?: string
  error?: string
  /** > 0 = đang bị khoá tạm do gõ sai nhiều lần; số giây phải chờ. */
  cooldownSec?: number
}

/** P30 — định dạng xuất hosts. Cả 3 đều KHÔNG chứa bí mật. */
export type HostExportFormat = 'ssh_config' | 'csv' | 'json'

export interface HostExportResult {
  ok: boolean
  /** Số host đã ghi ra file. */
  exported: number
  /** Host không phải SSH bị bỏ khi xuất ssh_config (0 với csv/json). */
  skipped: number
  path?: string
  message: string
}

// ---------------------------------------------------------------------------
// Terminal sessions (local PTY + SSH)
// ---------------------------------------------------------------------------

export type SessionKind = 'local' | 'ssh' | 'telnet' | 'serial'

export type SessionStatus = 'connecting' | 'connected' | 'reconnecting'

export interface SerialPortInfo {
  path: string
  label: string
}

export interface SessionLogState {
  sessionId: string
  active: boolean
  filePath?: string
}

export interface SessionRecordState {
  sessionId: string
  active: boolean
  filePath?: string
}

export interface RecordingInfoDto {
  name: string
  path: string
  sizeBytes: number
  mtimeMs: number
}

export interface TerminalCreateRequest {
  kind: SessionKind
  cols: number
  rows: number
  /** kind=local: id shell profile (bỏ trống → mặc định). */
  profileId?: string
  /** kind=ssh: id host đã lưu trong vault. */
  hostId?: string
  /** kind=ssh: Quick Connect "user@host[:port]" — không cần host lưu sẵn. */
  quickTarget?: string
  cwd?: string
  /**
   * kind=local: biến môi trường ĐÈ LÊN env kế thừa (vd đưa php/wp vào PATH khi mở terminal
   * tại thư mục site local dev). Chỉ đè các khoá được truyền, không thay cả env.
   */
  env?: Record<string, string>
}

export interface TerminalCreateResponse {
  sessionId: string
  kind: SessionKind
  title: string
  subtitle?: string
}

export interface TerminalDataEvent {
  sessionId: string
  data: string
}

export interface TerminalExitEvent {
  sessionId: string
  exitCode: number | null
  reason?: string
}

export interface TerminalStatusEvent {
  sessionId: string
  status: SessionStatus
  detail?: string
}

// ---------------------------------------------------------------------------
// Prompts (main hỏi → renderer trả lời)
// ---------------------------------------------------------------------------

/** Câu hỏi xác minh host key (TOFU hoặc fingerprint thay đổi). */
export interface HostKeyQuestion {
  requestId: string
  host: string
  port: number
  keyType: string
  fingerprint: string
  kind: 'unknown' | 'mismatch'
  /** kind=mismatch: fingerprint đã lưu trước đó. */
  knownFingerprint?: string
}

export interface PasswordQuestion {
  requestId: string
  /** vd "root@1.2.3.4" */
  target: string
}

// ---------------------------------------------------------------------------
// API preload expose cho renderer qua `window.infra`
// ---------------------------------------------------------------------------

// ── Plugins (F16) ────────────────────────────────────────────────────────────
export type PluginStatusDto = 'active' | 'disabled' | 'failed' | 'crashed' | 'loading'

export interface PluginCommandDto {
  id: string
  title: string
}

export interface PluginInfoDto {
  id: string
  name: string
  version: string
  description: string | null
  enabled: boolean
  status: PluginStatusDto
  error: string | null
  commands: PluginCommandDto[]
  permissions: string[]
  logTail: string[]
}

/** Lệnh plugin đóng góp vào Command Palette. */
export interface ContributedCommandDto {
  pluginId: string
  commandId: string
  title: string
}

export interface PluginPanelDto {
  pluginId: string
  title: string
  markdown?: string
  text?: string
}

export interface PluginNotifyDto {
  pluginId: string
  message: string
}

/** Câu hỏi nhập liệu do plugin phát (ui.prompt) — trả lời qua prompts.answer(requestId, ...). */
export interface PluginPromptDto {
  requestId: string
  pluginId: string
  title?: string
  label?: string
  placeholder?: string
  /** Giá trị điền sẵn trong ô nhập. */
  value?: string
}

// ── Marketplace (F52) ────────────────────────────────────────────────────────
/** 1 plugin trong registry công khai — bản rút gọn cho UI (files/URL ở lại main). */
export interface MarketplacePluginDto {
  id: string
  name: string
  version: string
  description: string | null
  author: string | null
}

export interface MarketplaceListDto {
  ok: boolean
  plugins: MarketplacePluginDto[]
  /** Thông báo lỗi (mất mạng, registry hỏng…) khi ok=false. */
  error: string | null
}

export interface MarketplaceInstallResultDto {
  ok: boolean
  error: string | null
}

// ---------------------------------------------------------------------------
// F39 — Uptime/port watcher nền
// ---------------------------------------------------------------------------

/** 1 host cần watch: TCP connect tới host:port (best-effort — host sau gate có thể không tới thẳng). */
export interface WatcherTargetDto {
  hostId: string
  host: string
  port: number
  /** Tên host để main ghi sự kiện "không phản hồi / phản hồi lại" đọc được (vault có thể đang khoá). */
  label?: string
}

export interface WatcherStatusDto {
  hostId: string
  ok: boolean
  /** ms tới khi TCP mở được — null khi fail. */
  latencyMs: number | null
  ts: number
}

// ---------------------------------------------------------------------------
// Trung tâm thông báo + đánh dấu sự kiện (events.db ở userData, không mã hoá)
// ---------------------------------------------------------------------------

/** `alert` = có chuyện; `recover` = hết chuyện; `info` = ghi nhận; `marker` = user tự đánh dấu (deploy…). */
export type AppEventKind = 'alert' | 'recover' | 'info' | 'marker'
/**
 * Nguồn phát: từng hệ theo dõi trong app, `check` = kiểm tra định kỳ của plugin, `terminal` = mẫu báo động F25 khớp output,
 * `user` = marker tay, `app` = chính ứng dụng.
 */
export type AppEventSource = 'monitor' | 'replication' | 'watcher' | 'tunnel' | 'http' | 'map' | 'check' | 'terminal' | 'user' | 'app' | 'remote'
export type AppEventSeverity = 'info' | 'warning' | 'critical'

export interface AppEventDto {
  id: number
  ts: number
  kind: AppEventKind
  source: AppEventSource
  severity: AppEventSeverity
  /** Host liên quan — null với sự kiện toàn app hoặc marker "cả fleet". */
  hostId: string | null
  title: string
  detail: string | null
  /** Đã xác nhận lúc nào; null = chưa đọc. Marker không tính là "chưa đọc". */
  ackedAt: number | null
}

export interface AppEventInput {
  kind: AppEventKind
  source: AppEventSource
  severity: AppEventSeverity
  hostId?: string | null
  title: string
  detail?: string | null
  /** Mặc định = bây giờ. Marker cho phép đặt lùi ("deploy lúc 10:00"). */
  ts?: number
}

export interface AppEventQuery {
  /** Chỉ lấy sự kiện từ mốc này (ms). */
  since?: number
  unackedOnly?: boolean
  sources?: AppEventSource[]
  hostId?: string
  /** Mặc định 500 — trung tâm thông báo là chỗ xem gần đây, không phải kho lưu trữ. */
  limit?: number
}

export interface MarkerInput {
  hostId?: string | null
  title: string
  ts?: number
}

/**
 * F25 — một mẫu có bật báo động vừa khớp output của terminal. Main ghi thành `alert` nguồn
 * `terminal` để nó vào trung tâm thông báo và nhân vật phản ứng như mọi cảnh báo khác.
 *
 * Chỉ có tiêu đề (pane + mẫu), KHÔNG có dòng log: `events.db` không mã hoá, mà dòng log có thể
 * chứa token hay mật khẩu.
 */
export interface TriggerEventInput {
  hostId?: string | null
  title: string
}

// ---------------------------------------------------------------------------
// F38 — Kiểm an ninh nhanh cả fleet (một lệnh chỉ-đọc mỗi host)
// ---------------------------------------------------------------------------

export type SecurityFindingLevel = 'high' | 'medium' | 'low' | 'info'

export interface SecurityFindingDto {
  /** Khoá ổn định (`ssh-password`, `ports-risky`…) — React key + lọc. */
  id: string
  level: SecurityFindingLevel
  title: string
  detail: string | null
  /** Sổ tay vận hành nói cách xử lý — null khi chưa có sổ tay tương ứng. */
  runbookId: string | null
}

export interface SecurityScanDto {
  hostId: string
  collectedAt: number
  ok: boolean
  /** Vì sao không quét được (không nối được, thiếu lệnh) — null khi ok. */
  error: string | null
  /** 0–100, trừ theo mức nặng. Chỉ có nghĩa khi `ok`. */
  score: number
  findings: SecurityFindingDto[]
}

export interface SecurityProgressDto {
  /** Lượt quét mà tiến độ này thuộc về — renderer bỏ qua tiến độ của lượt khác (hoặc đã kết thúc). */
  scanId?: string
  hostId: string
  done: number
  total: number
}

/** F40 — main → renderer: một việc theo lịch vừa bắt đầu hoặc vừa xong. */
export type JobRunEventDto =
  | { phase: 'running'; jobId: string }
  | { phase: 'done'; jobId: string; run: import('./jobs').JobRunDto }

// ---------------------------------------------------------------------------
// Theo dõi URL (synthetic HTTP monitoring) — cấu hình ở http-checks.json, kết quả ở checks.db
// ---------------------------------------------------------------------------

export type HttpCheckMethod = 'GET' | 'HEAD'

export interface HttpCheckDto {
  id: string
  label: string
  url: string
  method: HttpCheckMethod
  /** Mã trạng thái chấp nhận: `200` · `200-399` · `200,301,302` · `2xx`. */
  expectStatus: string
  /** Từ khoá phải có trong body (chỉ GET, đọc tối đa 64KB) — '' = không kiểm. */
  keyword: string
  intervalSec: number
  timeoutMs: number
  /**
   * Ép kết nối TCP tới IP này thay vì DNS — Host header và SNI vẫn theo URL, cert HTTPS vẫn khớp.
   * Dùng để kiểm TỪNG backend sau load balancer (cùng ý với HostMap). '' = DNS thường.
   */
  resolveIp: string
  enabled: boolean
  /** Số lần fail LIÊN TIẾP trước khi báo — chống một lần nháy mạng thành cảnh báo. */
  failsBeforeAlert: number
  /** Gắn với host nào (tuỳ chọn) để alert/marker của host hiện lên biểu đồ của nó. */
  hostId: string | null
  /** Nhóm hiển thị (vd "Website", "API") — '' = chưa phân nhóm. Chỉ để gom trên trang, không đổi cách đo. */
  group: string
  /**
   * Ngưỡng "chậm" (ms): lần đo ok mà lâu hơn ngưỡng này thì URL ở trạng thái Cảnh báo (vàng) và có
   * sự kiện "phản hồi chậm". 0 = tắt. KHÔNG gửi thông báo — chậm không phải sập, báo cả chậm thì
   * người ta tắt luôn thông báo.
   */
  slowMs: number
  createdAt: number
}

export type HttpCheckInput = Omit<HttpCheckDto, 'id' | 'createdAt'> & { id?: string }

export interface HttpCheckResultDto {
  checkId: string
  ts: number
  ok: boolean
  status: number | null
  latencyMs: number | null
  /** Số ngày cert TLS còn hạn (null với http:// hoặc khi không đọc được cert). */
  certDaysLeft: number | null
  /** Vì sao fail (lỗi mạng, mã sai, thiếu từ khoá) — null khi ok. */
  error: string | null
}

/** Tóm tắt một check cho danh sách: main tính từ kho kết quả + bộ đếm fail đang chạy. */
export interface HttpCheckSummaryDto {
  checkId: string
  /** Trong 24h: tổng lần đo, số lần ok, % uptime (null khi chưa đo). */
  total: number
  okCount: number
  uptimePct: number | null
  avgLatencyMs: number | null
  last: HttpCheckResultDto | null
  consecutiveFails: number
  /** Đang trong trạng thái cảnh báo (đã fail ≥ failsBeforeAlert và chưa hồi). */
  alerting: boolean
}

/** Tổng hợp của MỘT check trong một khoảng thời gian (SQL đếm ở main — 30 ngày đo mỗi phút là 43 nghìn dòng). */
export interface HttpCheckRangeDto {
  checkId: string
  total: number
  okCount: number
  uptimePct: number | null
  avgLatencyMs: number | null
}

/** Một sự kiện chuyển trạng thái, rút ra từ chuỗi kết quả (không lưu riêng). */
export type HttpCheckEventKind = 'down' | 'recover' | 'slow' | 'normal'

export interface HttpCheckEventDto {
  ts: number
  kind: HttpCheckEventKind
  status: number | null
  latencyMs: number | null
  error: string | null
}

export interface HttpCheckBucketDto {
  from: number
  to: number
  total: number
  fails: number
  avgMs: number | null
  maxMs: number | null
}

/** Chi tiết một check trong khoảng đã chọn: biểu đồ theo ô, sự kiện, mốc lỗi gần nhất. */
export interface HttpCheckDetailDto {
  checkId: string
  from: number
  to: number
  total: number
  okCount: number
  uptimePct: number | null
  avgLatencyMs: number | null
  p95LatencyMs: number | null
  buckets: HttpCheckBucketDto[]
  /** Mới nhất trước. */
  events: HttpCheckEventDto[]
  /** Lần fail gần nhất trong TOÀN BỘ lịch sử còn giữ (30 ngày), không chỉ trong khoảng. */
  lastFailTs: number | null
  /** Lần đo đầu tiên còn giữ — chưa từng fail thì "liên tục" tính từ đây. */
  firstTs: number | null
}

// ---------------------------------------------------------------------------
// Nhập host từ client SSH khác (PuTTY / MobaXterm / WinSCP / Termius CSV)
// ---------------------------------------------------------------------------

export type ClientImportFormat = 'putty' | 'mobaxterm' | 'winscp' | 'termius'

/** Một host đã parse, CHƯA ghi — user tick chọn trong bảng xem trước rồi mới commit. */
export interface ClientImportDraftDto {
  label: string
  hostname: string
  port: number
  username: string | null
  /** Thư mục/nhóm trong client gốc (đã chuẩn hoá `/`); null = không có. */
  groupPath: string | null
  protocol: HostProtocol
  /** Đường dẫn key trong client gốc — chỉ để hiện cho user biết, KHÔNG tự đọc file (.ppk cần chuyển đổi). */
  keyPath: string | null
}

export interface ClientImportPreviewDto {
  format: ClientImportFormat
  /** Tên file / "Registry" — để nhãn nhóm mặc định nói được nguồn. */
  source: string
  drafts: ClientImportDraftDto[]
  warnings: string[]
}

export interface ClientImportResultDto {
  hostsImported: number
  /** Trùng host đã có (cùng hostname + port + user) → bỏ qua, không tạo bản thứ hai. */
  skipped: number
  groupNames: string[]
  warnings: string[]
}

// ---------------------------------------------------------------------------
// Kiểm kê fleet (CMDB nhẹ) — facts thu qua SSH, lưu inventory.db
// ---------------------------------------------------------------------------

export interface HostFactsDto {
  hostname: string | null
  /** PRETTY_NAME của /etc/os-release. */
  os: string | null
  kernel: string | null
  arch: string | null
  cpuCount: number | null
  memTotalMb: number | null
  /** MemAvailable của /proc/meminfo (RAM còn dùng được, gồm cả cache nhả ra được). */
  memAvailMb: number | null
  /** Load trung bình 1 phút lúc thu. */
  load1: number | null
  /** % đã dùng của phân vùng gốc `/`. */
  diskRootPct: number | null
  /** Tổng dung lượng các phân vùng cục bộ (thiết bị /dev/…, mỗi thiết bị một lần). */
  diskTotalMb: number | null
  uptimeSec: number | null
  ipv4: string[]
  /** Cổng TCP đang lắng nghe (unique, tăng dần). */
  listenPorts: number[]
  /** kvm / vmware / lxc / docker… — null khi máy thật hoặc không dò được. */
  virt: string | null
  rebootRequired: boolean
  /** Phiên bản phần mềm thấy được: php, nginx, apache, mysql, node, docker, python. Thiếu = không cài. */
  versions: Record<string, string>
}

export interface InventoryRowDto {
  hostId: string
  collectedAt: number
  facts: HostFactsDto
  /** Lần thu trước (để tô ô đã đổi) — null khi mới thu lần đầu. */
  previous: HostFactsDto | null
  previousAt: number | null
}

export interface InventoryCollectResultDto {
  hostId: string
  ok: boolean
  error?: string
  row?: InventoryRowDto
}

export interface InventoryProgressDto {
  hostId: string
  done: number
  total: number
}

// ---------------------------------------------------------------------------
// F33/F34 — Process viewer + Systemd manager (qua kênh exec riêng, Linux)
// ---------------------------------------------------------------------------

export interface ProcessInfoDto {
  pid: number
  /** PID của tiến trình cha — 0 với PID 1 và kthreadd. */
  ppid: number
  user: string
  /**
   * Cột STAT của ps: chữ đầu là trạng thái (R chạy, S ngủ, D chờ I/O không ngắt được, T/t dừng,
   * Z zombie, I luồng nhân nhàn rỗi), phần sau là cờ (s, l, <, N, +).
   */
  state: string
  /** %CPU / %MEM từ ps (1 chữ số thập phân). */
  cpuPct: number
  memPct: number
  rssKb: number
  /** etime của ps: [[dd-]hh:]mm:ss. */
  elapsed: string
  command: string
}

export interface ProcListResultDto {
  ok: boolean
  /** MỌI tiến trình của máy, nặng nhất trước theo cột đang chọn (cắt ở `PROCESS_MAX`). */
  processes: ProcessInfoDto[]
  /** Số tiến trình máy thật sự có — lớn hơn `processes.length` nghĩa là đã bị cắt. */
  total: number
  /** Thông tin máy đọc cùng lượt (OS, uptime, CPU, RAM, đĩa /). */
  host?: ProcHostInfoDto | null
  error?: string
}

/** Thông tin máy cho đầu trang Tiến trình — số tuyệt đối (KB), không phải %. */
export interface ProcHostInfoDto {
  os: string | null
  uptimeSec: number | null
  load1: number | null
  cpuCount: number | null
  /**
   * Dòng `cpu` của /proc/stat: [tổng jiffies, idle + iowait]. CPU% thật cần HAI lần đo (chênh lệch
   * giữa hai lượt quét) — một lần đo chỉ cho trung bình từ lúc máy khởi động.
   */
  cpuStat: [number, number] | null
  memTotalKb: number | null
  memAvailKb: number | null
  /** Phân vùng `/` (df -P). */
  diskTotalKb: number | null
  diskUsedKb: number | null
}

/** Một luồng của tiến trình (ps -L). Tên luồng Java/Go là tên đặt trong code, rất có ích. */
export interface ProcThreadDto {
  tid: number
  cpuPct: number
  state: string
  name: string
}

/** Một file descriptor đang mở (/proc/PID/fd). */
export interface ProcFdDto {
  fd: number
  target: string
  kind: 'file' | 'socket' | 'pipe' | 'device' | 'other'
}

/** Chi tiết MỘT tiến trình, đọc khi người dùng chọn nó. */
export interface ProcDetailDto {
  pid: number
  ppid: number
  user: string
  state: string
  /** Số luồng (nlwp). */
  threads: number | null
  /** Nice; "-" với tiến trình thời gian thực. */
  nice: string | null
  cpuPct: number
  memPct: number
  rssKb: number
  vszKb: number
  elapsed: string
  /** Cả dòng lệnh kèm tham số. */
  args: string
  /** Service systemd chứa tiến trình (đọc từ /proc/PID/cgroup), null nếu không thuộc service nào. */
  unit: string | null
  threadList: ProcThreadDto[]
  /** Tổng số file đang mở; null khi không đọc được (thiếu quyền). */
  fdCount: number | null
  fds: ProcFdDto[]
  /** /proc/PID/fd từ chối — tiến trình của user khác, cần đúng user đó hoặc root. */
  fdDenied: boolean
}

export interface ProcDetailResultDto {
  ok: boolean
  detail?: ProcDetailDto
  error?: string
}

export interface ServiceInfoDto {
  unit: string
  /** active/inactive/failed… (cột ACTIVE của systemctl). */
  active: string
  /** running/dead/exited… (cột SUB). */
  sub: string
  description: string
  /** Trạng thái unit file (enabled/disabled/static/masked…) — null khi không đọc được. */
  enabled?: string | null
}

/** Thông tin máy đọc cùng lượt quét service (một lệnh exec), để trang Services không phụ thuộc Monitoring. */
export interface ServiceHostInfoDto {
  /** Kết quả `systemctl is-system-running`: running / degraded / starting… */
  systemState: string | null
  os: string | null
  uptimeSec: number | null
  load1: number | null
  cpuCount: number | null
  memUsedPct: number | null
  /** % dùng của phân vùng `/`. */
  diskUsedPct: number | null
}

/** Một điểm của biểu đồ xu hướng service 24 giờ — ghi mỗi lần trang Services quét được. */
export interface ServiceTrendPointDto {
  ts: number
  running: number
  active: number
  stopped: number
  failed: number
  /** load1 / số nhân × 100 (có thể > 100). */
  loadPct: number | null
  memPct: number | null
}

export interface ServiceListResultDto {
  ok: boolean
  services: ServiceInfoDto[]
  error?: string
  host?: ServiceHostInfoDto
  /** Các điểm xu hướng 24 giờ đã ghi cho host này (kể cả điểm của lần quét này). */
  trend?: ServiceTrendPointDto[]
}

/** `daemon-reload` không cần tên unit. */
export type ServiceActionDto = 'start' | 'stop' | 'restart' | 'enable' | 'disable' | 'daemon-reload'

export interface HostExecResultDto {
  ok: boolean
  stdout: string
  stderr: string
  error?: string
}

// ── Local dev stack (Laragon/LocalWP-style) ─────────────────────────────────────
// App tự tải PHP/MariaDB/Nginx portable về userData, tự sinh config, tự supervise process.
// Mọi thứ chạy trên MÁY LOCAL (không SSH). Dữ liệu site nằm ngoài vault (localdev.db) vì
// vault auto-lock 15' còn supervisor phải đọc config liên tục — xem plan §quyết-định 7.

export type LdRuntimeKindDto = 'php' | 'mariadb' | 'nginx' | 'tool'

/** 1 runtime trong catalog: có thể đã cài hoặc chưa. */
export interface LdRuntimeDto {
  id: string
  kind: LdRuntimeKindDto
  version: string
  label: string
  sizeBytes: number
  installed: boolean
  /** 'ok' = đã smoke-test chạy được; 'broken' = cài xong nhưng exe không chạy (thiếu VC++…). */
  state: 'not-installed' | 'installing' | 'ok' | 'broken'
  /** Bản đã hết security support — UI hiện cảnh báo. */
  eol?: boolean
  note?: string
  error?: string
}

export type LdDownloadPhaseDto = 'download' | 'verify' | 'extract' | 'verify-exe' | 'done' | 'error'

export interface LdRuntimeProgressDto {
  id: string
  phase: LdDownloadPhaseDto
  receivedBytes: number
  totalBytes: number | null
  percent: number
  error?: string
}

export type LdServiceStateDto =
  | 'stopped'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'crashed'
  | 'restarting'
  | 'unhealthy'
  | 'missing-runtime'

export interface LdServiceDto {
  id: string
  groupId: string
  label: string
  state: LdServiceStateDto
  pid: number | null
  ports: number[]
  since: number | null
  restarts: number
  lastError: string | null
  runtimeId: string | null
}

export type LdServiceActionDto = 'start' | 'stop' | 'restart' | 'reload'

/** Trạng thái 1 site local. `createdByApp=false` ⇒ app KHÔNG BAO GIỜ xoá file của site đó. */
export interface LdSiteDto {
  id: string
  name: string
  slug: string
  /** Domain chính, vd 'myshop.localhost' (mặc định) hoặc 'myshop.test' (cần hosts entry). */
  domain: string
  /** Thư mục gốc site (chứa app/, logs/, conf/). */
  rootPath: string
  /** Thư mục web (docroot) — nơi nginx trỏ tới. */
  docRoot: string
  phpVersion: string | null
  httpPort: number
  https: boolean
  kind: 'static' | 'php' | 'wordpress'
  status: 'creating' | 'ready' | 'error'
  createdByApp: boolean
  lastError: string | null
  /**
   * Database riêng của site (null = chưa cấp). `dbPass` để thô LÀ CÓ Ý: `wp-config.php` trên
   * đĩa vốn đã chứa đúng password này, nên che ở đây chỉ là an ninh giả. UI vẫn ẩn mặc định
   * để không lộ khi user share màn hình.
   */
  dbName: string | null
  dbUser: string | null
  dbPass: string | null
  createdAt: number
  updatedAt: number
}

/** 'auto' = dò lại từ nội dung thư mục; còn lại là user ép cứng. */
export type LdSiteKindInputDto = 'auto' | 'static' | 'php' | 'wordpress'

export interface LdSiteInputDto {
  id?: string
  name: string
  /** Bỏ trống → suy ra từ name (tạo mới) / giữ nguyên (sửa). Sửa được sang domain bất kỳ. */
  domain?: string
  /** Trỏ vào folder có sẵn (M1) — bắt buộc khi TẠO MỚI, bỏ qua khi sửa. */
  rootPath?: string
  /** Bỏ trống → chính rootPath (tạo mới) / giữ nguyên (sửa). */
  docRoot?: string
  phpVersion?: string | null
  https?: boolean
  /**
   * Loại site. Bỏ trống khi tạo mới = dò tự động; khi SỬA, đây là đường để user chữa lại khi
   * app đoán sai (vd project Laravel bị nhận thành WordPress).
   */
  kind?: LdSiteKindInputDto
}

/** Kết quả dò loại site + LÝ DO — hiện trong form để user biết app căn cứ vào file nào. */
export interface LdSiteDetectDto {
  ok: boolean
  kind?: 'static' | 'php' | 'wordpress'
  /** Thư mục con nên làm docroot ('' = chính thư mục gốc). */
  docRootSub?: string
  /** vd 'artisan (Laravel)' hoặc 'wp-config.php'. */
  reason?: string
  error?: string
}

/** Trạng thái tổng thể để UI hiện 1 chấm màu + Doctor panel. */
export interface LdHealthDto {
  /** Thư mục gốc đang dùng (cấu hình được, có thể ở ổ khác). */
  root: string
  runtimesInstalled: number
  servicesRunning: number
  sites: number
  /** Orphan đã dọn lúc app khởi động (báo cho user biết, không im lặng). */
  reaped: number
  warnings: string[]
}

export interface LdSettingsDto {
  /** Toggle tổng — mặc định TẮT với user hiện có; tắt thì ẩn hoàn toàn khỏi UI. */
  enabled: boolean
  /** Gốc lưu runtime + site (mặc định userData; cho đổi sang ổ khác). */
  root: string
  /** Dải port cấp cho web server. */
  httpPortFrom: number
  httpPortTo: number
  /**
   * Dùng cổng 80 để URL không còn `:port` (`http://site.localhost/`).
   *
   * Windows KHÔNG đòi quyền admin cho cổng <1024, nhưng cổng 80 rất hay bị chiếm sẵn
   * (IIS / World Wide Web Publishing Service / http.sys, Skype cũ). Chiếm rồi thì app tự lùi
   * về dải cổng bên dưới và báo ở phần cảnh báo — KHÔNG chết stack.
   */
  usePort80: boolean
  /** Số worker php-cgi = số request PHP đồng thời tối đa (Windows không có php-fpm). */
  phpPoolSize: number
  /** Tự khởi động stack khi mở app (mặc định TẮT — tiết kiệm 300-500MB RAM). */
  autoStart: boolean
}

export type LdSitePhaseDto = 'validate' | 'scaffold' | 'vhost' | 'reload' | 'done' | 'error'

export interface LdSiteEventDto {
  siteId: string
  phase: LdSitePhaseDto
  percent: number
  message: string
  line?: string
  level?: 'info' | 'warn' | 'error'
}

/** Trạng thái MariaDB do app quản — UI dùng để biết hiện nút nào. */
export interface LdDbStatusDto {
  /** Đã cài runtime MariaDB? */
  installed: boolean
  /** Service đang chạy? */
  running: boolean
  /** Chấp nhận kết nối bằng credential ta đang giữ? */
  ready: boolean
  port: number | null
  host: string
  /** Lý do chưa dùng được, đã sẵn sàng hiện cho user. */
  error?: string
}

/** wp-config.php của site đang trỏ vào DB nào — để UI cảnh báo khi lệch với DB đã cấp. */
export interface LdWpConfigDto {
  /** Site có file wp-config.php không (site không phải WordPress thì không). */
  exists: boolean
  path?: string
  dbName?: string
  dbUser?: string
  dbHost?: string
  /** Giá trị trong file khớp với DB app đã cấp cho site? false ⇒ hiện nút "Cắm vào wp-config". */
  matches?: boolean
  /** Số bảng trong DB app đã cấp — 0 nghĩa là DB rỗng, cần nhập dump. */
  tables?: number
  error?: string
}

/** Thông tin kết nối DB của 1 site — đủ để dán vào Navicat/wp-config.php. */
export interface LdDbCredsDto {
  ok: boolean
  dbName?: string
  dbUser?: string
  dbPass?: string
  host?: string
  port?: number
  error?: string
}

export type LdLogSourceDto = 'nginx-access' | 'nginx-error' | 'php-error' | 'wp-debug'

export interface LdLogTailDto {
  ok: boolean
  text: string
  error?: string
}

/** cwd + env để mở terminal tại thư mục site với php/wp/mysql sẵn trong PATH. */
export interface LdShellEnvDto {
  ok: boolean
  cwd: string
  env: Record<string, string>
  title: string
  error?: string
}

export interface LdResultDto {
  ok: boolean
  error?: string
}

// ── HostMap: domain → IP chỉ định, không sửa file hosts, không cần admin ─────────────────

/** 1 server đích trong cụm (vd 5 con load balance). */
export interface HostMapTargetDto {
  id: string
  label: string
  ip: string
  /** Ghi chú ngắn của user (vd "LB chính", "đang bảo trì"). */
  note?: string
}

/** Kết quả thử kết nối TCP tới một server đích, ở cổng của URL sẽ mở. */
export interface HostMapProbeDto {
  targetId: string
  port: number
  ok: boolean
  /** Thời gian bắt tay TCP (ms) khi ok. */
  ms?: number
  /** Khi không ok: hết giờ chờ / bị từ chối / lỗi khác. */
  error?: 'timeout' | 'refused' | 'unreachable'
}

export interface HostMapGroupDto {
  id: string
  name: string
  /** Domain hoặc pattern `*.example.net`. */
  patterns: string[]
  targets: HostMapTargetDto[]
  /** Server đang chọn (null = chưa chọn ⇒ chưa mở được). */
  activeTargetId: string | null
  /** URL mở khi bấm Mở; null ⇒ suy ra `https://<domain đầu tiên>/`. */
  url: string | null
  /** Browser ưu tiên cho group này (id từ `HostMapStateDto.browsers`); null ⇒ lấy cái đầu. */
  browserId: string | null
}

/** Input lưu group — `id` trống = tạo mới. */
export interface HostMapGroupInput {
  id?: string
  name: string
  patterns: string[]
  targets: HostMapTargetDto[]
  activeTargetId: string | null
  url: string | null
  browserId: string | null
}

export interface HostMapBrowserDto {
  id: string
  name: string
  exe: string
}

/** Một font user tự thêm từ file. `dataUrl` để renderer đăng ký bằng `FontFace`. */
export interface CustomFontDto {
  id: string
  /** Tên họ font dùng trong CSS `font-family` — đọc từ file, user sửa được. */
  family: string
  /** Tên file trong `userData/fonts` (do main tự sinh, không phải tên user đặt). */
  fileName: string
  sizeBytes: number
  dataUrl: string
}

export interface FontListDto {
  /** Tên họ font đọc được từ thư mục font của hệ điều hành, đã sắp xếp + loại trùng. */
  system: string[]
  custom: CustomFontDto[]
  /** true = quét không ra font nào → UI phải chỉ user dùng ô nhập tay thay vì im lặng. */
  scanFailed: boolean
}

export type FontAddResultDto =
  | { ok: true; font: CustomFontDto }
  | { ok: false; reason: 'full' | 'tooLarge' | 'notFont' | 'io' }

export interface HostMapStateDto {
  groups: HostMapGroupDto[]
  /** Browser Chromium tìm thấy trên máy. Rỗng ⇒ UI phải nói rõ vì sao không mở được. */
  browsers: HostMapBrowserDto[]
  /** Tổng dung lượng profile browser app đã sinh (byte) — để user biết khi nào nên dọn. */
  profilesBytes: number
}

export interface HostMapOpenDto {
  ok: boolean
  /** Số cửa sổ đã mở (openAll). */
  opened?: number
  error?: string
}

export interface HostMapCurlDto {
  ok: boolean
  command?: string
  error?: string
}

/**
 * Kết quả một lần user tự bấm "Kiểm tra cập nhật".
 *
 * Vì sao phải có kiểu riêng thay vì `Promise<void>`: khi KHÔNG có bản mới, electron-updater
 * không bắn sự kiện nào cả — bấm nút xong màn hình đứng im, không phân biệt được "đã mới nhất"
 * với "hỏng không ai báo". Mỗi nhánh ở đây phải nói được thành một câu cho user đọc.
 */
export type UpdateCheckResultDto =
  /** Đang chạy `pnpm dev`: electron-updater không có metadata để hỏi — nói thẳng, đừng báo lỗi. */
  | { status: 'dev' }
  | { status: 'available'; version: string }
  | { status: 'latest'; version: string }
  /**
   * `code: 'assetsPending'` — release mới nhất vừa được tạo nhưng chưa có file update
   * (`latest*.yml` trả 404): tag vừa push, CI còn đang build/tải asset lên. Không phải hỏng,
   * chỉ cần thử lại sau vài phút — renderer dịch thành câu nói đúng điều đó thay vì dump lỗi thô.
   */
  | { status: 'error'; message: string; code?: 'assetsPending' }

/** Ngôn ngữ giao diện — main chỉ cần nó cho menu khay hệ thống (renderer giữ từ điển đầy đủ). */
export type UiLanguage = 'vi' | 'en' | 'ja'

/**
 * F53 — tuỳ chọn khay hệ thống, renderer gửi sang main lúc khởi động và mỗi khi đổi.
 * Main không đọc localStorage của renderer được nên phải nhận qua IPC.
 */
/** Trạng thái "khởi động cùng hệ thống" đọc từ hệ điều hành. */
export interface LoginItemDto {
  /** false = không đặt được ở bản này: chạy từ dev (`dev`) hoặc hệ điều hành không hỗ trợ (`platform`). */
  supported: boolean
  reason?: 'dev' | 'platform'
  openAtLogin: boolean
}

export interface TrayPrefsDto {
  /** Bấm ✕ cửa sổ chính = ẩn vào khay (tunnel/monitoring/watcher vẫn chạy); false = thoát như cũ. */
  closeToTray: boolean
  language: UiLanguage
  /**
   * Tunnel user đã ghim ⭐ (localStorage `infra.tunnelFavorites` ở renderer). Menu khay chỉ
   * liệt kê những cái này ở mức đầu; rỗng = chưa ghim gì, khay tự hiện tunnel đang chạy.
   */
  pinnedTunnelIds: string[]
  /** Theme đang dùng — popup "app vẫn đang chạy" (cửa sổ riêng của main) tô theo nó. */
  theme?: 'dark' | 'light' | 'neon'
}

export interface InfraApi {
  vault: {
    status(): Promise<VaultStatus>
    setup(masterPassword: string, remember: boolean): Promise<VaultStatus>
    unlock(masterPassword: string, remember: boolean): Promise<VaultStatus>
    lock(): Promise<VaultStatus>
    /** Sự kiện vault bị khoá từ main (auto-lock). Trả về hàm unsubscribe. */
    onLocked(cb: () => void): () => void
  }
  app: {
    /** F53 — báo main tuỳ chọn khay hệ thống (đóng-về-khay, ngôn ngữ menu khay). */
    setTrayPrefs(prefs: TrayPrefsDto): void
    /** Trạng thái "khởi động cùng hệ thống" hiện tại (hệ điều hành là nguồn sự thật). */
    getLoginItem(): Promise<LoginItemDto>
    /** Bật/tắt rồi trả về trạng thái ĐỌC LẠI từ hệ điều hành — có thể khác giá trị vừa đặt. */
    setLoginItem(on: boolean): Promise<LoginItemDto>
    /** User bấm "Vault đang khoá — bấm để mở khoá" trên menu khay. Trả về hàm unsubscribe. */
    onUnlockRequested(cb: () => void): () => void
    /**
     * User bấm "Dùng theme mặc định" trên menu khay: lối thoát mà CSS của theme plugin không che
     * được. Renderer bỏ theme plugin. Trả về hàm unsubscribe.
     */
    onThemeResetRequested(cb: () => void): () => void
    /**
     * User bấm ⭐ một tunnel trên menu khay: renderer đổi ghim của tunnel đó (danh sách ghim nằm ở
     * localStorage của renderer). Trả về hàm unsubscribe.
     */
    onTrayPinToggle(cb: (ruleId: string) => void): () => void
    /**
     * User vừa bấm Ctrl+R / F5. Phím đã bị chặn ở main; renderer hỏi lại rồi quyết định.
     *
     * Nạp lại đóng sạch mọi tab terminal đang mở — mất phiên SSH và lệnh đang chạy dở, không
     * hoàn tác được.
     */
    onReloadRequested(cb: () => void): () => void
    /** User đã đồng ý nạp lại. */
    confirmReload(): void
    /**
     * Báo main con trỏ có đang ở trong terminal không.
     *
     * Để Ctrl+R trong terminal đi thẳng xuống shell (`reverse-i-search`) thay vì bị hỏi nạp lại.
     */
    setTerminalFocus(focused: boolean): void
  }
  /** Trung tâm thông báo + đánh dấu sự kiện — mọi hệ theo dõi trong main ghi vào cùng một kho. */
  events: {
    list(query?: AppEventQuery): Promise<AppEventDto[]>
    unread(): Promise<number>
    ack(id: number): Promise<void>
    ackAll(): Promise<void>
    remove(id: number): Promise<void>
    addMarker(input: MarkerInput): Promise<AppEventDto | null>
    /** F25 — mẫu báo động khớp output terminal → ghi một `alert` nguồn `terminal`. */
    addTrigger(input: TriggerEventInput): Promise<AppEventDto | null>
    /** Marker (toàn fleet + của host) và alert/recover của host trong khoảng — để vẽ lên biểu đồ. */
    timeline(hostId: string | null, fromTs: number, toTs: number): Promise<AppEventDto[]>
    /** Sự kiện mới vừa được ghi (từ bất kỳ nguồn nào). */
    onNew(cb: (event: AppEventDto) => void): () => void
    /** Sau ack/xoá — payload là số chưa đọc hiện tại. */
    onChanged(cb: (unread: number) => void): () => void
  }
  /** Theo dõi URL — chạy ở main mọi lúc (không cần vault mở). */
  httpChecks: {
    list(): Promise<HttpCheckDto[]>
    save(input: HttpCheckInput): Promise<HttpCheckDto>
    remove(id: string): Promise<void>
    /** Đo ngay một check (không đợi chu kỳ). */
    runNow(id: string): Promise<HttpCheckResultDto | null>
    /** Kết quả của một check từ mốc `sinceTs`, cũ → mới. */
    results(id: string, sinceTs: number): Promise<HttpCheckResultDto[]>
    summaries(): Promise<HttpCheckSummaryDto[]>
    /** Tổng hợp mọi check từ mốc `sinceTs` (ô số + phần trăm trên danh sách). */
    range(sinceTs: number): Promise<HttpCheckRangeDto[]>
    /** Chi tiết một check từ mốc `sinceTs`, chia `buckets` ô cho biểu đồ. */
    detail(id: string, sinceTs: number, buckets: number): Promise<HttpCheckDetailDto | null>
    onResult(cb: (result: HttpCheckResultDto) => void): () => void
    onSummary(cb: (summary: HttpCheckSummaryDto) => void): () => void
  }
  /** Kiểm kê fleet — facts mỗi host thu qua SSH (kênh exec riêng, xuyên login-script). */
  inventory: {
    /** Bản thu gần nhất của mọi host còn trong kho (kèm bản trước để so). */
    list(): Promise<InventoryRowDto[]>
    /** Thu facts các host (song song có giới hạn); tiến độ qua onProgress. */
    collect(hostIds: string[]): Promise<InventoryCollectResultDto[]>
    /** Xuất bảng gần nhất ra CSV (hộp thoại lưu file). */
    exportCsv(): Promise<{ ok: boolean; path?: string; message: string }>
    remove(hostId: string): Promise<void>
    onProgress(cb: (p: InventoryProgressDto) => void): () => void
  }
  /** F38 — Kiểm an ninh nhanh: quét N host, kết quả giữ trong phiên (không lưu đĩa). */
  security: {
    /** `scanId` do nơi gọi đặt, dùng để dừng bằng `cancel`. Bị dừng thì trả NGAY kết quả các máy đã xong. */
    scan(hostIds: string[], scanId?: string): Promise<SecurityScanDto[]>
    /** Dừng lượt quét: máy chưa bắt đầu thì bỏ, máy đang chạy dở bị bỏ kết quả. */
    cancel(scanId: string): Promise<void>
    onProgress(cb: (p: SecurityProgressDto) => void): () => void
  }
  /** F40 — Lịch chạy tự động. Lịch đọc được khi vault khoá; lúc CHẠY thì cần vault mở. */
  jobs: {
    list(): Promise<{ jobs: import('./jobs').ScheduledJobDto[]; latest: Record<string, import('./jobs').JobRunDto> }>
    save(input: import('./jobs').ScheduledJobInput): Promise<import('./jobs').ScheduledJobDto>
    remove(id: string): Promise<void>
    /** Chạy ngay một việc, không đợi lịch. */
    runNow(id: string): Promise<import('./jobs').JobRunDto | null>
    runs(id: string): Promise<import('./jobs').JobRunDto[]>
    onRunEvent(cb: (e: JobRunEventDto) => void): () => void
  }
  /**
   * F28/F29 — Cặp thư mục local ↔ remote: so lệch theo mtime/size và tự đẩy khi file local đổi.
   * Danh sách cặp lưu ngoài vault (chỉ là đường dẫn, không bí mật) nên đọc được lúc vault khoá;
   * quét và đẩy thì cần vault mở vì phải nối SSH.
   */
  folderSync: {
    list(): Promise<import('./folderSync').FolderPairDto[]>
    save(input: import('./folderSync').FolderPairInput): Promise<import('./folderSync').FolderPairDto>
    remove(id: string): Promise<void>
    /** Hộp thoại chọn thư mục local; null nếu user huỷ. */
    pickLocal(): Promise<string | null>
    scan(pairId: string): Promise<import('./folderSync').FolderScanDto>
    /** Đẩy các file local mới hơn / chỉ có ở local. Trả số file đã đẩy. */
    push(pairId: string, paths?: string[]): Promise<{ pushed: number; failed: number; message: string }>
    watch(pairId: string, on: boolean): Promise<boolean>
    onEvent(cb: (e: import('./folderSync').FolderSyncEventDto) => void): () => void
  }
  /**
   * F24 — lịch sử LỆNH theo host (ô tìm Ctrl+Shift+R). Nội dung lệnh mã hoá bằng DEK trong vault
   * nên mọi đường ở đây cần vault MỞ; `add` khi vault khoá thì trả `false` và im lặng bỏ lượt
   * chứ không throw (lệnh vẫn chạy bình thường trong phiên đã mở — không phá việc chính).
   *
   * KHÔNG đi qua sync: `export`/`import` file JSON là đường duy nhất mang sang máy khác.
   */
  commandHistory: {
    /** Trả `false` nếu vault đang khoá hoặc ghi lỗi — nơi gọi không cần xử lý gì thêm. */
    add(input: {
      hostId: string | null
      hostLabel: string
      command: string
      exitCode: number | null
      durationMs: number
      startedAt: number
      /** Lệnh đã bị che một phần → không chạy lại nguyên văn được. */
      redacted?: boolean
    }): Promise<boolean>
    /** `hostId` bỏ trống / null = mọi host. Vault khoá → mảng rỗng. */
    list(options?: { hostId?: string | null; limit?: number }): Promise<
      import('./commandHistory').CommandHistoryEntry[]
    >
    remove(id: string): Promise<void>
    /** Xoá sạch; `hostId` để xoá của đúng một máy. Trả số dòng đã xoá. */
    clear(hostId?: string | null): Promise<number>
    /** Hộp thoại lưu file JSON (chữ THƯỜNG, không mã hoá); trả đường dẫn, null nếu huỷ. */
    export(hostId?: string | null): Promise<string | null>
    import(): Promise<{ added: number; message?: string }>
  }
  /** Sổ tay vận hành — phần RIÊNG của user (sổ tay có sẵn nằm trong renderer, không cần IPC). Cần vault mở. */
  runbooks: {
    listCustom(): Promise<import('./runbooks').Runbook[]>
    saveCustom(runbook: import('./runbooks').Runbook): Promise<import('./runbooks').Runbook[]>
    deleteCustom(id: string): Promise<import('./runbooks').Runbook[]>
  }
  data: {
    listShells(): Promise<ShellProfile[]>
    listGroups(): Promise<GroupDto[]>
    saveGroup(group: GroupInput): Promise<GroupDto>
    deleteGroup(id: string): Promise<void>
    listHosts(): Promise<HostDto[]>
    saveHost(input: HostInput): Promise<HostDto>
    /** Thử kết nối bằng thông tin đang gõ trong form; không lưu gì, không chạy lệnh nào trên server. */
    testHost(input: HostInput): Promise<HostTestResult>
    /** Thêm / bỏ nhãn cho nhiều host một lần; không đụng tới trường nào khác của host. */
    tagHosts(input: { hostIds: string[]; add: string[]; remove: string[] }): Promise<HostTagChangeResult>
    deleteHost(id: string): Promise<void>
    listKeys(): Promise<SshKeyDto[]>
    /** `algorithm` mặc định ed25519; 'rsa' = RSA 4096 cho server cũ. */
    generateKey(label: string, algorithm?: import('./sshKeyInfo').SshKeyAlgorithm): Promise<SshKeyDto>
    /** Đổi tên hiển thị của key (không đụng private key, không đổi ghi chú trong public key). */
    renameKey(id: string, label: string): Promise<SshKeyDto>
    importKey(input: KeyImportInput): Promise<SshKeyDto>
    deleteKey(id: string): Promise<void>
    listHistory(limit?: number): Promise<HistoryEntry[]>
    listSnippets(): Promise<SnippetDto[]>
    saveSnippet(input: SnippetInput): Promise<SnippetDto>
    deleteSnippet(id: string): Promise<void>
    /** Hộp lưu file rồi ghi mọi snippet ra JSON (chữ thường, không mã hoá). */
    exportSnippets(): Promise<SnippetFileResult>
    /** Hộp mở file, thêm các snippet chưa có (trùng cả tên lẫn lệnh thì bỏ). */
    importSnippets(): Promise<SnippetFileResult>
  }
  tunnels: {
    list(): Promise<TunnelRuleDto[]>
    save(input: TunnelRuleInput): Promise<TunnelRuleDto>
    delete(id: string): Promise<void>
    start(id: string): Promise<void>
    stop(id: string): Promise<void>
    states(): Promise<TunnelStateDto[]>
    onState(cb: (e: TunnelStateDto) => void): () => void
    /** Tách bảng tunnel ra cửa sổ riêng always-on-top (theo dõi khi app chính bị che). */
    openDetached(): Promise<void>
    closeDetached(): void
    /** Cửa sổ tách rời đang mở? (để cửa sổ chính đổi nhãn nút) */
    onDetachedState(cb: (open: boolean) => void): () => void
    /**
     * F15 — bật mọi rule có `autoStart`. Gọi MỘT lần sau khi vault mở; main tự chặn lần gọi
     * thứ hai trong cùng tiến trình. Trả về số rule đã được yêu cầu bật (kết quả thật đến qua
     * `onState`, vì `TunnelService.start` nuốt lỗi vào state).
     */
    autoStart(): Promise<number>
  }
  terminal: {
    create(req: TerminalCreateRequest): Promise<TerminalCreateResponse>
    write(sessionId: string, data: string): void
    resize(sessionId: string, cols: number, rows: number): void
    kill(sessionId: string): void
    onData(cb: (e: TerminalDataEvent) => void): () => void
    onExit(cb: (e: TerminalExitEvent) => void): () => void
    onStatus(cb: (e: TerminalStatusEvent) => void): () => void
    /** Bật/tắt ghi log phiên ra file. Trả về trạng thái + đường dẫn file. */
    toggleLog(sessionId: string, title: string): Promise<SessionLogState>
    /** Mở thư mục chứa log bằng file explorer. */
    openLogFolder(): void
    /** Bật/tắt ghi hình phiên (asciicast v2 — replay được). */
    toggleRecord(sessionId: string, title: string): Promise<SessionRecordState>
    /** Báo main phiên terminal đang active (cho plugin api.terminal.getActiveSessionId). */
    setActive(sessionId: string | null): void
  }
  recordings: {
    list(): Promise<RecordingInfoDto[]>
    /** Đọc nội dung file .cast để replay. */
    read(name: string): Promise<string>
    openFolder(): void
    delete(name: string): Promise<void>
  }
  serial: {
    listPorts(): Promise<SerialPortInfo[]>
  }
  sftp: {
    open(hostId: string): Promise<SftpOpenResponse>
    close(sessionId: string): void
    list(sessionId: string, path: string): Promise<FileEntryDto[]>
    mkdir(sessionId: string, path: string): Promise<void>
    rename(sessionId: string, from: string, to: string): Promise<void>
    delete(sessionId: string, path: string, isDir: boolean): Promise<void>
    chmod(sessionId: string, path: string, mode: string): Promise<void>
    /** Tải file/thư mục remote về thư mục local. */
    /**
     * Xếp file/thư mục remote vào hàng đợi tải về thư mục local. Trả về khi đã quét xong cây
     * thư mục (các file bắt đầu truyền ngay trong lúc quét), KHÔNG đợi truyền xong.
     */
    download(sessionId: string, remotePath: string, localDir: string): Promise<TransferEnqueueResult>
    /** Xếp file/thư mục local vào hàng đợi đẩy lên thư mục remote. */
    upload(sessionId: string, localPath: string, remoteDir: string): Promise<TransferEnqueueResult>
    /** Mở file remote bằng editor local; tự upload lại khi file thay đổi. */
    edit(sessionId: string, remotePath: string): Promise<void>
    /**
     * Nén một file/thư mục trong `dir` thành `<tên>.tar.gz` ngay trên server. Trả về tên file
     * vừa tạo (tự thêm `-2`, `-3`… nếu trùng — không bao giờ ghi đè).
     */
    compress(sessionId: string, dir: string, name: string): Promise<string>
    /** Giải một file nén trong `dir` vào thư mục MỚI cạnh nó. Trả về tên thư mục vừa tạo. */
    extract(sessionId: string, dir: string, name: string): Promise<string>
    /** Ảnh chụp hàng đợi hiện tại (dùng lúc màn hình vừa mở). */
    queueGet(): Promise<TransferQueueSnapshotDto>
    /** Thử lại một mục đã lỗi. */
    queueRetry(jobId: string): Promise<void>
    /** Thử lại mọi mục đã lỗi của một phiên. */
    queueRetryFailed(sessionId: string): Promise<void>
    /** Bỏ một mục khỏi hàng đợi — mục đang truyền thì không bỏ được (ssh2 không huỷ giữa chừng). */
    queueRemove(jobId: string): Promise<void>
    /** Dọn các mục đã kết thúc (xong + lỗi) của một phiên. */
    queueClearFinished(sessionId: string): Promise<void>
    onQueue(cb: (snapshot: TransferQueueSnapshotDto) => void): () => void
  }
  vnc: {
    /** Mở phiên VNC: main dựng cầu ws↔tcp (qua jump host), trả wsPort+token cho noVNC. */
    open(hostId: string): Promise<VncOpenResultDto>
    close(sessionId: string): void
  }
  rdp: {
    /** Mở RDP qua tunnel: forward cổng 3389 rồi mở client RDP hệ điều hành. */
    open(hostId: string): Promise<RdpOpenResultDto>
    close(sessionId: string): void
    list(): Promise<RdpSessionDto[]>
    onChange(cb: () => void): () => void
  }
  fs: {
    roots(): Promise<string[]>
    home(): Promise<string>
    list(path: string): Promise<FileEntryDto[]>
    mkdir(path: string): Promise<void>
    rename(from: string, to: string): Promise<void>
    delete(path: string): Promise<void>
  }
  importer: {
    /** Mở dialog chọn file ssh_config rồi import. null = user huỷ. */
    sshConfig(): Promise<SshConfigImportResult | null>
    /** Chọn file của client khác (.reg PuTTY, .mxtsessions, WinSCP.ini, .csv Termius) → xem trước. null = huỷ/không nhận ra. */
    clientPick(): Promise<ClientImportPreviewDto | null>
    /** Windows: đọc thẳng PuTTY từ Registry (HKCU\Software\SimonTatham\PuTTY\Sessions). null ở hệ khác hoặc không có session. */
    clientPuttyRegistry(): Promise<ClientImportPreviewDto | null>
    /** Ghi các draft đã tick vào vault. */
    clientCommit(drafts: ClientImportDraftDto[], source: string): Promise<ClientImportResultDto>
    /** F05 — các tài khoản DigitalOcean đã lưu (chỉ nhãn; token thật không bao giờ qua IPC). */
    doConfig(): Promise<DoConfigDto>
    /** Thêm/đổi tên tài khoản DigitalOcean; token mã hoá DEK trong vault. */
    doSaveAccount(input: DoAccountInput): Promise<DoAccountDto>
    /** Xoá tài khoản kèm token của nó. */
    doDeleteAccount(id: string): Promise<void>
    /** Liệt kê droplet qua API — theo tài khoản đã lưu hoặc token vừa nhập. */
    doListDroplets(request: DoListRequest): Promise<DoListResult>
    /** Tạo host từ các máy đã chọn (mọi provider dùng chung) — dedupe theo địa chỉ. */
    doImport(droplets: DoDropletDto[], options: DoImportOptions): Promise<DoImportResult>
    /** F05 AWS/GCP/Azure — danh bạ tài khoản (credentials không bao giờ qua IPC). */
    cloudAccounts(): Promise<CloudAccountDto[]>
    cloudSaveAccount(input: CloudAccountInput): Promise<CloudAccountDto>
    cloudDeleteAccount(id: string): Promise<void>
    /** Liệt kê máy ảo của một tài khoản đã lưu — chỉ gọi API đọc. */
    cloudListInstances(accountId: string): Promise<CloudListResult>
  }
  exporter: {
    /**
     * Xuất hosts ra file do user chọn. Bản xuất chỉ có thông tin kết nối —
     * không mật khẩu, không key, không ghi chú, không biến môi trường.
     */
    hosts(format: HostExportFormat): Promise<HostExportResult>
  }
  keys: {
    /** Đẩy public key lên `~/.ssh/authorized_keys` của host rồi đăng nhập thử bằng key đó. */
    copyId(request: CopyIdRequest): Promise<CopyIdResult>
    /** Xoay vòng key trên một host. KHÔNG BAO GIỜ gỡ key cũ khi key mới chưa đăng nhập được. */
    rotate(request: RotateRequest): Promise<RotateResult>
    /** Bước đang chạy của lượt `rotate` hiện tại — để màn xoay key hiện đúng máy đang ở đâu. */
    onRotateProgress(cb: (progress: RotateProgress) => void): () => void
  }
  /**
   * Phiên lệnh chạy dài đẩy dòng về (mở bằng `docker.follow`). Nơi mở PHẢI `stop` khi đóng khung
   * xem, đổi host hoặc gỡ component.
   */
  logTail: {
    stop(id: string): Promise<void>
    onEvent(cb: (event: LogTailEvent) => void): () => void
  }
  diag: {
    /** Liệt kê MỘT cấp dưới `path` (drill-down từng bước) + dung lượng còn trống các phân vùng. */
    /** `budgetSec`: thời gian đo tối đa phía server (90/300/900), quá thì trả phần đã đo. */
    disk(hostId: string, path: string, budgetSec?: number): Promise<DiskUsageResultDto>
    /** Các file lớn nhất dưới `path` (cả cây, `-xdev`). Chỉ chạy khi user bấm — có thể chậm. */
    diskFiles(hostId: string, path: string, budgetSec?: number): Promise<DiskFilesResultDto>
    /** Liệt kê bản cập nhật đang chờ. CHỈ ĐỌC — không chạy `apt update`, không cài gì. */
    updates(hostId: string): Promise<HostUpdatesDto>
    /** Mô tả CVE (đọc cache `updateinfo info`, chỉ đọc) — output dài nên tách khỏi lần quét. */
    cveInfo(hostId: string, manager: PackageManagerDto): Promise<CveInfoDto>
    /** Lưu một lần quét vào lịch sử (main tự đếm số liệu tóm tắt). Trả id, hoặc null nếu không lưu được (vault khoá…). */
    patchScanSave(results: HostUpdatesDto[], labelOf: Record<string, string>): Promise<string | null>
    patchScanList(): Promise<PatchScanDto[]>
    patchScanGet(id: string): Promise<PatchScanDetailDto | null>
    patchScanDelete(id: string): Promise<void>
    /** Xoá sạch lịch sử quét. Trả số bản ghi đã xoá. */
    patchScanClear(): Promise<number>
    /**
     * Đọc crontab theo phạm vi: `user` (đang đăng nhập) · `root` (qua `sudo -n`) ·
     * `system` (`/etc/crontab` + `/etc/cron.d/*`, định dạng 6 trường có cột user).
     * Rỗng = phạm vi đó chưa có crontab, không phải lỗi.
     */
    cronRead(hostId: string, scope: CronScopeDto): Promise<CronReadResult>
    /** ⚠️ GHI ĐÈ crontab. Nơi gọi phải xác nhận trước — đây là thay đổi trên production. */
    cronWrite(hostId: string, content: string, scope: CronScopeDto): Promise<CronWriteResult>
  }
  knownHosts: {
    list(): Promise<KnownHostDto[]>
    /** Quên một fingerprint — lần nối sau host đó hỏi lại như máy lạ. Trả danh sách còn lại. */
    forget(id: string): Promise<KnownHostDto[]>
    /** Quên nhiều mục một lượt (một transaction). Trả danh sách còn lại. */
    forgetMany(ids: string[]): Promise<KnownHostDto[]>
    /** Thêm tay (main kiểm lại bằng `validateKnownHostInput`). Đè lên mục cùng host + loại key = tính là ĐỔI key. */
    add(input: KnownHostAddInput): Promise<KnownHostDto[]>
  }
  secrets: {
    /** Hiện bí mật đã lưu lên màn hình. Giá trị VÀO renderer — nơi gọi phải che + tự ẩn. */
    reveal(request: RevealRequest): Promise<RevealResult>
    /**
     * Chép vào clipboard mà KHÔNG đưa giá trị qua renderer (main tự giải mã rồi ghi).
     * Clipboard tự xoá sau ~30s nếu nội dung chưa bị thay.
     */
    copy(request: RevealRequest): Promise<RevealResult>
  }
  bulk: {
    /**
     * Chạy lệnh trên nhiều host song song. Kết quả stream qua onEvent.
     * runId do renderer sinh (event lỗi prepare có thể về TRƯỚC khi invoke resolve).
     */
    run(runId: string, hostIds: string[], command: string): Promise<string>
    /** Hủy run đang chạy: dừng host xếp hàng + đóng kết nối đang chạy. */
    cancel(runId: string): Promise<void>
    onEvent(cb: (e: BulkRunEvent) => void): () => void
  }
  net: {
    ping(host: string): Promise<PingResultDto>
    dns(host: string): Promise<DnsResultDto>
    portCheck(host: string, port: number): Promise<{ open: boolean; ms: number }>
    scan(host: string): Promise<PortScanEntryDto[]>
    traceroute(host: string): Promise<TracerouteResultDto>
    http(input: string): Promise<HttpQuickResultDto>
    /** Tải ảnh từ URL ở main process (tránh CORS) → trả về data URL gốc để renderer nén/lưu. */
    fetchImage(url: string): Promise<string>
  }
  monitor: {
    /** Bắt đầu theo dõi các host (mở kết nối + poll). Kèm label để main dựng thông báo/webhook kể cả khi vault khoá. */
    start(hosts: { id: string; label: string }[]): Promise<void>
    stop(hostId: string): void
    stopAll(): void
    /** Tham gia nhận sample mà KHÔNG khởi động lại SSH (cửa sổ tách rời) — main replay sample gần nhất. */
    subscribe(): void
    /** Monitoring bị dừng (từ bất kỳ cửa sổ nào) → mọi cửa sổ reset store. */
    onStopped(cb: () => void): () => void
    /** Mở cửa sổ monitor tách rời (always-on-top, sống cả khi thu nhỏ app chính). */
    openDetached(hosts: { id: string; label: string }[]): Promise<void>
    /** Đóng cửa sổ monitor tách rời (gộp lại về dock). */
    closeDetached(): void
    /** Cửa sổ tách rời gọi lúc khởi tạo để lấy danh sách host đang theo dõi. */
    detachedInit(): Promise<{ hosts: { id: string; label: string }[] }>
    /** App chính lắng nghe: true = đang có cửa sổ tách rời, false = đã đóng. */
    onDetachedState(cb: (open: boolean) => void): () => void
    onSample(cb: (s: MetricSampleDto) => void): () => void
    /** Cảnh báo ngưỡng breach/recover (F04). */
    onAlert(cb: (a: MonitorAlertDto) => void): () => void
    getSettings(): Promise<MonitorSettingsDto>
    setSettings(s: MonitorSettingsDto): Promise<void>
    /** Gửi alert giả qua webhook để kiểm tra URL. */
    testWebhook(url: string): Promise<{ ok: boolean; message: string }>
    /** Lịch sử metrics đã downsample (res 1 = bucket phút, 10 = bucket 10 phút). */
    queryHistory(hostId: string, fromTs: number, toTs: number, res: 1 | 10): Promise<MetricHistoryPointDto[]>
    /** Các host từng được monitor (còn dữ liệu lịch sử), mới nhất trước — cho mục Dashboard. */
    historyHosts(): Promise<MetricHistoryHostDto[]>
    /** Xuất lịch sử một host ra CSV — main tự truy vấn rồi hỏi chỗ lưu (hộp Lưu của hệ điều hành). */
    exportHistoryCsv(hostId: string, label: string, fromTs: number, toTs: number, res: 1 | 10): Promise<MetricHistoryExportResult>
  }
  /** F39 — watcher nền: check TCP host:port định kỳ, chấm xanh/đỏ ở sidebar. */
  watcher: {
    /** Đặt danh sách host cần watch (thay tập cũ) + chạy sweep ngay. Gọi lại khi hosts đổi. */
    start(targets: WatcherTargetDto[]): void
    stop(): void
    /** Kết quả mỗi sweep (mảng đủ các target). */
    onStatus(cb: (statuses: WatcherStatusDto[]) => void): () => void
  }
  /** F33/F34 — công cụ host (process viewer + systemd manager) qua kênh exec riêng. */
  hostTools: {
    listProcesses(hostId: string, sortBy: 'cpu' | 'mem'): Promise<ProcListResultDto>
    /** Gửi signal cho PID (TERM trước, KILL khi cứng đầu). */
    killProcess(hostId: string, pid: number, signal: 'TERM' | 'KILL'): Promise<HostExecResultDto>
    /** Chi tiết một tiến trình: dòng lệnh đầy đủ, luồng, file đang mở, service systemd chứa nó. Chỉ đọc. */
    processDetail(hostId: string, pid: number): Promise<ProcDetailResultDto>
    listServices(hostId: string): Promise<ServiceListResultDto>
    /** systemctl start/stop/restart — có thể cần quyền root trên server. */
    serviceAction(hostId: string, unit: string, action: ServiceActionDto): Promise<HostExecResultDto>
    /** journalctl -u <unit> (120 dòng cuối). */
    serviceLogs(hostId: string, unit: string): Promise<HostExecResultDto>
    /** F49 — đọc nội dung 1 file trên host (stdout = nội dung), cắt ở ~1MB. Cho tính năng so sánh config. */
    readFile(hostId: string, path: string): Promise<HostExecResultDto>
  }
  /**
   * "DB đang kẹt ở đâu": chụp processlist + transaction + lock wait của MySQL/MariaDB trên một
   * host rồi chỉ ra ai chặn ai. Chỉ ĐỌC; lệnh KILL chỉ được gợi ý để user tự chép.
   */
  dbLocks: {
    scan(input: DbLocksScanInput): Promise<DbLockReportDto>
  }
  /** Sơ đồ hạ tầng: quét kết nối TCP (chỉ đọc) + lưu cấu hình sơ đồ. Dựng đồ thị ở renderer. */
  infraMap: {
    list(): Promise<InfraMapListDto>
    /** Quét các host (tối đa 4 cùng lúc; host đang quét dở bị bỏ qua); tiến độ qua onProgress. */
    scan(hostIds: string[]): Promise<HostScanDto[]>
    /** Dừng lượt quét bấm tay đang chạy: máy chưa tới lượt thì bỏ qua, máy đang quét dở thì thôi không chờ nữa. */
    cancelScan(): Promise<void>
    saveConfig(config: InfraMapConfigDto): Promise<InfraMapConfigDto>
    /** Tiến độ + kết quả từng host — cả lượt bấm tay lẫn quét nền (`background: true`). */
    onProgress(cb: (p: InfraMapScanProgressDto) => void): () => void
    /** Lưu ảnh SVG (renderer dựng) qua hộp chọn file. `name` = gợi ý tên file (vd tên nhóm). */
    exportSvg(svg: string, name?: string): Promise<InfraMapExportResult>
  }
  /**
   * F06 — container Docker trên một host, qua kênh exec riêng. `sudo` = chạy `sudo -n docker`
   * (không bao giờ hỏi mật khẩu). Tham số container được main kiểm lại trước khi vào lệnh shell.
   */
  docker: {
    list(hostId: string, sudo: boolean): Promise<DockerListResultDto>
    /** start/stop/restart một hoặc nhiều container (tối đa `DOCKER_BULK_MAX`) — nơi gọi phải xác nhận trước. */
    action(hostId: string, ref: string | string[], action: DockerActionDto, sudo: boolean): Promise<HostExecResultDto>
    /** `docker logs --tail <n> --timestamps` (stdout = log, đã gộp stderr). */
    logs(hostId: string, ref: string, tail: number, sudo: boolean): Promise<HostExecResultDto>
    /**
     * `docker logs -f`: mở một phiên theo dõi. Dòng về qua `logTail.onEvent` (lọc theo `id`), dừng
     * bằng `logTail.stop(id)` — nơi gọi PHẢI dừng khi đóng khung log, đổi host hoặc gỡ component.
     */
    follow(hostId: string, ref: string, tail: number, sudo: boolean): Promise<LogTailStartResult>
    /** `docker system df` + danh sách image. Chỉ chạy khi user mở phần dung lượng — có thể chậm. */
    disk(hostId: string, sudo: boolean): Promise<DockerDiskResultDto>
  }
  /**
   * F55 — theo dõi bất đồng bộ master ↔ slave (MySQL/MariaDB). Chỉ ĐỌC trạng thái và đưa ra
   * runbook; app không bao giờ tự chạy lệnh sửa.
   */
  replication: {
    listPairs(): Promise<ReplPairDto[]>
    savePair(input: ReplPairInput): Promise<ReplPairDto>
    deletePair(id: string): Promise<void>
    /** Thử kết nối 1 lần cho MỘT slave (mặc định slave đầu), cho biết đang đi đường nào. */
    testPair(id: string, replicaId?: string): Promise<ReplTestResultDto>
    /** Bắt đầu đo định kỳ. Kết nối được giữ mở nên vẫn chạy khi vault tự khoá. */
    watch(pairId: string): Promise<void>
    unwatch(pairId: string): void
    /** Đo ngay một lần, không đợi hết chu kỳ. */
    pollNow(pairId: string): Promise<void>
    /** Cửa sổ phụ chỉ nhận sample, không tự mở kết nối. */
    subscribe(): void
    onSample(cb: (s: ReplSnapshotDto) => void): () => void
    /** Cảnh báo ngưỡng breach/recover. */
    onAlert(cb: (a: ReplAlertDto) => void): () => void
    getSettings(): Promise<ReplSettingsDto>
    setSettings(s: ReplSettingsDto): Promise<void>
    /**
     * So lệch thực tế master ↔ slave: kiểm kê bảng + schema + biến cấu hình.
     * Chỉ đọc information_schema nên nhanh; số dòng là ƯỚC LƯỢNG.
     */
    compare(pairId: string, replicaId?: string): Promise<ReplCompareResultDto>
    /**
     * Đếm chính xác (COUNT(*)) và/hoặc CHECKSUM TABLE cho các bảng được chọn.
     * NẶNG — quét toàn bảng, chạy tuần tự.
     */
    checksum(
      pairId: string,
      tables: Array<{ schema: string; name: string }>,
      mode: 'count' | 'checksum',
      replicaId?: string
    ): Promise<ReplChecksumRowDto[]>
    /**
     * Lịch sử so lệch — mỗi lần quét/đếm/checksum được lưu tự động. Thiếu `pairId` = mọi cụm
     * (kể cả cụm đã bị xoá: bản ghi giữ lại nhãn tại thời điểm chạy).
     */
    historyList(pairId?: string): Promise<ReplRunDto[]>
    /** Chi tiết một bản ghi — payload chỉ được giải mã khi user thật sự mở ra xem. */
    historyGet(id: string): Promise<ReplRunDetailDto | null>
    historyDelete(id: string): Promise<void>
    /** Xoá lịch sử; thiếu `pairId` = xoá sạch. Trả về số bản ghi đã xoá. */
    historyClear(pairId?: string): Promise<number>
  }
  /**
   * Local dev stack — chạy trên MÁY LOCAL, không SSH. App tự tải runtime (PHP/MariaDB/Nginx)
   * về userData và tự supervise process. Mặc định TẮT (settings.enabled=false).
   */
  localdev: {
    /** Nhanh: tính năng có đang bật không (gate mọi entry point UI, tránh gọi cả bộ khi tắt). */
    enabled(): Promise<boolean>
    health(): Promise<LdHealthDto>
    /**
     * Mở thư mục bằng file explorer. `what='site'` cần `siteId` — main tự tra đường dẫn từ
     * store (renderer KHÔNG được truyền path tuỳ ý vào shell.openPath).
     */
    openFolder(what: 'root' | 'runtimes' | 'conf' | 'logs' | 'certs' | 'sites' | 'site', siteId?: string): void

    runtimeCatalog(): Promise<LdRuntimeDto[]>
    /** `fromFile=true`: chọn file đã tải sẵn thay vì tải qua mạng (khi AV/mạng công ty chặn). */
    runtimeInstall(id: string, fromFile?: boolean): Promise<LdResultDto>
    runtimeCancel(id: string): void
    runtimeRemove(id: string): Promise<LdResultDto>
    onRuntimeProgress(cb: (p: LdRuntimeProgressDto) => void): () => void

    services(): Promise<LdServiceDto[]>
    serviceAction(id: string, action: LdServiceActionDto): Promise<LdResultDto>
    /** Dừng MỌI service local — escape hatch khi có process kẹt (cũng có trong palette). */
    stopAll(): Promise<LdResultDto>
    onServiceEvent(cb: (s: LdServiceDto) => void): () => void

    sites(): Promise<LdSiteDto[]>
    siteSave(input: LdSiteInputDto): Promise<LdSiteDto>
    /** removeFiles=true mới xoá file trên đĩa (mặc định chỉ bỏ khỏi danh sách). */
    siteDelete(id: string, removeFiles: boolean): Promise<LdResultDto>
    siteOpen(id: string): void
    /**
     * Mở site trong browser Chromium với DNS override `MAP <domain> 127.0.0.1:<port>` — URL
     * KHÔNG có `:port` và KHÔNG cần hosts entry, dùng được cả domain custom (`.test`, `.local`).
     * Cùng cơ chế với tính năng HostMap.
     */
    siteOpenNoPort(id: string): Promise<LdResultDto>
    /** Dò lại loại site từ nội dung thư mục (kèm lý do) — cho form sửa site. */
    siteDetect(rootPath: string): Promise<LdSiteDetectDto>
    /** Hộp thoại chọn thư mục (main mở dialog) — null nếu user huỷ. */
    sitePickFolder(): Promise<string | null>
    /** cwd+env để renderer mở tab terminal tại site (renderer không tự dựng path runtime). */
    siteShellEnv(id: string): Promise<LdShellEnvDto>
    onSiteEvent(cb: (e: LdSiteEventDto) => void): () => void

    /** MariaDB do app quản: đã cài / đang chạy / nhận kết nối được chưa. */
    dbStatus(): Promise<LdDbStatusDto>
    /**
     * Cấp (hoặc lấy lại) database + user riêng cho site. Idempotent: site đã có DB thì trả
     * đúng credential cũ chứ không tạo DB mới — `wp-config.php` đang trỏ vào cái cũ.
     */
    dbProvision(siteId: string): Promise<LdDbCredsDto>
    /** Dump DB của site ra file .sql (mở hộp thoại chọn nơi lưu). */
    dbDump(siteId: string): Promise<LdResultDto>
    /**
     * Nạp 1 file .sql vào DB của site (mở hộp thoại chọn file) — đường mang dữ liệu từ
     * XAMPP/Laragon/prod sang. Dừng ở câu lỗi đầu tiên thay vì nhập nửa vời.
     */
    dbImport(siteId: string): Promise<LdResultDto>
    /** Danh sách database người dùng (bỏ schema hệ thống). */
    dbList(): Promise<string[]>
    /** Mở Adminer trong browser (công cụ DB nhẹ). `siteId` để chọn sẵn DB của site đó. */
    dbAdminer(siteId?: string): Promise<LdResultDto>
    /** Mở phpMyAdmin trong browser — cùng vai trò Adminer. `siteId` để chọn sẵn DB của site đó. */
    dbPhpMyAdmin(siteId?: string): Promise<LdResultDto>

    /** wp-config.php của site đang trỏ vào DB nào + DB app cấp có dữ liệu chưa. */
    siteWpConfigRead(siteId: string): Promise<LdWpConfigDto>
    /** Ghi credential DB của site vào wp-config.php (backup file cũ vào trash/ trước). */
    siteWpConfigWrite(siteId: string): Promise<LdResultDto>

    /** Đọc N KB CUỐI của log (khác hostTools.readFile lấy đầu file). */
    logTail(siteId: string, which: LdLogSourceDto): Promise<LdLogTailDto>
    settingsGet(): Promise<LdSettingsDto>
    settingsSet(s: Partial<LdSettingsDto>): Promise<LdSettingsDto>
  }
  /**
   * HostMap — test 1 server cụ thể trong cụm load balance mà KHÔNG sửa file hosts và KHÔNG cần
   * quyền admin: app mở browser Chromium với `--host-resolver-rules` (ghi đè DNS trong đúng
   * cửa sổ đó, certificate vẫn khớp vì hostname không đổi).
   */
  hostmap: {
    state(): Promise<HostMapStateDto>
    saveGroup(input: HostMapGroupInput): Promise<HostMapStateDto>
    deleteGroup(id: string): Promise<HostMapStateDto>
    /** Đổi server đang trỏ tới (thao tác chính, dùng nhiều nhất). */
    setActive(groupId: string, targetId: string): Promise<HostMapStateDto>
    open(groupId: string, opts?: { targetId?: string; browserId?: string }): Promise<HostMapOpenDto>
    /** Mỗi target 1 cửa sổ, mở song song — so sánh cả cụm cùng lúc. */
    openAll(groupId: string, browserId?: string): Promise<HostMapOpenDto>
    curlCommand(groupId: string, targetId?: string): Promise<HostMapCurlDto>
    /** Xoá profile browser đã sinh cho group (hoặc tất cả nếu bỏ trống). */
    clearProfiles(groupId?: string): Promise<HostMapOpenDto>
    /** Thử kết nối tới mọi server đích của nhóm (chỉ server đã lưu, không nhận IP từ ngoài). */
    probe(groupId: string): Promise<HostMapProbeDto[]>
  }
  /** F57 — nguồn font cho dropdown chọn font terminal (Settings → Terminal). */
  fonts: {
    list(): Promise<FontListDto>
    /** Quét lại thư mục font của hệ điều hành — dùng sau khi user vừa cài font mới. */
    rescan(): Promise<FontListDto>
    add(name: string, bytes: Uint8Array): Promise<FontAddResultDto>
    rename(id: string, family: string): Promise<boolean>
    remove(id: string): Promise<boolean>
  }
  /**
   * F70 — nhân vật VRM (mức 1: model nằm trong máy user).
   * `read` trả bytes thô chứ không data URL: một model là 40–60 MB.
   */
  vrm: {
    list(): Promise<import('./vrm').VrmModelDto[]>
    /** Mở hộp chọn file, kiểm định dạng bằng 2 MB đầu, thêm vào danh bạ. */
    pick(): Promise<import('./vrm').VrmPickResult>
    /**
     * Thêm model từ một file user kéo-thả vào. Nhận `File` của sự kiện drop; preload tự đổi ra
     * đường dẫn (`webUtils.getPathForFile`) vì renderer không còn đọc được `File.path`.
     */
    addFromFile(file: File): Promise<import('./vrm').VrmPickResult>
    /** Bỏ khỏi danh bạ. KHÔNG xoá file gốc của user. */
    remove(id: string): Promise<boolean>
    read(id: string): Promise<import('./vrm').VrmReadResult>
    getSettings(): Promise<import('./vrm').VrmSettingsDto>
    /** Con trỏ đang ở đâu trong trang (px CSS); null = ngoài cửa sổ. Dùng khi con trỏ nằm trên iframe, nơi trang không nhận pointermove. */
    cursor(): Promise<{ x: number; y: number } | null>
    setSettings(patch: Partial<import('./vrm').VrmSettingsDto>): Promise<import('./vrm').VrmSettingsDto>
    /** Chọn file `.vrma` và trả luôn bytes — file animation nhỏ nên không cần tách 2 lượt. */
    pickAnimation(): Promise<import('./vrm').VrmAnimationPickResult>
    /** Nạp cả thư mục `.vrma` — chỉ đọc từ máy user, không tải từ đâu cả. */
    pickAnimationDir(): Promise<import('./vrm').VrmAnimationDirResult>
    /** Đọc lại thư mục đã nhớ từ phiên trước, không mở hộp thoại. */
    reloadAnimationDir(): Promise<import('./vrm').VrmAnimationDirResult>
    getFolderMotions(): Promise<import('./vrm').VrmFolderMotionsDto>
    setFolderMotions(
      patch: Partial<import('./vrm').VrmFolderMotionsDto>
    ): Promise<import('./vrm').VrmFolderMotionsDto>
    /** Model mẫu tải được (giấy phép cho phân phối lại) — app không nhúng sẵn để bản cài nhẹ. */
    listSamples(): Promise<import('./vrmSample').VrmSampleModel[]>
    /** Tải một model mẫu, kiểm sha256, thêm vào danh bạ và chọn luôn. */
    downloadSample(id: string): Promise<import('./vrmSample').VrmSampleResult>
    cancelSample(): void
    onSampleProgress(cb: (p: import('./vrmSample').VrmSampleProgress) => void): () => void
    /** Thư viện chuyển động: danh mục + clip nào đã tải về máy. */
    listMotions(): Promise<{ clips: import('./vrmMotion').VrmMotionClip[]; installed: string[] }>
    /** Tải cả bộ clip (bỏ qua clip đã có). Trả về số clip tải thành công. */
    downloadMotions(): Promise<{ ok: boolean; installed: string[]; failed: string[] }>
    /** Đọc bytes một clip đã tải — renderer không đọc đĩa được. */
    readMotion(id: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: string }>
    /** App ở khay đủ lâu → `true`: gỡ nhân vật 3D để trả GPU. Cửa sổ hiện lại → `false`: dựng lại. */
    onPark(cb: (parked: boolean) => void): () => void
    /** Cửa sổ chính được (`true`) / mất (`false`) focus của hệ điều hành — để nhân vật đứng yên khi không ai dùng app. */
    onWindowFocus(cb: (focused: boolean) => void): () => void
    /**
     * Lưu ảnh chụp nhân vật. `name` chỉ là tên GỢI Ý trong hộp Lưu; nơi lưu do user chọn. Main
     * từ chối bytes không phải PNG hoặc quá `SNAPSHOT_MAX_BYTES`.
     */
    savePng(bytes: Uint8Array, name: string): Promise<import('./vrm').VrmSavePngResult>
  }
  /**
   * Cửa sổ nhân vật NGOÀI desktop (app đang ở khay / thu nhỏ). Chỉ renderer route `#vrm-overlay`
   * dùng; main quyết định hiện/ẩn, renderer chỉ dựng model và nói.
   */
  vrmOverlay: {
    /** Model dựng xong — từ đây main mới gửi thông báo và cho cửa sổ hiện. */
    ready(): void
    /** User bấm vào nhân vật: hiện lại cửa sổ chính, ẩn overlay. */
    open(): void
    /** Chuột đang trên nhân vật → main khoan ẩn; rời ra → đếm lại. */
    hold(): void
    release(): void
    onEvent(cb: (ev: AppEventDto) => void): () => void
    /** Cửa sổ vừa ẩn / sắp hiện / sắp đóng hẳn → ngừng vẽ, vẽ tiếp, gỡ cảnh 3D. */
    onStage(cb: (cmd: import('./vrmRelease').VrmOverlayStage) => void): () => void
  }
  ai: {
    getConfig(): Promise<AiConfigDto | null>
    setConfig(input: AiConfigInput): Promise<void>
    ask(mode: AiModeDto, input: string, context?: string): Promise<AiAskResultDto>
    /** Danh sách model chat mà key đang dùng được (gọi API của nhà cung cấp). Ném lỗi kèm lý do. */
    listModels(input: AiListModelsInput): Promise<AiModelOptionDto[]>
    /**
     * Trợ lý AI: chạy MỘT lượt trả lời (model gọi công cụ trên các host trong cuộc trò chuyện).
     * Trả về lượt trả lời cuối; trong lúc chạy, `onChatEvent` nhận ảnh chụp từng bước.
     */
    chatSend(input: AiChatSendInput): Promise<AiChatAssistantMessageDto>
    /** Dừng lượt đang chạy của một cuộc trò chuyện. */
    chatCancel(chatId: string): Promise<void>
    onChatEvent(cb: (event: AiChatEventDto) => void): () => void
    /** Lịch sử cuộc trò chuyện (vault, mã hoá): lưu đè theo id. */
    chatSave(input: AiChatSaveInput): Promise<void>
    chatList(): Promise<AiChatRecordDto[]>
    chatGet(id: string): Promise<AiChatDetailDto | null>
    chatDelete(id: string): Promise<void>
    /** 🩺 Chẩn đoán cũ (trước khi gộp) — chỉ còn xem lại / xoá. Danh sách mới nhất trước. */
    listDiagnoses(limit?: number): Promise<AiDiagnoseRecordDto[]>
    /** F48 — chi tiết đầy đủ một phiên đã lưu để xem lại. */
    getDiagnosis(id: string): Promise<AiDiagnoseDetailDto | null>
    /** F48 — xoá một phiên khỏi lịch sử. */
    deleteDiagnosis(id: string): Promise<void>
  }
  /**
   * Kỹ năng AI — quy trình điều tra trợ lý học được. Skill là ghi chú, không phải quyền: lệnh trong
   * đó vẫn qua bộ lọc chỉ-đọc + hộp duyệt. Đề xuất của AI chỉ có hiệu lực khi user chấp nhận.
   */
  aiSkills: {
    list(): Promise<AgentSkillDto[]>
    get(id: string): Promise<AgentSkillDetailDto | null>
    /** Tạo / sửa tay (mỗi lần lưu là một phiên bản). Lỗi kiểm tra → ném kèm lý do. */
    save(input: AgentSkillSaveInput): Promise<AgentSkillDetailDto>
    setFlags(id: string, flags: { pinned?: boolean; locked?: boolean; status?: AgentSkillStatus }): Promise<AgentSkillDto>
    delete(id: string): Promise<void>
    versions(id: string): Promise<AgentSkillVersionDto[]>
    /** Lấy lại nội dung một phiên bản cũ — thành phiên bản MỚI (lịch sử không bị viết lại). */
    restore(id: string, version: number): Promise<AgentSkillDetailDto>
    /** Quét bản nháp (hình thức, bí mật, lệnh) để form hiện cảnh báo trước khi lưu. */
    check(draft: SkillDraft): Promise<SkillFinding[]>
    proposals(): Promise<AgentSkillProposalDto[]>
    /** Chấp nhận đề xuất; `draft` = bản user đã sửa lại trước khi chấp nhận. */
    accept(id: string, draft?: SkillDraft): Promise<AgentSkillDetailDto>
    reject(id: string): Promise<void>
    /** "Lưu thành skill": AI đọc cuộc trò chuyện và soạn đề xuất (không lưu gì cho tới khi user duyệt). */
    learn(input: AgentSkillLearnInput): Promise<AgentSkillLearnResultDto>
    onChanged(cb: () => void): () => void
  }
  /**
   * Agent Codex — nhúng `codex app-server`.
   *
   * Xác thực bằng **gói ChatGPT** của user: Codex tự đọc `~/.codex/auth.json` do họ tạo bằng
   * `codex login`. Không có API key nào đi qua đây, và app không đọc file đó.
   */
  codex: {
    /** Trạng thái CLI (miễn phí: dò binary + handshake, KHÔNG gọi model). */
    status(): Promise<import('./codex').CodexReadinessDto>
    /** Kiểm tra đầy đủ — có thể TỐN TOKEN của gói, chỉ gọi khi user chủ động bấm. */
    probe(): Promise<import('./codex').CodexReadinessDto>
    /** Chọn file `codex` tay khi nó không nằm ở chỗ nào app dò được. Trả đường dẫn đã lưu. */
    pickBinary(): Promise<string | null>
    /**
     * Tải/cập nhật Codex CLI vào thư mục app (qua npm) — máy cần có Node.js/npm.
     *
     * Cần vì `codex update` của chính CLI không dùng được với bản do Codex desktop app quản, mà
     * bản cũ thì làm mọi model lỗi. Bản app cài được ưu tiên hơn PATH khi dò.
     */
    installCli(): Promise<import('./codex').CodexInstallResultDto>
    /** Từng dòng output của npm trong lúc cài — để UI hiện tiến độ. */
    onInstallLine(cb: (line: string) => void): () => void
    pickCwd(): Promise<string | null>
    /**
     * Thư mục làm việc mặc định: thư mục vừa dùng, hoặc một thư mục code hay gặp **đã kiểm tồn
     * tại**. Trả `''` khi không tìm được gì — lúc đó để trống và để user tự chọn.
     */
    defaultCwd(): Promise<string>
    /** Model dùng được + mức suy luận. Không tốn token. Truyền sessionId để dùng lại tiến trình đang mở. */
    models(sessionId?: string): Promise<readonly import('./codex').CodexModelDto[]>
    /** Đổi model/mức suy luận cho phiên — áp từ lượt kế tiếp. */
    setModel(sessionId: string, model?: string, effort?: string): Promise<void>
    /** Phiên cũ (Codex tự lưu ở ~/.codex/sessions).  để lọc theo thư mục đang làm. */
    threads(cwd?: string): Promise<readonly import('./codex').CodexThreadSummaryDto[]>
    /** Mở lại phiên cũ và chat tiếp.  phải là cwd của chính phiên đó. */
    resume(threadId: string, cwd: string): Promise<import('./codex').CodexStartResultDto>
    getSettings(): Promise<import('./codex').CodexSettingsDto>
    setSettings(input: import('./codex').CodexSettingsDto): Promise<import('./codex').CodexSettingsDto>
    /** Mở phiên. `cwd` chốt một lần cho cả phiên — đổi thư mục = phiên mới. */
    start(cwd: string): Promise<import('./codex').CodexStartResultDto>
    stop(sessionId: string): Promise<void>
    /**
     * Lấy lại toàn bộ trạng thái sau khi renderer reload — phiên vẫn sống ở main.
     * `null` = phiên đã hết (bị dọn vì quá TTL, hoặc tiến trình đã thoát).
     */
    snapshot(sessionId: string): Promise<import('./codex').CodexSnapshotDto | null>
    /** Gửi một lượt. Fire-and-forget: kết quả về qua `onEvent`. */
    send(sessionId: string, text: string): void
    cancel(sessionId: string): void
    onEvent(cb: (e: import('./codex').CodexEventDto) => void): () => void
    /**
     * Bắt đầu đăng nhập — app-server tự mở browser (`chatgpt`) hoặc trả mã thiết bị.
     *
     * Resolve NGAY sau khi luồng khởi động, KHÔNG đợi user bấm xong trong browser (họ có thể mất
     * vài phút hoặc bỏ giữa chừng). Kết quả thật về qua `onLoginEvent`.
     */
    loginStart(kind: import('./codex').CodexLoginKindDto): Promise<import('./codex').CodexLoginStartResultDto>
    loginCancel(): Promise<void>
    /** Đăng xuất profile đang dùng — xoá credential trong CODEX_HOME của nó. */
    logout(): Promise<{ ok: boolean; error?: string }>
    onLoginEvent(cb: (e: import('./codex').CodexLoginEventDto) => void): () => void
    /** Danh sách profile. Chỉ có tên; tài khoản của profile đang dùng lấy ở `status()`. */
    profiles(): Promise<readonly import('./codex').CodexProfileDto[]>
    profileAdd(name: string): Promise<{ ok: boolean; error?: string }>
    /** Xoá profile VÀ thư mục credential của nó. Không xoá được `default`. */
    profileRemove(name: string): Promise<{ ok: boolean; error?: string }>
    profileUse(name: string): Promise<{ ok: boolean; error?: string }>
  }
  sync: {
    status(): Promise<SyncStatusDto>
    /** Mở dialog chọn thư mục đồng bộ. null = huỷ. */
    pickFolder(): Promise<string | null>
    /** Bật sync: dẫn xuất sync key từ passphrase, verify với blob hiện có, ghi nhớ key. */
    /** Bật/cấu hình lại kênh THƯ MỤC (mỗi loại backend tối đa một kênh). */
    configure(folderPath: string, passphrase: string, force?: boolean): Promise<SyncRunResult>
    /** Chạy đồng bộ: mọi kênh (mặc định) hoặc đúng một kênh. */
    now(force?: boolean, channelId?: string): Promise<SyncRunResult>
    /** Tắt một kênh (channelId) hoặc tắt hết (không truyền). */
    disable(channelId?: string): Promise<SyncStatusDto>
    /** Trạng thái kết nối Google Drive (đã đăng nhập chưa, tài khoản nào). */
    gdriveStatus(): Promise<GdriveStatusDto>
    /** Tải lại ảnh đại diện (Drive `about.get`) nếu đã cũ, rồi trả trạng thái mới. Không bao giờ ném lỗi mạng. */
    gdriveRefreshProfile(): Promise<GdriveStatusDto>
    /** Mở trình duyệt hệ thống đăng nhập Google (OAuth loopback + PKCE). */
    gdriveLogin(): Promise<GdriveLoginResult>
    /** Thu hồi token + quên tài khoản Google. */
    gdriveLogout(): Promise<GdriveStatusDto>
    /** Bật sync qua Google Drive (đã đăng nhập trước đó). Passphrase tối thiểu 12 ký tự. */
    configureGdrive(passphrase: string, force?: boolean): Promise<SyncRunResult>
    /** Bật kênh WebDAV (Nextcloud/Seafile/Nginx dav…). Passphrase tối thiểu 12 ký tự. */
    configureWebdav(input: WebdavConfigInput, force?: boolean): Promise<SyncRunResult>
    /** Bật kênh S3 (AWS/MinIO/R2/B2…). Passphrase tối thiểu 12 ký tự. */
    configureS3(input: S3ConfigInput, force?: boolean): Promise<SyncRunResult>
    /** Bật/tắt tự đồng bộ. 0 = tắt. */
    setAuto(minutes: number): Promise<SyncStatusDto>
    /** Ghi blob mã hoá ra file do user chọn (không cần đã bật sync). */
    exportFile(passphrase: string): Promise<SyncRunResult>
    /** Đọc blob từ file do user chọn rồi merge vào vault. */
    importFile(passphrase: string): Promise<SyncRunResult>
    /** Auto-sync vừa kéo về dữ liệu mới. Trả về hàm unsubscribe. */
    onPulled(cb: (pulled: number) => void): () => void
  }
  mcp: {
    get(): Promise<import('./mcp').McpStateDto>
    setEnabled(enabled: boolean): Promise<import('./mcp').McpStateDto>
    setPort(port: number): Promise<import('./mcp').McpStateDto>
    /** Đổi mức chia sẻ của một số host (hostId → mức); host không nhắc tới giữ nguyên. */
    setHostAccess(changes: Record<string, import('./mcp').McpHostAccess>): Promise<import('./mcp').McpStateDto>
    /** Cho AI ngoài đọc và đề xuất Kỹ năng AI hay không. */
    setSkills(enabled: boolean): Promise<import('./mcp').McpStateDto>
    /** Tạo token mới (token cũ hết hiệu lực ngay). Đây là lần DUY NHẤT giá trị token rời main. */
    generateToken(): Promise<{ token: string; state: import('./mcp').McpStateDto }>
    activity(): Promise<import('./mcp').McpActivityDto[]>
    clearActivity(): Promise<void>
    onState(cb: (state: import('./mcp').McpStateDto) => void): () => void
    onActivity(cb: (entry: import('./mcp').McpActivityDto) => void): () => void
  }
  /** API cho công cụ ngoài: cổng REST loopback, token theo quyền, hàng chờ đề xuất host. */
  localApi: {
    get(): Promise<import('./localApi').LocalApiStateDto>
    setEnabled(enabled: boolean): Promise<import('./localApi').LocalApiStateDto>
    setPort(port: number): Promise<import('./localApi').LocalApiStateDto>
    /** Tạo token mới. Đây là lần DUY NHẤT giá trị token rời main. */
    createToken(input: { name: string; scopes: import('./localApi').LocalApiScope[] }): Promise<{ token: string; state: import('./localApi').LocalApiStateDto }>
    setTokenScopes(id: string, scopes: import('./localApi').LocalApiScope[]): Promise<import('./localApi').LocalApiStateDto>
    revokeToken(id: string): Promise<import('./localApi').LocalApiStateDto>
    /** Mới nhất trước. */
    proposals(): Promise<import('./localApi').HostProposalRecord[]>
    /** Kèm host trùng + nhóm khớp — cần vault mở. null = không còn đề xuất này. */
    proposal(id: string): Promise<import('./localApi').HostProposalDetailDto | null>
    acceptProposal(input: import('./localApi').HostProposalAcceptInput): Promise<import('./localApi').HostProposalAcceptResult>
    rejectProposal(id: string): Promise<void>
    /** Duyệt đề xuất GỠ host của plugin: chỉ gỡ host được tick và còn đúng là do plugin đó thêm. */
    acceptRemoval(input: import('./localApi').HostRemovalAcceptInput): Promise<import('./localApi').HostRemovalAcceptResult>
    activity(): Promise<import('./localApi').LocalApiActivityDto[]>
    clearActivity(): Promise<void>
    onState(cb: (state: import('./localApi').LocalApiStateDto) => void): () => void
    onActivity(cb: (entry: import('./localApi').LocalApiActivityDto) => void): () => void
    onProposals(cb: (list: import('./localApi').HostProposalRecord[]) => void): () => void
  }
  /** Báo cáo hằng ngày: tổng hợp việc đã làm trên tool, 3–4 dòng, lưu lịch sử. */
  dailyReport: {
    state(): Promise<import('./dailyReport').DailyReportStateDto>
    setSettings(patch: Partial<import('./dailyReport').DailyReportSettings>): Promise<import('./dailyReport').DailyReportStateDto>
    /** Mới nhất trước. Cần vault mở. */
    list(): Promise<import('./dailyReport').DailyReportListItem[]>
    get(dateKey: string): Promise<import('./dailyReport').DailyReportDto | null>
    /** Tạo / làm mới báo cáo hôm nay ngay bây giờ. */
    generate(): Promise<import('./dailyReport').DailyReportDto>
    updateSummary(dateKey: string, lines: string[]): Promise<import('./dailyReport').DailyReportDto>
    delete(dateKey: string): Promise<void>
    /** Hộp lưu file .md; false = user huỷ. Markdown do renderer dựng (nhãn theo ngôn ngữ đang chọn). */
    exportMarkdown(dateKey: string, markdown: string): Promise<boolean>
    /**
     * Lệnh đọc được trên màn hình ở phiên chưa có shell integration (đã che mật khẩu) — để báo cáo
     * biết việc cụ thể. Không vào lịch sử lệnh.
     */
    recordCommand(input: { hostId: string; command: string }): Promise<void>
    /** Nhờ AI viết bản rút gọn theo mẫu văn phong trong cài đặt. Lỗi: DAILY_REPORT_AI_NOT_CONFIGURED / _AI_FAILED / _AI_EMPTY / _BUSY. */
    shorten(dateKey: string): Promise<import('./dailyReport').DailyReportDto>
    /** Lưu bản rút gọn người dùng sửa; null = xoá. */
    updateShort(dateKey: string, text: string | null): Promise<import('./dailyReport').DailyReportDto>
    /** Thêm / sửa / xoá một đầu việc của báo cáo. Lỗi: DAILY_WORK_EMPTY / DAILY_WORK_FULL / DAILY_REPORT_NOT_FOUND. */
    saveWork(dateKey: string, edit: import('./dailyWork').DailyWorkEdit): Promise<import('./dailyReport').DailyReportDto>
    onState(cb: (state: import('./dailyReport').DailyReportStateDto) => void): () => void
    /** Danh sách đổi (tạo / sửa / xoá) — kèm dateKey của báo cáo vừa đổi. */
    onChanged(cb: (dateKey: string) => void): () => void
  }
  /** MCP Installer: phiên agent cài server bằng root, người dùng duyệt + giám sát. */
  setup: {
    get(): Promise<import('./setup').SetupStateDto>
    start(input: import('./setup').SetupStartInput): Promise<import('./setup').SetupStartResult>
    decide(decision: import('./setup').SetupDecision): Promise<{ ok: true } | { ok: false; error: string }>
    decidePlan(approve: boolean): Promise<void>
    stopJob(jobId: string): Promise<void>
    pause(): Promise<void>
    resume(): Promise<void>
    extend(minutes: number): Promise<void>
    stop(): Promise<void>
    finish(): Promise<void>
    clear(): Promise<void>
    /** Đổi mã phiên: agent cũ mất quyền điều khiển, lệnh nó gửi mà chưa chạy bị rút. */
    rotateKey(): Promise<import('./setup').SetupSessionDto | null>
    /** Đặt giá trị một bí mật giữ chỗ; `value` = null thì app sinh ngẫu nhiên. Giá trị đi một chiều, không bao giờ quay lại renderer. */
    setSecret(name: string, value: string | null): Promise<import('./setup').SetupSecretResult>
    /** Main tự chép giá trị vào clipboard (giá trị không đi qua renderer), tự xoá sau ít lâu. */
    copySecret(name: string): Promise<boolean>
    watch(watching: boolean): Promise<void>
    reports(): Promise<import('./setup').SetupReportEntryDto[]>
    openReport(path: string): Promise<void>
    revealReport(path: string): Promise<void>
    onState(cb: (session: import('./setup').SetupSessionDto | null) => void): () => void
    onLog(cb: (lines: import('./setup').SetupLogLineDto[]) => void): () => void
  }
  /** Điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md). */
  remote: {
    status(): Promise<import('./remote').RemoteStatusDto>
    getSettings(): Promise<import('./remote').RemoteSettingsDto>
    /** Lưu cấu hình; đang chạy mà đổi chế độ/cổng/đường dẫn thì phải tắt bật lại mới có hiệu lực. */
    saveSettings(input: import('./remote').RemoteSettingsInput): Promise<import('./remote').RemoteSettingsDto>
    enable(): Promise<import('./remote').RemoteStatusDto>
    disable(): Promise<import('./remote').RemoteStatusDto>
    /** Lời mời ghép mới (huỷ lời mời cũ). Đây là lần DUY NHẤT bí mật ghép rời main. */
    createOffer(): Promise<import('./remote').RemoteOfferDto>
    cancelOffer(): Promise<void>
    decidePairing(requestId: string, approve: boolean): Promise<void>
    devices(): Promise<import('./remote').RemoteDeviceDto[]>
    /** Thu hồi = ngắt ngay mọi phiên của thiết bị đó và xoá nó khỏi danh sách. */
    revokeDevice(id: string): Promise<void>
    /** Ngắt mọi phiên đang mở (thiết bị vẫn còn ghép). */
    kick(): Promise<void>
    onStatus(cb: (status: import('./remote').RemoteStatusDto) => void): () => void
    onPairRequest(cb: (request: import('./remote').RemotePairRequestDto) => void): () => void
    onPairResolved(cb: (requestId: string) => void): () => void
    onDevices(cb: () => void): () => void
    /** Phiên terminal do điện thoại mở — hiện thành tab 📱, cỡ theo điện thoại. */
    onTerminal(cb: (event: import('./remote').RemoteTerminalEventDto) => void): () => void
  }
  prompts: {
    onHostKey(cb: (q: HostKeyQuestion) => void): () => void
    onPassword(cb: (q: PasswordQuestion) => void): () => void
    onMcpApproval(cb: (q: import('./mcp').McpApprovalQuestion) => void): () => void
    answer(requestId: string, answer: unknown): void
  }
  versions: {
    electron: string
    node: string
    chrome: string
    /** 'win32' | 'darwin' | 'linux'… — màn hình Trợ giúp và text báo lỗi cần biết OS nào. */
    platform: string
    /** 'x64' | 'arm64'… */
    arch: string
    /** `os.release()` — vd '10.0.26200' trên Windows 11. */
    osRelease: string
  }
  help: {
    /** Mở thư mục dữ liệu app (vault, log, bản ghi…) bằng file explorer. */
    openUserData(): void
  }
  update: {
    /**
     * User tự bấm kiểm tra — trả về kết quả TƯỜNG MINH (kể cả "đã mới nhất" và lỗi), vì
     * electron-updater im lặng khi không có bản mới. Auto-check nền vẫn đi qua onAvailable.
     */
    check(): Promise<UpdateCheckResultDto>
    /** Bắt đầu tải bản cập nhật về nền. */
    download(): Promise<void>
    /** Thoát app và cài bản vừa tải (chỉ gọi sau khi onDownloaded đã bắn). */
    install(): void
    /** Bản mới có sẵn — version là string vd "1.2.3". */
    onAvailable(cb: (version: string) => void): () => void
    /** Tiến trình tải — percent từ 0 đến 100. */
    onProgress(cb: (percent: number) => void): () => void
    /** Tải xong, sẵn sàng cài. */
    onDownloaded(cb: (version: string) => void): () => void
  }
  plugins: {
    list(): Promise<PluginInfoDto[]>
    setEnabled(id: string, enabled: boolean): Promise<PluginInfoDto[]>
    reload(id: string): Promise<PluginInfoDto[]>
    /** Quét lại thư mục plugins (phát hiện plugin mới) — không cần khởi động lại. */
    rescan(): Promise<PluginInfoDto[]>
    /** Mở thư mục plugins (hoặc thư mục 1 plugin) bằng file explorer. */
    openFolder(id?: string): void
    /** Chạy 1 lệnh do plugin đóng góp; activeSessionId lấy từ tab đang mở; arg tuỳ ý (link cmd: trong panel). */
    invokeCommand(pluginId: string, commandId: string, activeSessionId: string | null, arg?: string): Promise<void>
    contributions(): Promise<ContributedCommandDto[]>
    onContributionsChanged(cb: (list: ContributedCommandDto[]) => void): () => void
    onPanel(cb: (p: PluginPanelDto) => void): () => void
    onNotify(cb: (n: PluginNotifyDto) => void): () => void
    /** Plugin hỏi user 1 chuỗi (ui.prompt) — trả lời qua prompts.answer(requestId, chuỗi | null). */
    onPrompt(cb: (q: PluginPromptDto) => void): () => void
  }
  marketplace: {
    /** Tải + validate registry công khai (cache trong main 5 phút). */
    list(): Promise<MarketplaceListDto>
    /** Tải file plugin theo registry, verify sha256 rồi cài vào thư mục plugins. */
    install(id: string): Promise<MarketplaceInstallResultDto>
  }
  /** Kiểm tra định kỳ của plugin (docs/plugin-checks.md). */
  pluginChecks: {
    overview(): Promise<import('./pluginChecks').PluginChecksOverviewDto>
    save(input: import('./pluginChecks').PluginCheckSaveInput): Promise<import('./pluginChecks').PluginCheckSaveResult>
    remove(id: string): Promise<void>
    runNow(id: string): Promise<import('./pluginChecks').PluginCheckRunNowResult>
    runs(id: string): Promise<import('./pluginChecks').PluginCheckRunDto[]>
    /** Mở hộp khai / chọn kết nối MySQL của plugin; null = người dùng đóng hộp. */
    pickDb(pluginId: string, suggestedId: string | null): Promise<{ id: string; label: string } | null>
    onChanged(cb: (o: import('./pluginChecks').PluginChecksOverviewDto) => void): () => void
    /** Những iframe đang phải có, cho lớp iframe vừa gắn vào trang. */
    frames(): Promise<import('./pluginChecks').PluginCheckFrameDto[]>
    onFrameOpen(cb: (f: import('./pluginChecks').PluginCheckFrameDto) => void): () => void
    onFrameClose(cb: (runId: string) => void): () => void
    /** iframe của lượt nạp lỗi hoặc không qua kiểm cách ly. */
    frameLost(runId: string): void
  }
  /** Plugin v2 — gói web chạy trong iframe sandbox (docs/PLUGIN-V2.md). */
  pluginsV2: {
    overview(): Promise<import('./pluginsV2').PluginsV2OverviewDto>
    /** Quét lại thư mục plugins (cài tay xong không cần khởi động lại). */
    rescan(): Promise<import('./pluginsV2').PluginsV2OverviewDto>
    /** Bật cần bản đồng ý còn hiệu lực — thiếu thì lỗi `needs-consent`, renderer mở hộp đồng ý. */
    setEnabled(id: string, enabled: boolean): Promise<import('./pluginsV2').PluginV2ActionResult>
    setFavorite(id: string, favorite: boolean): Promise<import('./pluginsV2').PluginV2ActionResult>
    /** Nội dung hộp "Cho phép plugin…" (quyền + nội dung script); null nếu không đọc được gói. */
    consentRequest(id: string): Promise<import('./pluginsV2').PluginV2ConsentRequestDto | null>
    /** Người dùng bấm "Cho phép" trên hộp có dấu `token` → cấp đồng ý và bật plugin. */
    grantConsent(id: string, token: string): Promise<import('./pluginsV2').PluginV2ActionResult>
    /** Gỡ plugin: xoá thư mục + kho dữ liệu của nó. Renderer phải hỏi xác nhận trước. */
    remove(id: string): Promise<import('./pluginsV2').PluginV2ActionResult>
    openFolder(id?: string): void
    /**
     * Chuyển lời gọi của iframe plugin. `focused`: iframe đó đang giữ focus (renderer đo). `checkRunId`: iframe
     * của lượt kiểm tra định kỳ nào; null = tab / trang nền.
     */
    call(pluginId: string, message: unknown, focused: boolean, checkRunId: string | null): Promise<import('./pluginsV2').PluginV2ResultMessage>
    /** Gọi khi iframe nạp xong; chưa qua kiểm này thì main không nhận lời gọi của plugin. */
    verifyFrame(pluginId: string, checkRunId: string | null): Promise<import('./pluginsV2').PluginV2FrameCheck>
    /** iframe tab / trang nền cuối cùng bị gỡ: main dừng lệnh đang chạy của chúng. */
    frameGone(pluginId: string): void
    onEvent(cb: (e: import('./pluginsV2').PluginV2EventEnvelope) => void): () => void
    onChanged(cb: (o: import('./pluginsV2').PluginsV2OverviewDto) => void): () => void
    /** Trả lời qua `prompts.answer(requestId, hostId | null)`. */
    onPickHost(cb: (q: import('./pluginsV2').PluginV2PickHostQuestion) => void): () => void
    /** Trả lời qua `prompts.answer(requestId, id kết nối | null)`. */
    onPickDb(cb: (q: import('./pluginsV2').PluginV2PickDbQuestion) => void): () => void
    onCheckSetup(cb: (q: import('./pluginsV2').PluginV2CheckSetupQuestion) => void): () => void
    dbList(pluginId: string): Promise<import('./pluginsV2').PluginV2DbConnectionDto[]>
    dbSave(pluginId: string, input: import('./pluginsV2').PluginV2DbConnectionInput): Promise<import('./pluginsV2').PluginV2DbSaveResult>
    dbDelete(pluginId: string, id: string): Promise<import('./pluginsV2').PluginV2DbConnectionDto[]>
    /** Thử nối bằng đúng những gì đang nhập trong form, chưa lưu. */
    dbTest(pluginId: string, input: import('./pluginsV2').PluginV2DbConnectionInput): Promise<import('./pluginsV2').PluginV2DbTestResult>
    onNotify(cb: (n: import('./pluginsV2').PluginV2NotifyDto) => void): () => void
    onOpenChat(cb: (c: import('./pluginsV2').PluginV2OpenChatDto) => void): () => void
    /**
     * Đặt theme plugin đang dùng (`<pluginId>/<themeId>`, null = theme gốc). Main kiểm plugin còn bật,
     * đã được cho quyền `theme`, chạy được trên máy này, rồi mới cho trang app nạp file của theme đó.
     */
    setTheme(ref: string | null): Promise<import('./pluginsV2').PluginV2ThemeApplyResult>
    /** Nguồn + danh mục đã lưu (không gọi mạng). */
    marketplace(): Promise<import('./pluginsV2').MarketplaceV2Dto>
    /** Tải lại danh mục của mọi nguồn. */
    refreshSources(): Promise<import('./pluginsV2').MarketplaceV2Dto>
    /** Link nguồn (IPS1.…) hoặc mã kích hoạt (IPL1.…) người dùng dán vào. */
    addCode(text: string): Promise<import('./pluginsV2').PluginV2CodeResult>
    removeSource(sourceId: string): Promise<import('./pluginsV2').MarketplaceV2Dto>
    removeLicense(lid: string): Promise<import('./pluginsV2').MarketplaceV2Dto>
    /** Cài / cập nhật một plugin từ danh mục của nguồn. */
    install(sourceId: string, pluginId: string): Promise<import('./pluginsV2').PluginV2InstallResult>
    githubStart(sourceId: string): Promise<import('./pluginsV2').PluginV2GithubStart>
    /** Chờ người dùng nhập mã ở GitHub (tới khi xong / hết hạn / huỷ). */
    githubWait(sourceId: string): Promise<import('./pluginsV2').PluginV2GithubResult>
    githubCancel(sourceId: string): void
    githubSignOut(sourceId: string): Promise<import('./pluginsV2').MarketplaceV2Dto>
    /** Mở trang nhập mã thiết bị của GitHub trong trình duyệt. */
    githubOpen(): void
    /** URL trang mua / xin mã sẽ mở (đã thay mã máy). `pluginId` null = liên hệ chung của nguồn. */
    contactPreview(sourceId: string, pluginId: string | null): Promise<import('./pluginsV2').PluginV2ContactPreview>
    /** Chép mã máy vào clipboard rồi mở trang mua / xin mã — main dựng URL, renderer không gửi URL. */
    openContact(sourceId: string, pluginId: string | null): Promise<import('./pluginsV2').PluginV2ContactOpenResult>
  }
}
