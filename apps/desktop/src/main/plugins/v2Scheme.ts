import { readFile, realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { protocol, session, type BrowserWindow, type WebFrameMain } from 'electron'
import { pluginAssetPathOf, pluginResponseHeaders, resolvePluginAsset } from '@infra/core'
import type { PluginV2FrameCheck } from '@infra/shared'

/**
 * Plugin v2 — scheme `infra-plugin://<id>/…` và các rào quanh iframe plugin (docs/PLUGIN-V2.md,
 * mục "Rào chắn"). Mỗi rào có một kiểm tra tường minh ở đây; thiếu một rào thì cả hệ thống tắt
 * chứ không chạy với cách ly yếu hơn.
 */

export const PLUGIN_SCHEME = 'infra-plugin'
const PLUGIN_PREFIX = `${PLUGIN_SCHEME}://`
const PROBE_TIMEOUT_MS = 3000
/**
 * Dấu hiệu RIÊNG của app, không phải `typeof require`/`typeof process`: plugin đóng gói kèm
 * requirejs hay polyfill `process` có sẵn hai cái tên đó mà vẫn sạch. Trả mảng boolean (không qua
 * `join` của trang). Mục tiêu là bắt cấu hình sai (preload/Node lọt vào frame con), không phải
 * chống plugin cố tình giả — preload mà đã lọt thì plugin đó vốn làm được mọi thứ.
 */
const LEAK_PROBE = `(() => {
  try {
    const api = window.infra
    const preload = !!(api && api.pluginsV2 && typeof api.pluginsV2.call === 'function')
    const node = !!(typeof process === 'object' && process && process.versions && process.versions.electron)
    return [preload, node]
  } catch (e) {
    return ['error']
  }
})()`

/**
 * Phải gọi TRƯỚC `app.whenReady()`, và Electron chỉ cho gọi một lần cho cả app.
 * `standard`: có origin `infra-plugin://<id>` và URL tương đối chạy đúng. `secure`: là secure
 * context. KHÔNG `bypassCSP` (sẽ bỏ qua CSP của chính trang plugin), KHÔNG `supportFetchAPI`.
 * `corsEnabled`: trình duyệt LUÔN tải web font ở chế độ CORS. Thiếu nó thì font của theme (trang app
 * là `file://` / `http://localhost`) và font riêng trong tab plugin (iframe sandbox có origin rỗng)
 * đều bị chặn, im lặng rơi về font hệ thống. Chỉ file font mang `Access-Control-Allow-Origin`
 * (`pluginResponseHeaders`); file nào được phục vụ cho frame nào vẫn do rào ở `guardPluginFrames`
 * quyết, và `fetch` tới scheme này vẫn bị CSP chặn ở cả trang app lẫn trang plugin.
 */
export function registerPluginSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: PLUGIN_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }])
}

function pluginIdOfUrl(url: string): string | null {
  if (!url.startsWith(PLUGIN_PREFIX)) return null
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

/** URL của frame; frame đã huỷ thì Electron ném khi đọc thuộc tính. */
function frameUrl(frame: WebFrameMain | null | undefined): string {
  try {
    return frame?.url ?? ''
  } catch {
    return ''
  }
}

const notFound = (): Response => new Response(null, { status: 404 })

/**
 * Phục vụ file trong gói. `isServable(id)`: chỉ plugin đã quét thấy và hợp lệ. Ngoài kiểm đường
 * dẫn của `resolvePluginAsset`, kiểm thêm `realpath`: gói có symlink trỏ ra ngoài thư mục plugin
 * thì không phục vụ.
 *
 * `encryptedFile(id, path)`: plugin hạn chế (gói mã hoá) — trả nội dung đã giải mã, `null` = không
 * phục vụ (chưa mở khoá / không có file), `undefined` = plugin là thư mục thường, đọc đĩa như cũ.
 *
 * `verifyBody(id, path, body)`: kiểm cuối trước khi trả — file theme phải trùng đúng nội dung đã ghim
 * lúc người dùng đồng ý (file sửa trên đĩa sau lần quét thì không phục vụ). false = 404.
 */
export function servePluginScheme(
  pluginsDir: string,
  isServable: (pluginId: string) => boolean,
  encryptedFile: (pluginId: string, path: string) => Buffer | null | undefined = () => undefined,
  verifyBody: (pluginId: string, path: string, body: Buffer) => boolean = () => true
): void {
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return notFound()
    }
    const pluginId = url.hostname
    if (!isServable(pluginId)) return notFound()
    const asset = resolvePluginAsset(pluginsDir, pluginId, url.pathname)
    if (!asset) return notFound()
    const decrypted = encryptedFile(pluginId, asset.path)
    if (decrypted !== undefined) {
      if (decrypted === null || !verifyBody(pluginId, asset.path, decrypted)) return notFound()
      return new Response(Uint8Array.from(decrypted), { status: 200, headers: pluginResponseHeaders(pluginId, asset.mime) })
    }
    try {
      const base = await realpath(resolve(pluginsDir, pluginId))
      const real = await realpath(asset.file)
      if (!real.startsWith(base + sep)) return notFound()
      const body = await readFile(real)
      if (!verifyBody(pluginId, asset.path, body)) return notFound()
      return new Response(body, { status: 200, headers: pluginResponseHeaders(pluginId, asset.mime) })
    } catch {
      return notFound()
    }
  })
}

/**
 * Gắn rào vào cửa sổ chính. Preload / Node có lọt vào frame con hay không thì kiểm lúc chạy, trong
 * từng iframe (`verifyPluginFrame`) — Electron không cho đọc lại cấu hình cửa sổ.
 *
 * ⚠️ `webRequest.onBeforeRequest` chỉ giữ MỘT listener mỗi session: tính năng nào khác đăng ký
 * thêm sẽ thay mất listener này mà không báo. Cần thêm thì gộp vào đây.
 *
 * `appMayLoad(id, path, resourceType)`: trang app (không phải frame plugin) nạp file trong gói plugin
 * — icon, ảnh xem trước theme, file của theme đang dùng (`appMayLoadPluginFile` ở core). Khung plugin
 * (`subFrame`) vẫn do trang app đặt như cũ; trang app tự điều hướng vào scheme plugin thì không.
 */
export function guardPluginFrames(
  win: BrowserWindow,
  appMayLoad: (pluginId: string, path: string, resourceType: string) => boolean = () => false
): void {
  // Plugin không có mạng: CSP `connect-src 'none'` là lớp một, đây là lớp hai cho mọi kiểu request
  // (ảnh, script, CSS…) từ frame plugin ra ngoài scheme của nó.
  // Kể cả tới gói của plugin KHÁC: frame plugin chỉ tải được file trong đúng gói của nó.
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const fromId = pluginIdOfUrl(frameUrl(details.frame))
    const targetId = pluginIdOfUrl(details.url)
    if (fromId !== null) {
      callback(targetId !== fromId ? { cancel: true } : {})
      return
    }
    // Trang app (và mọi cửa sổ khác cùng session) tới gói plugin: chỉ đúng những file được phép.
    // Theme là CSS tự do, nên chỗ chặn nằm ở đây chứ không ở nội dung CSS.
    if (targetId !== null && details.resourceType !== 'subFrame') {
      let path: string | null = null
      try {
        path = pluginAssetPathOf(new URL(details.url).pathname)
      } catch {
        path = null
      }
      if (details.resourceType === 'mainFrame' || path === null || !appMayLoad(targetId, path, details.resourceType)) {
        callback({ cancel: true })
        return
      }
    }
    callback({})
  })

  // Frame plugin chỉ đi lại trong chính gói của nó; không frame nào khác tự đi vào scheme plugin
  // (chỉ trang app — main frame — đặt src cho iframe).
  win.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return
    const current = frameUrl(details.frame)
    const currentId = pluginIdOfUrl(current)
    const targetId = pluginIdOfUrl(details.url)
    if (currentId !== null) {
      if (targetId !== currentId) details.preventDefault()
      return
    }
    if (targetId !== null) {
      const initiator = details.initiator
      if (!initiator || initiator !== win.webContents.mainFrame) details.preventDefault()
    }
  })
}

/** Lời gọi IPC của plugin v2 chỉ nhận từ trang app (main frame của cửa sổ chính). */
export function isFromMainFrame(win: BrowserWindow | null, senderFrame: WebFrameMain | null): boolean {
  if (!win || win.isDestroyed() || !senderFrame) return false
  return senderFrame === win.webContents.mainFrame
}

/**
 * iframe của plugin phải chạy ở tiến trình khác trang app (out-of-process iframe). Chung tiến trình
 * thì một lỗi renderer trong plugin chạm được tới trang app → không chấp nhận.
 *
 * `mine(run)`: chỉ xét những iframe của nơi gọi. Iframe của lượt kiểm tra định kỳ mang `?run=<id>`; nó đến
 * rồi đi giữa lúc một tab đang được kiểm, nên gộp chung thì tab hỏng lây.
 */
export async function verifyPluginFrame(win: BrowserWindow | null, pluginId: string, mine: (run: string | null) => boolean): Promise<PluginV2FrameCheck> {
  if (!win || win.isDestroyed()) return { ok: false, reason: 'not-found' }
  const main = win.webContents.mainFrame
  const prefix = `${PLUGIN_PREFIX}${pluginId}/`
  const frames = main.framesInSubtree.filter((f) => f !== main && frameUrl(f).startsWith(prefix) && mine(new URL(frameUrl(f)).searchParams.get('run')))
  if (frames.length === 0) return { ok: false, reason: 'not-found' }
  for (const f of frames) {
    if (f.osProcessId === main.osProcessId || f.processId === main.processId) return { ok: false, reason: 'same-process' }
    // Chạy thử trong chính frame plugin: API của app (preload) hay Node mà thấy được ở đây là cách
    // ly đã hỏng, dù cấu hình ghi gì. Plugin treo luồng JS thì hết giờ → cũng coi là không đạt.
    const probe = f.executeJavaScript(LEAK_PROBE) as Promise<unknown>
    const timeout = new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), PROBE_TIMEOUT_MS))
    let seen: unknown
    try {
      seen = await Promise.race([probe, timeout])
    } catch {
      return { ok: false, reason: 'not-found' }
    }
    if (seen === 'timeout') return { ok: false, reason: 'timeout' }
    if (!Array.isArray(seen) || seen.length !== 2 || seen[0] !== false || seen[1] !== false) return { ok: false, reason: 'leak' }
  }
  return { ok: true }
}

/** Dùng trong test thủ công / chẩn đoán: session mặc định có đúng scheme đã đăng ký chưa. */
export function pluginSchemeHandled(): boolean {
  return session.defaultSession.protocol.isProtocolHandled(PLUGIN_SCHEME)
}
