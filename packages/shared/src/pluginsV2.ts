/**
 * Plugin v2 — dữ liệu đi giữa main và renderer (renderer không được import `@infra/core`). Thiết kế:
 * docs/PLUGIN-V2.md. Không có bí mật ở đây: host chỉ là id, không địa chỉ hay credential; script chỉ
 * hiện nội dung lúc người dùng duyệt.
 */

import type { PluginCheckDefDto, PluginCheckTargetKind } from './pluginChecks'

export type PluginV2Category = 'monitoring' | 'tools' | 'utilities' | 'system' | 'other' | 'appearance'
export const PLUGIN_V2_CATEGORIES: readonly PluginV2Category[] = ['monitoring', 'tools', 'utilities', 'system', 'other', 'appearance']

export type PluginV2Permission = 'hosts.exec' | 'hosts.propose' | 'db.query' | 'ai' | 'terminal.read' | 'terminal.insert' | 'theme'
export type PluginV2Lang = 'vi' | 'en' | 'ja'

/** Theme gốc nằm dưới một theme plugin: mọi chỗ chỉ phân biệt sáng / tối vẫn đúng. */
export type PluginV2ThemeBase = 'dark' | 'light' | 'neon'

/** Bảng màu xterm của theme plugin: mỗi khoá tuỳ chọn, thiếu thì lấy của theme gốc. */
export type PluginV2TerminalPalette = Partial<Record<import('./pluginTheme').TerminalPaletteKey, string>>

/** Một theme plugin góp cho giao diện app (`contributes.themes`). */
export interface PluginV2ThemeDto {
  id: string
  name: string
  names: Partial<Record<PluginV2Lang, string>>
  base: PluginV2ThemeBase
  /** File CSS trong gói, vd `theme/ink.css`. */
  style: string
  /** Ảnh xem trước trong gói; null = không có. */
  preview: string | null
  terminal: PluginV2TerminalPalette | null
}

export interface PluginV2IconDto {
  kind: 'file' | 'emoji'
  /** `file`: đường dẫn trong gói (renderer ghép `infra-plugin://<id>/<value>`); `emoji`: ký tự. */
  value: string
}

export interface PluginV2TabDto {
  id: string
  title: string
  titles: Partial<Record<PluginV2Lang, string>>
  /** Trang HTML trong gói, vd `index.html`. */
  entry: string
  icon: PluginV2IconDto | null
}

export interface PluginV2CommandDto {
  id: string
  title: string
  titles: Partial<Record<PluginV2Lang, string>>
}

/** `ok` đã đồng ý và còn hiệu lực; `never` chưa từng; `changed` bản cập nhật thêm quyền/đổi script. */
export type PluginV2ConsentState = 'ok' | 'never' | 'changed'

export interface PluginV2ConsentChangesDto {
  addedPermissions: PluginV2Permission[]
  changedScripts: string[]
  addedScripts: string[]
  /** Theme đổi file (CSS, font, ảnh) / theme mới so với lần đồng ý trước. */
  changedThemes: string[]
  addedThemes: string[]
}

export interface PluginV2Dto {
  id: string
  name: string
  version: string
  description: string | null
  author: string | null
  category: PluginV2Category
  tags: string[]
  icon: PluginV2IconDto | null
  permissions: PluginV2Permission[]
  tabs: PluginV2TabDto[]
  commands: PluginV2CommandDto[]
  hasBackground: boolean
  /** Trang nền trong gói (iframe ẩn sống suốt lúc plugin bật), vd `background.html`. */
  background: string | null
  /** Phép kiểm người dùng có thể bật theo lịch. */
  checks: PluginCheckDefDto[]
  /** Theme góp cho giao diện app (cần quyền `theme`). */
  themes: PluginV2ThemeDto[]
  scriptCount: number
  enabled: boolean
  favorite: boolean
  installedAt: number
  updatedAt: number
  /** Lần sửa manifest.json trên đĩa (ms). */
  modifiedAt: number
  consent: PluginV2ConsentState
  /** Chỉ có khi `consent === 'changed'`. */
  consentChanges: PluginV2ConsentChangesDto | null
  /** Số host người dùng đã chọn cho plugin. */
  grantedHosts: number
  /** false = app này cũ hơn `minAppVersion` → không chạy. */
  compatible: boolean
  minAppVersion: string | null
  /** Cài từ một nguồn (Marketplace / nguồn riêng). null = chép tay vào thư mục plugins. */
  origin: PluginV2OriginDto | null
}

/**
 * Plugin đã cài còn chạy được không. Chỉ plugin hạn chế mới có thể khác `ok`:
 * - `vault-locked`: khoá nội dung nằm trong vault, mở khoá app là chạy;
 * - `no-key` / `no-license`: mất khoá / mã trong vault (vd vault mới) → cài lại hoặc nhập lại mã;
 * - `machine` / `expired` / `revoked` / `not-covered`: mã kích hoạt không còn dùng được;
 * - `github-lost`: GitHub trả lời rõ là tài khoản không còn quyền đọc repo (khoá nội dung bị xoá);
 * - `github-signed-out`: chưa / không còn đăng nhập GitHub trên máy này (đăng nhập lại là chạy);
 * - `github-stale`: lâu quá chưa kiểm lại được quyền GitHub (mất mạng quá hạn cho phép).
 */
export type PluginV2AccessStatus =
  | 'ok'
  | 'vault-locked'
  | 'no-key'
  | 'no-license'
  | 'machine'
  | 'expired'
  | 'revoked'
  | 'not-covered'
  | 'github-lost'
  | 'github-signed-out'
  | 'github-stale'

export type PluginV2InstallVia = 'public' | 'license' | 'github'

export interface PluginV2OriginDto {
  sourceId: string
  sourceName: string
  /** Gói hạn chế: nằm trên đĩa ở dạng mã hoá, chạy bằng khoá trong vault. */
  restricted: boolean
  via: PluginV2InstallVia
  status: PluginV2AccessStatus
  /** Bản mới hơn trong danh mục; null = đang mới nhất (hoặc chưa tải được danh mục). */
  update: string | null
}

export interface PluginV2InvalidDto {
  id: string
  errors: string[]
}

export type PluginV2ActivityKind = 'installed' | 'updated' | 'enabled' | 'disabled' | 'consented' | 'removed'

export interface PluginV2ActivityDto {
  ts: number
  pluginId: string
  name: string
  kind: PluginV2ActivityKind
  version: string
}

export interface PluginsV2OverviewDto {
  plugins: PluginV2Dto[]
  invalid: PluginV2InvalidDto[]
  /** Mới nhất trước. */
  activity: PluginV2ActivityDto[]
  /** Số plugin cài trong 7 ngày qua (thẻ "Tổng plugin · +N tuần này"). */
  installedLastWeek: number
}

export interface PluginV2ConsentScriptDto {
  id: string
  file: string
  interpreter: 'sh' | 'awk' | 'sql'
  description: string
  /** Nội dung script — người dùng đọc được trước khi cho phép. */
  source: string
  /** So với lần đồng ý trước: script mới / đổi nội dung. */
  added: boolean
  changed: boolean
}

/** Hộp "Cho phép plugin…" lúc bật lần đầu hoặc sau bản cập nhật đổi quyền/script. */
export interface PluginV2ConsentRequestDto {
  pluginId: string
  name: string
  version: string
  author: string | null
  /** Chưa từng đồng ý: hộp là "cho phép lần đầu", không phải "duyệt lại bản cập nhật". */
  firstTime: boolean
  permissions: PluginV2Permission[]
  /** Quyền chưa có trong lần đồng ý trước (lần đầu thì là tất cả). */
  newPermissions: PluginV2Permission[]
  scripts: PluginV2ConsentScriptDto[]
  /** Theme của plugin: người dùng đọc được toàn bộ CSS trước khi cho phép. */
  themes: PluginV2ConsentThemeDto[]
  /**
   * Dấu của đúng thứ đang hiện cho người dùng (version + quyền + digest script + digest theme). Gửi
   * lại khi bấm "Cho phép": main so với gói trên đĩa lúc đó, khác (gói vừa đổi) thì không cấp.
   */
  token: string
}

export interface PluginV2ConsentThemeDto {
  id: string
  name: string
  base: PluginV2ThemeBase
  style: string
  /** Mọi file CSS cửa sổ app được nạp cho theme này, kèm nội dung. */
  css: { path: string; source: string }[]
  /** File còn lại (font, ảnh) theme được nạp, chỉ tên. */
  assets: string[]
  added: boolean
  changed: boolean
}

/**
 * Vì sao theme plugin đã chọn chưa áp được. Theme gốc được dùng thay, và app tự áp lại khi lý do hết
 * (bật plugin lại, mở khoá vault…). `css-failed`: CSS không nạp được (thiếu file, bị chặn).
 */
export type PluginV2ThemeProblem =
  | 'missing'
  | 'disabled'
  | 'incompatible'
  | 'needs-consent'
  | 'no-permission'
  | 'locked'
  | 'vault-locked'
  | 'css-failed'

/** Theme main đã nhận làm theme đang dùng: renderer nạp `href` rồi gắn thuộc tính lên `<html>`. */
export interface PluginV2ActiveThemeDto {
  /** `<pluginId>/<themeId>` */
  ref: string
  pluginId: string
  themeId: string
  base: PluginV2ThemeBase
  /** `infra-plugin://<id>/<style>?v=<digest>`: đổi file là đổi URL. */
  href: string
  terminal: PluginV2TerminalPalette | null
}

export type PluginV2ThemeApplyResult = { ok: true; theme: PluginV2ActiveThemeDto | null } | { ok: false; problem: PluginV2ThemeProblem }

/** `locked`: plugin hạn chế chưa có quyền chạy trên máy này (xem `origin.status`). */
export type PluginV2ActionError = 'not-found' | 'stale' | 'incompatible' | 'needs-consent' | 'io' | 'locked'

export type PluginV2ActionResult = { ok: true; overview: PluginsV2OverviewDto } | { ok: false; error: PluginV2ActionError; overview: PluginsV2OverviewDto }

/** main → renderer: một sự kiện cho iframe của plugin (`exec.data`, `exec.exit`, `terminal.data`…). */
export interface PluginV2EventEnvelope {
  pluginId: string
  /** Lượt kiểm định kỳ mà sự kiện này thuộc về; null = tab / trang nền của plugin. */
  checkRunId: string | null
  event: { v: 2; kind: 'event'; name: string; data: unknown }
}

/** Kết quả một lời gọi — renderer chuyển nguyên cho iframe. */
export type PluginV2ResultMessage =
  | { v: 2; kind: 'result'; id: string | null; ok: true; value: unknown }
  | { v: 2; kind: 'result'; id: string | null; ok: false; error: { code: string; message: string } }

/** Hỏi người dùng chọn host cho plugin — trả lời qua `prompts.answer(requestId, hostId | null)`. */
export interface PluginV2PickHostQuestion {
  requestId: string
  pluginId: string
  pluginName: string
  title: string | null
  suggestedHostId: string | null
}

/** Hỏi người dùng chọn / khai kết nối MySQL cho plugin — trả lời qua `prompts.answer(requestId, id | null)`. */
export interface PluginV2PickDbQuestion {
  requestId: string
  pluginId: string
  pluginName: string
  title: string | null
  suggestedId: string | null
}

/** Plugin nhờ app mở hộp đặt lịch kiểm cho một mục tiêu — trả lời qua `prompts.answer(requestId, đã lưu hay chưa)`. */
export interface PluginV2CheckSetupQuestion {
  requestId: string
  pluginId: string
  pluginName: string
  target: { kind: PluginCheckTargetKind; id: string; label: string }
}

/** Hộp khai kết nối có form nên chờ lâu hơn các câu hỏi khác. */
export const PLUGIN_DB_PICK_TIMEOUT_MS = 10 * 60_000

/** Kết nối MySQL của một plugin. Mật khẩu không bao giờ quay lại renderer: chỉ có cờ. */
export interface PluginV2DbConnectionDto {
  id: string
  label: string
  sourceKind: 'host' | 'tunnel'
  sourceId: string
  port: number
  user: string
  hasPassword: boolean
}

export interface PluginV2DbConnectionInput {
  /** Vắng mặt = kết nối mới. */
  id?: string
  label: string
  sourceKind: 'host' | 'tunnel'
  sourceId: string
  port: number
  user: string
  /** Vắng mặt = giữ mật khẩu đã lưu. */
  password?: string
}

export type PluginV2DbSaveResult = { ok: true; id: string; connections: PluginV2DbConnectionDto[] } | { ok: false; field: 'label' | 'source' | 'port' | 'user' | 'password' | 'limit' }
/** Thử kết nối: hộp này là của app nên hiện được câu lỗi đầy đủ (plugin thì không). */
export type PluginV2DbTestResult = { ok: true; version: string } | { ok: false; message: string }

export interface PluginV2NotifyDto {
  pluginId: string
  pluginName: string
  message: string
  kind: 'info' | 'success' | 'warning' | 'error'
}

/** Plugin mở khung chat AI với một bản tóm tắt làm ngữ cảnh (vd "hỏi tiếp về kết quả này"). */
export interface PluginV2OpenChatDto {
  pluginId: string
  pluginName: string
  title: string
  brief: string
  question: string | null
  hostIds: string[]
}

/**
 * Kiểm iframe plugin thật sự chạy ở tiến trình riêng (out-of-process iframe) và không thấy API của
 * app hay Node (`leak`). Không đạt thì rào cách ly đã hỏng → renderer gỡ iframe và báo lỗi.
 */
export type PluginV2FrameCheck = { ok: true } | { ok: false; reason: 'not-found' | 'same-process' | 'leak' | 'timeout' }

// ---------------------------------------------------------------------------------------------
// Nguồn plugin + Marketplace (docs/PLUGIN-V2.md, mục "Phân phối"). Không có bí mật: mã kích hoạt,
// token GitHub, khoá nội dung chỉ nằm trong vault ở main; renderer chỉ thấy người được cấp / hạn.
// ---------------------------------------------------------------------------------------------

/** Vì sao một plugin hạn chế chưa cài được. */
export type PluginV2LockReason =
  | 'no-code'
  | 'machine'
  | 'expired'
  | 'revoked'
  | 'not-covered'
  /** Mã đúng nhưng danh mục chưa có bản mở khoá cho mã này — người phát hành chưa đăng lại danh mục. */
  | 'pending-catalog'
  | 'github-lost'
  /** Có mã nhưng vault đang khoá nên chưa đọc được mã. */
  | 'vault-locked'

export interface MarketplaceV2PluginDto {
  sourceId: string
  id: string
  name: string
  version: string
  description: string | null
  author: string | null
  category: PluginV2Category
  tags: string[]
  permissions: PluginV2Permission[]
  minAppVersion: string | null
  /** Byte của gói. */
  size: number
  restricted: boolean
  /** Đường cài được ngay; null = đang khoá (xem `lockReason`). */
  via: PluginV2InstallVia | null
  lockReason: PluginV2LockReason | null
  /** Bản đang cài từ CHÍNH nguồn này; null = chưa cài. */
  installedVersion: string | null
  /** Đã có plugin cùng id nhưng không phải từ nguồn này (chép tay / nguồn khác) → không đè. */
  conflict: boolean
  compatible: boolean
  /** Giá người phát hành ghi trong danh mục (chữ tự do); null = không ghi. */
  price: string | null
  /** Có trang mua / liên hệ (của plugin hoặc của nguồn) để hiện nút "Mua" / "Xin mã". */
  hasContact: boolean
}

export type MarketplaceV2LicenseStatus = 'ok' | 'machine' | 'expired' | 'revoked'

export interface MarketplaceV2LicenseDto {
  lid: string
  holder: string
  /** Id plugin, hoặc `*` = mọi plugin hạn chế của nguồn. */
  plugins: string[]
  issuedAt: number
  expiresAt: number | null
  status: MarketplaceV2LicenseStatus
}

export type MarketplaceV2SourceError = 'network' | 'http' | 'too-large' | 'json' | 'format' | 'signature' | 'key' | 'version'

export interface MarketplaceV2SourceDto {
  id: string
  name: string
  catalogUrl: string
  /** Dấu khoá người phát hành, để so với chỗ khác ("XXXX-XXXX-XXXX"). */
  fingerprint: string
  /** Marketplace chính thức (cài sẵn, không gỡ được). */
  builtin: boolean
  /** Nguồn do Marketplace chính thức đề xuất, app tự thêm; gỡ thì không tự thêm lại. */
  featured: boolean
  fetchedAt: number | null
  error: MarketplaceV2SourceError | null
  errorDetail: string | null
  /** Nguồn cho phép đăng nhập GitHub. `login` chỉ hiện trên máy này. */
  github: { repo: string; login: string | null; status: 'signed-out' | 'ok' | 'lost' | 'stale' } | null
  /** Người phát hành ghi trang liên hệ (xin / mua mã). URL không có ở đây: main dựng lúc xem trước / mở. */
  contact: { label: string | null } | null
  licenses: MarketplaceV2LicenseDto[]
  plugins: MarketplaceV2PluginDto[]
  /** Số entry trong danh mục mà app này bỏ qua (định dạng mới hơn / hỏng). */
  dropped: number
}

export interface MarketplaceV2Dto {
  /** Mã máy để gửi người phát hành khi xin mã kích hoạt. null = không đọc được định danh máy. */
  machineCode: string | null
  vaultUnlocked: boolean
  sources: MarketplaceV2SourceDto[]
}

export type PluginV2CodeError =
  | 'format'
  | 'signature'
  | 'machine'
  | 'expired'
  | 'vault-locked'
  /** Thêm được nguồn nhưng không tải / kiểm được danh mục — chi tiết ở nguồn. */
  | 'catalog'
  | 'builtin'

export type PluginV2CodeResult =
  | { ok: true; kind: 'source' | 'license'; sourceId: string; holder: string | null; marketplace: MarketplaceV2Dto }
  | { ok: false; error: PluginV2CodeError; marketplace: MarketplaceV2Dto }

export type PluginV2InstallError =
  | 'not-found'
  | 'locked'
  | 'vault-locked'
  | 'incompatible'
  | 'conflict'
  | 'download'
  | 'integrity'
  | 'io'
  | 'busy'

export type PluginV2InstallResult =
  | { ok: true; pluginId: string; updated: boolean; marketplace: MarketplaceV2Dto; overview: PluginsV2OverviewDto }
  | { ok: false; error: PluginV2InstallError; detail: string | null; marketplace: MarketplaceV2Dto }

/** Đăng nhập GitHub kiểu device flow: app hiện mã, người dùng nhập ở github.com/login/device. */
export type PluginV2GithubStart =
  | { ok: true; userCode: string; verificationUri: string; expiresAt: number }
  | { ok: false; error: 'no-github' | 'vault-locked' | 'network' | 'rejected'; detail: string | null }

export type PluginV2GithubResult =
  | { ok: true; login: string | null; marketplace: MarketplaceV2Dto }
  | { ok: false; error: 'denied' | 'expired' | 'canceled' | 'no-access' | 'network' | 'vault-locked'; detail: string | null; marketplace: MarketplaceV2Dto }

/**
 * Nút "Mua" / "Xin mã": main dựng URL từ danh mục đã kiểm chữ ký (renderer chỉ gửi id nguồn + id
 * plugin, không bao giờ gửi URL). `open-failed` = hệ điều hành không mở được link.
 */
export type PluginV2ContactError = 'not-found' | 'no-link' | 'invalid-url' | 'open-failed'

/** Xem trước: đúng URL sẽ mở (đã thay mã máy), để người dùng thấy trước khi bấm. */
export type PluginV2ContactPreview =
  | { ok: true; url: string; scheme: 'https' | 'mailto'; kind: 'buy' | 'contact'; label: string | null; price: string | null; machineCode: string | null }
  | { ok: false; error: PluginV2ContactError }

/** `copied`: mã máy đã vào clipboard (main đọc lại để chắc). */
export type PluginV2ContactOpenResult = { ok: true; url: string; copied: boolean } | { ok: false; error: PluginV2ContactError; detail: string | null }
