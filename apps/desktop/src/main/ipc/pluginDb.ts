import { randomUUID } from 'node:crypto'
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  DB_CONNECTIONS_MAX,
  PluginCallError,
  dbConnectionDto,
  dbSecretKey,
  dbSecretPrefix,
  mergeDbConnection,
  openEndpointProbe,
  parseDbConnection,
  runSqlScript,
  sqlErrorCode,
  sshErrorCodeOf,
  type PluginBrokerAdapters,
  type PluginDbConnection,
  type ReplEndpointTarget
} from '@infra/core'
import { IPC, PLUGIN_DB_PICK_TIMEOUT_MS, type PluginV2DbConnectionDto, type PluginV2DbSaveResult, type PluginV2DbTestResult } from '@infra/shared'
import { ConnectCancelledError, NeedsDesktopError, makeHostKeyVerifier, makeKnownHostVerifier, prepareConnection } from './connection'
import { recordDailyActivity } from './dailyReport'
import { askRenderer } from './prompts'
import { TunnelStartError, borrowTunnel, borrowTunnelUnattended } from './tunnels'
import { getVault, touchActivity } from './vault'

/**
 * Nối MySQL cho plugin (quyền `db.query`), cùng hai đường với theo dõi replication: host SSH (bắc cầu tới
 * 127.0.0.1:<cổng> của chính host đó) hoặc tunnel loại L đã lưu. Mật khẩu đi một chiều từ form vào vault;
 * plugin chỉ có id + nhãn và nhận mã lỗi đã phân loại, câu lỗi thô (có địa chỉ, tài khoản) thì không.
 */

/** Lỗi trước khi tới MySQL, kèm mã plugin được phép thấy. */
class DbPathError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'DbPathError'
  }
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Người gọi phải đóng `probe` rồi gọi `release` (trả tunnel đã mượn). `sender` null = lượt kiểm tra định kỳ,
 * không có ai để hỏi: thiếu mật khẩu hay host key lạ thì hỏng với mã nói được lý do.
 */
async function openSession(sender: WebContents | null, c: PluginDbConnection) {
  const common = { probeMode: 'driver' as const, dbUser: c.user, dbPassword: c.password }
  let target: ReplEndpointTarget
  let release = (): void => undefined
  try {
    if (c.sourceKind === 'tunnel') {
      if (!sender && !getVault().getTunnel(c.sourceId)) throw new DbPathError('host-not-found', 'Tunnel của kết nối này đã bị xoá')
      const borrowed = sender ? await borrowTunnel(sender, c.sourceId) : await borrowTunnelUnattended(c.sourceId)
      const { rule } = borrowed
      release = borrowed.release
      target = { ...common, hostId: rule.hostId, dbPort: rule.bindPort, chain: [], localAddress: { host: rule.bindHost || '127.0.0.1', port: rule.bindPort } }
    } else {
      if (!getVault().getHost(c.sourceId)) throw new DbPathError('host-not-found', 'Host của kết nối này đã bị xoá, hãy sửa kết nối và chọn lại')
      const prepared = await prepareConnection(sender, c.sourceId)
      // Bắc cầu từ gate sẽ tới 127.0.0.1 của GATE, tức nhầm máy: phải đi bằng tunnel
      if (prepared.loginSteps.length > 0) {
        throw new DbPathError('login-script', 'Host này vào bằng login script nên không bắc cầu cổng thẳng được. Hãy tạo tunnel tới cổng MySQL rồi chọn tunnel đó')
      }
      target = { ...common, hostId: c.sourceId, dbPort: c.port, chain: prepared.chain }
    }
  } catch (e) {
    if (e instanceof DbPathError) throw e
    if (e instanceof ConnectCancelledError) throw new DbPathError('canceled', e.message)
    if (e instanceof NeedsDesktopError) throw new DbPathError('needs-user', e.message)
    if (!sender && e instanceof TunnelStartError) throw new DbPathError(`ssh-${e.code}`, e.message)
    if (/Vault đang khoá/.test(messageOf(e))) throw new PluginCallError('vault-locked', 'Infra Companion đang khoá')
    throw new DbPathError(c.sourceKind === 'tunnel' ? 'tunnel' : 'ssh-other', messageOf(e))
  }
  try {
    const session = await openEndpointProbe(target, sender ? makeHostKeyVerifier(sender) : makeKnownHostVerifier(() => undefined))
    return { probe: session.probe, hostId: target.hostId, release }
  } catch (e) {
    release()
    // Lỗi của MySQL thì ra số; còn lại là lỗi của chặng SSH
    const code = sqlErrorCode(e) ?? (c.sourceKind === 'tunnel' ? 'failed' : `ssh-${sshErrorCodeOf(e)}`)
    throw new DbPathError(code, messageOf(e))
  }
}

function load(pluginId: string, id: string): PluginDbConnection | null {
  return parseDbConnection(getVault().pluginSecretGet('db', dbSecretKey(pluginId, id)))
}

function loadAll(pluginId: string): PluginDbConnection[] {
  const vault = getVault()
  const prefix = dbSecretPrefix(pluginId)
  return vault
    .pluginSecretKeys('db')
    .filter((k) => k.startsWith(prefix))
    .map((k) => parseDbConnection(vault.pluginSecretGet('db', k)))
    .filter((c): c is PluginDbConnection => c !== null)
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** Kết nối DB của một plugin (id + nhãn) cho màn hình kiểm tra định kỳ. Vault khoá thì ném. */
export function pluginDbConnection(pluginId: string, id: string): { id: string; label: string } | null {
  const c = load(pluginId, id)
  return c ? { id: c.id, label: c.label } : null
}

/** Gỡ plugin → mật khẩu DB của nó không ở lại. */
export function clearPluginDb(pluginId: string): void {
  const vault = getVault()
  const prefix = dbSecretPrefix(pluginId)
  for (const k of vault.pluginSecretKeys('db')) if (k.startsWith(prefix)) vault.pluginSecretDelete('db', k)
}

export function pluginDbAdapter(mainSender: () => WebContents | null): NonNullable<PluginBrokerAdapters['db']> {
  const requireUnlocked = (): void => {
    if (getVault().state() !== 'unlocked') throw new PluginCallError('vault-locked', 'Infra Companion đang khoá')
  }
  return {
    list: (pluginId) => {
      requireUnlocked()
      return loadAll(pluginId).map((c) => ({ id: c.id, label: c.label }))
    },
    pick: async (req) => {
      requireUnlocked()
      const sender = mainSender()
      if (!sender) return null
      const answer = await askRenderer<string | null>(sender, IPC.PLUGINS_V2_PICK_DB, { ...req }, PLUGIN_DB_PICK_TIMEOUT_MS)
      return typeof answer === 'string' ? answer : null
    },
    run: async (req) => {
      requireUnlocked()
      const sender = req.unattended ? null : mainSender()
      const c = load(req.pluginId, req.connectionId)
      if (!c || (!sender && !req.unattended)) return { connected: false, code: 'failed' }
      let opened: Awaited<ReturnType<typeof openSession>>
      try {
        opened = await openSession(sender, c)
      } catch (e) {
        if (!(e instanceof DbPathError)) throw e
        console.warn(`[plugin:${req.pluginId}] db connect failed: ${e.code}`)
        return { connected: false, code: e.code }
      }
      try {
        // Báo cáo hằng ngày chỉ gồm việc người dùng làm
        if (!req.unattended) recordDailyActivity('plugin', { hostIds: [opened.hostId], detail: req.pluginName })
        return await runSqlScript(opened.probe, req.statements, { signal: req.signal, ...(req.timeoutMs === null ? {} : { timeoutMs: req.timeoutMs }) })
      } finally {
        opened.release()
      }
    }
  }
}

/** IPC của hộp khai kết nối. `known`: plugin có thật; `fromApp`: lời gọi đến từ trang app, không phải iframe. */
export function registerPluginDbIpc(
  fromApp: (event: IpcMainInvokeEvent) => boolean,
  known: (id: unknown) => id is string,
  onDeleted: (pluginId: string, connectionId: string) => void
): void {
  const guard = (event: IpcMainInvokeEvent, pluginId: unknown): string => {
    if (!fromApp(event) || !known(pluginId)) throw new Error('Lời gọi không hợp lệ')
    touchActivity()
    return pluginId
  }
  const dtos = (pluginId: string): PluginV2DbConnectionDto[] => loadAll(pluginId).map(dbConnectionDto)
  const idOf = (input: unknown): string | null => {
    const id = input && typeof input === 'object' ? (input as { id?: unknown }).id : null
    return typeof id === 'string' ? id : null
  }

  ipcMain.handle(IPC.PLUGINS_V2_DB_LIST, (event, pluginId: unknown) => dtos(guard(event, pluginId)))

  ipcMain.handle(IPC.PLUGINS_V2_DB_SAVE, (event, raw: unknown, input: unknown): PluginV2DbSaveResult => {
    const pluginId = guard(event, raw)
    const given = idOf(input)
    const previous = given ? load(pluginId, given) : null
    if (!previous && loadAll(pluginId).length >= DB_CONNECTIONS_MAX) return { ok: false, field: 'limit' }
    const id = previous?.id ?? randomUUID()
    const merged = mergeDbConnection(input, previous, id, Date.now())
    if (!merged.ok) return merged
    getVault().pluginSecretSet('db', dbSecretKey(pluginId, id), JSON.stringify(merged.value))
    return { ok: true, id, connections: dtos(pluginId) }
  })

  ipcMain.handle(IPC.PLUGINS_V2_DB_DELETE, (event, raw: unknown, id: unknown) => {
    const pluginId = guard(event, raw)
    if (typeof id === 'string') {
      getVault().pluginSecretDelete('db', dbSecretKey(pluginId, id))
      onDeleted(pluginId, id)
    }
    return dtos(pluginId)
  })

  ipcMain.handle(IPC.PLUGINS_V2_DB_TEST, async (event, raw: unknown, input: unknown): Promise<PluginV2DbTestResult> => {
    const pluginId = guard(event, raw)
    const given = idOf(input)
    const merged = mergeDbConnection(input, given ? load(pluginId, given) : null, given ?? 'test', Date.now())
    if (!merged.ok) return { ok: false, message: merged.field }
    try {
      const { probe, release } = await openSession(event.sender, merged.value)
      try {
        const rows = await probe.queryRows('SELECT VERSION() AS v')
        return { ok: true, version: String(rows[0]?.v ?? '') }
      } finally {
        probe.close()
        release()
      }
    } catch (e) {
      return { ok: false, message: messageOf(e) }
    }
  })
}
