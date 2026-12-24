import { describe, expect, test } from 'vitest'
import {
  AVATAR_CHECK_MS,
  AVATAR_MAX_BYTES,
  DRIVE_ABOUT_URL,
  avatarAction,
  avatarCheckDue,
  avatarDataUri,
  avatarRequestUrl,
  buildDriveListByNameUrl,
  buildDriveListContainsUrl,
  buildMultipartUpload,
  driveEscapeQuery,
  isGooglePhotoUrl,
  parseDriveAboutUser,
  parseDriveFileList
} from './driveApi'

describe('avatar tài khoản Google (about.get)', () => {
  test('URL chỉ xin phần user: tên, email, ảnh', () => {
    expect(decodeURIComponent(DRIVE_ABOUT_URL)).toBe('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)')
  })

  test('chỉ nhận ảnh https từ máy chủ ảnh của Google', () => {
    expect(isGooglePhotoUrl('https://lh3.googleusercontent.com/a/abc=s64')).toBe(true)
    expect(isGooglePhotoUrl('http://lh3.googleusercontent.com/a/abc')).toBe(false)
    expect(isGooglePhotoUrl('https://googleusercontent.com.example.com/a')).toBe(false)
    expect(isGooglePhotoUrl('https://evilgoogleusercontent.com/a')).toBe(false)
    expect(isGooglePhotoUrl('https://127.0.0.1/a')).toBe(false)
    expect(isGooglePhotoUrl('not a url')).toBe(false)
  })

  test('parse phản hồi; link ảnh lạ bị bỏ, thiếu user thì null', () => {
    expect(
      parseDriveAboutUser({ user: { displayName: ' Deploy ', emailAddress: 'user@example.com', photoLink: 'https://lh3.googleusercontent.com/a/x=s64' } })
    ).toEqual({ displayName: 'Deploy', email: 'user@example.com', photoLink: 'https://lh3.googleusercontent.com/a/x=s64' })
    expect(parseDriveAboutUser({ user: { emailAddress: 'user@example.com', photoLink: 'https://example.com/x.png' } })?.photoLink).toBeNull()
    expect(parseDriveAboutUser({ user: {} })).toEqual({ displayName: null, email: null, photoLink: null })
    expect(parseDriveAboutUser({ kind: 'drive#about' })).toBeNull()
    expect(parseDriveAboutUser(null)).toBeNull()
  })

  test('xin ảnh đúng cỡ, cắt vuông; link không có tham số cỡ thì giữ nguyên', () => {
    expect(avatarRequestUrl('https://lh3.googleusercontent.com/a/x=s64')).toBe('https://lh3.googleusercontent.com/a/x=s96-c')
    expect(avatarRequestUrl('https://lh3.googleusercontent.com/a/x=s32-c-k', 48)).toBe('https://lh3.googleusercontent.com/a/x=s48-c')
    expect(avatarRequestUrl('https://lh3.googleusercontent.com/a/x')).toBe('https://lh3.googleusercontent.com/a/x')
  })

  test('ảnh đã lưu thì 3 ngày mới hỏi lại; vừa đăng nhập thì hỏi ngay', () => {
    const cached = { dataUri: 'data:image/png;base64,AA', photoLink: 'https://lh3.googleusercontent.com/a/x=s64', checkedAt: 1_000 }
    expect(avatarCheckDue(null, 1_000)).toBe(true)
    expect(avatarCheckDue(cached, 1_000 + AVATAR_CHECK_MS - 1)).toBe(false)
    expect(avatarCheckDue(cached, 1_000 + AVATAR_CHECK_MS)).toBe(true)
    expect(avatarCheckDue(cached, 1_000, true)).toBe(true)
  })

  test('link ảnh y hệt và ảnh đã có → giữ, không tải lại; link mới / chưa có ảnh → tải; không có ảnh → xoá', () => {
    const link = 'https://lh3.googleusercontent.com/a/x=s64'
    const cached = { dataUri: 'data:image/png;base64,AA', photoLink: link, checkedAt: 0 }
    expect(avatarAction(cached, link)).toBe('keep')
    expect(avatarAction(cached, 'https://lh3.googleusercontent.com/a/y=s64')).toBe('download')
    expect(avatarAction({ ...cached, dataUri: null }, link)).toBe('download')
    expect(avatarAction(null, link)).toBe('download')
    expect(avatarAction(cached, null)).toBe('clear')
  })

  test('data URI chỉ cho ảnh thật (theo chữ ký đầu file) và trong trần dung lượng', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2])
    expect(avatarDataUri(png)).toBe(`data:image/png;base64,${Buffer.from(png).toString('base64')}`)
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(12).fill(0)])
    expect(avatarDataUri(jpeg)?.startsWith('data:image/jpeg;base64,')).toBe(true)
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0])
    expect(avatarDataUri(webp)?.startsWith('data:image/webp;base64,')).toBe(true)
    // HTML / SVG giả làm ảnh → từ chối
    expect(avatarDataUri(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toBeNull()
    expect(avatarDataUri(png.slice(0, 4))).toBeNull()
    const big = new Uint8Array(AVATAR_MAX_BYTES + 1)
    big.set(png)
    expect(avatarDataUri(big)).toBeNull()
  })
})

describe('driveEscapeQuery', () => {
  test("escape ' và \\ — tên file chứa nháy đơn không phá được query", () => {
    expect(driveEscapeQuery("infra's file")).toBe("infra\\'s file")
    expect(driveEscapeQuery('a\\b')).toBe('a\\\\b')
    expect(driveEscapeQuery('infra-companion-vault.blob')).toBe('infra-companion-vault.blob')
  })
})

describe('buildDriveList*Url', () => {
  test('tìm đúng tên: q = name = ... and trashed = false, có fields id/name', () => {
    const url = new URL(buildDriveListByNameUrl('infra-companion-vault.blob'))
    expect(url.origin + url.pathname).toBe('https://www.googleapis.com/drive/v3/files')
    expect(url.searchParams.get('q')).toBe("name = 'infra-companion-vault.blob' and trashed = false")
    expect(url.searchParams.get('fields')).toBe('files(id,name)')
  })

  test('tìm gần giống: name contains — cho listNearMisses', () => {
    const url = new URL(buildDriveListContainsUrl('infra-companion-vault'))
    expect(url.searchParams.get('q')).toBe("name contains 'infra-companion-vault' and trashed = false")
  })
})

describe('parseDriveFileList', () => {
  test('đọc id + name, bỏ entry thiếu trường thay vì hỏng cả danh sách', () => {
    const parsed = parseDriveFileList({
      files: [{ id: 'f1', name: 'infra-companion-vault.blob' }, { id: 42 }, null, { name: 'x' }]
    })
    expect(parsed).toEqual({ ok: true, files: [{ id: 'f1', name: 'infra-companion-vault.blob' }] })
  })

  test('files rỗng là hợp lệ (Drive chưa có gì) — khác với phản hồi sai dạng', () => {
    expect(parseDriveFileList({ files: [] })).toEqual({ ok: true, files: [] })
    expect(parseDriveFileList({}).ok).toBe(false)
    expect(parseDriveFileList(null).ok).toBe(false)
    expect(parseDriveFileList({ files: 'x' }).ok).toBe(false)
  })
})

describe('buildMultipartUpload', () => {
  test('đúng khung multipart/related: metadata JSON + nội dung + boundary đóng', () => {
    const { body, contentType } = buildMultipartUpload('BOUND', { name: 'infra-companion-vault.blob' }, 'salt|payload')
    expect(contentType).toBe('multipart/related; boundary=BOUND')
    // Thứ tự phần: metadata trước, content sau, kết bằng --BOUND--
    expect(body).toMatch(/^--BOUND\r\n/)
    expect(body).toContain('Content-Type: application/json; charset=UTF-8')
    expect(body).toContain('{"name":"infra-companion-vault.blob"}')
    expect(body).toContain('salt|payload')
    expect(body.trimEnd().endsWith('--BOUND--')).toBe(true)
    // CRLF thuần — multipart tách phần bằng \r\n, lẫn \n trần là server từ chối
    expect(body.includes('\n')).toBe(true)
    expect(body.replaceAll('\r\n', '').includes('\n')).toBe(false)
  })
})
