import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { VaultService as VaultServiceType } from './VaultService'

/**
 * Thêm nhiều host một lượt (duyệt đề xuất của API cho công cụ ngoài): cả lượt hoặc không gì cả.
 * Cần `node:sqlite`; một vault dùng chung cả file vì mỗi vault tốn một lần argon2id.
 */
let VaultService: typeof VaultServiceType | null = null
try {
  await import('node:sqlite')
  VaultService = (await import('./VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này
}

describe.skipIf(VaultService === null)('VaultService.addHostsBatch', () => {
  let dir: string
  let vault: VaultServiceType
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'infra-batch-'))
    vault = new VaultService!(join(dir, 'vault.db'))
    vault.setup('master-batch-12345678')
  })
  afterAll(() => {
    vault.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('lưu mọi host và trả về đúng thứ tự', () => {
    const saved = vault.addHostsBatch([
      { label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy', tags: ['production'] },
      { label: 'app-02', hostname: '203.0.113.11', port: 2222, authType: 'agent' }
    ])
    expect(saved.map((h) => [h.label, h.port, h.tags])).toEqual([
      ['app-01', 22, ['production']],
      ['app-02', 2222, []]
    ])
    expect(vault.listHosts().map((h) => h.label)).toEqual(['app-01', 'app-02'])
  })

  test('một host lỗi → không host nào của lượt được lưu', () => {
    const before = vault.listHosts().length
    expect(() =>
      vault.addHostsBatch([
        { label: 'app-03', hostname: '203.0.113.12', port: 22 },
        // nhóm không tồn tại → vi phạm khoá ngoại ở host thứ hai
        { label: 'app-04', hostname: '203.0.113.13', port: 22, groupId: 'no-such-group' }
      ])
    ).toThrow()
    expect(vault.listHosts().length).toBe(before)
  })

  test('không nhận input có id (không phải đường sửa host)', () => {
    const [host] = vault.listHosts()
    expect(() => vault.addHostsBatch([{ id: host!.id, label: 'x', hostname: '203.0.113.10', port: 22 }])).toThrow()
  })
})

describe.skipIf(VaultService === null)('VaultService — nguồn của host (host_origins)', () => {
  let dir: string
  let vault: VaultServiceType
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'infra-origin-'))
    vault = new VaultService!(join(dir, 'vault.db'))
    vault.setup('master-origin-12345678')
  })
  afterAll(() => {
    vault.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('ghi nguồn khi thêm theo lượt, chỉ plugin đó thấy host của nó, xoá host thì mất nguồn theo', () => {
    const [a, b] = vault.addHostsBatch(
      [
        { label: 'app-01', hostname: '203.0.113.10', port: 22, username: 'deploy' },
        { label: 'web-01', hostname: 'web-01.example.net', port: 3389, protocol: 'rdp' }
      ],
      { kind: 'plugin', ref: 'inventory', name: 'Inventory' }
    )
    const [c] = vault.addHostsBatch([{ label: 'app-02', hostname: '203.0.113.11', port: 22 }], { kind: 'api', ref: 'token-1', name: 'cmdb' })
    const [d] = vault.addHostsBatch([{ label: 'app-03', hostname: '10.20.30.40', port: 22 }])

    expect(vault.hostsAddedBy('plugin', 'inventory').map((h) => [h.id, h.hostname, h.protocol])).toEqual([
      [a!.id, '203.0.113.10', 'ssh'],
      [b!.id, 'web-01.example.net', 'rdp']
    ])
    expect(vault.hostsAddedBy('plugin', 'other')).toEqual([])
    expect(vault.hostOrigin(c!.id)).toEqual({ kind: 'api', ref: 'token-1', name: 'cmdb' })
    expect(vault.hostOrigin(d!.id)).toBeNull()
    expect(vault.getHost(a!.id)?.origin).toEqual({ kind: 'plugin', name: 'Inventory' })
    expect(vault.listHosts().find((h) => h.id === d!.id)?.origin).toBeNull()

    vault.deleteHost(a!.id)
    expect(vault.hostOrigin(a!.id)).toBeNull()
    expect(vault.hostsAddedBy('plugin', 'inventory').map((h) => h.id)).toEqual([b!.id])
  })
})

describe.skipIf(VaultService === null)('VaultService.encryptPending', () => {
  test('bản mã giải được bằng chính vault, không chứa chữ thường; vault khoá thì không mã hoá được', () => {
    const dir = mkdtempSync(join(tmpdir(), 'infra-pending-'))
    const vault = new VaultService!(join(dir, 'vault.db'))
    try {
      vault.setup('master-pending-12345678')
      const enc = vault.encryptPending('pending-secret')
      expect(enc.startsWith('v1:')).toBe(true)
      expect(enc).not.toContain('pending-secret')
      expect(vault.decryptPending(enc)).toBe('pending-secret')
      vault.lock()
      expect(() => vault.encryptPending('x')).toThrow()
    } finally {
      vault.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
