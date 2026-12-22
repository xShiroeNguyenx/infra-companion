import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { scanCounts, type HostUpdatesDto } from '@infra/shared'
import type { VaultService as VaultServiceType } from './VaultService'

/** Lịch sử quét bản vá trong vault. Cần `node:sqlite` nên tự skip trên Node 20 (xem replRuns.test.ts). */
let VaultService: typeof VaultServiceType | null = null
try {
  await import('node:sqlite')
  VaultService = (await import('./VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này
}

const tmpRoots: string[] = []
const openVaults: VaultServiceType[] = []
afterAll(() => {
  for (const vault of openVaults) vault.close()
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true })
})

const dir = VaultService ? mkdtempSync(join(tmpdir(), 'infra-patchscans-')) : ''
if (dir) tmpRoots.push(dir)
// Dựng vault MỘT lần (argon2id ~1s/lần), các test dùng chung và tự xoá sạch trước khi chạy
const vault = VaultService ? new VaultService(join(dir, 'vault.db')) : null
if (vault) {
  vault.setup('master-patchscans-12345678')
  openVaults.push(vault)
}

const rows: HostUpdatesDto[] = [
  {
    hostId: 'h1',
    manager: 'dnf',
    updates: [{ name: 'openssl', current: '1.0', candidate: '1.1', security: true, severity: 'critical' }],
    vulns: [{ id: 'CVE-2026-0001', severity: 'critical', packages: [{ name: 'openssl', fixed: '1.1' }] }],
    scannedAt: 1
  },
  { hostId: 'h2', manager: 'unknown', updates: [], error: 'mất kết nối' }
]

function save(createdAt?: number): string {
  const { hosts, failed, needPatch, packages, securityPackages, critical, important, moderate, low } = scanCounts(rows)
  return vault!.savePatchScan({
    counts: { hosts, failed, needPatch, packages, securityPackages, critical, important, moderate, low },
    labels: ['app-01', 'app-02'],
    results: rows,
    labelOf: { h1: 'app-01', h2: 'app-02' },
    createdAt
  })
}

describe.skipIf(!VaultService)('lịch sử quét bản vá', () => {
  test('lưu rồi đọc lại đủ: số liệu, nhãn, kết quả từng máy', () => {
    vault!.clearPatchScans()
    const id = save(1000)
    const [item] = vault!.listPatchScans()
    expect(item).toMatchObject({ id, createdAt: 1000, hosts: 2, failed: 1, needPatch: 1, packages: 1, securityPackages: 1, critical: 1, labels: ['app-01', 'app-02'] })
    const detail = vault!.getPatchScan(id)!
    expect(detail.results).toEqual(rows)
    expect(detail.labelOf).toEqual({ h1: 'app-01', h2: 'app-02' })
    expect(detail.locked).toBeUndefined()
  })

  test('danh sách mới nhất trước; xoá một và xoá sạch trả đúng số', () => {
    vault!.clearPatchScans()
    const old = save(1)
    const recent = save(2)
    expect(vault!.listPatchScans().map((s) => s.id)).toEqual([recent, old])
    vault!.deletePatchScan(old)
    expect(vault!.listPatchScans().map((s) => s.id)).toEqual([recent])
    expect(vault!.clearPatchScans()).toBe(1)
    expect(vault!.listPatchScans()).toEqual([])
  })

  test('vault khoá: danh sách vẫn đọc được, chi tiết báo locked thay vì rỗng im lặng', () => {
    vault!.clearPatchScans()
    const id = save(5)
    vault!.lock()
    try {
      expect(vault!.listPatchScans()).toHaveLength(1)
      expect(vault!.getPatchScan(id)).toMatchObject({ locked: true, results: [] })
    } finally {
      vault!.unlock('master-patchscans-12345678')
    }
    expect(vault!.getPatchScan(id)!.results).toHaveLength(2)
  })

  test('giữ tối đa 60 bản ghi gần nhất', () => {
    vault!.clearPatchScans()
    for (let i = 0; i < 63; i++) save(i + 1)
    const list = vault!.listPatchScans()
    expect(list).toHaveLength(60)
    expect(list[0]!.createdAt).toBe(63)
    expect(list[59]!.createdAt).toBe(4)
    vault!.clearPatchScans()
  })
})
