import type { PluginV2FrameCheck, PluginV2ResultMessage } from '@infra/shared'
import { currentTerminalHost } from '../stores/aiChat'
import { useSettingsStore } from '../stores/settings'

/**
 * Cầu nối iframe plugin v2 ↔ main (docs/PLUGIN-V2.md, mục Kiến trúc).
 *
 * Renderer chỉ CHUYỂN LỜI: pluginId gắn theo `event.source` (iframe nào gửi), không bao giờ lấy từ
 * nội dung message; mọi quyết định (quyền, host, lệnh) nằm ở `PluginBroker` bên main.
 *
 * Mỗi lần iframe nạp xong, main kiểm nó thật sự chạy ở tiến trình riêng và không thấy API của app
 * (`verifyFrame`). Lời gọi gửi tới trước lúc đó được GIỮ LẠI, đạt thì mới chuyển; không đạt thì bỏ
 * hết và gỡ iframe. Main cũng tự chặn lời gọi của plugin chưa qua kiểm, đây là lớp thứ hai.
 */

/** `check`: iframe ẩn của một lượt kiểm tra định kỳ, sống đúng một lượt (docs/plugin-checks.md). */
export type PluginFrameRole = 'tab' | 'background' | 'check'

interface FrameReg {
  pluginId: string
  iframe: HTMLIFrameElement
  role: PluginFrameRole
  /** Id tab trong `contributes.tabs` (frame tab). */
  pluginTabId: string | null
  /** Lượt kiểm tra định kỳ của frame `check`; null = frame người dùng đang mở hoặc trang nền. */
  checkRunId: string | null
  verified: boolean
  /** Message gửi tới trước khi qua kiểm. */
  queue: unknown[]
  /** Tăng mỗi lần nạp: kết quả kiểm của lần nạp cũ về muộn thì bỏ. */
  generation: number
  onFail: (reason: Exclude<PluginV2FrameCheck, { ok: true }>['reason']) => void
}

/** Trần hàng đợi trước khi qua kiểm: plugin gửi dồn hơn thế là bất thường, bỏ phần thừa. */
const MAX_QUEUE = 64

const frames = new Set<FrameReg>()
/**
 * Lệnh palette mà frame đích chưa sẵn sàng: chờ đúng frame đó qua kiểm. `tabId` null = trang nền,
 * còn lại = tab có id đó (plugin không có trang nền).
 */
interface PendingCommand {
  commandId: string
  tabId: string | null
}
const pendingCommands = new Map<string, PendingCommand[]>()

const isTarget = (reg: FrameReg, tabId: string | null): boolean => (tabId === null ? reg.role === 'background' : reg.role === 'tab' && reg.pluginTabId === tabId)

let lastTheme = ''

const event = (name: string, data: unknown): { v: 2; kind: 'event'; name: string; data: unknown } => ({ v: 2, kind: 'event', name, data })

function post(reg: FrameReg, message: unknown): void {
  // '*' là bắt buộc: origin của iframe sandbox là rỗng ("null"), không có giá trị nào để ghi. An toàn
  // vì iframe không rời được gói của chính nó (rào will-frame-navigate + webRequest ở main).
  reg.iframe.contentWindow?.postMessage(message, '*')
}

const THEME_VARS = [
  'app',
  'panel',
  'elevated',
  'input',
  'hover',
  'edge',
  'edge-strong',
  'content',
  'muted',
  'subtle',
  'accent',
  'accent-hover',
  'accent-fg',
  'accent-soft',
  'danger',
  'warning',
  'success'
] as const

/**
 * Màu của app cho plugin tự tô theo (sự kiện `theme.changed`). Chỉ là giá trị màu đã tính sẵn từ CSS
 * của app: plugin không đọc được DOM của app nên đây là cách duy nhất để trông cùng một bộ.
 */
export function pluginThemeSnapshot(): { theme: string; scheme: 'dark' | 'light'; colors: Record<string, string>; fontFamily: string } {
  const root = document.documentElement
  const cs = getComputedStyle(root)
  const colors: Record<string, string> = {}
  for (const name of THEME_VARS) {
    const key = name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
    colors[key] = cs.getPropertyValue(`--c-${name}`).trim().slice(0, 200)
  }
  return {
    theme: root.dataset.theme ?? 'dark',
    scheme: cs.colorScheme.includes('light') ? 'light' : 'dark',
    colors,
    fontFamily: cs.fontFamily.slice(0, 300)
  }
}

function sendInitial(reg: FrameReg): void {
  post(reg, event('theme.changed', pluginThemeSnapshot()))
  post(reg, event('locale.changed', { lang: useSettingsStore.getState().language }))
  if (reg.role === 'tab') {
    // Host user đang làm, để plugin gợi ý trong hộp chọn host. Chỉ là id: dùng được nó vẫn phải qua
    // hộp chọn của app (hosts.pick), main từ chối host chưa được chọn.
    post(reg, event('tab.opened', { tab: reg.pluginTabId, suggestedHostId: currentTerminalHost()?.hostId ?? null }))
  }
}

function idOf(data: unknown): string | null {
  const id = data && typeof data === 'object' ? (data as { id?: unknown }).id : null
  return typeof id === 'string' && id.length <= 64 ? id : null
}

async function forward(reg: FrameReg, data: unknown): Promise<void> {
  // "Đang thao tác trong plugin": cửa sổ có focus và focus nằm đúng iframe này. Main dùng cờ này cho
  // việc chỉ được làm khi user bấm (chép clipboard, chèn vào terminal, mở chat AI). Frame nền bị ẩn
  // nên không bao giờ có focus.
  const focused = document.hasFocus() && document.activeElement === reg.iframe
  let result: PluginV2ResultMessage
  try {
    result = await window.infra.pluginsV2.call(reg.pluginId, data, focused, reg.checkRunId)
  } catch (error) {
    result = { v: 2, kind: 'result', id: idOf(data), ok: false, error: { code: 'failed', message: error instanceof Error ? error.message : String(error) } }
  }
  if (!frames.has(reg)) return
  post(reg, result)
}

function flushCommands(reg: FrameReg): void {
  const waiting = pendingCommands.get(reg.pluginId)
  if (!waiting) return
  const mine = waiting.filter((c) => isTarget(reg, c.tabId))
  const rest = waiting.filter((c) => !isTarget(reg, c.tabId))
  if (rest.length > 0) pendingCommands.set(reg.pluginId, rest)
  else pendingCommands.delete(reg.pluginId)
  for (const c of mine) post(reg, event('command.invoked', { commandId: c.commandId }))
}

async function verify(reg: FrameReg): Promise<void> {
  reg.verified = false
  const generation = ++reg.generation
  let check: PluginV2FrameCheck
  try {
    check = await window.infra.pluginsV2.verifyFrame(reg.pluginId, reg.checkRunId)
  } catch {
    check = { ok: false, reason: 'not-found' }
  }
  if (generation !== reg.generation || !frames.has(reg)) return
  if (!check.ok) {
    // Cách ly hỏng thì hỏng cho cả plugin (main đã dừng nó): gỡ mọi frame của plugin này. Trang nạp lỗi
    // hay treo thì chỉ gỡ đúng bên hỏng: lượt kiểm định kỳ không kéo theo tab đang mở, và ngược lại.
    const reason = check.reason
    const everywhere = reason === 'same-process' || reason === 'leak'
    for (const r of [...frames]) {
      if (r.pluginId !== reg.pluginId || (!everywhere && r.checkRunId !== reg.checkRunId)) continue
      r.verified = false
      r.queue = []
      r.onFail(reason)
    }
    return
  }
  reg.verified = true
  sendInitial(reg)
  const queued = reg.queue
  reg.queue = []
  for (const data of queued) void forward(reg, data)
  flushCommands(reg)
}

/**
 * Gắn một iframe plugin vào cầu nối. Gọi NGAY sau khi iframe vào DOM (useLayoutEffect), trước khi nó
 * kịp nạp xong, để không lỡ sự kiện `load`.
 */
export function registerPluginFrame(options: {
  iframe: HTMLIFrameElement
  pluginId: string
  role: PluginFrameRole
  pluginTabId: string | null
  checkRunId: string | null
  onFail: FrameReg['onFail']
}): () => void {
  const reg: FrameReg = { ...options, verified: false, queue: [], generation: 0 }
  frames.add(reg)
  const onLoad = (): void => void verify(reg)
  options.iframe.addEventListener('load', onLoad)
  return () => {
    options.iframe.removeEventListener('load', onLoad)
    frames.delete(reg)
    // Frame cuối người dùng mở đã đi: main dừng các lệnh nó còn đang chạy trên server. Lượt kiểm định kỳ thì
    // main tự quản (nó là bên ra lệnh gỡ frame đó).
    if (reg.checkRunId === null && ![...frames].some((r) => r.pluginId === reg.pluginId && r.checkRunId === null)) window.infra.pluginsV2.frameGone(reg.pluginId)
  }
}

/**
 * Lệnh palette của plugin → sự kiện `command.invoked`, tới ĐÚNG một frame: trang nền nếu plugin có
 * (`tabId` null), không thì tab `tabId` (nơi gọi mở / đưa tab đó ra trước để user thấy kết quả).
 * Frame đó chưa qua kiểm thì giữ lại tới khi nó qua (tối đa 8 lệnh mỗi plugin).
 */
export function invokePluginCommand(pluginId: string, commandId: string, tabId: string | null): void {
  const target = [...frames].find((r) => r.pluginId === pluginId && isTarget(r, tabId))
  if (target?.verified) {
    post(target, event('command.invoked', { commandId }))
    return
  }
  pendingCommands.set(pluginId, [...(pendingCommands.get(pluginId) ?? []), { commandId, tabId }].slice(-8))
}

/** Theme / ngôn ngữ đổi → báo mọi frame đã qua kiểm. */
function broadcast(name: string, data: unknown): void {
  for (const reg of frames) if (reg.verified) post(reg, event(name, data))
}

/**
 * Bật cầu nối: nghe message từ iframe, sự kiện từ main, đổi theme / ngôn ngữ. Gọi một lần ở App;
 * trả về hàm tắt.
 */
export function startPluginBridge(): () => void {
  const onMessage = (e: MessageEvent): void => {
    // iframe sandbox không có allow-same-origin luôn có origin "null"; khác thế không phải plugin
    if (e.origin !== 'null' || !e.source) return
    let reg: FrameReg | undefined
    for (const r of frames) {
      if (r.iframe.contentWindow === e.source) {
        reg = r
        break
      }
    }
    if (!reg) return
    const data: unknown = e.data
    if (!data || typeof data !== 'object') return
    if (!reg.verified) {
      if (reg.queue.length < MAX_QUEUE) reg.queue.push(data)
      return
    }
    void forward(reg, data)
  }
  window.addEventListener('message', onMessage)

  const offEvent = window.infra.pluginsV2.onEvent((envelope) => {
    // Output lệnh của lượt kiểm chỉ tới iframe của lượt đó, và của tab thì không lọt sang lượt kiểm
    for (const reg of frames) if (reg.verified && reg.pluginId === envelope.pluginId && reg.checkRunId === envelope.checkRunId) post(reg, envelope.event)
  })

  lastTheme = JSON.stringify(pluginThemeSnapshot())
  let themeTimer: ReturnType<typeof setTimeout> | null = null
  const observer = new MutationObserver(() => {
    if (themeTimer) return
    // Đổi màu nhấn ghi 4 biến liền nhau: gom lại thành một sự kiện
    themeTimer = setTimeout(() => {
      themeTimer = null
      const snapshot = pluginThemeSnapshot()
      const json = JSON.stringify(snapshot)
      if (json === lastTheme) return
      lastTheme = json
      broadcast('theme.changed', snapshot)
    }, 50)
  })
  // Theme plugin của app bật / tắt: màu `--c-*` đổi theo CSS của nó, plugin nhận bộ màu mới như mọi lần đổi theme
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-plugin', 'style', 'class'] })

  let lastLang = useSettingsStore.getState().language
  const offLang = useSettingsStore.subscribe((s) => {
    if (s.language === lastLang) return
    lastLang = s.language
    broadcast('locale.changed', { lang: s.language })
  })

  return () => {
    window.removeEventListener('message', onMessage)
    offEvent()
    observer.disconnect()
    if (themeTimer) clearTimeout(themeTimer)
    offLang()
  }
}
