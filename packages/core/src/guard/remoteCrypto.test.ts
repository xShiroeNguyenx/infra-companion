import { describe, expect, test } from 'vitest'
import {
  RemoteProtocolError,
  SecureChannel,
  authTranscript,
  b64uDecode,
  b64uEncode,
  deriveSessionKeys,
  exportPrivateKey,
  exportPublicKey,
  generateEphemeralKeyPair,
  generateSigningKeyPair,
  helloTranscript,
  importSigningPrivateKey,
  keyFingerprint,
  pairMac,
  pairSasCode,
  pairTranscript,
  randomToken,
  signBytes,
  transcript,
  utf8,
  verifyBytes,
  verifyPairMac,
  REMOTE_MAX_FRAME_CHARS
} from '../../../shared/src/remoteCrypto'

/**
 * Mã nằm ở `packages/shared` (chạy được cả trên điện thoại lẫn main, chỉ dùng WebCrypto); test
 * để ở đây vì vitest chỉ quét `packages/core`. Mọi khoá đều sinh lúc chạy — không nhúng key mẫu.
 */

const desktop = await generateSigningKeyPair(true)
const device = await generateSigningKeyPair(false)
const desktopPub = await exportPublicKey(desktop.publicKey)
const devicePub = await exportPublicKey(device.publicKey)

/** Một lượt bắt tay đầy đủ như main và trang điện thoại sẽ làm; trả kênh của hai phía. */
async function handshake(): Promise<{ d: SecureChannel; p: SecureChannel }> {
  const nonceS = randomToken()
  const ephS = await generateEphemeralKeyPair()
  const ephSPub = await exportPublicKey(ephS.publicKey)
  const sigS = await signBytes(desktop.privateKey, helloTranscript({ desktopPub, nonceS, ephS: ephSPub }))

  // Điện thoại: kiểm chữ ký desktop bằng khoá đã ghim lúc ghép
  expect(await verifyBytes(desktopPub, sigS, helloTranscript({ desktopPub, nonceS, ephS: ephSPub }))).toBe(true)
  const nonceP = randomToken()
  const ephP = await generateEphemeralKeyPair()
  const ephPPub = await exportPublicKey(ephP.publicKey)
  const fields = { desktopPub, nonceS, ephS: ephSPub, deviceId: 'dev-1', nonceP, ephP: ephPPub }
  const sigP = await signBytes(device.privateKey, authTranscript(fields))

  // Desktop: kiểm chữ ký thiết bị bằng khoá đã lưu lúc ghép
  expect(await verifyBytes(devicePub, sigP, authTranscript(fields))).toBe(true)
  const dKeys = await deriveSessionKeys(ephS.privateKey, ephPPub, nonceS, nonceP, 'desktop')
  const pKeys = await deriveSessionKeys(ephP.privateKey, ephSPub, nonceS, nonceP, 'device')
  return { d: new SecureChannel(dKeys), p: new SecureChannel(pKeys) }
}

describe('base64url + transcript', () => {
  test('mã hoá rồi giải ra đúng byte, mọi độ dài dư', () => {
    for (let n = 0; n < 7; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + 251) & 0xff)
      const text = b64uEncode(bytes)
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/)
      expect([...b64uDecode(text)]).toEqual([...bytes])
    }
  })

  test('chuỗi không phải base64url → bad-frame', () => {
    expect(() => b64uDecode('ab+c')).toThrow(RemoteProtocolError)
    expect(() => b64uDecode('abcde')).toThrow(RemoteProtocolError)
  })

  test('dời ranh giới giữa các trường ra transcript khác', () => {
    expect(b64uEncode(transcript('x', ['ab', 'c']))).not.toBe(b64uEncode(transcript('x', ['a', 'bc'])))
    expect(b64uEncode(transcript('x', ['a']))).not.toBe(b64uEncode(transcript('y', ['a'])))
  })
})

describe('khoá ký', () => {
  test('chữ ký đúng thì qua; đổi dữ liệu, đổi khoá thì trượt', async () => {
    const data = utf8('hello')
    const sig = await signBytes(device.privateKey, data)
    expect(await verifyBytes(devicePub, sig, data)).toBe(true)
    expect(await verifyBytes(devicePub, sig, utf8('hellp'))).toBe(false)
    expect(await verifyBytes(desktopPub, sig, data)).toBe(false)
  })

  test('khoá/chữ ký rác trả false chứ không ném', async () => {
    const data = utf8('x')
    const sig = await signBytes(device.privateKey, data)
    expect(await verifyBytes('not-a-key', sig, data)).toBe(false)
    expect(await verifyBytes(b64uEncode(new Uint8Array(65)), sig, data)).toBe(false)
    expect(await verifyBytes(devicePub, 'AAAA', data)).toBe(false)
    expect(await verifyBytes(devicePub, '!!', data)).toBe(false)
  })

  test('desktop xuất private key ra vault rồi nạp lại vẫn ký được', async () => {
    const restored = await importSigningPrivateKey(await exportPrivateKey(desktop.privateKey))
    const sig = await signBytes(restored, utf8('again'))
    expect(await verifyBytes(desktopPub, sig, utf8('again'))).toBe(true)
  })

  test('khoá non-extractable của điện thoại không xuất private ra được', async () => {
    await expect(exportPrivateKey(device.privateKey)).rejects.toThrow()
  })

  test('vân tay ổn định, 16 ký tự, khác khoá thì khác', async () => {
    const fp = await keyFingerprint(desktopPub)
    expect(fp).toHaveLength(16)
    expect(await keyFingerprint(desktopPub)).toBe(fp)
    expect(await keyFingerprint(devicePub)).not.toBe(fp)
  })
})

describe('ghép điện thoại', () => {
  const secret = b64uEncode(new Uint8Array(32).fill(7))
  const fields = { desktopPub: 'D', devicePub: 'P', nonceS: 'nS', nonceP: 'nP', name: 'Phone of admin' }

  test('mac đúng thì qua; sai secret, đổi tên dọc đường, mac rác thì trượt', async () => {
    const mac = await pairMac(secret, pairTranscript(fields))
    expect(await verifyPairMac(secret, pairTranscript(fields), mac)).toBe(true)
    expect(await verifyPairMac(b64uEncode(new Uint8Array(32)), pairTranscript(fields), mac)).toBe(false)
    expect(await verifyPairMac(secret, pairTranscript({ ...fields, name: 'Phone of deploy' }), mac)).toBe(false)
    expect(await verifyPairMac(secret, pairTranscript(fields), '%%%')).toBe(false)
  })

  test('mã 6 số: định dạng "123 456", hai bên cùng ra một mã, tráo khoá thì lệch', async () => {
    const a = await pairSasCode(secret, pairTranscript(fields))
    expect(a).toMatch(/^\d{3} \d{3}$/)
    expect(await pairSasCode(secret, pairTranscript({ ...fields }))).toBe(a)
    expect(await pairSasCode(secret, pairTranscript({ ...fields, devicePub: 'P2' }))).not.toBe(a)
  })
})

describe('bắt tay + kênh mã hoá', () => {
  test('hai chiều gửi nhận được', async () => {
    const { d, p } = await handshake()
    expect(await p.open(await d.seal({ t: 'hosts', items: ['app-01'] }))).toEqual({ t: 'hosts', items: ['app-01'] })
    expect(await d.open(await p.seal({ t: 'input', data: 'ls -la\r' }))).toEqual({ t: 'input', data: 'ls -la\r' })
  })

  test('khung không chứa nội dung rõ', async () => {
    const { d } = await handshake()
    const frame = await d.seal({ secret: 'top-secret-value' })
    expect(frame).not.toContain('top-secret-value')
  })

  test('phát lại một khung → replay', async () => {
    const { d, p } = await handshake()
    const f1 = await d.seal({ n: 1 })
    await p.open(f1)
    await expect(p.open(f1)).rejects.toMatchObject({ code: 'replay' })
  })

  test('nhận sai thứ tự → replay', async () => {
    const { d, p } = await handshake()
    await d.seal({ n: 1 })
    const f2 = await d.seal({ n: 2 })
    await expect(p.open(f2)).rejects.toMatchObject({ code: 'replay' })
  })

  test('sửa ciphertext → decrypt, và khung giả không đốt số thứ tự của khung thật', async () => {
    const { d, p } = await handshake()
    const real = await d.seal({ n: 1 })
    const { s, c } = JSON.parse(real) as { s: number; c: string }
    const bytes = b64uDecode(c)
    bytes[0] ^= 1
    await expect(p.open(JSON.stringify({ s, c: b64uEncode(bytes) }))).rejects.toMatchObject({ code: 'decrypt' })
    expect(await p.open(real)).toEqual({ n: 1 })
  })

  test('khung tự mình gửi không mở được bằng khoá nhận (mỗi chiều một khoá)', async () => {
    const { d } = await handshake()
    await expect(d.open(await d.seal({ n: 1 }))).rejects.toMatchObject({ code: 'decrypt' })
  })

  test('khung của phiên khác không mở được', async () => {
    const one = await handshake()
    const two = await handshake()
    await expect(two.p.open(await one.d.seal({ n: 1 }))).rejects.toMatchObject({ code: 'decrypt' })
  })

  test('seal gọi song song vẫn ra khung đúng thứ tự gọi', async () => {
    const { d, p } = await handshake()
    const frames = await Promise.all(Array.from({ length: 25 }, (_, i) => d.seal({ i })))
    for (let i = 0; i < frames.length; i++) expect(await p.open(frames[i])).toEqual({ i })
  })

  test('khung hỏng / quá lớn bị từ chối trước khi giải mã', async () => {
    const { p } = await handshake()
    await expect(p.open('not json')).rejects.toMatchObject({ code: 'bad-frame' })
    await expect(p.open(JSON.stringify({ s: 1.5, c: 'AA' }))).rejects.toMatchObject({ code: 'bad-frame' })
    await expect(p.open('x'.repeat(REMOTE_MAX_FRAME_CHARS + 1))).rejects.toMatchObject({ code: 'too-large' })
  })

  test('kẻ đứng giữa thay khoá tạm của desktop → chữ ký desktop không còn khớp', async () => {
    const nonceS = randomToken()
    const real = await generateEphemeralKeyPair()
    const fake = await generateEphemeralKeyPair()
    const sigS = await signBytes(
      desktop.privateKey,
      helloTranscript({ desktopPub, nonceS, ephS: await exportPublicKey(real.publicKey) })
    )
    const tampered = helloTranscript({ desktopPub, nonceS, ephS: await exportPublicKey(fake.publicKey) })
    expect(await verifyBytes(desktopPub, sigS, tampered)).toBe(false)
  })

  test('khoá tạm không hợp lệ → bad-key', async () => {
    const eph = await generateEphemeralKeyPair()
    await expect(deriveSessionKeys(eph.privateKey, b64uEncode(new Uint8Array(65)), randomToken(), randomToken(), 'desktop')).rejects.toMatchObject({
      code: 'bad-key'
    })
    await expect(deriveSessionKeys(eph.privateKey, 'AAAA', randomToken(), randomToken(), 'desktop')).rejects.toMatchObject({ code: 'bad-key' })
  })
})
