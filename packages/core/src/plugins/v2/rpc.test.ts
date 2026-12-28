import { describe, expect, test } from 'vitest'
import { EXEC_TIMEOUT_MAX_MS, STORAGE_VALUE_MAX_BYTES, parsePluginMessage, sanitizeTerminalInsert, validatePluginParams } from './rpc'

describe('parsePluginMessage', () => {
  test('lời gọi hợp lệ', () => {
    const res = parsePluginMessage({ v: 2, kind: 'call', id: 'c-1', method: 'hosts.list', params: {} })
    expect(res).toEqual({ ok: true, call: { id: 'c-1', method: 'hosts.list', params: {} } })
  })

  test.each([
    ['không phải object', 'hello'],
    ['sai version', { v: 1, kind: 'call', id: 'a', method: 'app.info' }],
    ['không phải lời gọi', { v: 2, kind: 'result', id: 'a', method: 'app.info' }],
    ['id có ký tự lạ', { v: 2, kind: 'call', id: 'a b', method: 'app.info' }],
    ['id quá dài', { v: 2, kind: 'call', id: 'x'.repeat(65), method: 'app.info' }],
    ['method lạ', { v: 2, kind: 'call', id: 'a', method: 'vault.dump' }],
    ['method kiểu prototype', { v: 2, kind: 'call', id: 'a', method: 'constructor' }]
  ])('từ chối: %s', (_name, raw) => {
    expect(parsePluginMessage(raw).ok).toBe(false)
  })

  test('lỗi vẫn trả id nếu đọc được, để iframe biết lời gọi nào hỏng', () => {
    expect(parsePluginMessage({ v: 2, kind: 'call', id: 'c-9', method: 'nope' })).toMatchObject({ ok: false, id: 'c-9' })
  })
})

describe('validatePluginParams', () => {
  test('method không tham số chấp nhận undefined', () => {
    expect(validatePluginParams('app.info', undefined)).toEqual({ ok: true, value: {} })
  })

  test('hosts.exec', () => {
    expect(validatePluginParams('hosts.exec', { hostId: 'h1', command: 'uptime' })).toEqual({
      ok: true,
      value: { hostId: 'h1', command: 'uptime', timeoutMs: null }
    })
    expect(validatePluginParams('hosts.exec', { hostId: 'h1', command: '' }).ok).toBe(false)
    expect(validatePluginParams('hosts.exec', { hostId: '../h', command: 'uptime' }).ok).toBe(false)
    expect(validatePluginParams('hosts.exec', { hostId: 'h1', command: 'uptime', timeoutMs: EXEC_TIMEOUT_MAX_MS + 1 }).ok).toBe(false)
    expect(validatePluginParams('hosts.exec', { hostId: 'h1', command: 'a\0b' }).ok).toBe(false)
  })

  test('hosts.runScript', () => {
    const res = validatePluginParams('hosts.runScript', { hostId: 'h1', scriptId: 'du-top', vars: { depth: '2' }, positional: ['/var'] })
    expect(res).toEqual({ ok: true, value: { hostId: 'h1', scriptId: 'du-top', vars: { depth: '2' }, positional: ['/var'], timeoutMs: null } })
    expect(validatePluginParams('hosts.runScript', { hostId: 'h1', scriptId: 'du-top', vars: { depth: 2 } }).ok).toBe(false)
    expect(validatePluginParams('hosts.runScript', { hostId: 'h1', scriptId: '../x' }).ok).toBe(false)
  })

  test('storage.set: giá trị phải qua được JSON và dưới trần', () => {
    expect(validatePluginParams('storage.set', { key: 'history:h1', value: { a: [1, 2] } })).toEqual({
      ok: true,
      value: { key: 'history:h1', value: { a: [1, 2] } }
    })
    expect(validatePluginParams('storage.set', { key: 'k' }).ok).toBe(false)
    expect(validatePluginParams('storage.set', { key: 'k', value: () => 1 }).ok).toBe(false)
    expect(validatePluginParams('storage.set', { key: 'a/b', value: 1 }).ok).toBe(false)
    expect(validatePluginParams('storage.set', { key: 'k', value: 'x'.repeat(STORAGE_VALUE_MAX_BYTES) }).ok).toBe(false)
  })

  test('storage.set: vòng lặp tham chiếu không làm sập', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(validatePluginParams('storage.set', { key: 'k', value: loop }).ok).toBe(false)
  })

  test('files.save chỉ nhận định dạng trong danh sách', () => {
    expect(validatePluginParams('files.save', { suggestedName: 'report', format: 'html', content: '<p>x</p>' }).ok).toBe(true)
    expect(validatePluginParams('files.save', { suggestedName: 'report', format: 'exe', content: 'MZ' }).ok).toBe(false)
  })

  test('ui.notify mặc định info', () => {
    expect(validatePluginParams('ui.notify', { message: 'Xong' })).toEqual({ ok: true, value: { message: 'Xong', kind: 'info' } })
    expect(validatePluginParams('ui.notify', { message: 'Xong', kind: 'html' }).ok).toBe(false)
  })

  test('ai.openChat giới hạn số host', () => {
    expect(validatePluginParams('ai.openChat', { title: 't', brief: 'b', hostIds: Array.from({ length: 9 }, (_, i) => `h${i}`) }).ok).toBe(false)
  })

  test('terminal.insert luôn được lọc', () => {
    expect(validatePluginParams('terminal.insert', { text: 'ls -la\r\n' })).toEqual({ ok: true, value: { text: 'ls -la' } })
  })

  test('params không phải object', () => {
    expect(validatePluginParams('hosts.list', 'x').ok).toBe(false)
    expect(validatePluginParams('hosts.list', [1]).ok).toBe(false)
  })
})

describe('sanitizeTerminalInsert', () => {
  test('không còn Enter, ESC, ký tự C1 — chữ Việt giữ nguyên', () => {
    expect(sanitizeTerminalInsert('rm -rf /\r')).toBe('rm -rf /')
    expect(sanitizeTerminalInsert('a\u001b[2Jb')).toBe('a[2Jb')
    expect(sanitizeTerminalInsert('x\u009by')).toBe('xy')
    expect(sanitizeTerminalInsert('echo\tổ đĩa')).toBe('echo ổ đĩa')
  })
})

describe('validatePluginParams — đề xuất host', () => {
  test('proposeAdd chuẩn hoá dòng, từ chối field mang bí mật và field lạ', () => {
    const ok = validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'App-01.Example.com', protocol: 'rdp' }], note: 'from inventory' })
    expect(ok).toMatchObject({ ok: true, value: { note: 'from inventory', rows: [{ label: 'app-01.example.com', hostname: 'app-01.example.com', port: 3389, protocol: 'rdp' }] } })
    expect(validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'app-01.example.com', password: 'x' }] })).toMatchObject({ ok: false })
    expect(validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'app-01.example.com', color: 'red' }] })).toMatchObject({ ok: false })
    expect(validatePluginParams('hosts.proposeAdd', { hosts: [] })).toMatchObject({ ok: false })
  })

  test('proposeRemove: id hợp lệ, bỏ trùng, không rỗng', () => {
    expect(validatePluginParams('hosts.proposeRemove', { hostIds: ['h1', 'h1', 'h2'] })).toMatchObject({ ok: true, value: { hostIds: ['h1', 'h2'], note: null } })
    expect(validatePluginParams('hosts.proposeRemove', { hostIds: [] })).toMatchObject({ ok: false })
    expect(validatePluginParams('hosts.proposeRemove', { hostIds: ['../x'] })).toMatchObject({ ok: false })
  })

  test('proposal cần id dạng p_…', () => {
    expect(validatePluginParams('hosts.proposal', { id: 'p_abc' })).toMatchObject({ ok: true, value: { id: 'p_abc' } })
    expect(validatePluginParams('hosts.proposal', { id: 'token-1' })).toMatchObject({ ok: false })
  })
})

describe('validatePluginParams — mật khẩu gửi kèm', () => {
  const sealed = 'k'.repeat(16) + '.' + 'A'.repeat(512)
  test('chỉ nhận bản mã; mật khẩu chữ thường bị từ chối và lời lỗi không chép giá trị', () => {
    expect(validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'app-01.example.com', sealedPassword: sealed }, { hostname: 'app-02.example.com' }] })).toMatchObject({
      ok: true,
      value: { sealed: [sealed, null], rows: [{ hostname: 'app-01.example.com' }, { hostname: 'app-02.example.com' }] }
    })
    const plain = validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'app-01.example.com', password: 'plain-text-pass' }] })
    expect(plain).toMatchObject({ ok: false })
    expect(JSON.stringify(plain)).not.toContain('plain-text-pass')
    const bad = validatePluginParams('hosts.proposeAdd', { hosts: [{ hostname: 'app-01.example.com', sealedPassword: 'plain-text-pass' }] })
    expect(bad).toMatchObject({ ok: false })
    expect(JSON.stringify(bad)).not.toContain('plain-text-pass')
  })
})

describe('validatePluginParams — checks.report', () => {
  const good = { key: 'no_pk:shop.orders', level: 'warn', title: 'Bảng không có khoá chính' }
  const report = (signals: unknown) => validatePluginParams('checks.report', { runId: 'chk_1', signals })

  test('hợp lệ; tiêu đề về một dòng, detail rỗng thành null; danh sách rỗng là "ổn"', () => {
    expect(report([{ ...good, title: ' a\n\tb ', detail: ' ' }])).toEqual({ ok: true, value: { runId: 'chk_1', signals: [{ ...good, title: 'a b', detail: null }] } })
    expect(report([])).toMatchObject({ ok: true })
  })

  test.each([
    ['không phải mảng', undefined, 'mảng'],
    ['quá 50', Array.from({ length: 51 }, (_, i) => ({ ...good, key: `k${i}` })), '50'],
    ['trùng key', [good, good], 'trùng'],
    ['key rỗng', [{ ...good, key: '' }], 'key'],
    ['key có xuống dòng', [{ ...good, key: 'a\nb' }], 'key'],
    ['mức lạ', [{ ...good, level: 'critical' }], 'level'],
    ['tiêu đề quá dài', [{ ...good, title: 'x'.repeat(161) }], 'title'],
    ['detail quá dài', [{ ...good, detail: 'x'.repeat(501) }], 'detail'],
    ['một cái hỏng là từ chối cả lượt', [good, { key: 'b' }], 'signals[1]']
  ])('từ chối: %s', (_name, signals, needle) => {
    const res = report(signals)
    expect(res.ok ? '' : res.error).toContain(needle)
  })
})
