import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import {
  LocalApiHttpServer,
  createProposalRecord,
  findLocalApiToken,
  findProposalDuplicates,
  generateLocalApiToken,
  hashLocalApiToken,
  matchProposalGroups,
  normalizeStoredProposals,
  pendingCountFor,
  planProposalAccept,
  routeLocalApi,
  sweepProposals,
  type LocalApiBackend,
  type LocalApiCaller
} from '@infra/core'
import {
  IPC,
  LOCAL_API_LIMITS,
  hostTagViews,
  localApiBaseUrl,
  normalizeLocalApiPort,
  normalizeLocalApiScopes,
  type HostProposalAcceptInput,
  type HostProposalAcceptResult,
  type HostProposalAuth,
  type HostProposalDetailDto,
  type HostProposalRecord,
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

export function registerLocalApiIpc(): () => void {
  let settings = readSettings()
  let status: LocalApiStatusDto = { running: false, baseUrl: localApiBaseUrl(settings.port) }
  let proposals: HostProposalRecord[] = sweepProposals(normalizeStoredProposals(readJson(proposalsPath())), Date.now()).records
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
  const proposalList = (): HostProposalRecord[] => [...proposals].sort((a, b) => b.createdAt - a.createdAt)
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
    getProposal: (caller, id) => proposals.find((p) => p.id === id && p.tokenId === caller.tokenId) ?? null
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
    const duplicates = findProposalDuplicates(
      record.rows,
      vault.listHosts().map((h) => ({ id: h.id, label: h.label, hostname: h.hostname, port: h.port, username: h.username }))
    )
    const groupIds = matchProposalGroups(record.rows, vault.listGroups())
    return {
      ...record,
      rows: record.rows.map((row, index) => ({ ...row, index, duplicateOf: duplicates[index] ?? null, groupId: groupIds[index] ?? null }))
    }
  })

  ipcMain.handle(IPC.LOCAL_API_ACCEPT_PROPOSAL, (_e, raw: unknown): HostProposalAcceptResult => {
    requireUnlocked()
    const input = (raw ?? {}) as Partial<HostProposalAcceptInput>
    const record = proposals.find((p) => p.id === input.id)
    if (!record) throw new Error('Đề xuất không còn tồn tại (đã hết hạn hoặc bị xoá)')
    if (record.status !== 'pending') throw new Error('Đề xuất này đã được xử lý')
    const vault = getVault()
    const groups = vault.listGroups()
    const hosts = vault.listHosts()
    const plan = planProposalAccept(
      record,
      {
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
    const saved = vault.addHostsBatch(plan.hosts)
    recordDailyActivity('hosts', { hostLabels: saved.map((h) => h.label), detail: record.tokenName, count: saved.length })
    proposals = proposals.map((p) =>
      p.id === record.id ? { ...p, status: 'accepted', decidedAt: Date.now(), added: saved.map((h) => ({ id: h.id, label: h.label })), skipped: plan.skipped } : p
    )
    saveProposals()
    emitProposals()
    recordEvent({ kind: 'info', source: 'app', severity: 'info', title: `API: đã thêm ${saved.length} host từ đề xuất của "${record.tokenName}"` })
    return { added: saved.length, skipped: plan.skipped }
  })

  ipcMain.handle(IPC.LOCAL_API_REJECT_PROPOSAL, (_e, id: unknown): void => {
    const record = proposals.find((p) => p.id === id)
    if (!record || record.status !== 'pending') return
    proposals = proposals.map((p) => (p.id === id ? { ...p, status: 'rejected', decidedAt: Date.now(), skipped: p.rows.length } : p))
    saveProposals()
    emitProposals()
  })

  ipcMain.handle(IPC.LOCAL_API_ACTIVITY, (): LocalApiActivityDto[] => [...activity].reverse())
  ipcMain.handle(IPC.LOCAL_API_CLEAR_ACTIVITY, (): void => {
    activity.length = 0
  })

  void apply()

  return () => {
    clearInterval(sweepTimer)
    if (settingsTimer) saveSettingsNow()
    void server.stop()
  }
}
