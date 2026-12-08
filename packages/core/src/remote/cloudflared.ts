/**
 * Phần thuần quanh `cloudflared` (docs/PLAN-PHONE-REMOTE.md §2): bản nào, tải ở đâu, hash là gì,
 * chạy với đối số nào, và đọc gì từ log của nó. Không spawn, không tải — main làm việc đó.
 *
 * Bản được GHIM: không bao giờ tải "latest". Đổi bản = sửa `CLOUDFLARED_VERSION` + toàn bộ hash
 * bên dưới, lấy từ release trên GitHub (digest của từng asset, đối chiếu bảng "SHA256 Checksums"
 * trong release notes).
 *
 * Bẫy đã gặp: với macOS, bảng checksum trong release notes là hash của file `cloudflared` BÊN
 * TRONG `.tgz`, còn digest của GitHub là hash của chính file `.tgz`. Hai số khác nhau mà đều
 * đúng — nên macOS ghim cả hai: `archiveSha256` kiểm lúc tải, `sha256` kiểm mỗi lần chạy.
 */

export const CLOUDFLARED_VERSION = '2026.12.0'

export interface CloudflaredAsset {
  /** Tên file trong release. */
  file: string
  /** Kiểu file tải về: chạy được luôn, hay phải giải nén `.tgz`. */
  kind: 'binary' | 'tgz'
  /** sha256 (hex) của file CHẠY ĐƯỢC — kiểm trước mỗi lần chạy. */
  sha256: string
  /** sha256 của file `.tgz` tải về (chỉ khi `kind = 'tgz'`). */
  archiveSha256?: string
  /** Kích thước file tải về (byte) — chặn trên khi tải, không phải để kiểm tính toàn vẹn. */
  size: number
}

const ASSETS: Record<string, CloudflaredAsset> = {
  'win32-x64': {
    file: 'cloudflared-windows-amd64.exe',
    kind: 'binary',
    sha256: 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba',
    size: 55_584_112
  },
  'darwin-arm64': {
    file: 'cloudflared-darwin-arm64.tgz',
    kind: 'tgz',
    sha256: '95b34a85e06aa1d11e3b62fc305fa41078f33db0774f9c6ef5a298f52b1ba9dc',
    archiveSha256: '898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60',
    size: 19_979_778
  },
  'darwin-x64': {
    file: 'cloudflared-darwin-amd64.tgz',
    kind: 'tgz',
    sha256: '0a36e20797f48bf8db09baa95a99a5f1293ebdc027b46ad9bc82b3166e0d791b',
    archiveSha256: '09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7',
    size: 21_901_409
  },
  'linux-x64': {
    file: 'cloudflared-linux-amd64',
    kind: 'binary',
    sha256: '55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef',
    size: 40_420_102
  },
  'linux-arm64': {
    file: 'cloudflared-linux-arm64',
    kind: 'binary',
    sha256: '113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373',
    size: 37_846_263
  }
}

/**
 * Asset cho máy đang chạy, `null` = nền tảng chưa hỗ trợ (user vẫn trỏ được tới `cloudflared`
 * tự cài). Windows ARM chạy bản x64 qua giả lập của Windows 11 — Cloudflare không phát hành bản
 * windows-arm64.
 */
export function cloudflaredAsset(platform: string, arch: string): CloudflaredAsset | null {
  const key = platform === 'win32' && arch === 'arm64' ? 'win32-x64' : `${platform}-${arch}`
  return ASSETS[key] ?? null
}

export function cloudflaredDownloadUrl(asset: CloudflaredAsset): string {
  return `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/${asset.file}`
}

/** Tên file sau khi cài vào `userData/bin` — có version để đổi bản không đè lên bản đang chạy. */
export function cloudflaredInstallName(platform: string): string {
  return `cloudflared-${CLOUDFLARED_VERSION}${platform === 'win32' ? '.exe' : ''}`
}

/**
 * Đối số cho chế độ nhanh (trycloudflare.com).
 *
 * `--config` trỏ tới một file RỖNG của riêng app: nếu máy có `~/.cloudflared/config.yaml` (user
 * từng dùng cloudflared), quick tunnel từ chối chạy. `--no-autoupdate`: version do app ghim, không
 * để tiến trình tự thay mình bằng một bản chưa kiểm hash.
 */
export function cloudflaredQuickArgs(port: number, emptyConfigPath: string): string[] {
  return ['tunnel', '--no-autoupdate', '--config', emptyConfigPath, '--url', `http://127.0.0.1:${port}`]
}

/**
 * Đối số cho chế độ cố định. Token KHÔNG có ở đây: nó đi qua biến môi trường `TUNNEL_TOKEN`
 * (cloudflared tự đọc), vì đối số dòng lệnh thì mọi user trên máy đọc được qua `ps`.
 */
export function cloudflaredTokenArgs(emptyConfigPath: string): string[] {
  return ['tunnel', '--no-autoupdate', '--config', emptyConfigPath, 'run']
}

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i

/** Địa chỉ của quick tunnel, đọc từ một dòng log (cloudflared in nó trong một khung chữ). */
export function parseQuickTunnelUrl(line: string): string | null {
  const match = QUICK_URL.exec(line)
  // `api.trycloudflare.com` là chính endpoint xin tunnel, không phải địa chỉ của mình
  if (!match || /^https:\/\/api\./i.test(match[0])) return null
  return match[0].toLowerCase()
}

/**
 * Cloudflare từ chối tạo quick tunnel vì tạo liên tiếp quá nhanh (đã gặp thật: bật/tắt hai lần
 * trong vài phút → "quick tunnel provisioning failed with status 429"). Tách riêng để giao diện
 * nói "đợi vài phút" thay vì "tunnel đã dừng".
 */
export function isRateLimitedLine(line: string | null): boolean {
  return !!line && /status 429|too many requests/i.test(line)
}

/** cloudflared đã nối được ít nhất một kết nối tới Cloudflare. */
export function isTunnelRegisteredLine(line: string): boolean {
  return /Registered tunnel connection/i.test(line)
}

/**
 * Giữ N dòng log cuối để báo lỗi kèm nguyên nhân. Bỏ dòng trống và cắt dòng quá dài. Dòng chứa
 * token (cloudflared không in token, nhưng phòng hờ) thì che đi.
 */
export function pushLogLine(lines: string[], line: string, max = 20): void {
  // Tunnel token là base64 của một JSON → luôn bắt đầu bằng "eyJ"
  const clean = line
    .replace(/\r/g, '')
    .replace(/eyJ[A-Za-z0-9_=+/-]{20,}/g, '[token]')
    .trim()
  if (!clean) return
  lines.push(clean.length > 400 ? `${clean.slice(0, 400)}…` : clean)
  if (lines.length > max) lines.splice(0, lines.length - max)
}

/** Dòng nói được nguyên nhân nhất: dòng ERR cuối cùng, không có thì dòng cuối. */
export function lastErrorLine(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/\bERR\b|error|failed/i.test(lines[i])) return lines[i]
  }
  return lines.at(-1) ?? null
}
