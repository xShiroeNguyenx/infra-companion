import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import {
  LocalApiHttpServer,
  createProposalRecord,
  createRemovalRecord,
  bindProposalSecret,
  newProposalId,
  publicProposal,
  unbindProposalSecret,
  withoutSecrets,
  type StoredHostProposal,
  findLocalApiToken,
  findSameLabelConflicts,
  findProposalDuplicates,
  generateLocalApiToken,
  hashLocalApiToken,
  matchProposalGroups,
  normalizeStoredProposals,
  pendingCountFor,
  planProposalAccept,
  planRemovalAccept,
  routeLocalApi,
  sweepProposals,
  type BrokerOwnedHostsResult,
  type BrokerProposalResult,
  type HostOrigin,
  type LocalApiBackend,
  type LocalApiCaller
} from '@infra/core'
import {
  IPC,
  LOCAL_API_LIMITS,
  PLUGIN_PROPOSAL_PREFIX,
  hostTagViews,
  localApiBaseUrl,
  normalizeLocalApiPort,
  normalizeLocalApiScopes,
  type HostProposalAcceptInput,
  type HostProposalAcceptResult,
  type HostProposalAuth,
  type HostProposalDetailDto,
  type HostProposalRecord,
  type HostProposalRow,
  type HostRemovalAcceptInput,
  type HostRemovalAcceptResult,
  type HostRemovalImpact,
  type LocalApiActivityDto,
  type LocalApiScope,
  type LocalApiStateDto,
  type LocalApiStatusDto,
  type LocalApiTokenDto
} from '@infra/shared'
import { getEventStore, recordEvent } from './events'
import { getLatestSample } from './monitor'
import { getVault } from './vault'
import { recordDailyActivity } from './dailyReport'

/**
 * API cho công cụ ngoài — phần main: giữ cấu hình + token (chỉ bản băm), mở / đóng cổng, giữ hàng
 * chờ đề xuất host và nối router thuần ở `@infra/core` với vault / monitoring / thông báo.
 *
 * Cấu hình và hàng chờ nằm NGOÀI vault: phải đọc được khi vault khoá (đề xuất nhận được cả lúc đó),
 * và không chứa bí mật nào — token chỉ là SHA-256, đề xuất không bao giờ có credential.
 *
 * Giống MCP: không gọi `touchActivity()` trong đường của API, để script gọi đều đặn không giữ vault
 * mở mãi. Vault khoá thì API trả 423, thế thôi.
 */

interface StoredToken {
  id: string
  name: string
  hash: string
  scopes: LocalApiScope[]
  createdAt: number
  lastUsedAt: number | null
}

interface StoredSettings {
  enabled: boolean
  port: number
  tokens: StoredToken[]
}

const MAX_ACTIVITY = 200
const SAVE_DELAY_MS = 1500
/** Quét đề xuất hết hạn mỗi ngần này. */
const SWEEP_INTERVAL_MS = 10 * 60_000

const settingsPath = (): string => join(app.getPath('userData'), 'local-api.json')
const proposalsPath = (): string => join(app.getPath('userData'), 'local-api-proposals.json')

function writeJson(path: string, value: unknown): void {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 })
  } catch (error) {
    console.error('[local-api] cannot write', path, error instanceof Error ? error.message : error)
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** Đọc phòng thủ: file hỏng / giá trị lạ rơi về mặc định AN TOÀN (tắt, không token). */
function readSettings(): StoredSettings {
  const raw = readJson(settingsPath()) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object') return { enabled: false, port: normalizeLocalApiPort(undefined), tokens: [] }
  const tokens: StoredToken[] = Array.isArray(raw.tokens)
    ? raw.tokens.flatMap((item): StoredToken[] => {
        if (!item || typeof item !== 'object') return []
        const t = item as Record<string, unknown>
        if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash)) return []
        return [
          {
            id: t.id,
            name: t.name.slice(0, LOCAL_API_LIMITS.tokenNameMax),
            hash: t.hash,
            scopes: normalizeLocalApiScopes(t.scopes),
            createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
            lastUsedAt: typeof t.lastUsedAt === 'number' ? t.lastUsedAt : null
          }
        ]
      })
    : []
  return { enabled: raw.enabled === true, port: normalizeLocalApiPort(raw.port), tokens: tokens.slice(0, LOCAL_API_LIMITS.maxTokens) }
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

const tokenDto = (token: StoredToken): LocalApiTokenDto => ({
  id: token.id,
  name: token.name,
  scopes: [...token.scopes],
  createdAt: token.createdAt,
  lastUsedAt: token.lastUsedAt
})

function cleanTokenName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim() : ''
  if (!name) throw new Error('Đặt tên cho token (vd tên script sẽ dùng nó)')
  if (name.length > LOCAL_API_LIMITS.tokenNameMax) throw new Error(`Tên token tối đa ${LOCAL_API_LIMITS.tokenNameMax} ký tự`)
  return name
}

function cleanAuth(raw: unknown): HostProposalAuth {
  const auth = (raw ?? {}) as { type?: unknown; keyId?: unknown }
  if (auth.type === 'password' || auth.type === 'agent' || auth.type === 'inherit') return { type: auth.type }
  if (auth.type === 'key' && typeof auth.keyId === 'string') return { type: 'key', keyId: auth.keyId }
  throw new Error('Cách xác thực không hợp lệ')
}

/**
 * Cửa cho plugin (quyền `hosts.propose`): đưa đề xuất vào CÙNG hàng chờ / màn duyệt với token API.
 * Gán trong `registerLocalApiIpc` (hàng chờ nằm trong closure đó); chưa đăng ký → plugin nhận `unavailable`.
 */
export interface PluginProposalHooks {
  /** `passwords`: đã giải từ bản mã của iframe (chỉ ở main), cùng thứ tự với rows; mã hoá lại ngay bằng DEK. */
  proposeHosts(req: { pluginId: string; pluginName: string; rows: HostProposalRow[]; note: string | null; passwords: Array<string | null> }): BrokerProposalResult
  proposeHostRemoval(req: { pluginId: string; pluginName: string; hostIds: string[]; note: string | null }): BrokerProposalResult
  hostProposal(pluginId: string, id: string): HostProposalRecord | null
  ownedHosts(pluginId: string): BrokerOwnedHostsResult
}

let pluginHooks: PluginProposalHooks | null = null
export const getPluginProposalHooks = (): PluginProposalHooks | null => pluginHooks

/** Nguồn ghi vào host khi duyệt đề xuất thêm: plugin gỡ được đúng những host này, không host nào khác. */
function originOf(record: HostProposalRecord): HostOrigin {
  if (record.origin === 'plugin' && record.tokenId.startsWith(PLUGIN_PROPOSAL_PREFIX)) {
    return { kind: 'plugin', ref: record.tokenId.slice(PLUGIN_PROPOSAL_PREFIX.length), name: record.tokenName }
  }
  return { kind: 'api', ref: record.tokenId, name: record.tokenName }
}

const proposerLabel = (record: HostProposalRecord): string => (record.origin === 'plugin' ? `Plugin "${record.tokenName}"` : `API: "${record.tokenName}"`)

export function registerLocalApiIpc(): () => void {
  let settings = readSettings()
  let status: LocalApiStatusDto = { running: false, baseUrl: localApiBaseUrl(settings.port) }
  let proposals: StoredHostProposal[] = sweepProposals(normalizeStoredProposals(readJson(proposalsPath())), Date.now()).records
  const activity: LocalApiActivityDto[] = []
  let settingsTimer: NodeJS.Timeout | null = null

  const saveSettingsNow = (): void => {
    if (settingsTimer) {
      clearTimeout(settingsTimer)
      settingsTimer = null
    }
    writeJson(settingsPath(), settings)
  }
  /** `lastUsedAt` đổi mỗi lời gọi → gom lại rồi mới ghi đĩa. */
  const saveSettingsSoon = (): void => {
    if (settingsTimer) return
    settingsTimer = setTimeout(() => {
      settingsTimer = null
      writeJson(settingsPath(), settings)
    }, SAVE_DELAY_MS)
  }
  const saveProposals = (): void => writeJson(proposalsPath(), proposals)

  const pendingCount = (): number => proposals.filter((p) => p.status === 'pending').length
  const state = (): LocalApiStateDto => ({
    settings: { enabled: settings.enabled, port: settings.port, tokens: settings.tokens.map(tokenDto) },
    status,
    pendingProposals: pendingCount()
  })
  // Mọi đường ra khỏi main đi qua publicProposal: bản mã mật khẩu không rời main
  const proposalList = (): HostProposalRecord[] => [...proposals].sort((a, b) => b.createdAt - a.createdAt).map(publicProposal)
  const emitState = (): void => broadcast(IPC.LOCAL_API_STATE_EVENT, state())
  const emitProposals = (): void => {
    broadcast(IPC.LOCAL_API_PROPOSALS_EVENT, proposalList())
    emitState()
  }

  const sweep = (): void => {
    const result = sweepProposals(proposals, Date.now())
    if (!result.changed) return
    proposals = result.records
    saveProposals()
    emitProposals()
  }
  const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS)

  const vaultUnlocked = (): boolean => getVault().state() === 'unlocked'

  const backend: LocalApiBackend = {
    appVersion: app.getVersion(),
    vaultUnlocked,
    hosts: () => {
      const vault = getVault()
      const groupList = vault.listGroups()
      const groups = new Map(groupList.map((group) => [group.id, group.name]))
      return vault.listHosts().map((host) => ({
        id: host.id,
        label: host.label,
        group: host.groupId ? (groups.get(host.groupId) ?? null) : null,
        protocol: host.protocol,
        tags: hostTagViews(host, groupList).map((tag) => tag.id)
      }))
    },
    groups: () => getVault().listGroups().map((group) => ({ id: group.id, name: group.name, parentId: group.parentId })),
    samples: () =>
      getVault()
        .listHosts()
        .flatMap((host) => {
          const sample = getLatestSample(host.id)
          return sample ? [{ label: host.label, sample }] : []
        }),
    events: (query) => getEventStore().list(query),
    submitProposal: (caller, input) => {
      sweep()
      if (pendingCountFor(proposals, caller.tokenId) >= LOCAL_API_LIMITS.maxPendingPerToken) return { ok: false, code: 'too_many_pending' }
      const record = createProposalRecord({ tokenId: caller.tokenId, tokenName: caller.tokenName, ...input, now: Date.now() })
      proposals.push(record)
      saveProposals()
      emitProposals()
      recordEvent({
        kind: 'info',
        source: 'app',
        severity: 'info',
        title: `API: "${caller.tokenName}" đề xuất thêm ${record.rows.length} host`,
        detail: [record.source ? `Nguồn: ${record.source}` : null, record.note, 'Mở tab "API cho công cụ ngoài" để duyệt.'].filter(Boolean).join(' · ')
      })
      return { ok: true, record }
    },
    getProposal: (caller, id) => {
      const found = proposals.find((p) => p.id === id && p.tokenId === caller.tokenId)
      return found ? publicProposal(found) : null
    }
  }

  /** Đưa một đề xuất (API hoặc plugin) vào hàng chờ, ghi file, báo renderer + trung tâm thông báo. */
  const enqueue = (record: StoredHostProposal, title: string, detail: string): void => {
    proposals.push(record)
    saveProposals()
    emitProposals()
    recordEvent({ kind: 'info', source: 'app', severity: 'info', title, detail })
  }
  const pluginTokenId = (pluginId: string): string => `${PLUGIN_PROPOSAL_PREFIX}${pluginId}`

  pluginHooks = {
    proposeHosts: ({ pluginId, pluginName, rows, note, passwords }) => {
      const withPasswords = passwords.some((p) => p !== null)
      // Mã hoá bằng DEK cần vault mở; không bao giờ giữ mật khẩu chữ thường chờ tới lúc mở khoá
      if (withPasswords && !vaultUnlocked()) return { ok: false, code: 'vault-locked' }
      sweep()
      const tokenId = pluginTokenId(pluginId)
      if (pendingCountFor(proposals, tokenId) >= LOCAL_API_LIMITS.maxPendingPerToken) return { ok: false, code: 'too-many-pending' }
      const id = newProposalId()
      const base = createProposalRecord({ tokenId, tokenName: pluginName, source: null, note, rows, now: Date.now(), origin: 'plugin', id })
      const vault = getVault()
      const record: StoredHostProposal = withPasswords
        ? { ...base, secrets: base.rows.map((_row, index) => (passwords[index] ? vault.encryptPending(bindProposalSecret(id, index, passwords[index]!)) : null)) }
        : base
      const count = withPasswords ? passwords.filter((p) => p !== null).length : 0
      enqueue(
        record,
        `Plugin "${pluginName}" đề xuất thêm ${record.rows.length} host${count > 0 ? ` (kèm mật khẩu cho ${count} host)` : ''}`,
        [record.note, 'Mở tab "API cho công cụ ngoài" để duyệt.'].filter(Boolean).join(' · ')
      )
      return { ok: true, record }
    },
    proposeHostRemoval: ({ pluginId, pluginName, hostIds, note }) => {
      // Biết host nào do plugin thêm phải đọc vault → vault khoá thì không nhận
      if (!vaultUnlocked()) return { ok: false, code: 'vault-locked' }
      sweep()
      const tokenId = pluginTokenId(pluginId)
      if (pendingCountFor(proposals, tokenId) >= LOCAL_API_LIMITS.maxPendingPerToken) return { ok: false, code: 'too-many-pending' }
      const owned = new Map(getVault().hostsAddedBy('plugin', pluginId).map((h) => [h.id, h]))
      if (hostIds.some((id) => !owned.has(id))) return { ok: false, code: 'not-owned' }
      const record = createRemovalRecord({ pluginId, pluginName, note, targets: hostIds.map((id) => owned.get(id)!), now: Date.now() })
      if (!record) return { ok: false, code: 'not-owned' }
      enqueue(record, `Plugin "${pluginName}" đề xuất gỡ ${record.rows.length} host`, [record.note, 'Mở tab "API cho công cụ ngoài" để duyệt.'].filter(Boolean).join(' · '))
      return { ok: true, record }
    },
    hostProposal: (pluginId, id) => {
      sweep()
      return proposals.find((p) => p.id === id && p.tokenId === pluginTokenId(pluginId)) ?? null
    },
    ownedHosts: (pluginId) => {
      if (!vaultUnlocked()) return { ok: false, code: 'vault-locked' }
      return { ok: true, hosts: getVault().hostsAddedBy('plugin', pluginId).map((h) => ({ id: h.id, label: h.label })) }
    }
  }

  const server = new LocalApiHttpServer({
    // Đọc `settings` mỗi lần: thu hồi / đổi quyền token có hiệu lực ngay, không cần mở lại cổng
    authenticate: (token): LocalApiCaller | null => {
      const found = findLocalApiToken(token, settings.tokens)
      if (!found) return null
      found.lastUsedAt = Date.now()
      saveSettingsSoon()
      return { tokenId: found.id, tokenName: found.name, scopes: [...found.scopes] }
    },
    handle: (req) => routeLocalApi(req, backend),
    onRequest: (entry) => {
      const item: LocalApiActivityDto = { ts: Date.now(), ...entry }
      activity.push(item)
      if (activity.length > MAX_ACTIVITY) activity.splice(0, activity.length - MAX_ACTIVITY)
      broadcast(IPC.LOCAL_API_ACTIVITY_EVENT, item)
    }
  })

  // Nối đuôi các lần áp cấu hình: bật / tắt / đổi cổng liên tiếp không chạy chồng lên nhau
  let applying: Promise<void> = Promise.resolve()
  const apply = (): Promise<LocalApiStateDto> => {
    applying = applying.then(async () => {
      const baseUrl = localApiBaseUrl(settings.port)
      await server.stop()
      if (!settings.enabled) {
        status = { running: false, baseUrl }
      } else if (settings.tokens.length === 0) {
        // Không mở cổng khi chưa có token nào: cổng mở mà không ai gọi được là cửa vô ích
        status = { running: false, baseUrl, errorCode: 'no-token' }
      } else {
        try {
          await server.start(settings.port)
          // `listen` báo xong chưa đủ để tin: kiểm cổng thật sự đang mở đúng số mình xin
          status = server.port === settings.port ? { running: true, baseUrl } : { running: false, baseUrl, errorCode: 'failed', error: 'server did not bind the requested port' }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          status =
            code === 'EADDRINUSE'
              ? { running: false, baseUrl, errorCode: 'port-in-use' }
              : { running: false, baseUrl, errorCode: 'failed', error: error instanceof Error ? error.message : String(error) }
          console.error('[local-api] server did not start:', code ?? error)
        }
      }
      emitState()
    })
    return applying.then(state)
  }

  /** Mở cửa vào app → chỉ làm được khi vault đang mở (tức người dùng đang ngồi đó). */
  const requireUnlocked = (): void => {
    if (!vaultUnlocked()) throw new Error('Vault đang khoá — mở khoá trước khi đổi cấu hình API')
  }

  const update = (next: StoredSettings): void => {
    settings = next
    saveSettingsNow()
  }

  ipcMain.handle(IPC.LOCAL_API_GET, (): LocalApiStateDto => state())

  ipcMain.handle(IPC.LOCAL_API_SET_ENABLED, (_e, enabled: unknown): Promise<LocalApiStateDto> => {
    // Tắt thì lúc nào cũng được (kể cả vault khoá) — đóng cửa không cần xin phép
    if (enabled === true) requireUnlocked()
    update({ ...settings, enabled: enabled === true })
    return apply()
  })

  ipcMain.handle(IPC.LOCAL_API_SET_PORT, (_e, port: unknown): Promise<LocalApiStateDto> => {
    requireUnlocked()
    const next = typeof port === 'number' ? Math.trunc(port) : Number.NaN
    if (!Number.isInteger(next) || next < 1024 || next > 65535) throw new Error('Cổng phải nằm trong khoảng 1024–65535')
    update({ ...settings, port: next })
    return apply()
  })

  ipcMain.handle(IPC.LOCAL_API_CREATE_TOKEN, async (_e, input: unknown): Promise<{ token: string; state: LocalApiStateDto }> => {
    requireUnlocked()
    const raw = (input ?? {}) as { name?: unknown; scopes?: unknown }
    const name = cleanTokenName(raw.name)
    const scopes = normalizeLocalApiScopes(raw.scopes)
    if (scopes.length === 0) throw new Error('Chọn ít nhất một quyền cho token')
    if (settings.tokens.length >= LOCAL_API_LIMITS.maxTokens) throw new Error(`Tối đa ${LOCAL_API_LIMITS.maxTokens} token — thu hồi token không dùng nữa trước`)
    if (settings.tokens.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new Error('Đã có token cùng tên')
    const token = generateLocalApiToken()
    update({
      ...settings,
      tokens: [...settings.tokens, { id: randomUUID(), name, hash: hashLocalApiToken(token), scopes, createdAt: Date.now(), lastUsedAt: null }]
    })
    // Đang bật mà trước đó chưa có token → giờ mở được cổng
    return { token, state: await apply() }
  })

  ipcMain.handle(IPC.LOCAL_API_SET_TOKEN_SCOPES, (_e, id: unknown, scopesRaw: unknown): LocalApiStateDto => {
    requireUnlocked()
    const scopes = normalizeLocalApiScopes(scopesRaw)
    if (scopes.length === 0) throw new Error('Chọn ít nhất một quyền — muốn chặn hẳn thì thu hồi token')
    const target = settings.tokens.find((t) => t.id === id)
    if (!target) throw new Error('Token không còn tồn tại')
    update({ ...settings, tokens: settings.tokens.map((t) => (t.id === id ? { ...t, scopes } : t)) })
    emitState()
    return state()
  })

  ipcMain.handle(IPC.LOCAL_API_REVOKE_TOKEN, (_e, id: unknown): Promise<LocalApiStateDto> => {
    // Thu hồi = đóng cửa → làm được cả khi vault khoá
    update({ ...settings, tokens: settings.tokens.filter((t) => t.id !== id) })
    // Hết token thì đóng cổng (apply tự chuyển sang no-token)
    return apply()
  })

  ipcMain.handle(IPC.LOCAL_API_PROPOSALS, (): HostProposalRecord[] => {
    sweep()
    return proposalList()
  })

  ipcMain.handle(IPC.LOCAL_API_PROPOSAL_DETAIL, (_e, id: unknown): HostProposalDetailDto | null => {
    requireUnlocked()
    const record = proposals.find((p) => p.id === id)
    if (!record) return null
    const vault = getVault()
    const hosts = vault.listHosts()
    if (record.kind === 'remove') {
      const impacts = removalImpacts(record)
      return {
        ...publicProposal(record),
        rows: record.rows.map((row, index) => ({ ...row, index, duplicateOf: null, groupId: null, sameLabelAs: null, removal: impacts[index] }))
      }
    }
    const existing = hosts.map((h) => ({ id: h.id, label: h.label, hostname: h.hostname, port: h.port, username: h.username }))
    const duplicates = findProposalDuplicates(record.rows, existing)
    const sameLabel = findSameLabelConflicts(record.rows, existing)
    const groupIds = matchProposalGroups(record.rows, vault.listGroups())
    return {
      ...publicProposal(record),
      rows: record.rows.map((row, index) => ({
        ...row,
        index,
        hasPassword: Boolean(record.secrets?.[index]),
        duplicateOf: duplicates[index] ?? null,
        groupId: groupIds[index] ?? null,
        // Đã trùng hẳn thì cảnh báo trùng tên là thừa
        sameLabelAs: duplicates[index] ? null : (sameLabel[index] ?? null)
      }))
    }
  })

  ipcMain.handle(IPC.LOCAL_API_ACCEPT_PROPOSAL, (_e, raw: unknown): HostProposalAcceptResult => {
    requireUnlocked()
    const input = (raw ?? {}) as Partial<HostProposalAcceptInput>
    const record = proposals.find((p) => p.id === input.id)
    if (!record) throw new Error('Đề xuất không còn tồn tại (đã hết hạn hoặc bị xoá)')
    if (record.status !== 'pending') throw new Error('Đề xuất này đã được xử lý')
    if (record.kind === 'remove') throw new Error('Đây là đề xuất gỡ host, không phải thêm')
    const vault = getVault()
    const groups = vault.listGroups()
    const hosts = vault.listHosts()
    // Mật khẩu plugin gửi kèm: giải bằng DEK ngay lúc lưu, kiểm khớp đúng đề xuất + dòng
    let passwords: Array<string | null> | undefined
    if (record.secrets && input.usePluginPasswords !== false) {
      passwords = record.secrets.map((enc, index) => (enc ? unbindProposalSecret(record.id, index, vault.decryptPending(enc)) : null))
      if (passwords.some((p, index) => p === null && record.secrets![index])) {
        throw new Error('Không giải được mật khẩu plugin gửi kèm (vault đã đổi?) — bỏ tick "Dùng mật khẩu plugin gửi kèm" để thêm host không kèm mật khẩu')
      }
    }
    const plan = planProposalAccept(
      record,
      {
        passwords,
        rows: Array.isArray(input.rows) ? input.rows.filter((n): n is number => typeof n === 'number') : [],
        groupId: typeof input.groupId === 'string' ? input.groupId : null,
        useSuggestedGroups: input.useSuggestedGroups === true,
        auth: cleanAuth(input.auth),
        jumpHostId: typeof input.jumpHostId === 'string' ? input.jumpHostId : null
      },
      {
        groupIds: new Set(groups.map((g) => g.id)),
        keyIds: new Set(vault.listKeys().map((k) => k.id)),
        hostIds: new Set(hosts.map((h) => h.id)),
        suggestedGroupIds: matchProposalGroups(record.rows, groups)
      }
    )
    if (!plan.ok) {
      const reason: Record<typeof plan.reason, string> = {
        'no-rows': 'Chưa chọn host nào',
        'bad-row': 'Dòng đã chọn không có trong đề xuất',
        'bad-group': 'Nhóm đã chọn không còn tồn tại',
        'bad-key': 'SSH key đã chọn không còn tồn tại',
        'bad-jump': 'Jump host đã chọn không còn tồn tại'
      }
      throw new Error(reason[plan.reason])
    }
    // Cả lượt hoặc không gì cả (transaction trong vault)
    const saved = vault.addHostsBatch(plan.hosts, originOf(record))
    recordDailyActivity('hosts', { hostLabels: saved.map((h) => h.label), detail: record.tokenName, count: saved.length })
    passwords = undefined
    proposals = proposals.map((p) =>
      p.id === record.id ? { ...withoutSecrets(p), status: 'accepted', decidedAt: Date.now(), added: saved.map((h) => ({ id: h.id, label: h.label })), skipped: plan.skipped } : p
    )
    saveProposals()
    emitProposals()
    recordEvent({ kind: 'info', source: 'app', severity: 'info', title: `${proposerLabel(record)}: đã thêm ${saved.length} host từ đề xuất` })
    return { added: saved.length, skipped: plan.skipped }
  })

  ipcMain.handle(IPC.LOCAL_API_ACCEPT_REMOVAL, (_e, raw: unknown): HostRemovalAcceptResult => {
    requireUnlocked()
    const input = (raw ?? {}) as Partial<HostRemovalAcceptInput>
    const record = proposals.find((p) => p.id === input.id)
    if (!record) throw new Error('Đề xuất không còn tồn tại (đã hết hạn hoặc bị xoá)')
    if (record.status !== 'pending') throw new Error('Đề xuất này đã được xử lý')
    if (record.kind !== 'remove' || record.origin !== 'plugin') throw new Error('Đây không phải đề xuất gỡ host')
    const vault = getVault()
    const pluginId = record.tokenId.slice(PLUGIN_PROPOSAL_PREFIX.length)
    // Kiểm LẠI lúc duyệt: giữa lúc đề xuất và lúc bấm, người dùng có thể đã xoá rồi thêm lại host cùng id khác nguồn
    const owned = new Set(vault.hostsAddedBy('plugin', pluginId).map((h) => h.id))
    const plan = planRemovalAccept(record, Array.isArray(input.rows) ? input.rows.filter((n): n is number => typeof n === 'number') : [], owned)
    if (!plan.ok) {
      const reason: Record<typeof plan.reason, string> = {
        'no-rows': 'Chưa chọn host nào',
        'bad-row': 'Dòng đã chọn không có trong đề xuất',
        'not-owned': 'Có host không còn là do plugin này thêm (đã bị xoá hoặc thêm lại bằng tay) — bỏ tick dòng đó'
      }
      throw new Error(reason[plan.reason])
    }
    const labels = new Map(vault.listHosts().map((h) => [h.id, h.label]))
    const removed = plan.hostIds.map((id) => ({ id, label: labels.get(id) ?? id }))
    for (const id of plan.hostIds) vault.deleteHost(id)
    proposals = proposals.map((p) => (p.id === record.id ? { ...p, status: 'accepted', decidedAt: Date.now(), removed, skipped: plan.skipped } : p))
    saveProposals()
    emitProposals()
    recordEvent({
      kind: 'info',
      source: 'app',
      severity: 'info',
      title: `${proposerLabel(record)}: đã gỡ ${removed.length} host theo đề xuất`,
      detail: removed.map((h) => h.label).join(', ')
    })
    return { removed: removed.length, skipped: plan.skipped }
  })

  /** Gỡ từng host kéo theo gì — tính lúc mở hộp duyệt để người dùng thấy trước khi bấm. */
  const removalImpacts = (record: HostProposalRecord): HostRemovalImpact[] => {
    const vault = getVault()
    const hosts = vault.listHosts()
    const byId = new Map(hosts.map((h) => [h.id, h]))
    const pluginId = record.tokenId.slice(PLUGIN_PROPOSAL_PREFIX.length)
    const owned = new Set(vault.hostsAddedBy('plugin', pluginId).map((h) => h.id))
    const tunnels = vault.listTunnels()
    const pairs = vault.listReplPairs()
    const groups = vault.listGroups()
    return (record.hostIds ?? []).map((id) => {
      const viaGroups = new Set(groups.filter((g) => g.jumpChain?.includes(id)).map((g) => g.id))
      return {
        exists: byId.has(id),
        owned: owned.has(id),
        tunnels: tunnels.filter((t) => t.hostId === id).length,
        replPairs: pairs.filter((p) => p.masterHostId === id || p.replicas.some((r) => r.hostId === id)).length,
        jumpFor: hosts
          .filter((h) => h.id !== id && (h.jumpChain?.includes(id) || (!h.jumpChain && h.groupId !== null && viaGroups.has(h.groupId))))
          .map((h) => h.label)
          .slice(0, 20)
      }
    })
  }

  ipcMain.handle(IPC.LOCAL_API_REJECT_PROPOSAL, (_e, id: unknown): void => {
    const record = proposals.find((p) => p.id === id)
    if (!record || record.status !== 'pending') return
    proposals = proposals.map((p) => (p.id === id ? { ...withoutSecrets(p), status: 'rejected', decidedAt: Date.now(), skipped: p.rows.length } : p))
    saveProposals()
    emitProposals()
  })

  ipcMain.handle(IPC.LOCAL_API_ACTIVITY, (): LocalApiActivityDto[] => [...activity].reverse())
  ipcMain.handle(IPC.LOCAL_API_CLEAR_ACTIVITY, (): void => {
    activity.length = 0
  })

  void apply()

  return () => {
    pluginHooks = null
    clearInterval(sweepTimer)
    if (settingsTimer) saveSettingsNow()
    void server.stop()
  }
}
