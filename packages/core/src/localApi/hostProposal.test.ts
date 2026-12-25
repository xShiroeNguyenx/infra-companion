import { describe, expect, it } from 'vitest'
import { LOCAL_API_LIMITS } from '@infra/shared'
import { findProposalDuplicates, findSameLabelConflicts, isSecretFieldName, matchProposalGroups, normalizeProposalHostname, parseHostProposal } from './hostProposal'

describe('normalizeProposalHostname', () => {
  it('nhận IPv4, IPv6 (cả dạng bọc []), tên miền; hạ chữ thường', () => {
    expect(normalizeProposalHostname('203.0.113.10')).toBe('203.0.113.10')
    expect(normalizeProposalHostname('[2001:DB8::1]')).toBe('2001:db8::1')
    expect(normalizeProposalHostname('2001:db8::1')).toBe('2001:db8::1')
    expect(normalizeProposalHostname(' Web-01.Example.NET. ')).toBe('web-01.example.net')
    expect(normalizeProposalHostname('app-01')).toBe('app-01')
  })

  it('từ chối IPv4 sai, khoảng trắng, ký tự shell, rỗng', () => {
    for (const bad of ['203.0.113.999', '203.0.113', 'a b', 'x;rm -rf /', '', '-bad.example.com', 'a..b', `${'a'.repeat(64)}.example.com`]) {
      expect(normalizeProposalHostname(bad), bad).toBeNull()
    }
  })
})

describe('isSecretFieldName', () => {
  it('bắt mọi cách viết của field bí mật / gán credential', () => {
    for (const name of ['password', 'Password', 'private_key', 'privateKey', 'Private-Key', 'passphrase', 'keyId', 'auth_type', 'totpSecret', 'token', 'loginSteps', 'env']) {
      expect(isSecretFieldName(name), name).toBe(true)
    }
    for (const name of ['hostname', 'label', 'username', 'group', 'tags', 'port']) {
      expect(isSecretFieldName(name), name).toBe(false)
    }
  })
})

describe('parseHostProposal', () => {
  it('chuẩn hoá dòng hợp lệ: nhãn mặc định = hostname, cổng mặc định theo giao thức, nhãn chuẩn hoá', () => {
    const res = parseHostProposal({
      source: ' cmdb ',
      hosts: [
        { hostname: '203.0.113.10', username: 'deploy', tags: ['prod', 'web'], group: 'Production' },
        { label: 'rdp box', hostname: 'web-01.example.net', protocol: 'rdp' },
        { label: 'vnc', hostname: '203.0.113.11', protocol: 'vnc', port: 5901 }
      ]
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.source).toBe('cmdb')
    expect(res.note).toBeNull()
    expect(res.rows).toEqual([
      { label: '203.0.113.10', hostname: '203.0.113.10', port: 22, username: 'deploy', protocol: 'ssh', tags: ['production', 'web'], group: 'Production' },
      { label: 'rdp box', hostname: 'web-01.example.net', port: 3389, username: null, protocol: 'rdp', tags: [], group: null },
      { label: 'vnc', hostname: '203.0.113.11', port: 5901, username: null, protocol: 'vnc', tags: [], group: null }
    ])
  })

  it('field bí mật ở dòng hoặc ở cấp body → secret_field, không xếp hàng gì', () => {
    const row = parseHostProposal({ hosts: [{ hostname: '203.0.113.10', password: 'x' }] })
    expect(row.ok).toBe(false)
    if (row.ok) return
    expect(row.code).toBe('secret_field')
    expect(row.issues).toContainEqual({ row: 0, field: 'password', problem: 'secret_field' })

    const top = parseHostProposal({ privateKey: 'x', hosts: [{ hostname: '203.0.113.10' }] })
    expect(top.ok).toBe(false)
    if (!top.ok) expect(top.code).toBe('secret_field')
  })

  it('field lạ, cổng sai, user có ký tự shell → invalid_request kèm vị trí', () => {
    const res = parseHostProposal({
      hosts: [
        { hostname: '203.0.113.10', hostName: 'typo' },
        { hostname: '203.0.113.11', port: 70000 },
        { hostname: '203.0.113.12', username: 'deploy;id' },
        { hostname: '203.0.113.13', protocol: 'serial' },
        { label: 'no address' }
      ]
    })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.code).toBe('invalid_request')
    expect(res.issues).toEqual([
      { row: 0, field: 'hostName', problem: 'unknown_field' },
      { row: 1, field: 'port', problem: 'invalid' },
      { row: 2, field: 'username', problem: 'invalid' },
      { row: 3, field: 'protocol', problem: 'invalid' },
      { row: 4, field: 'hostname', problem: 'required' }
    ])
  })

  it('trùng trong cùng request (khác hoa thường) bị báo', () => {
    const res = parseHostProposal({ hosts: [{ hostname: 'App-01', username: 'Deploy' }, { hostname: 'app-01', username: 'deploy' }] })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.issues).toEqual([{ row: 1, field: 'hostname', problem: 'duplicate' }])
  })

  it('body sai kiểu, hosts rỗng, quá số dòng', () => {
    expect(parseHostProposal(null).ok).toBe(false)
    expect(parseHostProposal([]).ok).toBe(false)
    const empty = parseHostProposal({ hosts: [] })
    expect(!empty.ok && empty.issues[0]?.problem).toBe('empty')
    const many = parseHostProposal({ hosts: Array.from({ length: LOCAL_API_LIMITS.maxRows + 1 }, (_, i) => ({ hostname: `app-${i}` })) })
    expect(!many.ok && many.issues[0]?.problem).toBe('too_many')
  })

  it('giới hạn số chỗ sai báo về', () => {
    const res = parseHostProposal({ hosts: Array.from({ length: 200 }, () => ({ hostname: 'bad host' })) })
    expect(!res.ok && res.issues.length).toBe(50)
  })
})

describe('findProposalDuplicates', () => {
  const existing = [
    { id: 'h1', label: 'app-01', hostname: 'APP-01', port: 22, username: 'deploy' },
    { id: 'h2', label: 'web-01', hostname: '203.0.113.10', port: 22, username: null }
  ]

  it('trùng khi cùng hostname + cổng và user giống hoặc một bên trống', () => {
    expect(
      findProposalDuplicates(
        [
          { hostname: 'app-01', port: 22, username: 'deploy' },
          { hostname: 'app-01', port: 22, username: 'admin' },
          { hostname: 'app-01', port: 2222, username: 'deploy' },
          { hostname: '203.0.113.10', port: 22, username: 'admin' },
          { hostname: 'app-01', port: 22, username: null }
        ],
        existing
      )
    ).toEqual([{ id: 'h1', label: 'app-01' }, null, null, { id: 'h2', label: 'web-01' }, { id: 'h1', label: 'app-01' }])
  })
})

describe('matchProposalGroups', () => {
  it('khớp tên nhóm không phân biệt hoa thường', () => {
    const groups = [
      { id: 'g1', name: 'Production' },
      { id: 'g2', name: 'production' }
    ]
    expect(matchProposalGroups([{ group: ' PRODUCTION ' }, { group: 'Staging' }, { group: null }], groups)).toEqual(['g1', null, null])
  })
})

describe('API cho công cụ ngoài không nhận mật khẩu dưới dạng nào', () => {
  it('password → secret_field, sealedPassword → field lạ', () => {
    expect(parseHostProposal({ hosts: [{ hostname: 'app-01.example.com', password: 'x' }] })).toMatchObject({ ok: false, code: 'secret_field' })
    expect(parseHostProposal({ hosts: [{ hostname: 'app-01.example.com', sealedPassword: 'k.A' }] })).toMatchObject({ ok: false, code: 'invalid_request' })
  })
})

describe('findSameLabelConflicts', () => {
  const existing = [
    { id: 'h1', label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy' },
    { id: 'h2', label: 'web-01', hostname: 'web-01.example.net', port: 22, username: null }
  ]
  it('cùng tên khác địa chỉ / cổng → cảnh báo; cùng tên cùng địa chỉ hay tên mới → không', () => {
    expect(
      findSameLabelConflicts(
        [
          { label: 'APP-01', hostname: '203.0.113.11', port: 22 },
          { label: 'app-01', hostname: '203.0.113.10', port: 22 },
          { label: 'web-01', hostname: 'web-01.example.net', port: 2222 },
          { label: 'app-09', hostname: '203.0.113.10', port: 22 }
        ],
        existing
      )
    ).toEqual([{ id: 'h1', label: 'app-01', hostname: '203.0.113.10' }, null, { id: 'h2', label: 'web-01', hostname: 'web-01.example.net' }, null])
  })
})
