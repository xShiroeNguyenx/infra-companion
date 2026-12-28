import { existsSync } from 'node:fs'
import { generateKeyPair, generateKeyPairSync, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { normalizeKeyLabel, SSH_RSA_GENERATE_BITS } from '@infra/shared'
import { publicKeyInfo } from './keyInfo'
import type { DatabaseSync } from 'node:sqlite'
import { utils as sshUtils } from 'ssh2'
import type {
  AiChatDetailDto,
  AiChatMessageDto,
  AiChatRecordDto,
  AiChatSaveInput,
  AiDiagnoseDetailDto,
  AiDiagnoseRecordDto,
  AiDiagnoseSaveInput,
  AiDiagnoseStepDto,
  AuthType,
  CommandHistoryEntry,
  GroupDto,
  GroupInput,
  HistoryEntry,
  HostDto,
  HostInput,
  HostProtocol,
  HostUpdatesDto,
  KeyImportInput,
  LoginStep,
  ReplPairDto,
  ReplPairInput,
  ReplProbeMode,
  ReplReplicaDto,
  ReplRunDetailDto,
  PatchScanDetailDto,
  PatchScanDto,
  ReplRunDto,
  ReplRunKind,
  SnippetDto,
  SnippetInput,
  SshKeyDto,
  TunnelRuleDto,
  TunnelRuleInput,
  VaultState
} from '@infra/shared'
import {
  checkVerifier,
  decryptField,
  deriveKek,
  encryptField,
  generateDek,
  makeVerifier,
  newKdfParams,
  unwrapDek,
  wrapDek,
  type KdfParams
} from './crypto'
import {
  applyHostTagChange,
  isSnippetCategory,
  normalizeHostTags,
  normalizeSnippetTags,
  parseStoredHostTags,
  parseStoredSnippetTags,
  SNIPPET_DESCRIPTION_MAX,
  type HostTagChangeResult
} from '@infra/shared'
import { openDatabase } from './db'
import { AgentSkillStore } from '../agent/skillStore'
import { DailyReportStore } from '../dailyReport/store'
import { PluginCheckStore } from '../plugins/v2/checkStore'
import { PLUGIN_STORAGE_MAX_BYTES, PLUGIN_STORAGE_MAX_KEYS, PluginStorageQuotaError } from '../plugins/v2/rpc'

/** Loại bí mật của phân phối plugin v2 (bảng `plugin_secrets`). */
export type PluginSecretScope = 'license' | 'github' | 'ck' | 'db'
import { ed25519ToOpenSshPrivate } from './sshKeyFormat'
import type { ReplRunCounts, ReplRunPayload } from '../replication/history'

export interface KnownHostRecord {
  id: string
  hostPattern: string
  keyType: string
  fingerprintSha256: string
}

/** F44 — bản ghi TOFU kèm mốc thời gian, để UI trả lời "tin từ bao giờ, gặp lần cuối khi nào". */
export interface KnownHostEntry extends KnownHostRecord {
  firstSeen: number
  lastSeen: number
  /** Lần cuối fingerprint đổi (v22) — null khi chưa đổi từ lúc ghi nhận. */
  changedAt: number | null
  prevFingerprint: string | null
}

/** Ảnh chụp vault để sync — secret đã giải mã (chỉ tồn tại trong main, sẽ mã hoá bằng sync key). */
export interface SyncSnapshot {
  version: number
  groups: Record<string, unknown>[]
  keys: Record<string, unknown>[]
  hosts: Record<string, unknown>[]
  snippets: Record<string, unknown>[]
  tunnels: Record<string, unknown>[]
  knownHosts: Record<string, unknown>[]
  tombstones: Array<{ recordId: string; table: string; deletedAt: number }>
}

/** Cấu hình sync — lưu JSON trong `meta`, không bí mật nên không cần migration khi thêm trường. */
/**
 * MỘT kênh đồng bộ — thư mục hoặc Google Drive. Từ v0.2.15 nhiều kênh chạy SONG SONG
 * (vd thư mục NAS trong mạng nội bộ + Drive làm bản ngoài): mỗi kênh salt/key/trạng thái
 * riêng, kéo-merge-đẩy lần lượt từng kênh — LWW + tombstone bảo đảm hội tụ.
 */
export interface SyncChannel {
  /** Khoá định danh — đặt tên file sync key và địa chỉ hoá thao tác per-kênh từ UI. */
  id: string
  backend: string
  folderPath: string
  saltB64: string
  /** backend 'gdrive': fileId của blob trên Drive — nhớ lại để update đúng file, không tạo bản trùng. */
  gdriveFileId?: string
  /** backend 'webdav': URL thư mục + username (mật khẩu mã hoá riêng: sync_secret:<id>). */
  webdavUrl?: string
  webdavUsername?: string
  /** backend 's3': endpoint/region/bucket/prefix + access key (secret key mã hoá riêng: sync_secret:<id>). */
  s3Endpoint?: string
  s3Region?: string
  s3Bucket?: string
  s3Prefix?: string
  s3AccessKeyId?: string
  /**
   * Lần cuối THẬT SỰ đọc được blob từ backend. Có giá trị này mà lần sau blob biến mất
   * nghĩa là thư mục hỏng/chưa tải xong, không phải "lần đầu" → không được ghi đè.
   */
  seenRemoteAt?: number
}

export interface SyncConfig {
  channels: SyncChannel[]
  /** Tự đồng bộ mỗi N phút — MỘT lịch chung cho mọi kênh. 0 hoặc thiếu = tắt. */
  autoMinutes?: number
}

/** Id của kênh chuyển từ cấu hình một-kênh cũ — cố định để main còn tìm được file sync key cũ. */
export const LEGACY_SYNC_CHANNEL_ID = 'legacy'

const SYNC_TABLES = ['groups', 'keys', 'hosts', 'snippets', 'tunnels', 'known_hosts']

/** Chống SQL injection qua tên bảng từ tombstone. */
function safeTable(table: string): string {
  if (!SYNC_TABLES.includes(table)) throw new Error(`Bảng sync không hợp lệ: ${table}`)
  return table
}

/** Ép giá trị từ snapshot (unknown) về kiểu SQLite chấp nhận. */
function coerceSql(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return String(value)
}

/** Một đầu kết nối SSH đã phân giải đầy đủ (target hoặc 1 hop trong jump chain). */
export interface ResolvedEndpoint {
  hostId: string | null
  label: string
  host: string
  port: number
  username: string
  authType: AuthType
  password?: string
  privateKey?: string
  passphrase?: string
  /** authType=password nhưng chưa lưu password → phải hỏi user. */
  needsPassword: boolean
  /** authType=secret: tham chiếu secret manager — main sẽ resolve thành password trước khi nối. */
  secretRef?: string
}

/** Cấu hình kết nối hoàn chỉnh sau khi áp group inheritance + jump chain. */
export interface ResolvedConnection {
  target: ResolvedEndpoint
  hops: ResolvedEndpoint[]
  env: Record<string, string>
  startupScript?: string
  agentForward: boolean
  /** Bật tmux auto-attach-or-create sau login (resume khi rớt mạng). */
  tmux: boolean
  /** Login script với giá trị secret THẬT — chỉ dùng trong main process. */
  loginSteps: LoginStep[]
  /** F41: TOTP seed (base32) đã giải mã — SshSession thay token {{totp}} bằng mã tươi lúc gửi. */
  totpSecret?: string
}

export class VaultService {
  private db: DatabaseSync | null = null
  private dek: Buffer | null = null

  constructor(private readonly dbPath: string) {}

  // -------------------------------------------------------------------------
  // Lifecycle: setup / unlock / lock
  // -------------------------------------------------------------------------

  state(): VaultState {
    if (!existsSync(this.dbPath)) return 'uninitialized'
    if (this.dek) return 'unlocked'
    // File tồn tại nhưng chưa có meta (setup dở dang) → coi như chưa khởi tạo
    return this.readMeta('kdf') ? 'locked' : 'uninitialized'
  }

  setup(masterPassword: string): void {
    if (this.state() !== 'uninitialized') throw new Error('Vault đã được khởi tạo')
    if (masterPassword.length < 8) throw new Error('Master password phải có ít nhất 8 ký tự')
    const kdf = newKdfParams()
    const kek = deriveKek(masterPassword, kdf)
    const dek = generateDek()
    this.writeMeta('kdf', JSON.stringify(kdf))
    this.writeMeta('wrapped_dek', wrapDek(dek, kek))
    this.writeMeta('verifier', makeVerifier(dek))
    this.dek = dek
  }

  /** Trả về false nếu sai master password. */
  unlock(masterPassword: string): boolean {
    if (this.state() === 'uninitialized') throw new Error('Vault chưa được khởi tạo')
    const kdfRaw = this.readMeta('kdf')
    const wrapped = this.readMeta('wrapped_dek')
    if (!kdfRaw || !wrapped) throw new Error('Vault hỏng: thiếu thông tin KDF')
    const kek = deriveKek(masterPassword, JSON.parse(kdfRaw) as KdfParams)
    const dek = unwrapDek(wrapped, kek)
    if (!dek) return false
    this.dek = dek
    return true
  }

  /** Mở bằng DEK đã lưu qua OS keychain (tính năng "ghi nhớ"). */
  unlockWithDek(dek: Buffer): boolean {
    const verifier = this.readMeta('verifier')
    if (!verifier || !checkVerifier(dek, verifier)) return false
    this.dek = dek
    return true
  }

  /** DEK hiện tại — chỉ dùng để wrap vào safeStorage, không log/ghi ra ngoài. */
  currentDek(): Buffer {
    return this.requireDek()
  }

  /**
   * Kiểm master password mà KHÔNG đổi trạng thái khoá/mở của vault.
   *
   * Dùng cho thao tác nhạy cảm cần xác thực lại (hiện mật khẩu đã lưu). `unlock()` không
   * thay được: nó gán `this.dek` nên gọi lúc vault đang khoá sẽ MỞ vault như một tác dụng
   * phụ — đúng thứ không nên xảy ra khi người dùng chỉ gõ sai mật khẩu ở một hộp thoại.
   */
  verifyMasterPassword(masterPassword: string): boolean {
    if (this.state() === 'uninitialized') return false
    const kdfRaw = this.readMeta('kdf')
    const wrapped = this.readMeta('wrapped_dek')
    if (!kdfRaw || !wrapped) return false
    const dek = unwrapDek(wrapped, deriveKek(masterPassword, JSON.parse(kdfRaw) as KdfParams))
    if (!dek) return false
    dek.fill(0) // chỉ cần biết đúng/sai — không giữ lại bản sao DEK nào
    return true
  }

  // -------------------------------------------------------------------------
  // Xem lại bí mật đã lưu — CHỈ gọi từ main process, sau khi đã xác thực lại
  // -------------------------------------------------------------------------

  /**
   * Mật khẩu đã lưu của một host. null = host không tồn tại hoặc chưa lưu mật khẩu.
   *
   * ⚠️ Trả về plaintext. Nơi gọi phải xác thực lại master password TRƯỚC, và không được
   * đưa giá trị này vào bất kỳ DTO dạng danh sách nào (`HostDto` chỉ có cờ `hasPassword`).
   */
  revealHostPassword(hostId: string): string | null {
    const dek = this.requireDek()
    const row = this.ensureDb().prepare('SELECT password_enc FROM hosts WHERE id = ?').get(hostId) as
      | { password_enc: string | null }
      | undefined
    if (!row?.password_enc) return null
    return decryptField(dek, row.password_enc)
  }

  /** Passphrase đã lưu của một SSH key. null = key không tồn tại hoặc key không có passphrase. */
  revealKeyPassphrase(keyId: string): string | null {
    const dek = this.requireDek()
    const row = this.ensureDb().prepare('SELECT passphrase_enc FROM keys WHERE id = ?').get(keyId) as
      | { passphrase_enc: string | null }
      | undefined
    if (!row?.passphrase_enc) return null
    return decryptField(dek, row.passphrase_enc)
  }

  lock(): void {
    this.dek?.fill(0)
    this.dek = null
  }

  /** Khoá + đóng hẳn kết nối DB (dùng khi thoát app / teardown test). */
  close(): void {
    this.lock()
    this.db?.close()
    this.db = null
  }

  // -------------------------------------------------------------------------
  // Groups
  // -------------------------------------------------------------------------

  listGroups(): GroupDto[] {
    const rows = this.ensureDb()
      .prepare('SELECT * FROM groups ORDER BY sort_order, name')
      .all() as unknown as GroupRow[]
    return rows.map((r) => this.toGroupDto(r))
  }

  saveGroup(input: GroupInput): GroupDto {
    const db = this.ensureDb()
    const now = Date.now()
    const id = input.id ?? randomUUID()
    const envEnc = input.env && Object.keys(input.env).length > 0
      ? encryptField(this.requireDek(), JSON.stringify(input.env))
      : null
    const jumpChain = input.jumpChain ? JSON.stringify(input.jumpChain) : null
    if (input.id) {
      db.prepare(
        `UPDATE groups SET name=?, parent_id=?, username=?, auth_type=?, key_id=?, env_enc=?,
         startup_snippet_id=?, jump_chain=?, color=?, production=?, updated_at=? WHERE id=?`
      ).run(
        input.name,
        input.parentId ?? null,
        input.username ?? null,
        input.authType ?? null,
        input.keyId ?? null,
        envEnc,
        input.startupSnippetId ?? null,
        jumpChain,
        input.color ?? null,
        input.production ? 1 : 0,
        now,
        id
      )
    } else {
      db.prepare(
        `INSERT INTO groups (id, parent_id, name, username, auth_type, key_id, env_enc,
         startup_snippet_id, jump_chain, color, production, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        input.parentId ?? null,
        input.name,
        input.username ?? null,
        input.authType ?? null,
        input.keyId ?? null,
        envEnc,
        input.startupSnippetId ?? null,
        jumpChain,
        input.color ?? null,
        input.production ? 1 : 0,
        now,
        now
      )
    }
    const row = db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as unknown as GroupRow
    return this.toGroupDto(row)
  }

  deleteGroup(id: string): void {
    this.ensureDb().prepare('DELETE FROM groups WHERE id = ?').run(id)
    this.tombstone(id, 'groups')
  }

  /** Chuỗi group từ gần nhất → gốc (dùng cho inheritance). */
  private groupChain(groupId: string | null): GroupRow[] {
    const chain: GroupRow[] = []
    const seen = new Set<string>()
    let current = groupId
    while (current && !seen.has(current)) {
      seen.add(current)
      const row = this.ensureDb().prepare('SELECT * FROM groups WHERE id = ?').get(current) as
        | unknown
        | undefined
      if (!row) break
      const group = row as GroupRow
      chain.push(group)
      current = group.parent_id
    }
    return chain
  }

  // -------------------------------------------------------------------------
  // Hosts
  // -------------------------------------------------------------------------

  listHosts(): HostDto[] {
    const rows = this.ensureDb().prepare(`${HOST_SELECT} ORDER BY h.label`).all() as unknown as HostRow[]
    return rows.map((r) => this.toHostDto(r))
  }

  getHost(id: string): HostDto | null {
    const row = this.ensureDb().prepare(`${HOST_SELECT} WHERE h.id = ?`).get(id) as HostRow | undefined
    return row ? this.toHostDto(row) : null
  }

  /** Nguồn gốc một host (thêm từ đề xuất của token API / plugin); null = người dùng tự thêm. */
  /**
   * Mã hoá một bí mật đang chờ người dùng duyệt (mật khẩu plugin gửi kèm đề xuất host) bằng DEK —
   * cùng dạng `password_enc`. Bản mã nằm trong file hàng chờ ngoài vault; không có DEK thì vô dụng.
   */
  encryptPending(plaintext: string): string {
    return encryptField(this.requireDek(), plaintext)
  }

  decryptPending(payload: string): string | null {
    return decryptField(this.requireDek(), payload)
  }

  hostOrigin(id: string): HostOrigin | null {
    const row = this.ensureDb().prepare('SELECT kind, ref, ref_name FROM host_origins WHERE host_id = ?').get(id) as
      | { kind: HostOrigin['kind']; ref: string; ref_name: string }
      | undefined
    return row ? { kind: row.kind, ref: row.ref, name: row.ref_name } : null
  }

  /** Host do một token API / plugin thêm (theo `ref` = id token / id plugin). */
  hostsAddedBy(kind: HostOrigin['kind'], ref: string): Array<{ id: string; label: string; hostname: string; port: number; username: string | null; protocol: string }> {
    return this.ensureDb()
      .prepare(
        'SELECT h.id, h.label, h.hostname, h.port, h.username, h.protocol FROM host_origins o JOIN hosts h ON h.id = o.host_id WHERE o.kind = ? AND o.ref = ? ORDER BY h.label'
      )
      .all(kind, ref) as Array<{ id: string; label: string; hostname: string; port: number; username: string | null; protocol: string }>
  }

  saveHost(input: HostInput): HostDto {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const now = Date.now()
    const envEnc =
      input.env && Object.keys(input.env).length > 0 ? encryptField(dek, JSON.stringify(input.env)) : null
    const jumpChain = input.jumpChain && input.jumpChain.length > 0 ? JSON.stringify(input.jumpChain) : null

    if (input.id) {
      const existing = db
        .prepare('SELECT password_enc, login_script_enc, notes_enc, totp_enc, tags FROM hosts WHERE id = ?')
        .get(input.id) as
        | { password_enc: string | null; login_script_enc: string | null; notes_enc: string | null; totp_enc: string | null; tags: string | null }
        | undefined
      if (!existing) throw new Error('Host không tồn tại')
      const { passwordEnc, loginScriptEnc } = this.mergeLoginSecrets(dek, input, existing)
      // notes: undefined = giữ nguyên; null/'' = xoá; string = đặt mới
      const notesEnc =
        input.notes === undefined ? existing.notes_enc : input.notes ? encryptField(dek, input.notes) : null
      // totpSecret (F41): cùng semantics notes — seed là secret 2FA nên mã hoá DEK
      const totpEnc =
        input.totpSecret === undefined
          ? existing.totp_enc
          : input.totpSecret
            ? encryptField(dek, input.totpSecret)
            : null
      db.prepare(
        `UPDATE hosts SET group_id=?, label=?, protocol=?, hostname=?, port=?, username=?, auth_type=?,
         password_enc=?, key_id=?, secret_ref=?, favorite=?, jump_chain=?, env_enc=?, startup_snippet_id=?,
         agent_forward=?, tmux=?, login_script_enc=?, notes_enc=?, totp_enc=?, tags=?, updated_at=? WHERE id=?`
      ).run(
        input.groupId ?? null,
        input.label,
        input.protocol ?? 'ssh',
        input.hostname,
        input.port,
        input.username ?? '',
        input.authType ?? '',
        passwordEnc,
        input.keyId ?? null,
        input.secretRef ?? null,
        input.favorite ? 1 : 0,
        jumpChain,
        envEnc,
        input.startupSnippetId ?? null,
        input.agentForward ? 1 : 0,
        input.tmux ? 1 : 0,
        loginScriptEnc,
        notesEnc,
        totpEnc,
        input.tags === undefined ? existing.tags : storedHostTags(input.tags),
        now,
        input.id
      )
      return this.getHost(input.id)!
    }

    const id = randomUUID()
    db.prepare(
      `INSERT INTO hosts (id, group_id, label, protocol, hostname, port, username, auth_type, password_enc,
       key_id, secret_ref, favorite, jump_chain, env_enc, startup_snippet_id, agent_forward, tmux,
       login_script_enc, notes_enc, totp_enc, tags, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      input.groupId ?? null,
      input.label,
      input.protocol ?? 'ssh',
      input.hostname,
      input.port,
      input.username ?? '',
      input.authType ?? '',
      input.password ? encryptField(dek, input.password) : null,
      input.keyId ?? null,
      input.secretRef ?? null,
      input.favorite ? 1 : 0,
      jumpChain,
      envEnc,
      input.startupSnippetId ?? null,
      input.agentForward ? 1 : 0,
      input.tmux ? 1 : 0,
      this.encodeLoginSteps(dek, input.loginSteps ?? null, null),
      input.notes ? encryptField(dek, input.notes) : null,
      input.totpSecret ? encryptField(dek, input.totpSecret) : null,
      storedHostTags(input.tags),
      now,
      now
    )
    return this.getHost(id)!
  }

  /**
   * Thêm nhiều host MỚI trong một transaction: lỗi ở host nào thì không host nào được lưu (duyệt
   * đề xuất từ API cho công cụ ngoài). Chỉ thêm mới — input có `id` bị từ chối, vì đây không phải
   * đường sửa host.
   */
  addHostsBatch(inputs: readonly HostInput[], origin?: HostOrigin): HostDto[] {
    const db = this.ensureDb()
    this.requireDek()
    if (inputs.some((input) => input.id)) throw new Error('addHostsBatch chỉ thêm host mới')
    const saved: HostDto[] = []
    db.exec('BEGIN')
    try {
      for (const input of inputs) saved.push(this.saveHost(input))
      if (origin) {
        // Cùng transaction: không bao giờ có host từ plugin mà thiếu dòng nguồn (plugin sẽ không gỡ được)
        const now = Date.now()
        const put = db.prepare('INSERT INTO host_origins (host_id, kind, ref, ref_name, created_at) VALUES (?,?,?,?,?)')
        for (const host of saved) put.run(host.id, origin.kind, origin.ref, origin.name.slice(0, 120), now)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return saved
  }

  /**
   * Thêm / bỏ nhãn cho nhiều host một lần. Chỉ ghi cột `tags`: đi qua `saveHost` thì renderer phải gửi
   * lại cả host, và một trường quên gửi là mất luôn giá trị đang lưu.
   */
  tagHosts(input: { hostIds: readonly string[]; add: readonly string[]; remove: readonly string[] }): HostTagChangeResult {
    const db = this.ensureDb()
    this.requireDek()
    const read = db.prepare('SELECT label, tags FROM hosts WHERE id = ?')
    const write = db.prepare('UPDATE hosts SET tags = ?, updated_at = ? WHERE id = ?')
    const now = Date.now()
    const result: HostTagChangeResult = { changed: 0, full: [] }
    db.exec('BEGIN')
    try {
      for (const id of new Set(input.hostIds)) {
        const row = read.get(id) as { label: string; tags: string | null } | undefined
        if (!row) continue
        const next = applyHostTagChange(parseStoredHostTags(row.tags), input.add, input.remove)
        if (next === null) {
          result.full.push(row.label)
          continue
        }
        const text = storedHostTags(next)
        if (text === row.tags) continue
        write.run(text, now, id)
        result.changed += 1
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return result
  }

  /**
   * Bí mật đăng nhập sau khi áp `input` lên bản đã lưu: `undefined` = giữ cái cũ, null / '' = xoá,
   * chuỗi = cái mới. Dùng chung cho lưu host và cho "thử kết nối", nên hai bên không lệch nhau.
   */
  private mergeLoginSecrets(
    dek: Buffer,
    input: HostInput,
    existing: { password_enc: string | null; login_script_enc: string | null } | null
  ): { passwordEnc: string | null; loginScriptEnc: string | null } {
    let passwordEnc = existing?.password_enc ?? null
    if (input.password === null) passwordEnc = null
    else if (typeof input.password === 'string') passwordEnc = input.password ? encryptField(dek, input.password) : null
    const previousSteps = existing?.login_script_enc ?? null
    const loginScriptEnc = input.loginSteps === undefined ? previousSteps : this.encodeLoginSteps(dek, input.loginSteps, previousSteps)
    return { passwordEnc, loginScriptEnc }
  }

  /**
   * Mã hoá login script. Bước secret có send='' → giữ giá trị cũ cùng vị trí
   * (renderer không bao giờ thấy secret nên gửi '' khi không đổi).
   */
  private encodeLoginSteps(dek: Buffer, steps: LoginStep[] | null, previousEnc: string | null): string | null {
    if (!steps || steps.length === 0) return null
    const previous = this.decodeLoginSteps(dek, previousEnc)
    const merged = steps.map((step, index) => {
      if (step.secret && step.send === '' && previous[index]?.secret) {
        return { ...step, send: previous[index]!.send }
      }
      return step
    })
    return encryptField(dek, JSON.stringify(merged))
  }

  private decodeLoginSteps(dek: Buffer, enc: string | null): LoginStep[] {
    if (!enc) return []
    const raw = decryptField(dek, enc)
    if (!raw) return []
    try {
      return JSON.parse(raw) as LoginStep[]
    } catch {
      return []
    }
  }

  deleteHost(id: string): void {
    this.ensureDb().prepare('DELETE FROM hosts WHERE id = ?').run(id)
    this.tombstone(id, 'hosts')
  }

  touchHostConnected(id: string): void {
    this.ensureDb().prepare('UPDATE hosts SET last_connected_at = ? WHERE id = ?').run(Date.now(), id)
  }

  // -------------------------------------------------------------------------
  // Resolve connection (inheritance + jump chain + secrets) — CHỈ gọi từ main
  // -------------------------------------------------------------------------

  resolveConnection(hostId: string): ResolvedConnection {
    this.requireDek()
    return this.resolveRow(this.hostRow(hostId))
  }

  /**
   * Như `resolveConnection` nhưng cho host CHƯA LƯU (nút "Thử kết nối" trong hộp Thêm / Sửa host):
   * lấy đúng những gì đang gõ, ô bí mật để trống thì dùng giá trị đã lưu của chính host đó, và kế
   * thừa nhóm / jump host như thật. KHÔNG ghi gì vào vault.
   */
  resolveDraft(input: HostInput): ResolvedConnection {
    const dek = this.requireDek()
    const existing = input.id ? this.hostRow(input.id) : null
    const { passwordEnc, loginScriptEnc } = this.mergeLoginSecrets(dek, input, existing)
    return this.resolveRow({
      id: input.id ?? '',
      group_id: input.groupId ?? null,
      label: input.label,
      protocol: input.protocol ?? 'ssh',
      hostname: input.hostname,
      port: input.port,
      username: input.username ?? '',
      auth_type: input.authType ?? '',
      password_enc: passwordEnc,
      key_id: input.keyId ?? null,
      secret_ref: input.secretRef ?? null,
      favorite: 0,
      last_connected_at: null,
      jump_chain: input.jumpChain && input.jumpChain.length > 0 ? JSON.stringify(input.jumpChain) : null,
      // Biến môi trường, snippet, 2FA chỉ có tác dụng sau khi shell mở — thử kết nối không tới bước đó
      env_enc: null,
      startup_snippet_id: null,
      agent_forward: input.agentForward ? 1 : 0,
      tmux: 0,
      login_script_enc: loginScriptEnc,
      notes_enc: null,
      totp_enc: null,
      tags: null
    })
  }

  private resolveRow(row: HostRow): ResolvedConnection {
    const dek = this.requireDek()
    const chain = this.groupChain(row.group_id)

    // env: gốc → group gần nhất → host (host thắng)
    const env: Record<string, string> = {}
    for (const group of [...chain].reverse()) {
      Object.assign(env, this.decryptEnv(dek, group.env_enc))
    }
    Object.assign(env, this.decryptEnv(dek, row.env_enc))

    const startupSnippetId =
      row.startup_snippet_id ?? chain.find((g) => g.startup_snippet_id)?.startup_snippet_id ?? null
    const startupScript = startupSnippetId ? (this.getSnippet(startupSnippetId)?.script ?? undefined) : undefined

    const jumpChainRaw = row.jump_chain ?? chain.find((g) => g.jump_chain)?.jump_chain ?? null
    const jumpIds: string[] = jumpChainRaw ? (JSON.parse(jumpChainRaw) as string[]) : []
    const seen = new Set<string>([row.id])
    const hops: ResolvedEndpoint[] = []
    for (const jumpId of jumpIds) {
      if (seen.has(jumpId)) continue // chặn vòng lặp jump chain
      seen.add(jumpId)
      hops.push(this.resolveEndpoint(this.hostRow(jumpId), true))
    }

    return {
      // Máy đích VNC/RDP không đăng nhập SSH: chỉ cần host:port (các hop thì vẫn là SSH)
      target: this.resolveEndpoint(row, row.protocol === 'ssh'),
      hops,
      env,
      startupScript,
      agentForward: row.agent_forward === 1,
      tmux: row.tmux === 1,
      loginSteps: this.decodeLoginSteps(dek, row.login_script_enc),
      totpSecret: row.totp_enc ? (decryptField(dek, row.totp_enc) ?? undefined) : undefined
    }
  }

  /**
   * Phân giải 1 endpoint (username/auth/secrets) theo group inheritance. `sshLogin` = false cho máy
   * đích không đăng nhập bằng SSH (VNC/RDP): thiếu username hay key là bình thường, không phải lỗi.
   */
  private resolveEndpoint(row: HostRow, sshLogin: boolean): ResolvedEndpoint {
    const dek = this.requireDek()
    const chain = this.groupChain(row.group_id)

    const username = orInherit(row.username) ?? chain.map((g) => orInherit(g.username)).find(Boolean) ?? ''
    if (!sshLogin) {
      return { hostId: row.id, label: row.label, host: row.hostname, port: row.port, username, authType: 'none', needsPassword: false }
    }
    if (!username) throw new Error(`Host "${row.label}" thiếu username (kể cả từ group)`)

    const authType = (orInherit(row.auth_type) ??
      chain.map((g) => orInherit(g.auth_type)).find(Boolean) ??
      'password') as AuthType

    const endpoint: ResolvedEndpoint = {
      hostId: row.id,
      label: row.label,
      host: row.hostname,
      port: row.port,
      username,
      authType,
      needsPassword: false
    }

    if (authType === 'password') {
      if (row.password_enc) {
        endpoint.password = decryptField(dek, row.password_enc) ?? undefined
      }
      endpoint.needsPassword = endpoint.password === undefined
    } else if (authType === 'none') {
      // ssh2 thử auth "none" trước; password rỗng cover thêm server bật PermitEmptyPasswords
      endpoint.password = ''
    } else if (authType === 'secret') {
      // Resolve qua secret manager ở main (async) — chỉ truyền tham chiếu ra ngoài
      endpoint.secretRef = row.secret_ref ?? undefined
      if (!endpoint.secretRef) throw new Error(`Host "${row.label}" dùng secret manager nhưng chưa nhập tham chiếu`)
    } else if (authType === 'key') {
      const keyId = row.key_id ?? chain.map((g) => g.key_id).find(Boolean) ?? null
      if (!keyId) throw new Error(`Host "${row.label}" dùng auth key nhưng chưa chọn key`)
      const material = this.getKeyMaterial(keyId)
      endpoint.privateKey = material.privateKey
      endpoint.passphrase = material.passphrase
    } else if (authType === 'key+password') {
      // MFA: server bắt buộc CẢ publickey LẪN password (AuthenticationMethods publickey,password).
      // ssh2 trình key trước → server báo partial-success → gửi tiếp password; cả hai đúng mới vào.
      const keyId = row.key_id ?? chain.map((g) => g.key_id).find(Boolean) ?? null
      if (!keyId) throw new Error(`Host "${row.label}" dùng auth key+password nhưng chưa chọn key`)
      const material = this.getKeyMaterial(keyId)
      endpoint.privateKey = material.privateKey
      endpoint.passphrase = material.passphrase
      // password lưu ngay trên host (group không có cột password) — thiếu thì hỏi user lúc nối
      if (row.password_enc) endpoint.password = decryptField(dek, row.password_enc) ?? undefined
      endpoint.needsPassword = endpoint.password === undefined
    }
    // authType=agent: không cần secret — dùng OS ssh-agent

    return endpoint
  }

  private hostRow(id: string): HostRow {
    const row = this.ensureDb().prepare('SELECT * FROM hosts WHERE id = ?').get(id) as HostRow | undefined
    if (!row) throw new Error('Host không tồn tại')
    return row
  }

  private decryptEnv(dek: Buffer, envEnc: string | null): Record<string, string> {
    if (!envEnc) return {}
    const raw = decryptField(dek, envEnc)
    if (!raw) return {}
    try {
      return JSON.parse(raw) as Record<string, string>
    } catch {
      return {}
    }
  }

  // -------------------------------------------------------------------------
  // SSH Keys
  // -------------------------------------------------------------------------

  listKeys(): SshKeyDto[] {
    const rows = this.ensureDb()
      .prepare('SELECT id, label, key_type, public_key, passphrase_enc, source, created_at FROM keys ORDER BY label')
      .all() as unknown as KeyRow[]
    return rows.map(toKeyDto)
  }

  /** Sinh cặp khoá ed25519 mới (định dạng OpenSSH), private key mã hoá bằng DEK trước khi ghi DB. */
  generateKey(label: string): SshKeyDto {
    const dek = this.requireDek()
    const { privateKey } = generateKeyPairSync('ed25519')
    // JWK là cách duy nhất lấy raw seed/public từ node:crypto; ssh2 không đọc PKCS8 ed25519
    const jwk = privateKey.export({ format: 'jwk' }) as { d?: string; x?: string }
    if (!jwk.d || !jwk.x) throw new Error('Sinh khoá thất bại: không lấy được raw key')
    const openssh = ed25519ToOpenSshPrivate(
      Buffer.from(jwk.d, 'base64url'),
      Buffer.from(jwk.x, 'base64url'),
      label
    )
    const parsed = sshUtils.parseKey(openssh)
    if (parsed instanceof Error) throw new Error(`Sinh khoá thất bại: ${parsed.message}`)
    const publicLine = `${parsed.type} ${parsed.getPublicSSH().toString('base64')} ${label}`
    return this.insertKey(label, parsed.type, publicLine, encryptField(dek, openssh), null, 'generated')
  }

  /**
   * Sinh RSA 4096 (cho server cũ không nhận ed25519). Bất đồng bộ: sinh RSA 4096 mất cỡ giây,
   * làm đồng bộ là treo cả main process (mọi cửa sổ đứng hình). Private key lưu dạng PEM PKCS#1 —
   * ssh2 đọc được trực tiếp, và giống file `id_rsa` kiểu cũ.
   */
  async generateRsaKey(label: string): Promise<SshKeyDto> {
    this.requireDek()
    const { privateKey } = await promisify(generateKeyPair)('rsa', {
      modulusLength: SSH_RSA_GENERATE_BITS,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' }
    })
    // Vault có thể bị khoá trong lúc chờ sinh khoá → lấy DEK SAU khi sinh xong
    const dek = this.requireDek()
    const parsed = sshUtils.parseKey(privateKey)
    if (parsed instanceof Error) throw new Error(`Sinh khoá thất bại: ${parsed.message}`)
    const publicLine = `${parsed.type} ${parsed.getPublicSSH().toString('base64')} ${label}`
    return this.insertKey(label, parsed.type, publicLine, encryptField(dek, privateKey), null, 'generated')
  }

  /** Đổi tên hiển thị. Ghi chú trong dòng public key giữ nguyên (đã nằm trong authorized_keys trên server). */
  renameKey(id: string, rawLabel: string): SshKeyDto {
    const label = normalizeKeyLabel(rawLabel)
    if (!label) throw new Error('Tên key không hợp lệ')
    const db = this.ensureDb()
    const res = db.prepare('UPDATE keys SET label = ?, updated_at = ? WHERE id = ?').run(label, Date.now(), id)
    if (Number(res.changes) === 0) throw new Error('Key không tồn tại')
    const row = db
      .prepare('SELECT id, label, key_type, public_key, passphrase_enc, source, created_at FROM keys WHERE id = ?')
      .get(id) as unknown as KeyRow
    return toKeyDto(row)
  }

  /** Import private key (OpenSSH/PEM/PPK). Validate + lấy public key bằng ssh2 trước khi lưu. */
  importKey(input: KeyImportInput): SshKeyDto {
    const dek = this.requireDek()
    const parsed = sshUtils.parseKey(input.privateKey, input.passphrase)
    if (parsed instanceof Error) {
      throw new Error(
        input.passphrase
          ? `Key không hợp lệ hoặc sai passphrase: ${parsed.message}`
          : `Key không hợp lệ (nếu key có passphrase, hãy nhập passphrase): ${parsed.message}`
      )
    }
    const publicLine = `${parsed.type} ${parsed.getPublicSSH().toString('base64')} ${input.label}`
    return this.insertKey(
      input.label,
      parsed.type,
      publicLine,
      encryptField(dek, input.privateKey),
      input.passphrase ? encryptField(dek, input.passphrase) : null,
      'imported'
    )
  }

  /**
   * Đổi key đăng nhập của MỘT host (sau khi xoay vòng key). Chỉ đụng `key_id` + `updated_at` —
   * không đi qua `saveHost` vì nó ghi lại mọi cột từ input, dựng input từ DTO mà sót một trường là
   * âm thầm xoá cấu hình của host. `updated_at` đổi để sync coi đây là bản mới hơn.
   */
  setHostKey(hostId: string, keyId: string): HostDto {
    this.requireDek()
    const db = this.ensureDb()
    if (!db.prepare('SELECT id FROM keys WHERE id = ?').get(keyId)) throw new Error('Key không tồn tại')
    const res = db.prepare('UPDATE hosts SET key_id = ?, updated_at = ? WHERE id = ?').run(keyId, Date.now(), hostId)
    if (Number(res.changes) === 0) throw new Error('Host không tồn tại')
    return this.getHost(hostId)!
  }

  deleteKey(id: string): void {
    this.ensureDb().prepare('DELETE FROM keys WHERE id = ?').run(id)
    this.tombstone(id, 'keys')
  }

  getKeyMaterial(id: string): { privateKey: string; passphrase?: string } {
    const dek = this.requireDek()
    const row = this.ensureDb()
      .prepare('SELECT private_key_enc, passphrase_enc FROM keys WHERE id = ?')
      .get(id) as { private_key_enc: string; passphrase_enc: string | null } | undefined
    if (!row) throw new Error('Key không tồn tại')
    const privateKey = decryptField(dek, row.private_key_enc)
    if (!privateKey) throw new Error('Không giải mã được private key')
    return {
      privateKey,
      passphrase: row.passphrase_enc ? (decryptField(dek, row.passphrase_enc) ?? undefined) : undefined
    }
  }

  private insertKey(
    label: string,
    keyType: string,
    publicKey: string,
    privateKeyEnc: string,
    passphraseEnc: string | null,
    source: 'generated' | 'imported'
  ): SshKeyDto {
    const now = Date.now()
    const id = randomUUID()
    this.ensureDb()
      .prepare(
        `INSERT INTO keys (id, label, key_type, public_key, private_key_enc, passphrase_enc, source, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .run(id, label, keyType, publicKey, privateKeyEnc, passphraseEnc, source, now, now)
    return { id, label, keyType, publicKey, hasPassphrase: passphraseEnc !== null, source, createdAt: now, ...publicKeyInfo(publicKey) }
  }

  // -------------------------------------------------------------------------
  // Snippets
  // -------------------------------------------------------------------------

  listSnippets(): SnippetDto[] {
    const rows = this.ensureDb()
      .prepare('SELECT id, label, script, category, tags, description FROM snippets ORDER BY label')
      .all() as unknown as SnippetRow[]
    return rows.map(snippetFromRow)
  }

  getSnippet(id: string): SnippetDto | null {
    const row = this.ensureDb()
      .prepare('SELECT id, label, script, category, tags, description FROM snippets WHERE id = ?')
      .get(id) as SnippetRow | undefined
    return row ? snippetFromRow(row) : null
  }

  /**
   * Lưu snippet. Danh mục lạ → NULL (= suy ra từ lệnh), thẻ chuẩn hoá lại, mô tả cắt độ dài: dữ
   * liệu đến từ renderer / file nhập nên kiểm ở đây, không tin phía gọi. Trường nào phía gọi KHÔNG
   * gửi (bản renderer cũ, hộp chỉ sửa tên + lệnh) thì giữ nguyên giá trị đang có khi sửa.
   */
  saveSnippet(input: SnippetInput): SnippetDto {
    const db = this.ensureDb()
    const now = Date.now()
    const id = input.id ?? randomUUID()
    const prev = input.id ? this.getSnippet(input.id) : null
    const category = input.category !== undefined ? (isSnippetCategory(input.category) ? input.category : null) : (prev?.category ?? null)
    const tags = input.tags !== undefined ? normalizeSnippetTags(input.tags) : (prev?.tags ?? [])
    const description = (input.description !== undefined ? input.description : (prev?.description ?? '')).trim().slice(0, SNIPPET_DESCRIPTION_MAX)
    const tagsText = tags.length ? JSON.stringify(tags) : null
    if (prev) {
      db.prepare('UPDATE snippets SET label=?, script=?, category=?, tags=?, description=?, updated_at=? WHERE id=?').run(
        input.label,
        input.script,
        category,
        tagsText,
        description || null,
        now,
        id
      )
    } else {
      db.prepare(
        'INSERT INTO snippets (id, label, script, category, tags, description, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)'
      ).run(id, input.label, input.script, category, tagsText, description || null, now, now)
    }
    return { id, label: input.label, script: input.script, category, tags, description }
  }

  deleteSnippet(id: string): void {
    this.ensureDb().prepare('DELETE FROM snippets WHERE id = ?').run(id)
    this.tombstone(id, 'snippets')
  }

  // -------------------------------------------------------------------------
  // Tunnels (rules — runtime do TunnelService quản lý)
  // -------------------------------------------------------------------------

  listTunnels(): TunnelRuleDto[] {
    const rows = this.ensureDb().prepare('SELECT * FROM tunnels ORDER BY created_at').all() as unknown as TunnelRow[]
    return rows.map(toTunnelDto)
  }

  getTunnel(id: string): TunnelRuleDto | null {
    const row = this.ensureDb().prepare('SELECT * FROM tunnels WHERE id = ?').get(id) as TunnelRow | undefined
    return row ? toTunnelDto(row) : null
  }

  saveTunnel(input: TunnelRuleInput): TunnelRuleDto {
    const db = this.ensureDb()
    const now = Date.now()
    const id = input.id ?? randomUUID()
    const values = [
      input.hostId,
      input.type,
      input.label ?? '',
      input.bindHost ?? '127.0.0.1',
      input.bindPort,
      input.type === 'D' ? null : (input.destHost ?? null),
      input.type === 'D' ? null : (input.destPort ?? null),
      input.autoStart ? 1 : 0
    ]
    if (input.id) {
      db.prepare(
        `UPDATE tunnels SET host_id=?, type=?, label=?, bind_host=?, bind_port=?, dest_host=?, dest_port=?,
         auto_start=?, updated_at=? WHERE id=?`
      ).run(...values, now, id)
    } else {
      db.prepare(
        `INSERT INTO tunnels (host_id, type, label, bind_host, bind_port, dest_host, dest_port, auto_start,
         created_at, updated_at, id) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(...values, now, now, id)
    }
    return this.getTunnel(id)!
  }

  deleteTunnel(id: string): void {
    this.ensureDb().prepare('DELETE FROM tunnels WHERE id = ?').run(id)
    this.tombstone(id, 'tunnels')
  }

  // -------------------------------------------------------------------------
  // F55 — Cụm replication: 1 master + N slave
  // -------------------------------------------------------------------------

  listReplPairs(): ReplPairDto[] {
    const rows = this.ensureDb()
      .prepare('SELECT * FROM repl_pairs ORDER BY name')
      .all() as unknown as ReplPairRow[]
    return rows.map(toReplPairDto)
  }

  getReplPair(id: string): ReplPairDto | null {
    const row = this.ensureDb().prepare('SELECT * FROM repl_pairs WHERE id = ?').get(id) as ReplPairRow | undefined
    return row ? toReplPairDto(row) : null
  }

  /**
   * Credential đã ÁP FALLBACK cho từng đầu: đầu nào khai riêng thì dùng của nó, không thì lấy
   * mặc định của cụm. Gom vào một chỗ để main không phải lặp lại logic fallback ở nhiều lối đo.
   *
   * Mật khẩu chỉ được giải mã ở đây và không bao giờ đi qua IPC — renderer chỉ thấy `hasDbPassword`.
   * User/password rỗng = dùng credential sẵn trên server (~/.my.cnf / unix_socket auth).
   */
  getReplCredentials(id: string): ReplCredentialsResolved {
    const row = this.ensureDb()
      .prepare('SELECT db_user, db_password_enc, master_db_user, master_db_password_enc, replicas_json FROM repl_pairs WHERE id = ?')
      .get(id) as
      | {
          db_user: string | null
          db_password_enc: string | null
          master_db_user: string | null
          master_db_password_enc: string | null
          replicas_json: string
        }
      | undefined
    if (!row) return { cluster: EMPTY_CREDS, master: EMPTY_CREDS, replicas: {} }

    const dek = this.requireDek()
    const dec = (enc: string | null): string => (enc ? (decryptField(dek, enc) ?? '') : '')
    const cluster: ReplCreds = { user: row.db_user ?? '', password: dec(row.db_password_enc) }
    /** Khai riêng = có user HOẶC có mật khẩu; thiếu vế nào thì vế đó lấy của cụm. */
    const resolve = (user: string | null, enc: string | null): ReplCreds =>
      !user && !enc ? cluster : { user: user || cluster.user, password: enc ? dec(enc) : cluster.password }

    const replicas: Record<string, ReplCreds> = {}
    for (const r of parseStoredReplicas(row.replicas_json, 3306)) {
      replicas[r.id] = resolve(r.dbUser || null, r.dbPasswordEnc)
    }
    return { cluster, master: resolve(row.master_db_user, row.master_db_password_enc), replicas }
  }

  saveReplPair(input: ReplPairInput): ReplPairDto {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const now = Date.now()
    const id = input.id ?? randomUUID()

    let existing:
      | { db_password_enc: string | null; master_db_password_enc: string | null; replicas_json: string }
      | undefined
    if (input.id) {
      existing = db
        .prepare('SELECT db_password_enc, master_db_password_enc, replicas_json FROM repl_pairs WHERE id = ?')
        .get(input.id) as typeof existing
      if (!existing) throw new Error('Cụm replication không tồn tại')
    }

    /** undefined = giữ nguyên · null/'' = xoá · chuỗi = đặt mới (cùng semantics host.notes). */
    const mergePassword = (incoming: string | null | undefined, current: string | null): string | null => {
      if (incoming === undefined) return current
      if (incoming === null || incoming === '') return null
      return encryptField(dek, incoming)
    }

    const defaultPort = clampDbPort(input.dbPort)
    // Mật khẩu riêng của slave nằm trong JSON → phải tra bản cũ THEO ID để giữ được khi user sửa
    // những thứ khác mà không nhập lại mật khẩu.
    const previous = new Map(
      parseStoredReplicas(existing?.replicas_json ?? '[]', defaultPort).map((r) => [r.id, r])
    )
    // Slave giữ id cũ khi sửa (để runtime/cảnh báo không bị coi là slave mới), thiếu id thì sinh mới
    const replicas: StoredReplica[] = (input.replicas ?? [])
      .filter((r) => r.hostId)
      .map((r) => {
        const rid = r.id ?? randomUUID()
        return {
          id: rid,
          label: r.label?.trim() ?? '',
          hostId: r.hostId,
          tunnelId: r.tunnelId || null,
          dbPort: clampDbPort(r.dbPort ?? defaultPort),
          dbUser: r.dbUser?.trim() ?? '',
          dbPasswordEnc: mergePassword(r.dbPassword, previous.get(rid)?.dbPasswordEnc ?? null)
        }
      })

    const values = [
      input.name.trim() || 'Cụm không tên',
      input.masterHostId ?? null,
      input.masterTunnelId || null,
      JSON.stringify(replicas),
      defaultPort,
      input.dbUser?.trim() || null,
      mergePassword(input.dbPassword, existing?.db_password_enc ?? null),
      input.masterDbUser?.trim() || null,
      mergePassword(input.masterDbPassword, existing?.master_db_password_enc ?? null),
      input.cliBinary?.trim() || null,
      safeProbeMode(input.probeMode),
      clampPollSec(input.pollIntervalSec),
      input.watchEnabled ? 1 : 0
    ]
    if (input.id) {
      db.prepare(
        `UPDATE repl_pairs SET name=?, master_host_id=?, master_tunnel_id=?, replicas_json=?, db_port=?,
         db_user=?, db_password_enc=?, master_db_user=?, master_db_password_enc=?, cli_binary=?,
         probe_mode=?, poll_interval_sec=?, watch_enabled=?, updated_at=? WHERE id=?`
      ).run(...values, now, id)
    } else {
      db.prepare(
        `INSERT INTO repl_pairs (name, master_host_id, master_tunnel_id, replicas_json, db_port, db_user,
         db_password_enc, master_db_user, master_db_password_enc, cli_binary, probe_mode, poll_interval_sec,
         watch_enabled, created_at, updated_at, id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(...values, now, now, id)
    }
    return this.getReplPair(id)!
  }

  deleteReplPair(id: string): void {
    this.ensureDb().prepare('DELETE FROM repl_pairs WHERE id = ?').run(id)
  }

  // -------------------------------------------------------------------------
  // F59 — Lịch sử so lệch. Tóm tắt ở cột thường, chi tiết mã hoá bằng DEK (tên database/bảng
  // của production là thông tin nhạy cảm). Cùng khuôn với `diagnoses`.
  //
  // CỐ Ý KHÔNG xoá theo cụm khi xoá cụm: lịch sử là thứ dùng để kiểm lại việc vá dữ liệu, mất
  // nó vì lỡ tay xoá cụm là mất đúng cái cần. User xoá tường minh ở tab Lịch sử.
  // -------------------------------------------------------------------------

  /** Trần số bản ghi giữ lại — quét nhiều lần trong ngày là chuyện thường, đừng để phình mãi. */
  private static readonly REPL_RUN_CAP = 200

  saveReplRun(input: ReplRunSaveInput): string {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const id = randomUUID()
    db.prepare(
      `INSERT INTO repl_runs (id, pair_id, pair_name, replica_id, replica_label, master_label, kind,
        table_diffs, column_diffs, index_diffs, var_diffs, checked, mismatches, data_enc, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      input.pairId,
      input.pairName,
      input.replicaId,
      input.replicaLabel,
      input.masterLabel,
      input.kind,
      input.counts.tableDiffs,
      input.counts.columnDiffs,
      input.counts.indexDiffs,
      input.counts.varDiffs,
      input.counts.checked,
      input.counts.mismatches,
      encryptField(dek, JSON.stringify(input.payload)),
      input.createdAt ?? Date.now()
    )
    db.prepare(
      `DELETE FROM repl_runs WHERE id NOT IN (
         SELECT id FROM repl_runs ORDER BY created_at DESC LIMIT ${VaultService.REPL_RUN_CAP})`
    ).run()
    return id
  }

  /** Danh sách KHÔNG giải mã gì — mở tab lịch sử là hiện ngay, kể cả khi vault đang khoá. */
  listReplRuns(pairId?: string, limit = VaultService.REPL_RUN_CAP): ReplRunDto[] {
    const where = pairId ? 'WHERE pair_id = ?' : ''
    const params = pairId ? [pairId, limit] : [limit]
    const rows = this.ensureDb()
      .prepare(
        `SELECT id, pair_id, pair_name, replica_id, replica_label, master_label, kind, table_diffs,
          column_diffs, index_diffs, var_diffs, checked, mismatches, created_at
         FROM repl_runs ${where} ORDER BY created_at DESC LIMIT ?`
      )
      .all(...params) as unknown as ReplRunRow[]
    return rows.map(toReplRunDto)
  }

  getReplRun(id: string): ReplRunDetailDto | null {
    const row = this.ensureDb()
      .prepare(
        `SELECT id, pair_id, pair_name, replica_id, replica_label, master_label, kind, table_diffs,
          column_diffs, index_diffs, var_diffs, checked, mismatches, data_enc, created_at
         FROM repl_runs WHERE id = ?`
      )
      .get(id) as (ReplRunRow & { data_enc: string }) | undefined
    if (!row) return null
    const empty = { tables: [], columns: [], indexes: [], variables: [], rows: [], hasFilters: false, truncated: false }
    // Vault khoá → vẫn trả metadata kèm cờ `locked` để UI nói được lý do, thay vì hiện panel rỗng
    if (!this.dek) return { ...toReplRunDto(row), ...empty, locked: true }
    const raw = decryptField(this.dek, row.data_enc)
    let payload: Partial<ReplRunPayload> | null = null
    try {
      payload = raw ? (JSON.parse(raw) as Partial<ReplRunPayload>) : null
    } catch {
      payload = null
    }
    return {
      ...toReplRunDto(row),
      ...empty,
      ...(payload ?? {}),
      tables: payload?.tables ?? [],
      columns: payload?.columns ?? [],
      indexes: payload?.indexes ?? [],
      variables: payload?.variables ?? [],
      rows: payload?.rows ?? []
    }
  }

  deleteReplRun(id: string): void {
    this.ensureDb().prepare('DELETE FROM repl_runs WHERE id = ?').run(id)
  }

  /** Thiếu `pairId` = xoá sạch. Trả về số bản ghi đã xoá để UI báo con số thật. */
  clearReplRuns(pairId?: string): number {
    const db = this.ensureDb()
    const result = pairId
      ? db.prepare('DELETE FROM repl_runs WHERE pair_id = ?').run(pairId)
      : db.prepare('DELETE FROM repl_runs').run()
    return Number(result.changes ?? 0)
  }

  // -------------------------------------------------------------------------
  // Lịch sử quét bản vá. Cùng khuôn với lịch sử so lệch: tóm tắt ở cột thường, chi tiết mã hoá.
  // -------------------------------------------------------------------------

  /** Mỗi bản ghi có thể vài trăm KB (một máy 1400 CVE) — trần thấp hơn lịch sử so lệch. */
  private static readonly PATCH_SCAN_CAP = 60

  savePatchScan(input: {
    counts: Omit<PatchScanDto, 'id' | 'createdAt' | 'labels'>
    labels: string[]
    results: HostUpdatesDto[]
    labelOf: Record<string, string>
    createdAt?: number
  }): string {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const id = randomUUID()
    const c = input.counts
    db.prepare(
      `INSERT INTO patch_scans (id, hosts, failed, need_patch, packages, security_packages, critical,
        important, moderate, low, labels_json, data_enc, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      c.hosts,
      c.failed,
      c.needPatch,
      c.packages,
      c.securityPackages,
      c.critical,
      c.important,
      c.moderate,
      c.low,
      JSON.stringify(input.labels),
      encryptField(dek, JSON.stringify({ results: input.results, labelOf: input.labelOf })),
      input.createdAt ?? Date.now()
    )
    db.prepare(
      `DELETE FROM patch_scans WHERE id NOT IN (
         SELECT id FROM patch_scans ORDER BY created_at DESC LIMIT ${VaultService.PATCH_SCAN_CAP})`
    ).run()
    return id
  }

  listPatchScans(): PatchScanDto[] {
    const rows = this.ensureDb()
      .prepare(
        `SELECT id, hosts, failed, need_patch, packages, security_packages, critical, important, moderate,
          low, labels_json, created_at FROM patch_scans ORDER BY created_at DESC LIMIT ?`
      )
      .all(VaultService.PATCH_SCAN_CAP) as unknown as PatchScanRow[]
    return rows.map(toPatchScanDto)
  }

  getPatchScan(id: string): PatchScanDetailDto | null {
    const row = this.ensureDb()
      .prepare(
        `SELECT id, hosts, failed, need_patch, packages, security_packages, critical, important, moderate,
          low, labels_json, data_enc, created_at FROM patch_scans WHERE id = ?`
      )
      .get(id) as (PatchScanRow & { data_enc: string }) | undefined
    if (!row) return null
    const base = toPatchScanDto(row)
    // Vault khoá → vẫn trả số liệu kèm cờ `locked` để UI nói được lý do
    if (!this.dek) return { ...base, results: [], labelOf: {}, locked: true }
    type Payload = { results?: HostUpdatesDto[]; labelOf?: Record<string, string> }
    let payload: Payload = {}
    try {
      const raw = decryptField(this.dek, row.data_enc)
      if (raw) payload = JSON.parse(raw) as Payload
    } catch {
      payload = {}
    }
    return { ...base, results: payload.results ?? [], labelOf: payload.labelOf ?? {} }
  }

  deletePatchScan(id: string): void {
    this.ensureDb().prepare('DELETE FROM patch_scans WHERE id = ?').run(id)
  }

  clearPatchScans(): number {
    return Number(this.ensureDb().prepare('DELETE FROM patch_scans').run().changes ?? 0)
  }

  // -------------------------------------------------------------------------
  // Known hosts (TOFU)
  // -------------------------------------------------------------------------

  findKnownHost(host: string, port: number, keyType: string): KnownHostRecord | null {
    const row = this.ensureDb()
      .prepare('SELECT id, host_pattern, key_type, fingerprint_sha256 FROM known_hosts WHERE host_pattern = ? AND key_type = ?')
      .get(hostPattern(host, port), keyType) as
      | { id: string; host_pattern: string; key_type: string; fingerprint_sha256: string }
      | undefined
    if (!row) return null
    return { id: row.id, hostPattern: row.host_pattern, keyType: row.key_type, fingerprintSha256: row.fingerprint_sha256 }
  }

  storeKnownHost(host: string, port: number, keyType: string, fingerprint: string): void {
    const now = Date.now()
    this.ensureDb()
      .prepare(
        `INSERT INTO known_hosts (id, host_pattern, key_type, fingerprint_sha256, first_seen, last_seen)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT (host_pattern, key_type)
         DO UPDATE SET
           -- Vế phải của SET đọc giá trị CŨ của dòng, nên so được fingerprint cũ với mới
           prev_fingerprint = CASE WHEN known_hosts.fingerprint_sha256 <> excluded.fingerprint_sha256
                                   THEN known_hosts.fingerprint_sha256 ELSE known_hosts.prev_fingerprint END,
           changed_at = CASE WHEN known_hosts.fingerprint_sha256 <> excluded.fingerprint_sha256
                             THEN excluded.last_seen ELSE known_hosts.changed_at END,
           fingerprint_sha256 = excluded.fingerprint_sha256,
           last_seen = excluded.last_seen`
      )
      .run(randomUUID(), hostPattern(host, port), keyType, fingerprint, now, now)
  }

  touchKnownHost(host: string, port: number, keyType: string): void {
    this.ensureDb()
      .prepare('UPDATE known_hosts SET last_seen = ? WHERE host_pattern = ? AND key_type = ?')
      .run(Date.now(), hostPattern(host, port), keyType)
  }

  /** F44 — toàn bộ fingerprint đã TOFU, mới thấy gần nhất lên đầu. */
  listKnownHosts(): KnownHostEntry[] {
    const rows = this.ensureDb()
      .prepare(
        `SELECT id, host_pattern, key_type, fingerprint_sha256, first_seen, last_seen, changed_at, prev_fingerprint
         FROM known_hosts ORDER BY last_seen DESC`
      )
      .all() as unknown as Array<{
      id: string
      host_pattern: string
      key_type: string
      fingerprint_sha256: string
      first_seen: number
      last_seen: number
      changed_at: number | null
      prev_fingerprint: string | null
    }>
    return rows.map((r) => ({
      id: r.id,
      hostPattern: r.host_pattern,
      keyType: r.key_type,
      fingerprintSha256: r.fingerprint_sha256,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
      changedAt: r.changed_at ?? null,
      prevFingerprint: r.prev_fingerprint ?? null
    }))
  }

  /**
   * Quên một fingerprint đã TOFU. Lần nối sau host đó sẽ hỏi lại như máy lạ (kind='unknown')
   * thay vì báo mismatch — đúng thứ cần sau khi dựng lại server.
   *
   * Ghi tombstone để việc quên LAN được sang máy khác: không có nó thì máy kia sync về vẫn
   * giữ fingerprint cũ và tiếp tục báo mismatch.
   */
  deleteKnownHost(id: string): void {
    this.ensureDb().prepare('DELETE FROM known_hosts WHERE id = ?').run(id)
    this.tombstone(id, 'known_hosts')
  }

  /** Quên nhiều mục trong MỘT transaction: hoặc quên hết, hoặc không mục nào (không bỏ dở giữa chừng). */
  deleteKnownHosts(ids: readonly string[]): void {
    const db = this.ensureDb()
    db.exec('BEGIN')
    try {
      for (const id of ids) this.deleteKnownHost(id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // -------------------------------------------------------------------------
  // History (Quick Connect)
  // -------------------------------------------------------------------------

  addHistory(target: string, hostId: string | null): void {
    const db = this.ensureDb()
    // 1 target chỉ giữ 1 dòng mới nhất
    db.prepare('DELETE FROM history WHERE target = ?').run(target)
    db.prepare('INSERT INTO history (id, target, host_id, connected_at) VALUES (?,?,?,?)').run(
      randomUUID(),
      target,
      hostId,
      Date.now()
    )
    db.prepare(
      'DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY connected_at DESC LIMIT 50)'
    ).run()
  }

  listHistory(limit = 10): HistoryEntry[] {
    const rows = this.ensureDb()
      .prepare('SELECT id, target, host_id, connected_at FROM history ORDER BY connected_at DESC LIMIT ?')
      .all(limit) as Array<{ id: string; target: string; host_id: string | null; connected_at: number }>
    return rows.map((r) => ({ id: r.id, target: r.target, hostId: r.host_id, connectedAt: r.connected_at }))
  }

  // -------------------------------------------------------------------------
  // AI diagnose history (F48) — steps + conclusion MÃ HOÁ bằng DEK trong data_enc.
  // Giữ tối đa 50 phiên mới nhất. KHÔNG nằm trong sync (log cục bộ).
  // -------------------------------------------------------------------------

  private static readonly DIAGNOSE_CAP = 50
  private static readonly DIAGNOSE_SNIPPET_LEN = 200

  saveDiagnosis(input: AiDiagnoseSaveInput): string {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const id = randomUUID()
    const now = Date.now()
    const dataEnc = encryptField(
      dek,
      JSON.stringify({ steps: input.steps, conclusion: input.conclusion ?? null, error: input.error ?? null })
    )
    db.prepare(
      `INSERT INTO diagnoses (id, host_id, host_label, symptom, status, data_enc, created_at)
       VALUES (?,?,?,?,?,?,?)`
    ).run(id, input.hostId || null, input.hostLabel, input.symptom, input.status, dataEnc, now)
    // Giữ tối đa DIAGNOSE_CAP dòng mới nhất
    db.prepare(
      `DELETE FROM diagnoses WHERE id NOT IN (SELECT id FROM diagnoses ORDER BY created_at DESC LIMIT ${VaultService.DIAGNOSE_CAP})`
    ).run()
    return id
  }

  listDiagnoses(limit = VaultService.DIAGNOSE_CAP): AiDiagnoseRecordDto[] {
    const rows = this.ensureDb()
      .prepare(
        'SELECT id, host_label, symptom, status, data_enc, created_at FROM diagnoses ORDER BY created_at DESC LIMIT ?'
      )
      .all(limit) as Array<{
      id: string
      host_label: string
      symptom: string
      status: string
      data_enc: string
      created_at: number
    }>
    return rows.map((r) => {
      // Vault khoá → không giải mã được, vẫn trả metadata (snippet rỗng, stepCount 0)
      const parsed = this.dek ? this.parseDiagnoseData(r.data_enc) : null
      const conclusion = parsed?.conclusion ?? ''
      const snippet = conclusion.replace(/\s+/g, ' ').trim().slice(0, VaultService.DIAGNOSE_SNIPPET_LEN)
      return {
        id: r.id,
        hostLabel: r.host_label,
        symptom: r.symptom,
        status: r.status as AiDiagnoseRecordDto['status'],
        conclusionSnippet: snippet,
        stepCount: parsed?.steps.length ?? 0,
        createdAt: r.created_at
      }
    })
  }

  getDiagnosis(id: string): AiDiagnoseDetailDto | null {
    const row = this.ensureDb()
      .prepare('SELECT id, host_id, host_label, symptom, status, data_enc, created_at FROM diagnoses WHERE id = ?')
      .get(id) as
      | {
          id: string
          host_id: string | null
          host_label: string
          symptom: string
          status: string
          data_enc: string
          created_at: number
        }
      | undefined
    if (!row) return null
    const parsed = this.parseDiagnoseData(row.data_enc)
    return {
      id: row.id,
      hostId: row.host_id ?? '',
      hostLabel: row.host_label,
      symptom: row.symptom,
      status: row.status as AiDiagnoseDetailDto['status'],
      steps: parsed?.steps ?? [],
      conclusion: parsed?.conclusion ?? undefined,
      error: parsed?.error ?? undefined,
      createdAt: row.created_at
    }
  }

  deleteDiagnosis(id: string): void {
    this.ensureDb().prepare('DELETE FROM diagnoses WHERE id = ?').run(id)
  }

  private parseDiagnoseData(
    enc: string
  ): { steps: AiDiagnoseStepDto[]; conclusion: string | null; error: string | null } | null {
    const raw = decryptField(this.requireDek(), enc)
    if (!raw) return null
    try {
      const data = JSON.parse(raw) as {
        steps?: AiDiagnoseStepDto[]
        conclusion?: string | null
        error?: string | null
      }
      return { steps: data.steps ?? [], conclusion: data.conclusion ?? null, error: data.error ?? null }
    } catch {
      return null
    }
  }

  // -------------------------------------------------------------------------
  // Trợ lý AI — lịch sử cuộc trò chuyện (vault v20). Tiêu đề + nội dung mã hoá bằng DEK.
  // Lưu đè theo id sau mỗi lượt trả lời; giữ tối đa 50 cuộc mới nhất. KHÔNG nằm trong sync.
  // -------------------------------------------------------------------------

  static readonly AI_CHAT_CAP = 50
  private static readonly AI_CHAT_TITLE_MAX = 200

  saveAiChat(input: AiChatSaveInput): void {
    const id = typeof input.id === 'string' ? input.id.trim() : ''
    if (!id || id.length > 100) throw new Error('Invalid chat id')
    if (!Array.isArray(input.messages)) throw new Error('Invalid chat messages')
    const db = this.ensureDb()
    const dek = this.requireDek()
    const now = Date.now()
    const title = String(input.title ?? '').slice(0, VaultService.AI_CHAT_TITLE_MAX)
    const labels = Array.isArray(input.hostLabels) ? input.hostLabels.filter((l) => typeof l === 'string').slice(0, 50) : []
    db.prepare(
      `INSERT INTO ai_chats (id, title_enc, host_labels, message_count, data_enc, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         title_enc = excluded.title_enc, host_labels = excluded.host_labels,
         message_count = excluded.message_count, data_enc = excluded.data_enc, updated_at = excluded.updated_at`
    ).run(
      id,
      encryptField(dek, title),
      JSON.stringify(labels),
      input.messages.length,
      encryptField(dek, JSON.stringify({ messages: input.messages })),
      now,
      now
    )
    db.prepare(
      `DELETE FROM ai_chats WHERE id NOT IN (SELECT id FROM ai_chats ORDER BY updated_at DESC LIMIT ${VaultService.AI_CHAT_CAP})`
    ).run()
  }

  listAiChats(limit = VaultService.AI_CHAT_CAP): AiChatRecordDto[] {
    const dek = this.requireDek()
    const rows = this.ensureDb()
      .prepare('SELECT id, title_enc, host_labels, message_count, updated_at FROM ai_chats ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as Array<{ id: string; title_enc: string; host_labels: string; message_count: number; updated_at: number }>
    return rows.map((r) => ({
      id: r.id,
      title: decryptField(dek, r.title_enc) ?? '',
      hostLabels: parseLabels(r.host_labels),
      messageCount: r.message_count,
      updatedAt: r.updated_at
    }))
  }

  getAiChat(id: string): AiChatDetailDto | null {
    const dek = this.requireDek()
    const row = this.ensureDb()
      .prepare('SELECT id, title_enc, host_labels, data_enc, created_at, updated_at FROM ai_chats WHERE id = ?')
      .get(id) as
      | { id: string; title_enc: string; host_labels: string; data_enc: string; created_at: number; updated_at: number }
      | undefined
    if (!row) return null
    let messages: AiChatMessageDto[] = []
    const raw = decryptField(dek, row.data_enc)
    if (raw) {
      try {
        const data = JSON.parse(raw) as { messages?: unknown }
        if (Array.isArray(data.messages)) messages = data.messages as AiChatMessageDto[]
      } catch {
        /* bản ghi hỏng → mở ra rỗng, không làm sập danh sách */
      }
    }
    return {
      id: row.id,
      title: decryptField(dek, row.title_enc) ?? '',
      hostLabels: parseLabels(row.host_labels),
      messages,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  deleteAiChat(id: string): void {
    this.ensureDb().prepare('DELETE FROM ai_chats WHERE id = ?').run(id)
  }

  // -------------------------------------------------------------------------
  // Kỹ năng AI (vault v28) — logic ở `agent/skillStore.ts`; vault chỉ cấp DB + DEK. Vault khoá thì
  // mọi thao tác ném (requireDek), như lịch sử chat.
  // -------------------------------------------------------------------------

  private skillStore: AgentSkillStore | null = null

  get agentSkills(): AgentSkillStore {
    this.skillStore ??= new AgentSkillStore(
      () => this.ensureDb(),
      () => this.requireDek()
    )
    return this.skillStore
  }

  // Báo cáo hằng ngày (vault v29) — logic ở `dailyReport/store.ts`. Vault khoá thì ném.
  private dailyReportStore: DailyReportStore | null = null

  get dailyReports(): DailyReportStore {
    this.dailyReportStore ??= new DailyReportStore(
      () => this.ensureDb(),
      () => this.requireDek()
    )
    return this.dailyReportStore
  }

  // Kiểm tra định kỳ của plugin (vault v31) — logic ở `plugins/v2/checkStore.ts`. Đọc lịch và ghi lượt bỏ
  // được cả lúc vault khoá; nội dung vấn đề thì không.
  private pluginCheckStore: PluginCheckStore | null = null

  get pluginChecks(): PluginCheckStore {
    this.pluginCheckStore ??= new PluginCheckStore(
      () => this.ensureDb(),
      () => this.requireDek()
    )
    return this.pluginCheckStore
  }

  // -------------------------------------------------------------------------
  // Plugin v2 — kho dữ liệu riêng của từng plugin (vault v25). Giá trị là JSON mã hoá bằng DEK,
  // khoá để trần. Vault khoá thì mọi thao tác ném (plugin nhận "vault-locked"), kể cả xoá/liệt kê:
  // kho của plugin hoặc mở hẳn hoặc không, để plugin không thấy một kho "rỗng" giả.
  // -------------------------------------------------------------------------

  pluginDataGet(pluginId: string, key: string): unknown {
    const dek = this.requireDek()
    const row = this.ensureDb().prepare('SELECT value_enc FROM plugin_data WHERE plugin_id = ? AND key = ?').get(pluginId, key) as
      | { value_enc: string }
      | undefined
    if (!row) return undefined
    const raw = decryptField(dek, row.value_enc)
    if (raw === null) return undefined
    try {
      return JSON.parse(raw) as unknown
    } catch {
      return undefined
    }
  }

  pluginDataSet(pluginId: string, key: string, value: unknown): void {
    const dek = this.requireDek()
    const json = JSON.stringify(value)
    if (json === undefined) throw new Error('Plugin value is not JSON')
    const size = Buffer.byteLength(json, 'utf8')
    const db = this.ensureDb()
    const others = db
      .prepare('SELECT COALESCE(SUM(size), 0) AS total, COUNT(*) AS n FROM plugin_data WHERE plugin_id = ? AND key <> ?')
      .get(pluginId, key) as { total: number; n: number }
    if (others.total + size > PLUGIN_STORAGE_MAX_BYTES) {
      throw new PluginStorageQuotaError(`Kho của plugin vượt ${PLUGIN_STORAGE_MAX_BYTES / 1024 / 1024} MiB`)
    }
    if (others.n + 1 > PLUGIN_STORAGE_MAX_KEYS) throw new PluginStorageQuotaError(`Kho của plugin vượt ${PLUGIN_STORAGE_MAX_KEYS} khoá`)
    db.prepare(
      `INSERT INTO plugin_data (plugin_id, key, value_enc, size, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT(plugin_id, key) DO UPDATE SET value_enc = excluded.value_enc, size = excluded.size, updated_at = excluded.updated_at`
    ).run(pluginId, key, encryptField(dek, json), size, Date.now())
  }

  pluginDataDelete(pluginId: string, key: string): void {
    this.requireDek()
    this.ensureDb().prepare('DELETE FROM plugin_data WHERE plugin_id = ? AND key = ?').run(pluginId, key)
  }

  /** Khoá theo thứ tự tên. Lọc tiền tố bằng JS: `_` là ký tự đại diện của LIKE, so bằng LIKE sẽ khớp sai. */
  pluginDataKeys(pluginId: string, prefix: string | null): string[] {
    this.requireDek()
    const rows = this.ensureDb().prepare('SELECT key FROM plugin_data WHERE plugin_id = ? ORDER BY key').all(pluginId) as Array<{ key: string }>
    const keys = rows.map((r) => r.key)
    return prefix ? keys.filter((k) => k.startsWith(prefix)) : keys
  }

  /** Gỡ plugin → xoá sạch kho của nó. */
  pluginDataClear(pluginId: string): void {
    this.requireDek()
    this.ensureDb().prepare('DELETE FROM plugin_data WHERE plugin_id = ?').run(pluginId)
  }

  // -------------------------------------------------------------------------
  // Plugin v2 — bí mật của phân phối (vault v26): mã kích hoạt, token GitHub, khoá nội dung.
  // Chỉ main đọc; không có đường nào đưa giá trị ra renderer hay plugin.
  // -------------------------------------------------------------------------

  pluginSecretGet(scope: PluginSecretScope, key: string): string | null {
    const dek = this.requireDek()
    const row = this.ensureDb().prepare('SELECT value_enc FROM plugin_secrets WHERE scope = ? AND key = ?').get(scope, key) as
      | { value_enc: string }
      | undefined
    return row ? decryptField(dek, row.value_enc) : null
  }

  pluginSecretSet(scope: PluginSecretScope, key: string, value: string): void {
    const dek = this.requireDek()
    this.ensureDb()
      .prepare(
        `INSERT INTO plugin_secrets (scope, key, value_enc, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(scope, key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at`
      )
      .run(scope, key, encryptField(dek, value), Date.now())
  }

  pluginSecretDelete(scope: PluginSecretScope, key: string): void {
    this.requireDek()
    this.ensureDb().prepare('DELETE FROM plugin_secrets WHERE scope = ? AND key = ?').run(scope, key)
  }

  pluginSecretKeys(scope: PluginSecretScope): string[] {
    this.requireDek()
    const rows = this.ensureDb().prepare('SELECT key FROM plugin_secrets WHERE scope = ? ORDER BY key').all(scope) as Array<{ key: string }>
    return rows.map((r) => r.key)
  }

  // -------------------------------------------------------------------------
  // F24 — lịch sử LỆNH theo host (vault v19).
  //
  // Nội dung lệnh mã hoá bằng DEK; metadata (host, exit code, thời lượng, mốc giờ) để cột
  // thường để lọc/xếp được mà không phải giải mã cả bảng. KHÔNG nằm trong sync — xem ghi chú
  // ở migration v19. Cap toàn cục để một fleet gõ nhiều năm không làm phình vault.
  // -------------------------------------------------------------------------

  /** Trần số dòng giữ lại. 5000 lệnh đủ cho nhiều tháng làm việc mà vault vẫn nhỏ. */
  private static readonly CMD_HISTORY_CAP = 5000

  addCommandHistory(input: {
    hostId: string | null
    hostLabel: string
    command: string
    exitCode: number | null
    durationMs: number
    startedAt: number
    /** Lệnh đã bị che một phần → không chạy lại nguyên văn được. */
    redacted?: boolean
  }, prune = true): string {
    const db = this.ensureDb()
    const dek = this.requireDek()
    const id = randomUUID()
    db.prepare(
      `INSERT INTO command_history (id, host_id, host_label, command_enc, exit_code, duration_ms, started_at, redacted)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(
      id,
      input.hostId,
      input.hostLabel,
      encryptField(dek, input.command),
      input.exitCode,
      input.durationMs,
      input.startedAt,
      input.redacted === true ? 1 : 0
    )
    if (prune) this.pruneCommandHistory()
    return id
  }

  /**
   * Cắt bảng về đúng trần. Tách riêng và có ĐẾM TRƯỚC vì câu `NOT IN (SELECT … LIMIT 5000)`
   * buộc SQLite dựng danh sách 5000 id rồi soi từng dòng — không index nào giúp được. Chạy nó
   * sau *mỗi* lệnh user gõ (và × N pane khi broadcast) là công vô ích trên đường nóng: đếm
   * trước bằng index thì gần như mọi lần chỉ tốn một câu COUNT.
   */
  private pruneCommandHistory(): void {
    const db = this.ensureDb()
    const row = db.prepare('SELECT COUNT(*) AS n FROM command_history').get() as { n: number }
    if (Number(row.n) <= VaultService.CMD_HISTORY_CAP) return
    db.prepare(
      `DELETE FROM command_history WHERE id NOT IN (
         SELECT id FROM command_history ORDER BY started_at DESC LIMIT ${VaultService.CMD_HISTORY_CAP}
       )`
    ).run()
  }

  /**
   * Đọc lịch sử lệnh. `hostId` = null → mọi host (ô tìm mở ra là thấy tất cả, vì lệnh cần tìm
   * thường được gõ ở một máy *khác* cùng vai trò).
   *
   * Dòng nào giải mã không được thì BỎ chứ không trả chuỗi rỗng: một dòng trống trong danh sách
   * chạy lại được là mời người ta bấm vào cái không có nội dung.
   */
  listCommandHistory(options: { hostId?: string | null; limit?: number } = {}): CommandHistoryEntry[] {
    const limit = options.limit ?? VaultService.CMD_HISTORY_CAP
    const hostId = options.hostId ?? null
    const db = this.ensureDb()
    const columns = 'id, host_id, host_label, command_enc, exit_code, duration_ms, started_at, redacted'
    // Hai câu tách rời chứ không nối mảng tham số động: nối mảng làm TS mất kiểu SQLInputValue,
    // và một `undefined` lọt vào `.all()` là lỗi lúc chạy chứ không phải lúc dịch.
    const rows = (
      hostId === null
        ? db.prepare(`SELECT ${columns} FROM command_history ORDER BY started_at DESC LIMIT ?`).all(limit)
        : db
            .prepare(
              `SELECT ${columns} FROM command_history WHERE host_id = ? ORDER BY started_at DESC LIMIT ?`
            )
            .all(hostId, limit)
    ) as Array<{
      id: string
      host_id: string | null
      host_label: string
      command_enc: string
      exit_code: number | null
      duration_ms: number
      started_at: number
      redacted: number
    }>
    const dek = this.requireDek()
    const out: CommandHistoryEntry[] = []
    for (const row of rows) {
      const command = decryptField(dek, row.command_enc)
      if (!command) continue
      out.push({
        id: row.id,
        hostId: row.host_id,
        hostLabel: row.host_label,
        command,
        exitCode: row.exit_code,
        durationMs: row.duration_ms,
        startedAt: row.started_at,
        redacted: row.redacted === 1
      })
    }
    return out
  }

  deleteCommandHistory(id: string): void {
    this.ensureDb().prepare('DELETE FROM command_history WHERE id = ?').run(id)
  }

  /** Xoá sạch lịch sử lệnh — `hostId` cho phép xoá của đúng một máy. */
  clearCommandHistory(hostId?: string | null): number {
    const db = this.ensureDb()
    const result =
      hostId === undefined || hostId === null
        ? db.prepare('DELETE FROM command_history').run()
        : db.prepare('DELETE FROM command_history WHERE host_id = ?').run(hostId)
    return Number(result.changes ?? 0)
  }

  /**
   * Nhập từ file xuất. Trả số dòng thật sự thêm vào.
   *
   * Chống trùng theo (host_id, command, started_at) — nhập lại đúng file vừa xuất phải là
   * không-làm-gì, không phải nhân đôi lịch sử. Không thể so bằng SQL trên `command_enc` (mỗi
   * lần mã hoá ra chuỗi khác vì nonce khác), nên khoá trùng dựng từ bản đã giải mã trong bộ nhớ.
   */
  importCommandHistory(
    // `redacted` tuỳ chọn: file do bản trước sinh ra không có cột này, và một bản nhập từ đó
    // phải chạy được chứ không phải đỏ vì thiếu một cờ.
    entries: readonly (Omit<CommandHistoryEntry, 'id' | 'redacted'> & { redacted?: boolean })[]
  ): number {
    const existing = new Set(
      this.listCommandHistory().map((e) => `${e.hostId ?? ''}\u001f${e.startedAt}\u001f${e.command}`)
    )
    const db = this.ensureDb()
    let added = 0
    // MỘT transaction cho cả lô, và prune đúng MỘT lần ở cuối. Không có hai điều đó thì nhập
    // một file 5000 dòng = 5000 lần quét toàn bảng, đồng bộ trong main process (node:sqlite là
    // synchronous) → cửa sổ đóng băng; và một lỗi giữa đường để lại bản nhập nửa vời.
    db.exec('BEGIN')
    try {
      for (const entry of entries) {
        const key = `${entry.hostId ?? ''}\u001f${entry.startedAt}\u001f${entry.command}`
        if (existing.has(key)) continue
        existing.add(key)
        this.addCommandHistory(entry, false)
        added += 1
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    this.pruneCommandHistory()
    return added
  }

  // -------------------------------------------------------------------------
  // Sync config (lưu trong meta — không bí mật)
  // -------------------------------------------------------------------------

  getSyncConfig(): SyncConfig | null {
    const raw = this.readMeta('sync_config')
    if (!raw) return null
    const parsed = JSON.parse(raw) as SyncConfig & {
      // hình dạng cũ (≤ v0.2.14): một kênh duy nhất, field nằm phẳng ở gốc
      backend?: string
      folderPath?: string
      saltB64?: string
      gdriveFileId?: string
      seenRemoteAt?: number
    }
    if (Array.isArray(parsed.channels)) return { channels: parsed.channels, autoMinutes: parsed.autoMinutes }
    if (typeof parsed.backend !== 'string' || typeof parsed.saltB64 !== 'string') return null
    // Migration lười một-kênh → danh sách. Id CỐ ĐỊNH 'legacy' để main còn tìm được file
    // sync key cũ (vault-sync-key.bin) của kênh này. Ghi lại luôn để chỉ chuyển một lần.
    const migrated: SyncConfig = {
      channels: [
        {
          id: LEGACY_SYNC_CHANNEL_ID,
          backend: parsed.backend,
          folderPath: parsed.folderPath ?? '',
          saltB64: parsed.saltB64,
          gdriveFileId: parsed.gdriveFileId,
          seenRemoteAt: parsed.seenRemoteAt
        }
      ],
      autoMinutes: parsed.autoMinutes
    }
    this.setSyncConfig(migrated)
    return migrated
  }

  setSyncConfig(config: SyncConfig): void {
    this.writeMeta('sync_config', JSON.stringify(config))
  }

  clearSyncConfig(): void {
    this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run('sync_config')
  }

  // -------------------------------------------------------------------------
  // AI config (provider/model/baseUrl trong meta; api key MÃ HOÁ bằng DEK)
  // -------------------------------------------------------------------------

  getAiConfig(): { provider: string; model: string; baseUrl: string; hasApiKey: boolean } | null {
    const raw = this.readMeta('ai_config')
    if (!raw) return null
    const cfg = JSON.parse(raw) as { provider: string; model: string; baseUrl: string }
    return { ...cfg, hasApiKey: this.readMeta('ai_api_key') !== null }
  }

  /** API key thật để gọi AI — chỉ dùng trong main process. */
  getAiApiKey(): string | undefined {
    const enc = this.readMeta('ai_api_key')
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  /** apiKey: undefined = giữ nguyên, '' = xoá, string = đặt mới. */
  setAiConfig(input: { provider: string; model: string; baseUrl: string; apiKey?: string }): void {
    this.writeMeta('ai_config', JSON.stringify({ provider: input.provider, model: input.model, baseUrl: input.baseUrl }))
    if (input.apiKey === '') {
      this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run('ai_api_key')
    } else if (typeof input.apiKey === 'string') {
      this.writeMeta('ai_api_key', encryptField(this.requireDek(), input.apiKey))
    }
  }

  // -------------------------------------------------------------------------
  // Bí mật theo KÊNH sync (mật khẩu WebDAV, secret key S3…) — mã hoá DEK trong meta
  // 'sync_secret:<channelId>'. Generic theo channelId để thêm backend mới không phải
  // thêm method; xoá kênh thì PHẢI gọi delete để không để lại bí mật mồ côi.
  // -------------------------------------------------------------------------

  getSyncChannelSecret(channelId: string): string | undefined {
    const enc = this.readMeta(`sync_secret:${channelId}`)
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  setSyncChannelSecret(channelId: string, secret: string): void {
    this.writeMeta(`sync_secret:${channelId}`, encryptField(this.requireDek(), secret))
  }

  deleteSyncChannelSecret(channelId: string): void {
    this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run(`sync_secret:${channelId}`)
  }

  // -------------------------------------------------------------------------
  // Cloud import (F05 — AWS/GCP/Azure): danh bạ 'cloud_accounts' là JSON thường
  // (label/provider/config KHÔNG bí mật: region, project id…), credentials mã hoá DEK
  // ở 'cloud_secret:<id>' — cùng khuôn do_accounts/do_token của DigitalOcean.
  // -------------------------------------------------------------------------

  listCloudAccounts(): Array<{ id: string; label: string; provider: string; config: Record<string, string> }> {
    const raw = this.readMeta('cloud_accounts')
    return raw
      ? (JSON.parse(raw) as Array<{ id: string; label: string; provider: string; config: Record<string, string> }>)
      : []
  }

  /** secretJson: undefined = giữ nguyên, chuỗi = đặt mới (JSON credentials theo provider). */
  saveCloudAccount(input: {
    id?: string
    label: string
    provider: string
    config: Record<string, string>
    secretJson?: string
  }): { id: string; label: string; provider: string; config: Record<string, string> } {
    const accounts = this.listCloudAccounts()
    const id = input.id ?? randomUUID()
    const record = { id, label: input.label.trim() || input.provider, provider: input.provider, config: input.config }
    const idx = accounts.findIndex((a) => a.id === id)
    if (idx >= 0) accounts[idx] = record
    else accounts.push(record)
    this.writeMeta('cloud_accounts', JSON.stringify(accounts))
    if (typeof input.secretJson === 'string' && input.secretJson !== '') {
      this.writeMeta(`cloud_secret:${id}`, encryptField(this.requireDek(), input.secretJson))
    }
    return record
  }

  deleteCloudAccount(id: string): void {
    const accounts = this.listCloudAccounts().filter((a) => a.id !== id)
    this.writeMeta('cloud_accounts', JSON.stringify(accounts))
    this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run(`cloud_secret:${id}`)
  }

  /** Credentials thật (JSON) — chỉ dùng trong main process, không bao giờ qua IPC. */
  getCloudSecret(id: string): string | undefined {
    const enc = this.readMeta(`cloud_secret:${id}`)
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  // -------------------------------------------------------------------------
  // DigitalOcean import (F05) — NHIỀU tài khoản: danh bạ {id, label} là JSON thường
  // trong meta ('do_accounts'), token MỖI tài khoản mã hoá DEK ở 'do_token:<id>'
  // (cùng khuôn ai_api_key). v0.2.13 chỉ lưu được MỘT token ở khoá 'do_token' —
  // lần đọc đầu tiên chuyển nó thành tài khoản "DigitalOcean" trong danh bạ.
  // -------------------------------------------------------------------------

  listDoAccounts(): Array<{ id: string; label: string }> {
    this.migrateLegacyDoToken()
    const raw = this.readMeta('do_accounts')
    return raw ? (JSON.parse(raw) as Array<{ id: string; label: string }>) : []
  }

  /** token: undefined/'' = giữ token cũ (đổi tên tài khoản), chuỗi khác rỗng = đặt mới. */
  saveDoAccount(input: { id?: string; label: string; token?: string }): { id: string; label: string } {
    const accounts = this.listDoAccounts()
    const id = input.id ?? randomUUID()
    const label = input.label.trim() || 'DigitalOcean'
    const existing = accounts.find((a) => a.id === id)
    if (existing) existing.label = label
    else accounts.push({ id, label })
    this.writeMeta('do_accounts', JSON.stringify(accounts))
    if (typeof input.token === 'string' && input.token !== '') {
      this.writeMeta(`do_token:${id}`, encryptField(this.requireDek(), input.token))
    }
    return { id, label }
  }

  deleteDoAccount(id: string): void {
    const accounts = this.listDoAccounts().filter((a) => a.id !== id)
    this.writeMeta('do_accounts', JSON.stringify(accounts))
    this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run(`do_token:${id}`)
  }

  /** Token thật để gọi API — chỉ dùng trong main process, không bao giờ qua IPC. */
  getDoToken(accountId: string): string | undefined {
    this.migrateLegacyDoToken()
    const enc = this.readMeta(`do_token:${accountId}`)
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  // -------------------------------------------------------------------------
  // Google Drive sync — refresh token MÃ HOÁ bằng DEK trong meta (khuôn ai_api_key),
  // email tài khoản là JSON thường (không bí mật, chỉ để hiển thị "đang kết nối ai")
  // -------------------------------------------------------------------------

  getGdriveEmail(): string | null {
    const raw = this.readMeta('gdrive_account')
    if (!raw) return null
    try {
      const data = JSON.parse(raw) as { email?: unknown }
      return typeof data.email === 'string' ? data.email : null
    } catch {
      return null
    }
  }

  hasGdriveToken(): boolean {
    return this.readMeta('gdrive_refresh_token') !== null
  }

  /** Refresh token thật — chỉ dùng trong main process, không bao giờ qua IPC. */
  getGdriveRefreshToken(): string | undefined {
    const enc = this.readMeta('gdrive_refresh_token')
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  setGdriveAuth(refreshToken: string, email: string | null): void {
    this.writeMeta('gdrive_refresh_token', encryptField(this.requireDek(), refreshToken))
    this.writeMeta('gdrive_account', JSON.stringify({ email }))
  }

  clearGdriveAuth(): void {
    const db = this.ensureDb()
    db.prepare('DELETE FROM meta WHERE key = ?').run('gdrive_refresh_token')
    db.prepare('DELETE FROM meta WHERE key = ?').run('gdrive_account')
    db.prepare('DELETE FROM meta WHERE key = ?').run('gdrive_avatar')
  }

  /**
   * Ảnh đại diện của tài khoản Google, dạng data URI đã kiểm (`avatarDataUri`). JSON thường như
   * email: đọc được lúc vault còn khoá (thanh trạng thái hỏi lúc boot), và ảnh đại diện vốn là
   * thứ Google hiện công khai. `dataUri: null` = đã hỏi, tài khoản không có ảnh → khỏi hỏi lại liên tục.
   */
  getGdriveAvatar(): { dataUri: string | null; photoLink: string | null; checkedAt: number } | null {
    const raw = this.readMeta('gdrive_avatar')
    if (!raw) return null
    try {
      const data = JSON.parse(raw) as { dataUri?: unknown; photoLink?: unknown; checkedAt?: unknown; fetchedAt?: unknown }
      const dataUri = typeof data.dataUri === 'string' && data.dataUri.startsWith('data:image/') ? data.dataUri : null
      // `fetchedAt`: tên cũ của `checkedAt` (bản dev trước) — đọc được để khỏi tải lại vô cớ
      const checkedAt = typeof data.checkedAt === 'number' ? data.checkedAt : typeof data.fetchedAt === 'number' ? data.fetchedAt : 0
      return { dataUri, photoLink: typeof data.photoLink === 'string' ? data.photoLink : null, checkedAt }
    } catch {
      return null
    }
  }

  /** `photoLink` = link ảnh lúc tải: lần kiểm sau link y hệt thì khỏi tải lại ảnh. */
  setGdriveAvatar(dataUri: string | null, photoLink: string | null, checkedAt = Date.now()): void {
    this.writeMeta('gdrive_avatar', JSON.stringify({ dataUri, photoLink, checkedAt }))
  }

  // -------------------------------------------------------------------------
  // Điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md). Khoá công khai của desktop là JSON
  // thường; khoá RIÊNG, danh sách thiết bị (có bản băm PIN) và tunnel token đều MÃ HOÁ DEK.
  // Meta không nằm trong snapshot sync → thiết bị đã ghép thuộc về ĐÚNG máy này, không lan
  // sang máy khác (mỗi máy một khoá desktop riêng, điện thoại ghim khoá đó).
  // -------------------------------------------------------------------------

  getRemoteIdentity(): { publicKey: string; privateKeyPkcs8: string } | null {
    const publicKey = this.readMeta('remote_identity_pub')
    const enc = this.readMeta('remote_identity_key')
    if (!publicKey || !enc) return null
    const privateKeyPkcs8 = decryptField(this.requireDek(), enc)
    return privateKeyPkcs8 ? { publicKey, privateKeyPkcs8 } : null
  }

  setRemoteIdentity(publicKey: string, privateKeyPkcs8: string): void {
    this.writeMeta('remote_identity_key', encryptField(this.requireDek(), privateKeyPkcs8))
    this.writeMeta('remote_identity_pub', publicKey)
  }

  getRemoteDevicesJson(): string | null {
    const enc = this.readMeta('remote_devices')
    return enc ? decryptField(this.requireDek(), enc) : null
  }

  setRemoteDevicesJson(json: string): void {
    this.writeMeta('remote_devices', encryptField(this.requireDek(), json))
  }

  hasRemoteTunnelToken(): boolean {
    return this.readMeta('remote_tunnel_token') !== null
  }

  /** Token thật của Cloudflare Tunnel — chỉ dùng trong main process, không bao giờ qua IPC. */
  getRemoteTunnelToken(): string | undefined {
    const enc = this.readMeta('remote_tunnel_token')
    if (!enc) return undefined
    return decryptField(this.requireDek(), enc) ?? undefined
  }

  /** '' = xoá. */
  setRemoteTunnelToken(token: string): void {
    if (token === '') this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run('remote_tunnel_token')
    else this.writeMeta('remote_tunnel_token', encryptField(this.requireDek(), token))
  }

  /**
   * v0.2.13 → v0.2.14: token đơn ở 'do_token' thành tài khoản đầu tiên của danh bạ.
   * Blob mã hoá chuyển NGUYÊN TRẠNG sang khoá mới (không giải mã nên không cần DEK).
   * Nằm ở meta chứ không phải bảng nên không vào mảng MIGRATIONS của schema.
   */
  private migrateLegacyDoToken(): void {
    const legacy = this.readMeta('do_token')
    if (legacy === null) return
    const raw = this.readMeta('do_accounts')
    const accounts = raw ? (JSON.parse(raw) as Array<{ id: string; label: string }>) : []
    const id = randomUUID()
    accounts.push({ id, label: 'DigitalOcean' })
    this.writeMeta('do_accounts', JSON.stringify(accounts))
    this.writeMeta(`do_token:${id}`, legacy)
    this.ensureDb().prepare('DELETE FROM meta WHERE key = ?').run('do_token')
  }

  // -------------------------------------------------------------------------
  // Snapshot cho sync E2EE (chứa secret ĐÃ GIẢI MÃ — chỉ dùng trong main process)
  // -------------------------------------------------------------------------

  /** Xuất toàn bộ bản ghi đồng bộ được + secret đã giải mã + tombstones. */
  exportSnapshot(): SyncSnapshot {
    const dek = this.requireDek()
    const db = this.ensureDb()
    const all = (sql: string): Record<string, unknown>[] => db.prepare(sql).all() as Record<string, unknown>[]
    const dec = (v: unknown): string | null => (v ? (decryptField(dek, v as string) ?? null) : null)

    return {
      version: 1,
      groups: all('SELECT * FROM groups').map((r) => ({ ...r, env_plain: dec(r.env_enc), env_enc: undefined })),
      keys: all('SELECT * FROM keys').map((r) => ({
        ...r,
        private_key_plain: dec(r.private_key_enc),
        passphrase_plain: dec(r.passphrase_enc),
        private_key_enc: undefined,
        passphrase_enc: undefined
      })),
      hosts: all('SELECT * FROM hosts').map((r) => ({
        ...r,
        password_plain: dec(r.password_enc),
        env_plain: dec(r.env_enc),
        login_script_plain: dec(r.login_script_enc),
        notes_plain: dec(r.notes_enc),
        totp_plain: dec(r.totp_enc),
        password_enc: undefined,
        env_enc: undefined,
        login_script_enc: undefined,
        notes_enc: undefined,
        totp_enc: undefined
      })),
      snippets: all('SELECT * FROM snippets'),
      tunnels: all('SELECT * FROM tunnels'),
      knownHosts: all('SELECT * FROM known_hosts'),
      tombstones: (all('SELECT * FROM tombstones') as Array<{ record_id: string; table_name: string; deleted_at: number }>).map(
        (t) => ({ recordId: t.record_id, table: t.table_name, deletedAt: t.deleted_at })
      )
    }
  }

  /**
   * Merge snapshot remote vào local theo Last-Write-Wins (so updated_at) + tombstones.
   * Secret được mã hoá lại bằng DEK local. Trả về số bản ghi đã thay đổi.
   */
  importSnapshot(remote: SyncSnapshot): number {
    const dek = this.requireDek()
    const db = this.ensureDb()
    let changed = 0
    const enc = (v: string | null | undefined): string | null => (v ? encryptField(dek, v) : null)

    // Tombstones: gom cả 2 phía, áp dụng cái mới nhất
    const localTomb = new Map<string, number>()
    for (const t of db.prepare('SELECT record_id, deleted_at FROM tombstones').all() as Array<{
      record_id: string
      deleted_at: number
    }>) {
      localTomb.set(t.record_id, t.deleted_at)
    }
    const remoteTomb = new Map(remote.tombstones.map((t) => [t.recordId, t.deletedAt]))
    const tombAt = (id: string): number => Math.max(localTomb.get(id) ?? 0, remoteTomb.get(id) ?? 0)

    db.exec('BEGIN')
    try {
      // Upsert từng bảng nếu remote mới hơn local VÀ mới hơn tombstone
      const upsertRow = (
        table: string,
        idCol: string,
        tsCol: string,
        row: Record<string, unknown>,
        cols: string[]
      ): void => {
        const id = row[idCol] as string
        const remoteTs = Number(row[tsCol] ?? 0)
        if (remoteTs <= tombAt(id)) return // đã bị xoá ở đâu đó muộn hơn → bỏ
        const localRow = db.prepare(`SELECT ${tsCol} FROM ${table} WHERE ${idCol} = ?`).get(id) as
          | Record<string, number>
          | undefined
        if (localRow && Number(localRow[tsCol] ?? 0) >= remoteTs) return // local mới hơn → giữ
        const placeholders = cols.map(() => '?').join(',')
        const updates = cols.filter((c) => c !== idCol).map((c) => `${c}=excluded.${c}`).join(',')
        db.prepare(
          `INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders})
           ON CONFLICT(${idCol}) DO UPDATE SET ${updates}`
        ).run(...cols.map((c) => coerceSql(row[c])))
        changed += 1
      }

      for (const g of remote.groups) {
        // Snapshot từ máy cũ (trước v11) không có 'color' → null
        upsertRow('groups', 'id', 'updated_at', { ...g, env_enc: enc(g.env_plain as string), color: g.color ?? null }, [
          'id', 'parent_id', 'name', 'sort_order', 'username', 'auth_type', 'key_id', 'env_enc',
          'startup_snippet_id', 'jump_chain', 'color', 'production', 'created_at', 'updated_at'
        ])
      }
      for (const k of remote.keys) {
        upsertRow(
          'keys', 'id', 'updated_at',
          { ...k, private_key_enc: enc(k.private_key_plain as string), passphrase_enc: enc(k.passphrase_plain as string) },
          ['id', 'label', 'key_type', 'public_key', 'private_key_enc', 'passphrase_enc', 'source', 'created_at', 'updated_at']
        )
      }
      for (const h of remote.hosts) {
        upsertRow(
          'hosts', 'id', 'updated_at',
          {
            ...h,
            password_enc: enc(h.password_plain as string),
            env_enc: enc(h.env_plain as string),
            login_script_enc: enc(h.login_script_plain as string),
            notes_enc: enc(h.notes_plain as string),
            totp_enc: enc(h.totp_plain as string),
            // Snapshot từ máy cũ (trước v9) không có 'tmux' → mặc định 0 (cột NOT NULL)
            tmux: h.tmux ?? 0
          },
          // Snapshot từ máy bản cũ (trước v24) không có 'tags': không ghi cột đó, để một lần đồng bộ
          // với máy cũ không xoá trắng nhãn đã gắn ở máy này
          [...('tags' in h ? ['tags'] : []), 'id', 'group_id', 'label', 'protocol', 'hostname', 'port', 'username', 'auth_type', 'password_enc',
           'key_id', 'secret_ref', 'favorite', 'jump_chain', 'env_enc', 'startup_snippet_id', 'agent_forward',
           'tmux', 'login_script_enc', 'notes_enc', 'totp_enc', 'last_connected_at', 'created_at', 'updated_at']
        )
      }
      for (const s of remote.snippets) {
        // Snapshot từ máy chạy bản cũ (trước v21) không có 3 cột mới: chỉ ghi cột nào snapshot CÓ,
        // để một lần đồng bộ với máy cũ không xoá trắng danh mục / thẻ / mô tả đã đặt ở máy này.
        const extra = ['category', 'tags', 'description'].filter((c) => c in s)
        upsertRow('snippets', 'id', 'updated_at', s, ['id', 'label', 'script', ...extra, 'created_at', 'updated_at'])
      }
      for (const t of remote.tunnels) {
        upsertRow('tunnels', 'id', 'updated_at', t, [
          'id', 'host_id', 'type', 'label', 'bind_host', 'bind_port', 'dest_host', 'dest_port', 'auto_start',
          'created_at', 'updated_at'
        ])
      }
      for (const kh of remote.knownHosts) {
        // Snapshot từ máy bản cũ (trước v22) không có 2 cột đổi-key: chỉ ghi cột snapshot CÓ, để
        // đồng bộ với máy cũ không xoá mất dấu vết đổi key đã ghi ở máy này.
        const khExtra = ['changed_at', 'prev_fingerprint'].filter((c) => c in kh)
        upsertRow('known_hosts', 'id', 'last_seen', kh, [
          'id', 'host_pattern', 'key_type', 'fingerprint_sha256', 'first_seen', 'last_seen', ...khExtra
        ])
      }

      // Áp tombstone remote: xoá bản ghi local cũ hơn + lưu tombstone
      for (const t of remote.tombstones) {
        if (!localTomb.has(t.recordId) || (localTomb.get(t.recordId) ?? 0) < t.deletedAt) {
          db.prepare(
            `INSERT INTO tombstones (record_id, table_name, deleted_at) VALUES (?,?,?)
             ON CONFLICT(record_id) DO UPDATE SET deleted_at=excluded.deleted_at, table_name=excluded.table_name`
          ).run(t.recordId, t.table, t.deletedAt)
          const deleted = db.prepare(`DELETE FROM ${safeTable(t.table)} WHERE id = ? AND updated_at < ?`).run(
            t.recordId,
            t.deletedAt
          )
          if (deleted.changes > 0) changed += 1
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return changed
  }

  private tombstone(recordId: string, table: string): void {
    this.ensureDb()
      .prepare(
        `INSERT INTO tombstones (record_id, table_name, deleted_at) VALUES (?,?,?)
         ON CONFLICT(record_id) DO UPDATE SET deleted_at=excluded.deleted_at`
      )
      .run(recordId, table, Date.now())
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private ensureDb(): DatabaseSync {
    this.db ??= openDatabase(this.dbPath)
    return this.db
  }

  private requireDek(): Buffer {
    if (!this.dek) throw new Error('Vault đang khoá')
    return this.dek
  }

  private readMeta(key: string): string | null {
    const row = this.ensureDb().prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? null
  }

  private writeMeta(key: string, value: string): void {
    this.ensureDb()
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  /**
   * Meta dạng chuỗi cho dữ liệu người dùng KHÔNG phải bí mật (sổ tay vận hành riêng…) — lưu thường,
   * không mã hoá DEK. Tuyệt đối không để mật khẩu/token vào đây; bí mật đi đường `*_secret:<id>`.
   */
  readMetaValue(key: string): string | null {
    return this.readMeta(key)
  }

  writeMetaValue(key: string, value: string): void {
    this.writeMeta(key, value)
  }

  private toGroupDto(row: GroupRow): GroupDto {
    return {
      id: row.id,
      parentId: row.parent_id,
      name: row.name,
      username: orInherit(row.username),
      authType: (orInherit(row.auth_type) as AuthType | null) ?? null,
      keyId: row.key_id,
      env: this.dek ? nullIfEmpty(this.decryptEnv(this.dek, row.env_enc)) : null,
      startupSnippetId: row.startup_snippet_id,
      jumpChain: row.jump_chain ? (JSON.parse(row.jump_chain) as string[]) : null,
      color: row.color ?? null,
      production: row.production === 1
    }
  }

  private toHostDto(row: HostRow): HostDto {
    return {
      id: row.id,
      groupId: row.group_id,
      label: row.label,
      protocol: (row.protocol as HostProtocol) ?? 'ssh',
      hostname: row.hostname,
      port: row.port,
      username: orInherit(row.username),
      authType: (orInherit(row.auth_type) as AuthType | null) ?? null,
      keyId: row.key_id,
      hasPassword: row.password_enc !== null,
      secretRef: row.secret_ref,
      favorite: row.favorite === 1,
      lastConnectedAt: row.last_connected_at,
      jumpChain: row.jump_chain ? (JSON.parse(row.jump_chain) as string[]) : null,
      env: this.dek ? nullIfEmpty(this.decryptEnv(this.dek, row.env_enc)) : null,
      startupSnippetId: row.startup_snippet_id,
      agentForward: row.agent_forward === 1,
      tmux: row.tmux === 1,
      notes: this.dek && row.notes_enc ? (decryptField(this.dek, row.notes_enc) ?? null) : null,
      hasTotp: row.totp_enc !== null,
      loginSteps: this.dek ? maskLoginSteps(this.decodeLoginSteps(this.dek, row.login_script_enc)) : null,
      tags: parseStoredHostTags(row.tags),
      origin: row.origin_kind === 'api' || row.origin_kind === 'plugin' ? { kind: row.origin_kind, name: row.origin_name ?? '' } : null
    }
  }
}

/** Đọc host kèm nguồn gốc (nếu có). */
const HOST_SELECT = 'SELECT h.*, o.kind AS origin_kind, o.ref_name AS origin_name FROM hosts h LEFT JOIN host_origins o ON o.host_id = h.id'

/** Ai đã thêm host (người dùng duyệt đề xuất của họ): `ref` = id token API / id plugin. */
export interface HostOrigin {
  kind: 'api' | 'plugin'
  ref: string
  name: string
}

/** Nhãn host → cột `tags`; không có nhãn nào thì NULL. */
function storedHostTags(raw: unknown): string | null {
  const tags = normalizeHostTags(raw)
  return tags.length > 0 ? JSON.stringify(tags) : null
}

/** Che giá trị secret trước khi gửi về renderer. */
function parseLabels(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((l): l is string => typeof l === 'string') : []
  } catch {
    return []
  }
}

function maskLoginSteps(steps: LoginStep[]): LoginStep[] | null {
  if (steps.length === 0) return null
  return steps.map((step) => (step.secret ? { ...step, send: '' } : step))
}

function hostPattern(host: string, port: number): string {
  return port === 22 ? host.toLowerCase() : `[${host.toLowerCase()}]:${port}`
}

/** '' hoặc null → null (= kế thừa). v1 lưu auth_type='password' mặc định → giữ nguyên giá trị cũ. */
function orInherit(value: string | null): string | null {
  return value ? value : null
}

function nullIfEmpty(env: Record<string, string>): Record<string, string> | null {
  return Object.keys(env).length > 0 ? env : null
}

interface GroupRow {
  id: string
  parent_id: string | null
  name: string
  username: string | null
  auth_type: string | null
  key_id: string | null
  env_enc: string | null
  startup_snippet_id: string | null
  jump_chain: string | null
  color: string | null
  production: number
}

interface HostRow {
  id: string
  group_id: string | null
  label: string
  protocol: string
  hostname: string
  port: number
  username: string | null
  auth_type: string | null
  password_enc: string | null
  key_id: string | null
  secret_ref: string | null
  favorite: number
  last_connected_at: number | null
  jump_chain: string | null
  env_enc: string | null
  startup_snippet_id: string | null
  agent_forward: number
  tmux: number
  login_script_enc: string | null
  notes_enc: string | null
  totp_enc: string | null
  tags: string | null
  origin_kind?: string | null
  origin_name?: string | null
}

interface KeyRow {
  id: string
  label: string
  key_type: string
  public_key: string
  passphrase_enc: string | null
  source: string
  created_at: number
}

function toKeyDto(row: KeyRow): SshKeyDto {
  return {
    id: row.id,
    label: row.label,
    keyType: row.key_type,
    publicKey: row.public_key,
    hasPassphrase: row.passphrase_enc !== null,
    source: row.source === 'generated' ? 'generated' : 'imported',
    createdAt: row.created_at,
    ...publicKeyInfo(row.public_key)
  }
}

interface TunnelRow {
  id: string
  host_id: string
  type: string
  label: string
  bind_host: string
  bind_port: number
  dest_host: string | null
  dest_port: number | null
  auto_start: number
}

function toTunnelDto(row: TunnelRow): TunnelRuleDto {
  return {
    id: row.id,
    hostId: row.host_id,
    type: row.type as TunnelRuleDto['type'],
    label: row.label,
    bindHost: row.bind_host,
    bindPort: row.bind_port,
    destHost: row.dest_host,
    destPort: row.dest_port,
    autoStart: row.auto_start === 1
  }
}

interface ReplPairRow {
  id: string
  name: string
  master_host_id: string | null
  master_tunnel_id: string | null
  replicas_json: string
  db_port: number
  db_user: string | null
  db_password_enc: string | null
  master_db_user: string | null
  master_db_password_enc: string | null
  cli_binary: string | null
  probe_mode: string
  poll_interval_sec: number
  watch_enabled: number
}

const REPL_PROBE_MODES: ReplProbeMode[] = ['auto', 'driver', 'cli']
/** Giá trị lạ (file DB sửa tay / sync từ bản khác) → về mặc định thay vì làm nổ service. */
function safeProbeMode(mode: string | undefined): ReplProbeMode {
  return REPL_PROBE_MODES.includes(mode as ReplProbeMode) ? (mode as ReplProbeMode) : 'auto'
}
function clampDbPort(port: number | undefined): number {
  if (!port || !Number.isFinite(port)) return 3306
  return Math.min(65535, Math.max(1, Math.round(port)))
}
/** Cùng biên với clampPollInterval của ReplicationService (5s–300s). */
function clampPollSec(sec: number | undefined): number {
  if (!sec || !Number.isFinite(sec)) return 15
  return Math.min(300, Math.max(5, Math.round(sec)))
}

/** Credential đã áp fallback cụm → đầu cụ thể. Chỉ tồn tại trong main, không qua IPC. */
export interface ReplCreds {
  user: string
  password: string
}
export interface ReplCredentialsResolved {
  cluster: ReplCreds
  master: ReplCreds
  /** key = replicaId */
  replicas: Record<string, ReplCreds>
}
const EMPTY_CREDS: ReplCreds = { user: '', password: '' }

/** Slave như LƯU trong `replicas_json` — có mật khẩu đã mã hoá, KHÁC với DTO gửi renderer. */
interface StoredReplica {
  id: string
  label: string
  hostId: string
  tunnelId: string | null
  dbPort: number
  dbUser: string
  dbPasswordEnc: string | null
}

/** Danh sách slave lưu JSON — file DB sửa tay / bản lỗi không được làm nổ cả app. */
function parseStoredReplicas(raw: string, fallbackPort: number): StoredReplica[] {
  let list: unknown
  try {
    list = JSON.parse(raw || '[]')
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list
    .map((item) => (item ?? {}) as Partial<StoredReplica>)
    .filter((r) => typeof r.hostId === 'string' && r.hostId !== '')
    .map((r) => ({
      id: typeof r.id === 'string' && r.id ? r.id : randomUUID(),
      label: typeof r.label === 'string' ? r.label : '',
      hostId: r.hostId!,
      tunnelId: typeof r.tunnelId === 'string' && r.tunnelId ? r.tunnelId : null,
      dbPort: clampDbPort(typeof r.dbPort === 'number' ? r.dbPort : fallbackPort),
      dbUser: typeof r.dbUser === 'string' ? r.dbUser : '',
      dbPasswordEnc: typeof r.dbPasswordEnc === 'string' && r.dbPasswordEnc ? r.dbPasswordEnc : null
    }))
}

/** Bỏ mật khẩu đã mã hoá trước khi ra khỏi main — renderer chỉ cần biết CÓ hay KHÔNG. */
const toReplicaDto = (r: StoredReplica): ReplReplicaDto => ({
  id: r.id,
  label: r.label,
  hostId: r.hostId,
  tunnelId: r.tunnelId,
  dbPort: r.dbPort,
  dbUser: r.dbUser,
  hasDbPassword: r.dbPasswordEnc !== null
})

function toReplPairDto(row: ReplPairRow): ReplPairDto {
  return {
    id: row.id,
    name: row.name,
    masterHostId: row.master_host_id,
    masterTunnelId: row.master_tunnel_id,
    replicas: parseStoredReplicas(row.replicas_json, row.db_port).map(toReplicaDto),
    dbPort: row.db_port,
    masterDbUser: row.master_db_user ?? '',
    masterHasDbPassword: row.master_db_password_enc !== null,
    dbUser: row.db_user ?? '',
    // Mật khẩu thật KHÔNG BAO GIỜ ra khỏi main — renderer chỉ cần biết có hay không
    hasDbPassword: row.db_password_enc !== null,
    cliBinary: row.cli_binary ?? 'mysql',
    probeMode: safeProbeMode(row.probe_mode),
    pollIntervalSec: row.poll_interval_sec,
    watchEnabled: row.watch_enabled === 1
  }
}

// --- F59: lịch sử so lệch ---------------------------------------------------

/** Đầu vào lưu một lần so lệch. `counts`/`payload` do `buildScanRun`/`buildChecksumRun` dựng. */
export interface ReplRunSaveInput {
  pairId: string
  pairName: string
  replicaId: string
  replicaLabel: string
  /** Rỗng = cụm không khai master. */
  masterLabel: string
  kind: ReplRunKind
  counts: ReplRunCounts
  payload: ReplRunPayload
  /** Thiếu = lúc lưu. */
  createdAt?: number
}

interface ReplRunRow {
  id: string
  pair_id: string
  pair_name: string
  replica_id: string
  replica_label: string
  master_label: string
  kind: string
  table_diffs: number
  column_diffs: number
  index_diffs: number
  var_diffs: number
  checked: number
  mismatches: number
  created_at: number
}

interface PatchScanRow {
  id: string
  hosts: number
  failed: number
  need_patch: number
  packages: number
  security_packages: number
  critical: number
  important: number
  moderate: number
  low: number
  labels_json: string
  created_at: number
}

function toPatchScanDto(row: PatchScanRow): PatchScanDto {
  let labels: string[] = []
  try {
    const parsed: unknown = JSON.parse(row.labels_json)
    if (Array.isArray(parsed)) labels = parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    labels = []
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    hosts: row.hosts,
    failed: row.failed,
    needPatch: row.need_patch,
    packages: row.packages,
    securityPackages: row.security_packages,
    critical: row.critical,
    important: row.important,
    moderate: row.moderate,
    low: row.low,
    labels
  }
}

const REPL_RUN_KINDS: ReplRunKind[] = ['scan', 'count', 'checksum']

function toReplRunDto(row: ReplRunRow): ReplRunDto {
  return {
    id: row.id,
    pairId: row.pair_id,
    pairName: row.pair_name,
    replicaId: row.replica_id,
    replicaLabel: row.replica_label,
    masterLabel: row.master_label,
    kind: REPL_RUN_KINDS.includes(row.kind as ReplRunKind) ? (row.kind as ReplRunKind) : 'scan',
    tableDiffs: row.table_diffs,
    columnDiffs: row.column_diffs,
    indexDiffs: row.index_diffs,
    varDiffs: row.var_diffs,
    checked: row.checked,
    mismatches: row.mismatches,
    createdAt: row.created_at
  }
}

interface SnippetRow {
  id: string
  label: string
  script: string
  category: string | null
  tags: string | null
  description: string | null
}

function snippetFromRow(row: SnippetRow): SnippetDto {
  return {
    id: row.id,
    label: row.label,
    script: row.script,
    category: isSnippetCategory(row.category) ? row.category : null,
    tags: parseStoredSnippetTags(row.tags),
    description: row.description ?? ''
  }
}
