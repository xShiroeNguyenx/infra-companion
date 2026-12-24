/**
 * Google Drive API v3 — phần THUẦN (dựng URL/body, phân tích phản hồi), test không cần mạng.
 * Phần gọi mạng nằm ở `apps/desktop/src/main/lib/googleDrive.ts` (cần net.fetch của Electron).
 *
 * Scope `drive.file` tự giới hạn mọi lệnh vào những file DO CHÍNH APP TẠO — `files.list`
 * không bao giờ trả về file khác của user, nên query ở đây không cần (và không thể) lọc thêm.
 */

export const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files'
export const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files'

/** Escape giá trị chuỗi trong query của Drive (`name = '...'`): \ và ' phải có backslash. */
export function driveEscapeQuery(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

/** URL files.list tìm đúng tên file (blob chuẩn). */
export function buildDriveListByNameUrl(name: string): string {
  const q = `name = '${driveEscapeQuery(name)}' and trashed = false`
  return `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name)')}&pageSize=10`
}

/** URL files.list tìm file GẦN GIỐNG blob (đổi tên khi tải trùng, bản conflict…). */
export function buildDriveListContainsUrl(stem: string): string {
  const q = `name contains '${driveEscapeQuery(stem)}' and trashed = false`
  return `${DRIVE_FILES_URL}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name)')}&pageSize=100`
}

export interface DriveFileRef {
  id: string
  name: string
}

export type DriveListParse = { ok: true; files: DriveFileRef[] } | { ok: false; error: string }

export function parseDriveFileList(json: unknown): DriveListParse {
  const data = json as { files?: unknown } | null
  if (typeof data !== 'object' || data === null || !Array.isArray(data.files)) {
    return { ok: false, error: 'Phản hồi không đúng dạng files.list của Drive' }
  }
  const files: DriveFileRef[] = []
  for (const raw of data.files) {
    const f = raw as Record<string, unknown>
    if (f && typeof f.id === 'string' && typeof f.name === 'string') files.push({ id: f.id, name: f.name })
  }
  return { ok: true, files }
}

// ── Thông tin tài khoản (avatar) ──────────────────────────────────────────────

/**
 * `about.get` chỉ lấy phần `user`: tên hiển thị, email, link ảnh đại diện. Scope `drive.file` app
 * đang có là đủ, nên không phải thêm scope `profile` (thêm là mọi người phải đăng nhập lại).
 */
export const DRIVE_ABOUT_URL = `https://www.googleapis.com/drive/v3/about?fields=${encodeURIComponent('user(displayName,emailAddress,photoLink)')}`

/** Trần dung lượng ảnh đại diện (ảnh 96px thường chỉ vài KB; lớn hơn thế là phản hồi lạ). */
export const AVATAR_MAX_BYTES = 200_000

/**
 * Chỉ tải ảnh từ máy chủ ảnh của Google qua https. `photoLink` đến từ phản hồi của Google, nhưng
 * main sẽ tự đi tải nó — không cho một link lạ biến main thành chỗ gọi tới địa chỉ tuỳ ý.
 */
export function isGooglePhotoUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && (url.hostname === 'googleusercontent.com' || url.hostname.endsWith('.googleusercontent.com'))
  } catch {
    return false
  }
}

export interface DriveAboutUser {
  displayName: string | null
  email: string | null
  /** Đã qua `isGooglePhotoUrl`; null = tài khoản không có ảnh hoặc link không hợp lệ. */
  photoLink: string | null
}

export function parseDriveAboutUser(json: unknown): DriveAboutUser | null {
  const user = (json as { user?: unknown } | null)?.user as Record<string, unknown> | undefined
  if (!user || typeof user !== 'object') return null
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const photo = str(user.photoLink)
  return { displayName: str(user.displayName), email: str(user.emailAddress), photoLink: photo && isGooglePhotoUrl(photo) ? photo : null }
}

/**
 * Link ảnh của Google kết thúc bằng tham số cỡ (`=s64`, `=s96-c`…). Xin đúng cỡ cần dùng (ảnh
 * nhỏ, nét trên màn hình HiDPI) và cắt vuông; link không có tham số cỡ thì giữ nguyên.
 */
export function avatarRequestUrl(photoLink: string, px = 96): string {
  return /=s\d+(-[a-z0-9]+)*$/i.test(photoLink) ? photoLink.replace(/=s\d+(-[a-z0-9]+)*$/i, `=s${px}-c`) : photoLink
}

/** Ảnh đã lưu thì cứ dùng; chừng này mới hỏi Google một lần xem link ảnh có đổi không. */
export const AVATAR_CHECK_MS = 3 * 24 * 3600_000

export interface CachedAvatar {
  dataUri: string | null
  photoLink: string | null
  checkedAt: number
}

/** Có cần gọi `about.get` không: chưa có gì, bị ép (vừa đăng nhập), hoặc lần kiểm trước đã quá hạn. */
export function avatarCheckDue(cached: CachedAvatar | null, now: number, force = false): boolean {
  return force || !cached || now - cached.checkedAt >= AVATAR_CHECK_MS
}

/**
 * Sau `about.get`: `clear` = tài khoản không có ảnh; `keep` = link y hệt lần trước và ảnh đã có
 * trong máy → chỉ ghi lại giờ kiểm, KHÔNG tải lại; `download` = link mới (đổi ảnh / đổi tài khoản)
 * hoặc lần trước chưa tải được.
 */
export function avatarAction(cached: CachedAvatar | null, photoLink: string | null): 'clear' | 'keep' | 'download' {
  if (!photoLink) return 'clear'
  return cached?.dataUri && cached.photoLink === photoLink ? 'keep' : 'download'
}

/**
 * Byte ảnh → data URI, CHỈ khi đúng là PNG / JPEG / GIF / WebP (nhận theo chữ ký đầu file, không
 * tin Content-Type) và không quá trần. Renderer chỉ nhận ảnh `data:` (CSP `img-src 'self' data:`).
 */
export function avatarDataUri(bytes: Uint8Array, maxBytes = AVATAR_MAX_BYTES): string | null {
  if (bytes.length < 12 || bytes.length > maxBytes) return null
  const at = (i: number, ...sig: number[]): boolean => sig.every((b, k) => bytes[i + k] === b)
  const mime = at(0, 0x89, 0x50, 0x4e, 0x47)
    ? 'image/png'
    : at(0, 0xff, 0xd8, 0xff)
      ? 'image/jpeg'
      : at(0, 0x47, 0x49, 0x46, 0x38)
        ? 'image/gif'
        : at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)
          ? 'image/webp'
          : null
  return mime ? `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` : null
}

/**
 * Body multipart cho files.create (metadata + nội dung trong MỘT request).
 * Blob là text base64-ish vài trăm KB nên gói thẳng, không cần resumable upload.
 */
export function buildMultipartUpload(
  boundary: string,
  metadata: { name: string },
  content: string
): { body: string; contentType: string } {
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    content,
    `--${boundary}--`,
    ''
  ].join('\r\n')
  return { body, contentType: `multipart/related; boundary=${boundary}` }
}
