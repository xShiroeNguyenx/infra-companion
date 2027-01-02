import { LOCAL_API_LIMITS, type HostProposalRow, type PluginCheckSignal } from '@infra/shared'
import { parseHostProposal } from '../../localApi/hostProposal'
import { isPluginMethod, type PluginMethod } from './permissions'
import { SEALED_PASSWORD_RE } from './sealedSecret'

/**
 * Message giữa iframe plugin và app. Mọi thứ từ iframe là dữ liệu KHÔNG tin cậy: kiểm hình dạng
 * và trần kích thước ở đây, trước khi `checkPluginCall` xét quyền và main làm việc. Thuần → test được.
 */

export const PLUGIN_RPC_VERSION = 2

export const SAVE_FORMATS = ['md', 'html', 'txt', 'json', 'csv'] as const
export type PluginSaveFormat = (typeof SAVE_FORMATS)[number]
export type PluginNotifyKind = 'info' | 'success' | 'warning' | 'error'

export interface PluginParamsMap {
  'app.info': Record<string, never>
  'hosts.list': Record<string, never>
  'hosts.pick': { title: string | null; suggestedHostId: string | null }
  'hosts.exec': { hostId: string; command: string; timeoutMs: number | null }
  'hosts.runScript': { hostId: string; scriptId: string; vars: Record<string, string>; positional: string[]; timeoutMs: number | null }
  'hosts.cancel': { jobId: string }
  /** `sealed[i]`: mật khẩu dòng i đã mã hoá trong iframe (RSA-OAEP), null = không gửi kèm. */
  'hosts.proposeAdd': { rows: HostProposalRow[]; note: string | null; sealed: Array<string | null> }
  'hosts.proposeRemove': { hostIds: string[]; note: string | null }
  'hosts.proposal': { id: string }
  'hosts.owned': Record<string, never>
  'hosts.sealKey': Record<string, never>
  'db.list': Record<string, never>
  'db.pick': { title: string | null; suggestedId: string | null }
  /** `runId` do SDK sinh, để huỷ được khi lời gọi còn đang chờ. */
  'db.runScript': { connectionId: string; scriptId: string; runId: string; timeoutMs: number | null }
  'db.cancel': { runId: string }
  'checks.current': Record<string, never>
  'checks.report': { runId: string; signals: PluginCheckSignal[] }
  /** Plugin tự nói lượt này không kiểm được (đọc output hỏng, thiếu quyền trên server…). */
  'checks.fail': { runId: string; message: string }
  'checks.schedules': Record<string, never>
  'checks.setup': { targetId: string }
  'ai.ask': { system: string; input: string; maxTokens: number | null }
  'ai.openChat': { title: string; brief: string; question: string | null; hostIds: string[] }
  'storage.get': { key: string }
  'storage.set': { key: string; value: unknown }
  'storage.delete': { key: string }
  'storage.keys': { prefix: string | null }
  'files.save': { suggestedName: string; format: PluginSaveFormat; content: string }
  'ui.notify': { message: string; kind: PluginNotifyKind }
  'ui.copy': { text: string }
  'terminal.subscribe': Record<string, never>
  'terminal.unsubscribe': Record<string, never>
  'terminal.insert': { text: string }
}

export interface PluginCall {
  id: string
  method: PluginMethod
  params: unknown
}

const CALL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const HOST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const SCRIPT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const STORAGE_KEY_RE = /^[A-Za-z0-9._:-]{1,128}$/
const NUL_RE = /\u0000/
const PROPOSAL_ID_RE = /^p_[A-Za-z0-9_-]{1,64}$/
/** Số host tối đa một lần đề xuất gỡ. */
export const PROPOSE_REMOVE_MAX = 100

/** `disk_low`, `no_pk:shop.orders`: tên vấn đề, có thể ghép tên đối tượng. */
const CHECK_KEY_RE = /^[^\u0000-\u001f\u007f]{1,200}$/
export const CHECK_SIGNALS_MAX = 50
export const CHECK_TITLE_MAX = 160
export const CHECK_DETAIL_MAX = 500

export const EXEC_TIMEOUT_MIN_MS = 1_000
/** Trần 15 phút — bằng trần một phần của tính năng quét log có sẵn. */
export const EXEC_TIMEOUT_MAX_MS = 15 * 60_000
export const STORAGE_VALUE_MAX_BYTES = 2 * 1024 * 1024
export const SAVE_CONTENT_MAX_BYTES = 10 * 1024 * 1024
/** Trần kho dữ liệu của MỘT plugin trong vault. */
export const PLUGIN_STORAGE_MAX_BYTES = 50 * 1024 * 1024
export const PLUGIN_STORAGE_MAX_KEYS = 10_000

/** Vault ném khi một plugin vượt trần kho — main đổi thành lỗi có chủ đích cho plugin. */
export class PluginStorageQuotaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PluginStorageQuotaError'
  }
}

export type ParseCallResult = { ok: true; call: PluginCall } | { ok: false; error: string; id: string | null }

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Bóc một message thô từ iframe thành lời gọi. Message không phải lời gọi v2 → lỗi kèm id (nếu đọc được). */
export function parsePluginMessage(raw: unknown): ParseCallResult {
  if (!isObject(raw)) return { ok: false, error: 'message phải là object', id: null }
  const id = typeof raw.id === 'string' && CALL_ID_RE.test(raw.id) ? raw.id : null
  if (raw.v !== PLUGIN_RPC_VERSION) return { ok: false, error: `v phải là ${PLUGIN_RPC_VERSION}`, id }
  if (raw.kind !== 'call') return { ok: false, error: 'kind phải là "call"', id }
  if (!id) return { ok: false, error: 'id phải là chuỗi 1–64 ký tự [A-Za-z0-9_-]', id: null }
  if (!isPluginMethod(raw.method)) return { ok: false, error: `method không hỗ trợ: ${String(raw.method).slice(0, 64)}`, id }
  return { ok: true, call: { id, method: raw.method, params: raw.params } }
}

export type ParamsResult<M extends PluginMethod> = { ok: true; value: PluginParamsMap[M] } | { ok: false; error: string }

// ── bộ kiểm nhỏ ───────────────────────────────────────────────────────────────
class Bad extends Error {}

function str(o: Record<string, unknown>, key: string, max: number, opts: { optional?: boolean; allowEmpty?: boolean } = {}): string | null {
  const v = o[key]
  if (v === undefined || v === null) {
    if (opts.optional) return null
    throw new Bad(`${key} bắt buộc`)
  }
  if (typeof v !== 'string') throw new Bad(`${key} phải là chuỗi`)
  if (!opts.allowEmpty && v.trim() === '') throw new Bad(`${key} không được rỗng`)
  if (v.length > max) throw new Bad(`${key} dài quá ${max} ký tự`)
  if (NUL_RE.test(v)) throw new Bad(`${key} có ký tự NUL`)
  return v
}

function bytesMax(value: string, max: number, key: string): void {
  if (Buffer.byteLength(value, 'utf8') > max) throw new Bad(`${key} lớn quá ${Math.round(max / 1024 / 1024)} MiB`)
}

function matching(o: Record<string, unknown>, key: string, re: RegExp, optional = false): string | null {
  const v = o[key]
  if ((v === undefined || v === null) && optional) return null
  if (typeof v !== 'string' || !re.test(v)) throw new Bad(`${key} không hợp lệ`)
  return v
}

function timeout(o: Record<string, unknown>): number | null {
  const v = o.timeoutMs
  if (v === undefined || v === null) return null
  if (typeof v !== 'number' || !Number.isInteger(v) || v < EXEC_TIMEOUT_MIN_MS || v > EXEC_TIMEOUT_MAX_MS) {
    throw new Bad(`timeoutMs phải là số nguyên ${EXEC_TIMEOUT_MIN_MS}–${EXEC_TIMEOUT_MAX_MS}`)
  }
  return v
}

function stringRecord(v: unknown, key: string): Record<string, string> {
  if (v === undefined || v === null) return {}
  if (!isObject(v)) throw new Bad(`${key} phải là object`)
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string') throw new Bad(`${key}.${k} phải là chuỗi`)
    out[k] = val
  }
  return out
}

function stringArray(v: unknown, key: string, max: number, re?: RegExp): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > max) throw new Bad(`${key} phải là mảng tối đa ${max} phần tử`)
  return v.map((x, i) => {
    if (typeof x !== 'string' || (re && !re.test(x))) throw new Bad(`${key}[${i}] không hợp lệ`)
    return x
  })
}

/** Chữ thuần một dòng: xuống dòng và ký tự điều khiển thành dấu cách (tiêu đề đi vào thông báo và webhook). */
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()

/** Dấu hiệu của một lượt kiểm. Một cái sai là từ chối cả lượt: bỏ bớt trong im lặng sẽ thành "vấn đề đã hết". */
function checkSignals(v: unknown): PluginCheckSignal[] {
  if (!Array.isArray(v) || v.length > CHECK_SIGNALS_MAX) throw new Bad(`signals phải là mảng tối đa ${CHECK_SIGNALS_MAX} dấu hiệu`)
  const seen = new Set<string>()
  return v.map((raw, i) => {
    const where = `signals[${i}]`
    if (!isObject(raw)) throw new Bad(`${where} phải là object`)
    const { key, level } = raw
    if (typeof key !== 'string' || !CHECK_KEY_RE.test(key) || key.trim() !== key) throw new Bad(`${where}.key phải là chuỗi 1–200 ký tự, không ký tự điều khiển`)
    if (seen.has(key)) throw new Bad(`${where}.key trùng: "${key.slice(0, 60)}"`)
    seen.add(key)
    if (level !== 'danger' && level !== 'warn' && level !== 'info') throw new Bad(`${where}.level phải là danger / warn / info`)
    const title = oneLine(str(raw, 'title', CHECK_TITLE_MAX)!)
    if (title === '') throw new Bad(`${where}.title không được rỗng`)
    const detail = str(raw, 'detail', CHECK_DETAIL_MAX, { optional: true, allowEmpty: true })
    return { key, level, title, detail: detail === null || detail.trim() === '' ? null : detail.trim() }
  })
}

/** Giá trị lưu kho phải đi qua JSON được (main lưu dạng JSON mã hoá) và dưới trần. */
function jsonValue(v: unknown): unknown {
  if (v === undefined) throw new Bad('value bắt buộc (muốn xoá thì dùng storage.delete)')
  let text: string
  try {
    text = JSON.stringify(v)
  } catch {
    throw new Bad('value phải chuyển được thành JSON')
  }
  if (text === undefined) throw new Bad('value phải chuyển được thành JSON')
  bytesMax(text, STORAGE_VALUE_MAX_BYTES, 'value')
  return JSON.parse(text) as unknown
}

/** Kiểm + chuẩn hoá tham số của một method. Không throw. */
export function validatePluginParams<M extends PluginMethod>(method: M, params: unknown): ParamsResult<M> {
  const p = params === undefined || params === null ? {} : params
  if (!isObject(p)) return { ok: false, error: 'params phải là object' }
  try {
    return { ok: true, value: parse(method, p) as PluginParamsMap[M] }
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message }
    throw e
  }
}

function parse(method: PluginMethod, p: Record<string, unknown>): PluginParamsMap[PluginMethod] {
  switch (method) {
    case 'app.info':
    case 'hosts.list':
    case 'hosts.owned':
    case 'hosts.sealKey':
    case 'db.list':
    case 'checks.current':
    case 'checks.schedules':
    case 'terminal.subscribe':
    case 'terminal.unsubscribe':
      return {}
    case 'hosts.pick':
      return { title: str(p, 'title', 100, { optional: true }), suggestedHostId: matching(p, 'suggestedHostId', HOST_ID_RE, true) }
    case 'hosts.exec':
      return { hostId: matching(p, 'hostId', HOST_ID_RE)!, command: str(p, 'command', 8192)!, timeoutMs: timeout(p) }
    case 'hosts.runScript':
      // Tên/giá trị tham số được `buildScriptCommand` siết tiếp (chữ thường, không ký tự điều khiển…)
      return {
        hostId: matching(p, 'hostId', HOST_ID_RE)!,
        scriptId: matching(p, 'scriptId', SCRIPT_ID_RE)!,
        vars: stringRecord(p.vars, 'vars'),
        positional: stringArray(p.positional, 'positional', 64),
        timeoutMs: timeout(p)
      }
    case 'db.pick':
      return { title: str(p, 'title', 100, { optional: true }), suggestedId: matching(p, 'suggestedId', HOST_ID_RE, true) }
    case 'db.runScript':
      return {
        connectionId: matching(p, 'connectionId', HOST_ID_RE)!,
        scriptId: matching(p, 'scriptId', SCRIPT_ID_RE)!,
        runId: matching(p, 'runId', CALL_ID_RE)!,
        timeoutMs: timeout(p)
      }
    case 'db.cancel':
      return { runId: matching(p, 'runId', CALL_ID_RE)! }
    case 'checks.report':
      return { runId: matching(p, 'runId', CALL_ID_RE)!, signals: checkSignals(p.signals) }
    case 'checks.fail':
      return { runId: matching(p, 'runId', CALL_ID_RE)!, message: oneLine(str(p, 'message', CHECK_DETAIL_MAX)!) }
    case 'checks.setup':
      return { targetId: matching(p, 'targetId', HOST_ID_RE)! }
    case 'hosts.cancel':
      return { jobId: matching(p, 'jobId', CALL_ID_RE)! }
    case 'hosts.proposeAdd': {
      // Mật khẩu chỉ được đi dưới dạng đã niêm phong (`sealedPassword`, SDK mã hoá trong iframe). Tách
      // nó ra khỏi dòng rồi mới qua cùng bộ kiểm với API: `password` chữ thường hay field bí mật khác
      // vẫn bị từ chối. Lời lỗi chỉ nêu vị trí, không bao giờ chép giá trị.
      const sealed: Array<string | null> = []
      const hosts = Array.isArray(p.hosts)
        ? p.hosts.map((raw, index) => {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('sealedPassword' in raw)) {
              sealed.push(null)
              return raw
            }
            const { sealedPassword, ...rest } = raw as Record<string, unknown>
            if (sealedPassword === null || sealedPassword === undefined) sealed.push(null)
            else if (typeof sealedPassword === 'string' && SEALED_PASSWORD_RE.test(sealedPassword)) sealed.push(sealedPassword)
            else throw new Bad(`hosts[${index}].sealedPassword không phải bản mã của SDK (dùng infra.hosts.proposeAdd với field password)`)
            return rest
          })
        : p.hosts
      const parsed = parseHostProposal({ note: p.note ?? undefined, hosts })
      if (!parsed.ok) {
        const first = parsed.issues[0]
        const where = first ? `${first.row !== null ? `hosts[${first.row}]` : 'params'}${first.field ? `.${first.field}` : ''}: ${first.problem}` : parsed.message
        throw new Bad(
          parsed.code === 'secret_field'
            ? `Không gửi mật khẩu / key / token dạng chữ thường (${where}). Mật khẩu: để SDK mã hoá (field password của infra.hosts.proposeAdd); key / token: không nhận`
            : `Danh sách host không hợp lệ (${where})`
        )
      }
      // Mọi lỗi đã làm hỏng cả lượt ở trên → còn tới đây thì rows khớp 1-1 với hosts gửi lên
      return { rows: parsed.rows, note: parsed.note, sealed: sealed.length === parsed.rows.length ? sealed : parsed.rows.map(() => null) }
    }
    case 'hosts.proposeRemove': {
      const hostIds = [...new Set(stringArray(p.hostIds, 'hostIds', PROPOSE_REMOVE_MAX, HOST_ID_RE))]
      if (hostIds.length === 0) throw new Bad('hostIds không được rỗng')
      return { hostIds, note: str(p, 'note', LOCAL_API_LIMITS.noteMax, { optional: true }) }
    }
    case 'hosts.proposal':
      return { id: matching(p, 'id', PROPOSAL_ID_RE)! }
    case 'ai.ask': {
      const maxTokens = p.maxTokens
      if (maxTokens !== undefined && maxTokens !== null && (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 16384)) {
        throw new Bad('maxTokens phải là số nguyên 1–16384')
      }
      return { system: str(p, 'system', 20_000)!, input: str(p, 'input', 200_000)!, maxTokens: (maxTokens as number | undefined) ?? null }
    }
    case 'ai.openChat':
      return {
        title: str(p, 'title', 200)!,
        brief: str(p, 'brief', 100_000)!,
        question: str(p, 'question', 4000, { optional: true }),
        hostIds: stringArray(p.hostIds, 'hostIds', 8, HOST_ID_RE)
      }
    case 'storage.get':
    case 'storage.delete':
      return { key: matching(p, 'key', STORAGE_KEY_RE)! }
    case 'storage.set':
      return { key: matching(p, 'key', STORAGE_KEY_RE)!, value: jsonValue(p.value) }
    case 'storage.keys': {
      const prefix = p.prefix
      if (prefix !== undefined && prefix !== null && (typeof prefix !== 'string' || prefix.length > 128 || !/^[A-Za-z0-9._:-]*$/.test(prefix))) {
        throw new Bad('prefix không hợp lệ')
      }
      return { prefix: (prefix as string | undefined) ?? null }
    }
    case 'files.save': {
      const format = p.format
      if (!(SAVE_FORMATS as readonly unknown[]).includes(format)) throw new Bad(`format phải là một trong: ${SAVE_FORMATS.join(', ')}`)
      const content = str(p, 'content', SAVE_CONTENT_MAX_BYTES)!
      bytesMax(content, SAVE_CONTENT_MAX_BYTES, 'content')
      return { suggestedName: str(p, 'suggestedName', 120)!, format: format as PluginSaveFormat, content }
    }
    case 'ui.notify': {
      const kind = p.kind ?? 'info'
      if (kind !== 'info' && kind !== 'success' && kind !== 'warning' && kind !== 'error') throw new Bad('kind phải là info / success / warning / error')
      return { message: str(p, 'message', 500)!, kind }
    }
    case 'ui.copy': {
      const textValue = str(p, 'text', 1024 * 1024, { allowEmpty: true })!
      return { text: textValue }
    }
    case 'terminal.insert':
      return { text: sanitizeTerminalInsert(str(p, 'text', 4096)!) }
  }
}

/**
 * Chữ plugin muốn chèn vào dòng lệnh: bỏ MỌI ký tự điều khiển C0/C1 và DEL — kể cả `\r`/`\n`
 * (không có Enter thì lệnh không tự chạy, người dùng phải đọc rồi bấm) và ESC (chuỗi escape có
 * thể giả phím). Tab đổi thành dấu cách để không kích hoạt tự hoàn thành của shell.
 */
export function sanitizeTerminalInsert(text: string): string {
  return text.replace(/\t/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
}
