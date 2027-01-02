import type { McpApprovalReason } from '@infra/shared'
import { classifyMcpCommand } from '../../mcp/commandPolicy'
import type { PluginManifestV2, PluginPermission } from './manifest'

/**
 * Quyền của plugin v2: method nào cần quyền gì, bản đồng ý của người dùng còn hiệu lực không,
 * và một lệnh tự do lên host được chạy / phải hỏi / bị từ chối. Thuần → test được.
 * Main gọi `checkPluginCall` cho MỌI lời gọi trước khi làm bất cứ việc gì.
 */

export const PLUGIN_METHODS = [
  'app.info',
  'hosts.list',
  'hosts.pick',
  'hosts.exec',
  'hosts.runScript',
  'hosts.cancel',
  'hosts.proposeAdd',
  'hosts.proposeRemove',
  'hosts.proposal',
  'hosts.owned',
  'hosts.sealKey',
  'db.list',
  'db.pick',
  'db.runScript',
  'db.cancel',
  'checks.current',
  'checks.report',
  'checks.fail',
  'checks.schedules',
  'checks.setup',
  'ai.ask',
  'ai.openChat',
  'storage.get',
  'storage.set',
  'storage.delete',
  'storage.keys',
  'files.save',
  'ui.notify',
  'ui.copy',
  'terminal.subscribe',
  'terminal.unsubscribe',
  'terminal.insert'
] as const

export type PluginMethod = (typeof PLUGIN_METHODS)[number]

/** null = không cần khai quyền (chỉ chạm dữ liệu của chính plugin, hoặc có người dùng thao tác). */
export const METHOD_PERMISSION: Record<PluginMethod, PluginPermission | null> = {
  'app.info': null,
  'hosts.list': 'hosts.exec',
  'hosts.pick': 'hosts.exec',
  'hosts.exec': 'hosts.exec',
  'hosts.runScript': 'hosts.exec',
  'hosts.cancel': 'hosts.exec',
  // Thêm / gỡ host chỉ là ĐỀ XUẤT: người dùng duyệt trong app mới có hiệu lực, và chỉ gỡ được host
  // do chính plugin thêm. Không chạm credential: cách xác thực do người dùng chọn lúc duyệt.
  'hosts.proposeAdd': 'hosts.propose',
  'hosts.proposeRemove': 'hosts.propose',
  'hosts.proposal': 'hosts.propose',
  'hosts.owned': 'hosts.propose',
  // Khoá công khai để SDK mã hoá mật khẩu gửi kèm ngay trong iframe — chỉ có chiều vào
  'hosts.sealKey': 'hosts.propose',
  // Kết nối và mật khẩu do người dùng khai trong hộp thoại của app; plugin chỉ thấy id + nhãn, và chỉ
  // chạy được script SQL đã khai trong gói
  'db.list': 'db.query',
  'db.pick': 'db.query',
  'db.runScript': 'db.query',
  'db.cancel': 'db.query',
  // Chỉ có nghĩa trong một lượt kiểm tra định kỳ người dùng đã bật; script nó chạy vẫn cần quyền như thường
  'checks.current': null,
  'checks.report': null,
  'checks.fail': null,
  // Lịch của chính plugin (không có tên máy); `setup` chỉ mở hộp của app, người dùng bấm Lưu mới có lịch
  'checks.schedules': null,
  'checks.setup': null,
  'ai.ask': 'ai',
  'ai.openChat': 'ai',
  'storage.get': null,
  'storage.set': null,
  'storage.delete': null,
  'storage.keys': null,
  'files.save': null,
  'ui.notify': null,
  'ui.copy': null,
  'terminal.subscribe': 'terminal.read',
  'terminal.unsubscribe': 'terminal.read',
  'terminal.insert': 'terminal.insert'
}

/**
 * Lượt kiểm tra định kỳ chạy lúc không có ai ngồi trước máy: chỉ được gọi những thứ không cần người
 * bấm, không tốn tiền, và không chạm gì ngoài mục tiêu của lượt.
 */
export const UNATTENDED_METHODS: ReadonlySet<PluginMethod> = new Set<PluginMethod>([
  'app.info',
  'checks.current',
  'checks.report',
  'checks.fail',
  'hosts.runScript',
  'hosts.cancel',
  'db.runScript',
  'db.cancel',
  'storage.get',
  'storage.set',
  'storage.delete',
  'storage.keys'
])

export function isPluginMethod(value: unknown): value is PluginMethod {
  return typeof value === 'string' && (PLUGIN_METHODS as readonly string[]).includes(value)
}

/** Điều người dùng đã đồng ý cho một plugin: lưu ở main, không nằm trong gói plugin. */
export interface PluginConsent {
  /** Version plugin lúc đồng ý (chỉ để hiển thị). */
  version: string
  permissions: PluginPermission[]
  /** id script → sha256 nội dung lúc đồng ý. */
  scripts: Record<string, string>
  /** Host người dùng đã chọn cho plugin (qua hộp chọn host của app). */
  hosts: string[]
  /**
   * id theme → digest mọi file của theme lúc đồng ý (`themeDigest`). Không có = plugin không có
   * theme lúc đồng ý (bản đồng ý từ trước khi app có theme plugin cũng vậy).
   */
  themes?: Record<string, string>
}

export type ConsentStatus =
  | { state: 'ok' }
  | { state: 'never' }
  | {
      state: 'changed'
      addedPermissions: PluginPermission[]
      changedScripts: string[]
      addedScripts: string[]
      changedThemes: string[]
      addedThemes: string[]
    }

/** So một bảng id → digest hiện tại với bảng đã đồng ý: id mới, id đổi digest. */
function diffDigests(current: Record<string, string>, agreed: Record<string, string>): { changed: string[]; added: string[] } {
  const changed: string[] = []
  const added: string[] = []
  for (const [id, digest] of Object.entries(current)) {
    const was = agreed[id]
    if (was === undefined) added.push(id)
    else if (was !== digest) changed.push(id)
  }
  return { changed: changed.sort(), added: added.sort() }
}

/**
 * Bản đồng ý còn phủ manifest hiện tại không. Quyền mới, script mới/đổi nội dung hay theme mới/đổi
 * file → phải duyệt lại. Bớt quyền, bớt script hay bớt theme thì không cần hỏi (plugin làm được ít
 * hơn trước).
 */
export function consentStatus(
  manifest: Pick<PluginManifestV2, 'permissions'>,
  scriptDigests: Record<string, string>,
  consent: PluginConsent | null,
  themeDigests: Record<string, string> = {}
): ConsentStatus {
  if (!consent) return { state: 'never' }
  const addedPermissions = manifest.permissions.filter((p) => !consent.permissions.includes(p))
  const scripts = diffDigests(scriptDigests, consent.scripts)
  const themes = diffDigests(themeDigests, consent.themes ?? {})
  const changes = addedPermissions.length + scripts.changed.length + scripts.added.length + themes.changed.length + themes.added.length
  if (changes === 0) return { state: 'ok' }
  return {
    state: 'changed',
    addedPermissions,
    changedScripts: scripts.changed,
    addedScripts: scripts.added,
    changedThemes: themes.changed,
    addedThemes: themes.added
  }
}

/** Bản đồng ý mới khi người dùng bấm "Cho phép" — giữ lại các host đã chọn từ trước. */
export function grantConsent(
  manifest: Pick<PluginManifestV2, 'version' | 'permissions'>,
  scriptDigests: Record<string, string>,
  previous: PluginConsent | null,
  themeDigests: Record<string, string> = {}
): PluginConsent {
  return {
    version: manifest.version,
    permissions: [...manifest.permissions],
    scripts: { ...scriptDigests },
    hosts: manifest.permissions.includes('hosts.exec') ? [...(previous?.hosts ?? [])] : [],
    ...(Object.keys(themeDigests).length > 0 ? { themes: { ...themeDigests } } : {})
  }
}

/** Thêm một host vào bản đồng ý (người dùng chọn nó trong hộp chọn host). Không đổi bản gốc. */
export function grantHost(consent: PluginConsent, hostId: string): PluginConsent {
  return consent.hosts.includes(hostId) ? consent : { ...consent, hosts: [...consent.hosts, hostId] }
}

export type PluginCallCheck = { ok: true } | { ok: false; code: 'unknown-method' | 'not-declared' | 'needs-consent' }

/**
 * Lời gọi này có được làm không: method có thật, quyền cần thiết đã khai trong manifest VÀ nằm
 * trong bản đồng ý còn hiệu lực. Bản đồng ý lỗi thời chặn MỌI method cần quyền (kể cả quyền cũ):
 * plugin đang chờ duyệt lại thì không được chạy dở.
 */
export function checkPluginCall(
  method: unknown,
  declared: readonly PluginPermission[],
  consent: PluginConsent | null,
  status: ConsentStatus
): PluginCallCheck {
  if (!isPluginMethod(method)) return { ok: false, code: 'unknown-method' }
  const need = METHOD_PERMISSION[method]
  if (need === null) return { ok: true }
  if (!declared.includes(need)) return { ok: false, code: 'not-declared' }
  if (!consent || status.state !== 'ok' || !consent.permissions.includes(need)) return { ok: false, code: 'needs-consent' }
  return { ok: true }
}

export type HostExecDecision =
  | { action: 'run' }
  | { action: 'ask'; reason: McpApprovalReason }
  | { action: 'deny'; code: 'host-not-granted' }
  | { action: 'deny'; code: 'blocked'; reason: string }

/**
 * Lệnh tự do của plugin lên một host: cùng chính sách allowlist với MCP (`classifyMcpCommand`),
 * cộng điều kiện host phải nằm trong bản đồng ý. Nghi ngờ thì hỏi, không bao giờ tự chạy.
 */
export function decideHostExec(command: string, hostId: string, consent: PluginConsent | null): HostExecDecision {
  if (!consent || !consent.hosts.includes(hostId)) return { action: 'deny', code: 'host-not-granted' }
  const verdict = classifyMcpCommand(command)
  if (verdict.level === 'auto') return { action: 'run' }
  if (verdict.level === 'approval') return { action: 'ask', reason: verdict.reason }
  return { action: 'deny', code: 'blocked', reason: verdict.reason }
}
