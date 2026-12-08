import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  CLOUDFLARED_VERSION,
  cloudflaredAsset,
  cloudflaredDownloadUrl,
  cloudflaredInstallName,
  cloudflaredQuickArgs,
  cloudflaredTokenArgs,
  isRateLimitedLine,
  isTunnelRegisteredLine,
  lastErrorLine,
  parseQuickTunnelUrl,
  pushLogLine
} from './cloudflared'
import { DownloadError, downloadVerified, sha256File } from './download'
import { JsonDeviceStore, parseRemoteDevices, toRemoteDeviceDto } from './devices'
import { hashRemotePin, verifyRemotePin } from './pin'

describe('remote PIN hashing (real scrypt)', () => {
  test('a hash verifies only its own PIN, and two hashes of one PIN differ (salt)', async () => {
    const a = await hashRemotePin('246810')
    const b = await hashRemotePin('246810')
    expect(a).toMatch(/^scrypt\$15\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
    expect(await verifyRemotePin('246810', a)).toBe(true)
    expect(await verifyRemotePin('246811', a)).toBe(false)
  })

  test('damaged or hostile stored values are rejected without throwing', async () => {
    expect(await verifyRemotePin('1', '')).toBe(false)
    expect(await verifyRemotePin('1', 'scrypt$15$8$1$abc')).toBe(false)
    // N khổng lồ trong dữ liệu hỏng không được làm main ngốn bộ nhớ
    expect(await verifyRemotePin('1', `scrypt$30$8$1$${'A'.repeat(22)}$${'A'.repeat(43)}`)).toBe(false)
    expect(await verifyRemotePin('1', `bcrypt$15$8$1$${'A'.repeat(22)}$${'A'.repeat(43)}`)).toBe(false)
  })
})

describe('cloudflared helpers', () => {
  test('every pinned asset has a 64-hex hash, and macOS pins both the archive and the binary', () => {
    for (const [platform, arch] of [
      ['win32', 'x64'],
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['linux', 'x64'],
      ['linux', 'arm64']
    ]) {
      const asset = cloudflaredAsset(platform, arch)
      expect(asset, `${platform}-${arch}`).not.toBeNull()
      expect(asset?.sha256).toMatch(/^[0-9a-f]{64}$/)
      if (asset?.kind === 'tgz') {
        expect(asset.archiveSha256).toMatch(/^[0-9a-f]{64}$/)
        expect(asset.archiveSha256).not.toBe(asset.sha256)
      }
    }
  })

  test('Windows on ARM uses the x64 build; unknown platforms get null', () => {
    expect(cloudflaredAsset('win32', 'arm64')?.file).toBe('cloudflared-windows-amd64.exe')
    expect(cloudflaredAsset('freebsd', 'x64')).toBeNull()
    expect(cloudflaredAsset('linux', 'ia32')).toBeNull()
  })

  test('the download URL names the pinned version, never "latest"', () => {
    const url = cloudflaredDownloadUrl(cloudflaredAsset('linux', 'x64')!)
    expect(url).toBe(`https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64`)
    expect(url).not.toContain('latest')
    expect(cloudflaredInstallName('win32')).toBe(`cloudflared-${CLOUDFLARED_VERSION}.exe`)
    expect(cloudflaredInstallName('linux')).toBe(`cloudflared-${CLOUDFLARED_VERSION}`)
  })

  test('arguments: loopback only, own empty config, no auto-update, and never a token', () => {
    const quick = cloudflaredQuickArgs(47822, '/tmp/empty.yml')
    expect(quick).toEqual(['tunnel', '--no-autoupdate', '--config', '/tmp/empty.yml', '--url', 'http://127.0.0.1:47822'])
    const fixed = cloudflaredTokenArgs('/tmp/empty.yml')
    expect(fixed).toContain('run')
    expect(fixed.join(' ')).not.toMatch(/token/i)
  })

  test('reads the quick tunnel address from the log box, ignoring the API host', () => {
    const box = '2026-12-08T10:00:00Z INF |  https://quiet-river-example-test.trycloudflare.com                    |'
    expect(parseQuickTunnelUrl(box)).toBe('https://quiet-river-example-test.trycloudflare.com')
    expect(parseQuickTunnelUrl('INF Requesting new quick Tunnel on https://api.trycloudflare.com...')).toBeNull()
    expect(parseQuickTunnelUrl('INF Starting metrics server on 127.0.0.1:20241/metrics')).toBeNull()
    expect(isTunnelRegisteredLine('INF Registered tunnel connection connIndex=0 location=sin01 protocol=quic')).toBe(true)
  })

  test('a 429 from the quick tunnel service is told apart from a crash', () => {
    // Dòng log thật khi bật/tắt hai lần trong vài phút
    expect(isRateLimitedLine('quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed')).toBe(true)
    expect(isRateLimitedLine('ERR Failed to dial a quic connection error="timeout: no recent network activity"')).toBe(false)
    expect(isRateLimitedLine(null)).toBe(false)
  })

  test('keeps the last lines, hides anything that looks like a token, and finds the error line', () => {
    const lines: string[] = []
    for (let i = 0; i < 30; i++) pushLogLine(lines, `INF line ${i}`)
    expect(lines).toHaveLength(20)
    expect(lines[0]).toBe('INF line 10')
    // Dựng lúc chạy, đừng viết literal: chuỗi base64 dài sau `token=` là đúng thứ gitleaks bắt (repo public)
    const fakeToken = Buffer.from(JSON.stringify({ a: '1234567890', t: 'abc' })).toString('base64')
    pushLogLine(lines, `ERR failed to connect token=${fakeToken}`)
    expect(lines.at(-1)).toBe('ERR failed to connect token=[token]')
    pushLogLine(lines, '   ')
    pushLogLine(lines, 'INF retrying')
    expect(lastErrorLine(lines)).toBe('ERR failed to connect token=[token]')
    expect(lastErrorLine([])).toBeNull()
  })
})

describe('downloadVerified', () => {
  const payload = Buffer.from('pretend this is cloudflared '.repeat(500))
  const goodHash = createHash('sha256').update(payload).digest('hex')
  let server: Server
  let base = ''
  let dir = ''

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'infra-dl-'))
    server = createServer((req, res) => {
      if (req.url === '/file') {
        res.writeHead(200, { 'content-length': String(payload.length) })
        res.end(payload)
      } else if (req.url === '/huge') {
        res.writeHead(200) // không khai content-length: phải dừng theo số byte thật
        res.end(Buffer.alloc(64 * 1024, 1))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  })

  test('keeps the file when the hash matches, reporting progress', async () => {
    const dest = join(dir, 'ok.bin')
    const seen: number[] = []
    await downloadVerified(`${base}/file`, dest, { sha256: goodHash, maxBytes: 1_000_000, onProgress: (n) => seen.push(n) })
    expect(readFileSync(dest).equals(payload)).toBe(true)
    expect(await sha256File(dest)).toBe(goodHash)
    expect(seen.at(-1)).toBe(payload.length)
    expect(existsSync(`${dest}.part`)).toBe(false)
  })

  test('a wrong hash leaves nothing behind, not even a partial file', async () => {
    const dest = join(dir, 'bad.bin')
    await expect(downloadVerified(`${base}/file`, dest, { sha256: '0'.repeat(64), maxBytes: 1_000_000 })).rejects.toMatchObject({
      code: 'checksum'
    })
    expect(existsSync(dest)).toBe(false)
    expect(existsSync(`${dest}.part`)).toBe(false)
  })

  test('stops at the byte cap even without a content-length, and reports HTTP errors', async () => {
    const dest = join(dir, 'huge.bin')
    await expect(downloadVerified(`${base}/huge`, dest, { sha256: goodHash, maxBytes: 1000 })).rejects.toMatchObject({ code: 'too-large' })
    expect(existsSync(`${dest}.part`)).toBe(false)
    await expect(downloadVerified(`${base}/missing`, dest, { sha256: goodHash, maxBytes: 1000 })).rejects.toBeInstanceOf(DownloadError)
  })

  test('a declared size over the cap is refused before reading the body', async () => {
    await expect(downloadVerified(`${base}/file`, join(dir, 'x.bin'), { sha256: goodHash, maxBytes: 10 })).rejects.toMatchObject({
      code: 'too-large'
    })
  })

  test('an existing file at the destination is only replaced by a verified one', async () => {
    const dest = join(dir, 'keep.bin')
    writeFileSync(dest, 'old')
    await expect(downloadVerified(`${base}/file`, dest, { sha256: '1'.repeat(64), maxBytes: 1_000_000 })).rejects.toBeInstanceOf(DownloadError)
    expect(readFileSync(dest, 'utf8')).toBe('old')
  })
})

describe('remote device list', () => {
  const good = {
    id: '6f1c2a54-1111-4c3b-9a7e-0123456789ab',
    name: 'Pixel',
    publicKey: 'B'.repeat(87),
    fingerprint: 'F'.repeat(16),
    origin: 'https://example.com',
    pairedAt: 1,
    lastSeenAt: null,
    pinHash: 'scrypt$…',
    pinLock: { fails: 2, lockedUntil: null }
  }

  test('broken JSON or broken entries never take the whole list down', () => {
    expect(parseRemoteDevices(null)).toEqual([])
    expect(parseRemoteDevices('{oops')).toEqual([])
    expect(parseRemoteDevices('{"a":1}')).toEqual([])
    const list = parseRemoteDevices(JSON.stringify([good, { id: 'x' }, null, { ...good, id: '' }]))
    expect(list).toHaveLength(1)
    expect(list[0].pinLock).toEqual({ fails: 2, lockedUntil: null })
  })

  test('the DTO carries flags only, and an expired lock reads as unlocked', () => {
    const dto = toRemoteDeviceDto({ ...good, pinLock: { fails: 5, lockedUntil: 100 } }, true, 200)
    expect(dto).toEqual({
      id: good.id,
      name: 'Pixel',
      fingerprint: good.fingerprint,
      origin: 'https://example.com',
      pairedAt: 1,
      lastSeenAt: null,
      pinSet: true,
      lockedUntil: null,
      online: true
    })
    expect(JSON.stringify(dto)).not.toContain('scrypt')
    expect(JSON.stringify(dto)).not.toContain(good.publicKey)
    expect(toRemoteDeviceDto({ ...good, pinLock: { fails: 5, lockedUntil: 300 } }, false, 200).lockedUntil).toBe(300)
  })

  test('the JSON store reads through on every call, so two writers never diverge', () => {
    let json: string | null = null
    let changes = 0
    const store = new JsonDeviceStore(
      () => json,
      (next) => {
        json = next
      },
      () => changes++
    )
    store.put({ ...good })
    store.put({ ...good, name: 'Renamed' })
    expect(store.list()).toHaveLength(1)
    expect(store.get(good.id)?.name).toBe('Renamed')
    store.remove('nope')
    expect(changes).toBe(2)
    store.remove(good.id)
    expect(store.list()).toEqual([])
    expect(changes).toBe(3)
  })
})
