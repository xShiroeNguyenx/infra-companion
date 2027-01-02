import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext, runInThisContext } from 'node:vm'
import { describe, expect, test, vi } from 'vitest'
import { PLUGIN_METHODS, type PluginMethod } from './permissions'
import { validatePluginParams } from './rpc'
import { createSealKeyPair, openSealedPassword, sealLabel } from './sealedSecret'

/**
 * SDK cho người viết plugin (`packages/plugin-sdk/infra-plugin.js`) là JS thuần chạy trong iframe
 * plugin. Test ở đây vì vitest chỉ quét `packages/core`. Ngoài hành vi, test giữ SDK khớp với giao
 * thức core: mỗi method có một hàm bọc, và tham số hàm bọc gửi đi qua được `validatePluginParams`.
 */

const SDK_PATH = resolve(__dirname, '../../../../plugin-sdk/infra-plugin.js')
const SDK_SOURCE = readFileSync(SDK_PATH, 'utf8')

interface Client {
  ready: Promise<void>
  locale: string
  theme: unknown
  context: { tab: string | null; suggestedHostId: string | null }
  call(method: string, params?: unknown): Promise<unknown>
  on(name: string, handler: (data: unknown) => void): () => void
  i18n(dicts: Record<string, Record<string, string>>, fallback?: string): (key: string, vars?: Record<string, unknown>) => string
  [group: string]: unknown
}

interface Sdk {
  createInfraClient(transport: { post(m: unknown): void; listen(h: (m: unknown) => void): void }, opts?: { document?: unknown; autoTheme?: boolean }): Client
  InfraPluginError: new (code: string, message?: string) => Error & { code: string }
  installFormShim(doc: unknown): () => void
}

/** Nạp SDK như một module CommonJS (không có window → không tự nối với trang cha). */
function loadSdk(): Sdk {
  const mod = { exports: {} as unknown }
  ;(runInThisContext(`(function (module) {\n${SDK_SOURCE}\n})`) as (m: typeof mod) => void)(mod)
  return mod.exports as Sdk
}

interface Harness {
  client: Client
  sdk: Sdk
  posted: Array<{ v: number; kind: string; id: string; method: string; params: Record<string, unknown> }>
  send(message: unknown): void
  reply(id: string, value: unknown): void
  fail(id: string, code: string, message: string): void
  event(name: string, data: unknown): void
}

function harness(opts?: { document?: unknown; autoTheme?: boolean }): Harness {
  const sdk = loadSdk()
  const posted: Harness['posted'] = []
  let handler: (m: unknown) => void = () => {}
  const client = sdk.createInfraClient(
    {
      post: (m) => posted.push(m as Harness['posted'][number]),
      listen: (h) => {
        handler = h
      }
    },
    { document: null, ...opts }
  )
  const send = (m: unknown): void => handler(m)
  return {
    client,
    sdk,
    posted,
    send,
    reply: (id, value) => send({ v: 2, kind: 'result', id, ok: true, value }),
    fail: (id, code, message) => send({ v: 2, kind: 'result', id, ok: false, error: { code, message } }),
    event: (name, data) => send({ v: 2, kind: 'event', name, data })
  }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** Gọi một hàm bọc theo đường dẫn, vd "hosts.exec". */
type AnyFn = (...args: unknown[]) => Promise<unknown>
function helper(client: Client, path: string): AnyFn {
  const [group, name] = path.split('.') as [string, string]
  return (client[group] as Record<string, AnyFn>)[name]!
}

describe('SDK — lời gọi', () => {
  test('gửi đúng hình message v2 và nhận kết quả theo id', async () => {
    const h = harness()
    const p = h.client.call('app.info', {})
    expect(h.posted).toEqual([{ v: 2, kind: 'call', id: 'c1', method: 'app.info', params: {} }])
    h.send({ v: 1, kind: 'result', id: 'c1', ok: true, value: 'sai phiên bản' })
    h.send({ v: 2, kind: 'result', id: 'khac', ok: true, value: 'sai id' })
    h.reply('c1', { appVersion: '1.0.0' })
    await expect(p).resolves.toEqual({ appVersion: '1.0.0' })
  })

  test('id lời gọi khớp quy định của core', () => {
    const h = harness()
    for (let i = 0; i < 3; i++) void h.client.call('app.info')
    for (const m of h.posted) expect(m.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  })

  test('lỗi → InfraPluginError có code và message', async () => {
    const h = harness()
    const p = helper(h.client, 'ui.copy')('x')
    h.fail('c1', 'needs-focus', 'Cần bấm vào plugin')
    const err = await p.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(h.sdk.InfraPluginError)
    expect(err).toBeInstanceOf(Error)
    expect(err).toMatchObject({ name: 'InfraPluginError', code: 'needs-focus', message: 'Cần bấm vào plugin' })
  })

  test('transport ném lỗi → lời gọi bị từ chối, không treo', async () => {
    const sdk = loadSdk()
    const client = sdk.createInfraClient({ post: () => { throw new Error('gone') }, listen: () => {} }, { document: null })
    await expect(client.call('app.info')).rejects.toMatchObject({ code: 'failed' })
  })
})

describe('SDK — khớp giao thức của core', () => {
  /** Mỗi method một cách gọi hàm bọc với tham số tối thiểu hợp lệ. */
  const CALLS: Record<PluginMethod, [string, unknown[]]> = {
    'app.info': ['app.info', []],
    'hosts.list': ['hosts.list', []],
    'hosts.pick': ['hosts.pick', [{ title: 'Chọn host' }]],
    'hosts.exec': ['hosts.exec', ['h1', 'uptime', { timeoutMs: 5000 }]],
    'hosts.runScript': ['hosts.runScript', ['h1', 'du-top', { vars: { depth: '2' }, args: ['/var'] }]],
    'hosts.cancel': ['hosts.cancel', ['job-1']],
    'hosts.proposeAdd': ['hosts.proposeAdd', [[{ hostname: 'app-01.example.com' }], { note: 'from inventory' }]],
    'hosts.proposeRemove': ['hosts.proposeRemove', [['h1', 'h2']]],
    'hosts.proposal': ['hosts.proposal', ['p_abc123']],
    'hosts.owned': ['hosts.owned', []],
    // Có mật khẩu → SDK xin khoá trước (mã hoá trong trang), rồi mới gửi proposeAdd
    'hosts.sealKey': ['hosts.proposeAdd', [[{ hostname: 'app-01.example.com', password: 'secret' }]]],
    'db.list': ['db.list', []],
    'db.pick': ['db.pick', [{ title: 'Chọn DB' }]],
    'db.runScript': ['db.runScript', ['c1', 'health', { timeoutMs: 60_000 }]],
    'db.cancel': ['db.cancel', ['r1']],
    'checks.current': ['checks.current', []],
    'checks.report': ['checks.report', ['chk_1', [{ key: 'disk_low', level: 'danger', title: 'Disk 96%' }]]],
    'checks.fail': ['checks.fail', ['chk_1', 'df failed']],
    'checks.schedules': ['checks.schedules', []],
    'checks.setup': ['checks.setup', ['h1']],
    'ai.ask': ['ai.ask', [{ system: 's', input: 'i' }]],
    'ai.openChat': ['ai.openChat', [{ title: 't', brief: 'b' }]],
    'storage.get': ['storage.get', ['k']],
    'storage.set': ['storage.set', ['k', { a: 1 }]],
    'storage.delete': ['storage.delete', ['k']],
    'storage.keys': ['storage.keys', []],
    'files.save': ['files.save', [{ suggestedName: 'r', format: 'md', content: '# x' }]],
    'ui.notify': ['ui.notify', ['xin chào']],
    'ui.copy': ['ui.copy', ['x']],
    'terminal.subscribe': ['terminal.subscribe', [() => {}]],
    'terminal.unsubscribe': ['terminal.unsubscribeAll', []],
    'terminal.insert': ['terminal.insert', ['ls']]
  }

  test('mọi method của core đều có hàm bọc', () => {
    expect(Object.keys(CALLS).sort()).toEqual([...PLUGIN_METHODS].sort())
  })

  test.each([...PLUGIN_METHODS])('%s: hàm bọc gửi đúng method, tham số qua được validatePluginParams', (method) => {
    const h = harness()
    const [path, args] = CALLS[method]
    void helper(h.client, path)(...args).catch(() => {})
    const sent = h.posted.find((m) => m.method === method)
    expect(sent, `hàm bọc ${path} không gửi ${method}`).toBeDefined()
    const checked = validatePluginParams(method, sent!.params)
    expect(checked, JSON.stringify(sent!.params)).toMatchObject({ ok: true })
  })
})

describe('SDK — checks.run', () => {
  const run = { runId: 'chk_1', checkId: 'disk', target: { kind: 'host', id: 'h1', label: 'app-01' } }
  type Checks = { run(fn: (r: unknown) => unknown): Promise<unknown> }

  test('handler trả danh sách → checks.report; danh sách rỗng cũng báo (nghĩa là ổn)', async () => {
    const h = harness()
    const done = (h.client.checks as Checks).run((r) => {
      expect(r).toEqual(run)
      return []
    })
    h.reply('c1', run)
    await vi.waitFor(() => expect(h.posted).toHaveLength(2))
    expect(h.posted[1]).toMatchObject({ method: 'checks.report', params: { runId: 'chk_1', signals: [] } })
    h.reply('c2', null)
    await done
  })

  test.each([
    ['handler ném', () => { throw new Error('df failed') }, 'df failed'],
    ['handler quên trả danh sách', () => undefined, 'did not return a list']
  ])('%s → checks.fail, không bao giờ là "ổn"', async (_name, handler, needle) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    const done = (h.client.checks as Checks).run(handler)
    h.reply('c1', run)
    await vi.waitFor(() => expect(h.posted).toHaveLength(2))
    expect(h.posted[1]!.method).toBe('checks.fail')
    expect(h.posted[1]!.params.message).toContain(needle)
    h.reply('c2', null)
    await done
    spy.mockRestore()
  })

  test('app từ chối báo cáo (key trùng…) → checks.fail để lượt kết thúc ngay', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = harness()
    const done = (h.client.checks as Checks).run(() => [])
    h.reply('c1', run)
    await vi.waitFor(() => expect(h.posted).toHaveLength(2))
    h.fail('c2', 'invalid-params', 'signals[1].key trùng')
    await vi.waitFor(() => expect(h.posted).toHaveLength(3))
    expect(h.posted[2]).toMatchObject({ method: 'checks.fail', params: { message: 'signals[1].key trùng' } })
    h.reply('c3', null)
    await done
    spy.mockRestore()
  })

  test('trang mở ngoài lịch → handler không chạy', async () => {
    const h = harness()
    const handler = vi.fn()
    const done = (h.client.checks as Checks).run(handler)
    h.reply('c1', null)
    await expect(done).resolves.toBeNull()
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('SDK — sự kiện', () => {
  test('theme / locale / tab.opened phát lại cho người đăng ký muộn; sự kiện khác thì không', async () => {
    const h = harness()
    h.event('locale.changed', { lang: 'vi' })
    h.event('tab.opened', { tab: 'main', suggestedHostId: 'h9' })
    h.event('command.invoked', { commandId: 'p.run' })
    const seenLocale = vi.fn()
    const seenCommand = vi.fn()
    h.client.on('locale.changed', seenLocale)
    h.client.on('command.invoked', seenCommand)
    await tick()
    expect(seenLocale).toHaveBeenCalledWith({ lang: 'vi' })
    expect(seenCommand).not.toHaveBeenCalled()
    expect(h.client.locale).toBe('vi')
    expect(h.client.context).toEqual({ tab: 'main', suggestedHostId: 'h9' })
  })

  test('huỷ đăng ký trước khi kịp phát lại thì không nhận', async () => {
    const h = harness()
    h.event('locale.changed', { lang: 'ja' })
    const seen = vi.fn()
    const off = h.client.on('locale.changed', seen)
    off()
    await tick()
    expect(seen).not.toHaveBeenCalled()
  })

  test('một handler ném lỗi không chặn handler khác', () => {
    const h = harness()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const second = vi.fn()
    h.client.on('command.invoked', () => {
      throw new Error('boom')
    })
    h.client.on('command.invoked', second)
    h.event('command.invoked', { commandId: 'x.y' })
    expect(second).toHaveBeenCalled()
    spy.mockRestore()
  })

  test('commands.on chỉ nhận đúng lệnh, "*" nhận mọi lệnh', () => {
    const h = harness()
    const one = vi.fn()
    const all = vi.fn()
    ;(h.client.commands as { on(id: string, fn: (id: string) => void): void }).on('p.a', one)
    ;(h.client.commands as { on(id: string, fn: (id: string) => void): void }).on('*', all)
    h.event('command.invoked', { commandId: 'p.b' })
    h.event('command.invoked', { commandId: 'p.a' })
    expect(one.mock.calls).toEqual([['p.a']])
    expect(all.mock.calls).toEqual([['p.b'], ['p.a']])
  })

  test('ready xong khi có theme đầu tiên', async () => {
    const h = harness()
    let done = false
    void h.client.ready.then(() => (done = true))
    await tick()
    expect(done).toBe(false)
    h.event('theme.changed', { theme: 'dark', scheme: 'dark', colors: {}, fontFamily: '' })
    await tick()
    expect(done).toBe(true)
  })

  test('terminal.subscribe bị từ chối thì gỡ handler đã gắn', async () => {
    const h = harness()
    const seen = vi.fn()
    const p = (h.client.terminal as { subscribe(fn: (d: unknown) => void): Promise<() => void> }).subscribe(seen)
    h.fail('c1', 'needs-consent', 'chưa cho phép')
    await expect(p).rejects.toMatchObject({ code: 'needs-consent' })
    h.event('terminal.data', { sessionId: 's', data: 'x' })
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('SDK — chạy lệnh trên host', () => {
  test('output tới TRƯỚC kết quả lời gọi vẫn không mất; kết quả gom đủ dòng', async () => {
    const h = harness()
    const chunks: Array<[string[], string]> = []
    const job = helper(h.client, 'hosts.exec')('h1', 'uptime', { onData: (lines: string[], stream: string) => chunks.push([lines, stream]) })
    h.event('exec.data', { jobId: 'j1', stream: 'stdout', lines: ['a', 'b'] })
    h.event('exec.data', { jobId: 'j1', stream: 'stderr', lines: ['warn'] })
    h.reply('c1', { jobId: 'j1' })
    await tick()
    h.event('exec.data', { jobId: 'j1', stream: 'stdout', lines: ['c'] })
    h.event('exec.exit', { jobId: 'j1', exitCode: 0, error: null, timedOut: false, truncated: false, cancelled: false })
    await expect(job).resolves.toEqual({
      jobId: 'j1',
      exitCode: 0,
      error: null,
      timedOut: false,
      truncated: false,
      cancelled: false,
      stdout: ['a', 'b', 'c'],
      stderr: ['warn']
    })
    expect(chunks).toEqual([
      [['a', 'b'], 'stdout'],
      [['warn'], 'stderr'],
      [['c'], 'stdout']
    ])
  })

  test('lệnh kết thúc ngay (exit tới trước kết quả lời gọi) vẫn xong', async () => {
    const h = harness()
    const job = helper(h.client, 'hosts.runScript')('h1', 'du-top', { args: ['/'] })
    h.event('exec.exit', { jobId: 'j2', exitCode: null, error: 'refused', timedOut: false, truncated: false, cancelled: false })
    h.reply('c1', { jobId: 'j2' })
    await expect(job).resolves.toMatchObject({ exitCode: null, error: 'refused', stdout: [] })
  })

  test('collect: false không giữ dòng', async () => {
    const h = harness()
    const job = helper(h.client, 'hosts.exec')('h1', 'ls', { collect: false })
    h.reply('c1', { jobId: 'j3' })
    await tick()
    h.event('exec.data', { jobId: 'j3', stream: 'stdout', lines: ['x'] })
    h.event('exec.exit', { jobId: 'j3', exitCode: 0 })
    await expect(job).resolves.toMatchObject({ stdout: [] })
  })

  test('AbortSignal: huỷ giữa chừng gửi hosts.cancel', async () => {
    const h = harness()
    const ctrl = new AbortController()
    const job = helper(h.client, 'hosts.exec')('h1', 'sleep 9', { signal: ctrl.signal })
    h.reply('c1', { jobId: 'j4' })
    await tick()
    ctrl.abort()
    expect(h.posted.at(-1)).toMatchObject({ method: 'hosts.cancel', params: { jobId: 'j4' } })
    h.event('exec.exit', { jobId: 'j4', exitCode: null, cancelled: true })
    await expect(job).resolves.toMatchObject({ cancelled: true })
  })

  test('AbortSignal đã huỷ từ trước: không gửi gì, báo aborted', async () => {
    const h = harness()
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(helper(h.client, 'hosts.exec')('h1', 'ls', { signal: ctrl.signal })).rejects.toMatchObject({ code: 'aborted' })
    expect(h.posted).toEqual([])
  })

  test('lệnh bị chặn: lời gọi bị từ chối với code của app', async () => {
    const h = harness()
    const job = helper(h.client, 'hosts.exec')('h1', 'rm -rf /tmp/x')
    h.fail('c1', 'blocked', 'Lệnh bị chặn')
    await expect(job).rejects.toMatchObject({ code: 'blocked' })
  })
})

describe('SDK — theme và ngôn ngữ', () => {
  test('theme đổi thành biến CSS --infra-* trên <html>', () => {
    const props = new Map<string, string>()
    const el = { style: { setProperty: (k: string, v: string) => props.set(k, v), colorScheme: '' }, dataset: {} as Record<string, string> }
    const h = harness({ document: { documentElement: el } })
    h.event('theme.changed', { theme: 'neon', scheme: 'light', colors: { app: '#000', edgeStrong: '#333', accentFg: '#fff', bad: 5 }, fontFamily: 'Inter' })
    expect(Object.fromEntries(props)).toEqual({ '--infra-app': '#000', '--infra-edge-strong': '#333', '--infra-accent-fg': '#fff', '--infra-font': 'Inter' })
    expect(el.style.colorScheme).toBe('light')
    expect(el.dataset).toEqual({ infraScheme: 'light', infraTheme: 'neon' })
  })

  test('autoTheme: false thì không đụng tới trang', () => {
    const setProperty = vi.fn()
    const h = harness({ document: { documentElement: { style: { setProperty }, dataset: {} } }, autoTheme: false })
    h.event('theme.changed', { theme: 'dark', scheme: 'dark', colors: { app: '#000' }, fontFamily: '' })
    expect(setProperty).not.toHaveBeenCalled()
  })

  test('i18n: theo ngôn ngữ hiện tại, rơi về en, thay {biến}', () => {
    const h = harness()
    const t = h.client.i18n({ en: { hi: 'Hi {name}', only: 'EN only' }, vi: { hi: 'Chào {name}' } })
    expect(t('hi', { name: 'An' })).toBe('Hi An')
    h.event('locale.changed', { lang: 'vi' })
    expect(t('hi', { name: 'An' })).toBe('Chào An')
    expect(t('only')).toBe('EN only')
    expect(t('missing')).toBe('missing')
    expect(t('hi', {})).toBe('Chào {name}')
  })

  test('API đóng băng: plugin khác trong cùng trang không thay được hàm', () => {
    const h = harness()
    expect(Object.isFrozen(h.client)).toBe(true)
    expect(Object.isFrozen(h.client.ui)).toBe(true)
  })
})

describe('SDK — trong trang plugin thật', () => {
  /** Môi trường giống iframe: có window, parent khác window. */
  function pageContext() {
    const listeners: Array<(e: { source: unknown; data: unknown }) => void> = []
    const parentPosts: Array<[unknown, string]> = []
    const parent = { postMessage: (m: unknown, origin: string) => parentPosts.push([m, origin]) }
    const ctx: Record<string, unknown> = {
      console,
      addEventListener: (type: string, fn: (e: { source: unknown; data: unknown }) => void) => {
        if (type === 'message') listeners.push(fn)
      }
    }
    ctx.window = ctx
    ctx.parent = parent
    runInNewContext(SDK_SOURCE, ctx)
    return { ctx, parent, parentPosts, dispatch: (source: unknown, data: unknown) => listeners.forEach((fn) => fn({ source, data })) }
  }

  test('tạo global infra, gửi lên trang cha, chỉ nhận message của trang cha', async () => {
    const page = pageContext()
    const infra = page.ctx.infra as Client
    expect(infra).toBeDefined()
    expect(page.ctx.InfraPluginError).toBeDefined()
    const p = (infra.app as { info(): Promise<unknown> }).info()
    expect(page.parentPosts).toEqual([[{ v: 2, kind: 'call', id: 'c1', method: 'app.info', params: {} }, '*']])
    page.dispatch({ fake: true }, { v: 2, kind: 'result', id: 'c1', ok: true, value: 'giả mạo' })
    page.dispatch(page.parent, { v: 2, kind: 'result', id: 'c1', ok: true, value: 'thật' })
    await expect(p).resolves.toBe('thật')
  })

  test('trang không nằm trong iframe (window.parent === window) thì không tạo infra', () => {
    const ctx: Record<string, unknown> = { console, addEventListener: () => {} }
    ctx.window = ctx
    ctx.parent = ctx
    runInNewContext(SDK_SOURCE, ctx)
    expect(ctx.infra).toBeUndefined()
  })
})

describe('SDK — form trong sandbox', () => {
  // Sandbox không có allow-forms: trình duyệt bỏ việc submit trước cả khi phát sự kiện `submit`,
  // nên onSubmit của plugin im lặng không chạy. SDK tự phát sự kiện đó (không điều hướng).
  type Fn = (e: Record<string, unknown>) => void
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

  function setup(opts: { valid?: boolean; fields?: string[]; button?: Record<string, unknown> | null } = {}) {
    const ls = new Map<string, Fn[]>()
    const doc = {
      addEventListener: (t: string, fn: Fn) => ls.set(t, [...(ls.get(t) ?? []), fn]),
      removeEventListener: (t: string, fn: Fn) => ls.set(t, (ls.get(t) ?? []).filter((f) => f !== fn))
    }
    const emit = (t: string, e: Record<string, unknown>): void => (ls.get(t) ?? []).forEach((f) => f(e))
    const submits: Array<{ type: string; bubbles: boolean; cancelable: boolean }> = []
    const form: Record<string, unknown> = {
      noValidate: false,
      elements: [] as unknown[],
      reportValidity: () => opts.valid ?? true,
      dispatchEvent: (e: { type: string; bubbles: boolean; cancelable: boolean }) => (submits.push(e), true)
    }
    const el = (tagName: string, type: string, extra: Record<string, unknown> = {}): Record<string, unknown> => {
      const x: Record<string, unknown> = { tagName, type, disabled: false, form, ...extra }
      x.closest = () => (tagName === 'BUTTON' || tagName === 'INPUT' ? x : null)
      x.click = () => emit('click', { target: x, defaultPrevented: false })
      return x
    }
    const inputs = (opts.fields ?? ['text']).map((t) => el('INPUT', t))
    const button = opts.button === null ? null : el('BUTTON', 'submit', opts.button ?? {})
    form.elements = button ? [...inputs, button] : inputs
    const off = loadSdk().installFormShim(doc)
    const count = (): number => [...ls.values()].reduce((n, a) => n + a.length, 0)
    return { emit, submits, inputs, button, el, off, count }
  }

  test('bấm nút submit → form nhận sự kiện submit (bubbles, cancelable)', async () => {
    const t = setup()
    t.emit('click', { target: t.button, defaultPrevented: false })
    await tick()
    expect(t.submits).toHaveLength(1)
    expect(t.submits[0]).toMatchObject({ type: 'submit', bubbles: true, cancelable: true })
  })

  test('không phát khi: đã preventDefault, nút type=button, nút ngoài form, nút bị khoá, form không hợp lệ', async () => {
    const t = setup()
    t.emit('click', { target: t.button, defaultPrevented: true })
    t.emit('click', { target: t.el('BUTTON', 'button'), defaultPrevented: false })
    t.emit('click', { target: t.el('BUTTON', 'submit', { form: null }), defaultPrevented: false })
    t.emit('click', { target: t.el('BUTTON', 'submit', { disabled: true }), defaultPrevented: false })
    await tick()
    expect(t.submits).toHaveLength(0)
    const invalid = setup({ valid: false })
    invalid.emit('click', { target: invalid.button, defaultPrevented: false })
    await tick()
    expect(invalid.submits).toHaveLength(0)
  })

  test('trình duyệt tự submit được (không sandbox) thì SDK không phát thêm lần nữa', async () => {
    const t = setup()
    t.emit('click', { target: t.button, defaultPrevented: false })
    t.emit('submit', { isTrusted: true })
    await tick()
    expect(t.submits).toHaveLength(0)
  })

  test('Enter trong ô nhập = bấm nút mặc định; nút khoá hoặc đang gõ IME thì thôi', async () => {
    const t = setup()
    t.emit('keydown', { key: 'Enter', target: t.inputs[0] })
    await tick()
    expect(t.submits).toHaveLength(1)
    t.emit('keydown', { key: 'Enter', isComposing: true, target: t.inputs[0] })
    t.emit('keydown', { key: 'Enter', ctrlKey: true, target: t.inputs[0] })
    t.emit('keydown', { key: 'a', target: t.inputs[0] })
    await tick()
    expect(t.submits).toHaveLength(1)
    const locked = setup({ button: { disabled: true } })
    locked.emit('keydown', { key: 'Enter', target: locked.inputs[0] })
    await tick()
    expect(locked.submits).toHaveLength(0)
  })

  test('form không có nút: Enter chỉ submit khi có đúng một ô nhập', async () => {
    const one = setup({ button: null })
    one.emit('keydown', { key: 'Enter', target: one.inputs[0] })
    const two = setup({ button: null, fields: ['text', 'email'] })
    two.emit('keydown', { key: 'Enter', target: two.inputs[0] })
    const box = setup({ button: null, fields: ['checkbox'] })
    box.emit('keydown', { key: 'Enter', target: box.inputs[0] })
    await tick()
    expect(one.submits).toHaveLength(1)
    expect(two.submits).toHaveLength(0)
    expect(box.submits).toHaveLength(0)
  })

  test('gỡ được; không có document thì không làm gì', () => {
    const t = setup()
    expect(t.count()).toBe(3)
    t.off()
    expect(t.count()).toBe(0)
    expect(() => loadSdk().installFormShim(null)()).not.toThrow()
  })
})

describe('SDK — mật khẩu gửi kèm đề xuất host', () => {
  test('mã hoá trong trang: không message nào mang mật khẩu chữ thường, main giải lại đúng', async () => {
    const pair = await createSealKeyPair()
    const h = harness()
    const done = helper(h.client, 'hosts.proposeAdd')([{ hostname: 'app-01.example.com', password: 'very-secret-pass' }, { hostname: 'app-02.example.com' }], { note: 'n' })
    const keyCall = h.posted.find((m) => m.method === 'hosts.sealKey')!
    expect(keyCall).toBeDefined()
    h.reply(keyCall.id, { keyId: pair.keyId, publicKey: pair.publicKey, label: sealLabel('inventory', pair.keyId) })
    let add: (typeof h.posted)[number] | undefined
    for (let i = 0; i < 50 && !add; i++) {
      await tick()
      add = h.posted.find((m) => m.method === 'hosts.proposeAdd')
    }
    expect(add).toBeDefined()
    expect(JSON.stringify(h.posted)).not.toContain('very-secret-pass')
    const rows = add!.params.hosts as Array<Record<string, unknown>>
    expect(rows[0]).not.toHaveProperty('password')
    expect(rows[1]).toEqual({ hostname: 'app-02.example.com' })
    const checked = validatePluginParams('hosts.proposeAdd', add!.params)
    expect(checked).toMatchObject({ ok: true, value: { sealed: [expect.any(String), null] } })
    const sealed = (checked as { value: { sealed: string[] } }).value.sealed[0]!
    expect(openSealedPassword(pair, 'inventory', sealed)).toEqual({ ok: true, password: 'very-secret-pass' })
    h.reply(add!.id, { id: 'p_1' })
    await expect(done).resolves.toEqual({ id: 'p_1' })
  })

  test('mật khẩu sai kiểu / quá dài → từ chối trong trang, không gửi gì', async () => {
    const pair = await createSealKeyPair()
    const h = harness()
    const done = helper(h.client, 'hosts.proposeAdd')([{ hostname: 'app-01.example.com', password: 'x'.repeat(300) }])
    const keyCall = h.posted.find((m) => m.method === 'hosts.sealKey')!
    h.reply(keyCall.id, { keyId: pair.keyId, publicKey: pair.publicKey, label: sealLabel('inventory', pair.keyId) })
    await expect(done).rejects.toMatchObject({ code: 'invalid-params' })
    expect(h.posted.some((m) => m.method === 'hosts.proposeAdd')).toBe(false)
  })
})
