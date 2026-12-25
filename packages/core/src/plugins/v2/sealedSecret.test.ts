import { beforeAll, describe, expect, test } from 'vitest'
import { SEALED_PASSWORD_RE, createSealKeyPair, isAcceptablePassword, openSealedPassword, sealLabel, type SealKeyPair } from './sealedSecret'

/** Mã hoá đúng như SDK làm trong iframe (WebCrypto RSA-OAEP SHA-256, nhãn do main cấp). */
async function sealLikeSdk(pair: Pick<SealKeyPair, 'keyId' | 'publicKey'>, label: string, password: string): Promise<string> {
  const subtle = globalThis.crypto.subtle
  const key = await subtle.importKey('spki', Buffer.from(pair.publicKey, 'base64'), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const enc = new TextEncoder()
  const sealed = await subtle.encrypt({ name: 'RSA-OAEP', label: enc.encode(label) }, key, enc.encode(password))
  return `${pair.keyId}.${Buffer.from(sealed).toString('base64')}`
}

// Sinh khoá RSA-3072 tốn thời gian: hai cặp dùng chung cả file
let pair: SealKeyPair
let other: SealKeyPair
beforeAll(async () => {
  ;[pair, other] = await Promise.all([createSealKeyPair(), createSealKeyPair()])
})

describe('mật khẩu niêm phong trong iframe', () => {
  test('SDK mã hoá → main giải đúng, bản mã khớp định dạng rpc kiểm', async () => {
    const sealed = await sealLikeSdk(pair, sealLabel('inventory', pair.keyId), 'pä55 wörd!')
    expect(sealed).toMatch(SEALED_PASSWORD_RE)
    expect(sealed).not.toContain('pä55')
    expect(openSealedPassword(pair, 'inventory', sealed)).toEqual({ ok: true, password: 'pä55 wörd!' })
  })

  test('bản mã của plugin này không dùng được cho plugin khác', async () => {
    const sealed = await sealLikeSdk(pair, sealLabel('inventory', pair.keyId), 'secret')
    expect(openSealedPassword(pair, 'other-plugin', sealed)).toEqual({ ok: false, reason: 'invalid' })
  })

  test('khoá của lần chạy khác → stale-key; bản mã hỏng → invalid', async () => {
    const sealed = await sealLikeSdk(other, sealLabel('inventory', other.keyId), 'secret')
    expect(openSealedPassword(pair, 'inventory', sealed)).toEqual({ ok: false, reason: 'stale-key' })
    const good = await sealLikeSdk(pair, sealLabel('inventory', pair.keyId), 'secret')
    const tampered = good.slice(0, -6) + (good.endsWith('AAAA==') ? 'BBBB==' : 'AAAA==')
    expect(openSealedPassword(pair, 'inventory', tampered)).toEqual({ ok: false, reason: 'invalid' })
    expect(openSealedPassword(pair, 'inventory', 'not-sealed')).toEqual({ ok: false, reason: 'invalid' })
  })

  test('giải ra mà mật khẩu không hợp lệ (dòng mới, quá dài) → từ chối', async () => {
    const label = sealLabel('inventory', pair.keyId)
    expect(openSealedPassword(pair, 'inventory', await sealLikeSdk(pair, label, 'a\nb'))).toEqual({ ok: false, reason: 'invalid' })
    expect(openSealedPassword(pair, 'inventory', await sealLikeSdk(pair, label, 'x'.repeat(300)))).toEqual({ ok: false, reason: 'invalid' })
  })

  test('isAcceptablePassword', () => {
    expect(isAcceptablePassword('ok pass')).toBe(true)
    expect(isAcceptablePassword('')).toBe(false)
    expect(isAcceptablePassword('x'.repeat(257))).toBe(false)
    expect(isAcceptablePassword('tab\there')).toBe(false)
  })
})
