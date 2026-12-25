import { describe, expect, test } from 'vitest'
import {
  METHOD_PERMISSION,
  PLUGIN_METHODS,
  checkPluginCall,
  consentStatus,
  decideHostExec,
  grantConsent,
  grantHost,
  type ConsentStatus,
  type PluginConsent
} from './permissions'

const manifest = { version: '1.0.0', permissions: ['hosts.exec', 'ai'] as ('hosts.exec' | 'ai')[] }
const digests = { 'du-top': 'a'.repeat(64) }

function consent(over: Partial<PluginConsent> = {}): PluginConsent {
  return { version: '1.0.0', permissions: ['hosts.exec', 'ai'], scripts: { ...digests }, hosts: ['app-01'], ...over }
}

describe('consentStatus', () => {
  test('chưa đồng ý bao giờ', () => {
    expect(consentStatus(manifest, digests, null)).toEqual({ state: 'never' })
  })

  test('đồng ý còn phủ manifest', () => {
    expect(consentStatus(manifest, digests, consent())).toEqual({ state: 'ok' })
  })

  test('bản cập nhật thêm quyền → phải duyệt lại', () => {
    const st = consentStatus({ permissions: ['hosts.exec', 'ai', 'terminal.read'] }, digests, consent())
    expect(st).toEqual({ state: 'changed', addedPermissions: ['terminal.read'], changedScripts: [], addedScripts: [], changedThemes: [], addedThemes: [] })
  })

  test('đổi nội dung script → phải duyệt lại (dù quyền không đổi)', () => {
    const st = consentStatus(manifest, { 'du-top': 'b'.repeat(64) }, consent())
    expect(st).toEqual({ state: 'changed', addedPermissions: [], changedScripts: ['du-top'], addedScripts: [], changedThemes: [], addedThemes: [] })
  })

  test('thêm script mới → phải duyệt lại', () => {
    const st = consentStatus(manifest, { ...digests, 'df-all': 'c'.repeat(64) }, consent())
    expect(st).toMatchObject({ state: 'changed', addedScripts: ['df-all'] })
  })

  test('bớt quyền / bớt script → không cần hỏi', () => {
    expect(consentStatus({ permissions: ['ai'] }, {}, consent())).toEqual({ state: 'ok' })
  })
})

describe('grantConsent / grantHost', () => {
  test('duyệt lại giữ các host đã chọn', () => {
    const next = grantConsent(manifest, digests, consent({ hosts: ['app-01', 'app-02'] }))
    expect(next.hosts).toEqual(['app-01', 'app-02'])
    expect(next.scripts).toEqual(digests)
  })

  test('plugin bỏ quyền hosts.exec thì bỏ luôn các host', () => {
    expect(grantConsent({ version: '2.0.0', permissions: ['ai'] }, {}, consent()).hosts).toEqual([])
  })

  test('grantHost không trùng, không đổi bản gốc', () => {
    const c = consent()
    const next = grantHost(c, 'app-02')
    expect(next.hosts).toEqual(['app-01', 'app-02'])
    expect(c.hosts).toEqual(['app-01'])
    expect(grantHost(next, 'app-02')).toBe(next)
  })
})

describe('checkPluginCall', () => {
  const ok = { state: 'ok' } as const

  test('method không cần quyền luôn được', () => {
    expect(checkPluginCall('storage.get', [], null, { state: 'never' })).toEqual({ ok: true })
  })

  test('method lạ', () => {
    expect(checkPluginCall('vault.dump', ['hosts.exec'], consent(), ok)).toEqual({ ok: false, code: 'unknown-method' })
  })

  test('chưa khai quyền trong manifest', () => {
    expect(checkPluginCall('terminal.insert', ['hosts.exec'], consent(), ok)).toEqual({ ok: false, code: 'not-declared' })
  })

  test('đã khai nhưng người dùng chưa đồng ý', () => {
    expect(checkPluginCall('hosts.exec', ['hosts.exec'], null, { state: 'never' })).toEqual({ ok: false, code: 'needs-consent' })
  })

  test('đồng ý lỗi thời chặn cả quyền cũ — plugin chờ duyệt lại không được chạy dở', () => {
    const stale: ConsentStatus = { state: 'changed', addedPermissions: ['terminal.read'], changedScripts: [], addedScripts: [], changedThemes: [], addedThemes: [] }
    expect(checkPluginCall('ai.ask', ['ai', 'terminal.read'], consent(), stale)).toEqual({ ok: false, code: 'needs-consent' })
  })

  test('đủ điều kiện', () => {
    expect(checkPluginCall('hosts.runScript', ['hosts.exec'], consent(), ok)).toEqual({ ok: true })
  })

  test('mọi method đều có dòng trong bảng quyền', () => {
    for (const m of PLUGIN_METHODS) expect(m in METHOD_PERMISSION).toBe(true)
  })
})

describe('decideHostExec', () => {
  test('host chưa được chọn cho plugin → từ chối trước khi xét lệnh', () => {
    expect(decideHostExec('uptime', 'app-09', consent())).toEqual({ action: 'deny', code: 'host-not-granted' })
    expect(decideHostExec('uptime', 'app-01', null)).toEqual({ action: 'deny', code: 'host-not-granted' })
  })

  test('lệnh đọc quen → chạy luôn', () => {
    expect(decideHostExec('uptime', 'app-01', consent())).toEqual({ action: 'run' })
    expect(decideHostExec('df -h', 'app-01', consent())).toEqual({ action: 'run' })
  })

  test('trình thông dịch → phải hỏi người dùng', () => {
    expect(decideHostExec('python3 -c "print(1)"', 'app-01', consent()).action).toBe('ask')
  })

  test('lệnh ghi → từ chối, không hỏi', () => {
    expect(decideHostExec('rm -rf /tmp/x', 'app-01', consent())).toMatchObject({ action: 'deny', code: 'blocked' })
  })
})

describe('hosts.propose', () => {
  test('mọi method đề xuất host cần quyền hosts.propose, hosts.exec không thay được', () => {
    const c = consent({ permissions: ['hosts.propose'] })
    for (const m of ['hosts.proposeAdd', 'hosts.proposeRemove', 'hosts.proposal', 'hosts.owned']) {
      expect(METHOD_PERMISSION[m as keyof typeof METHOD_PERMISSION]).toBe('hosts.propose')
      expect(checkPluginCall(m, ['hosts.exec'], consent(), { state: 'ok' })).toEqual({ ok: false, code: 'not-declared' })
      expect(checkPluginCall(m, ['hosts.propose'], c, { state: 'ok' })).toEqual({ ok: true })
    }
  })
})
