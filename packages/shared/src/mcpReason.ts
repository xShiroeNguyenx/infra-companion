/**
 * Lý do một lệnh MCP phải chờ người dùng duyệt — dạng MÃ chứ không phải câu chữ.
 *
 * Trước đây `classifyMcpCommand` trả thẳng câu tiếng Việt, nên hộp duyệt ở app tiếng Anh/Nhật vẫn
 * hiện "Phải hỏi vì: lệnh đụng tới khoá SSH". Giờ core trả mã + tham số (tên lệnh, tham số lấy từ
 * chính lệnh), còn câu chữ ghép ở nơi hiển thị theo đúng ngôn ngữ đang dùng.
 *
 * Bảng chữ nằm ở đây chứ không ở `i18n/dict.ts` của renderer vì main cũng cần câu chữ (ghi nhật ký
 * hoạt động MCP), và kiểu `Record<…>` bắt buộc ĐỦ mọi mã ở cả 3 ngôn ngữ — thêm mã mới mà quên dịch
 * là typecheck đỏ, không lặng lẽ rơi về tiếng Việt như khoá thiếu trong dict.
 */

export type McpReasonLang = 'vi' | 'en' | 'ja'

/** Loại file / dữ liệu nhạy cảm mà lệnh đụng tới — nội dung của chúng sẽ đi thẳng tới AI. */
export type McpSensitiveKind =
  | 'system-passwords'
  | 'ssh-keys'
  | 'private-keys'
  | 'password-config'
  | 'cloud-credentials'
  | 'app-secrets'
  | 'env-history'
  | 'db-tls'
  | 'password-file'
  | 'systemd-env'

/** Cú pháp shell mà bộ tách lệnh không theo được. */
export type McpShellHazard = 'shell-vars' | 'shell-syntax' | 'unclosed-quote'

export type McpApprovalReason =
  | { code: 'host-ask' }
  | { code: 'multiline' }
  | { code: McpShellHazard }
  | { code: 'no-command' }
  | { code: 'sensitive'; what: McpSensitiveKind }
  | { code: 'prefix' }
  | { code: 'wildcard'; arg: string }
  | { code: 'flags-only'; name: string }
  | { code: 'haproxy' }
  | { code: 'interpreter'; name: string }
  | { code: 'db-client'; name: string }
  | { code: 'prints-secrets'; name: string }
  | { code: 'subcommand'; name: string }
  | { code: 'git-output' }
  | { code: 'state-change'; name: string; arg: string }
  | { code: 'grep-recursive' }
  | { code: 'ps-env' }
  | { code: 'uniq-output' }
  | { code: 'top-batch'; name: string }
  | { code: 'unknown-command'; name: string }

export type McpApprovalReasonCode = McpApprovalReason['code']

/** `{name}` / `{arg}` / `{what}` được thay bằng tham số của lý do. Đoạn trong dấu \` là tên lệnh / tham số. */
const REASON_TEXT: Readonly<Record<McpReasonLang, Readonly<Record<McpApprovalReasonCode, string>>>> = {
  vi: {
    'host-ask': 'host này đặt "luôn hỏi"',
    multiline: 'lệnh nhiều dòng',
    'shell-vars': 'lệnh dùng biến / lệnh lồng / ký tự thoát của shell',
    'shell-syntax': 'lệnh dùng subshell / chuyển hướng / mở rộng ngoặc của shell',
    'unclosed-quote': 'dấu nháy không đóng',
    'no-command': 'không nhận ra lệnh nào',
    sensitive: 'lệnh đụng tới {what}',
    prefix: 'tiền tố lệnh (biến môi trường / sudo với cờ lạ) không kiểm được',
    wildcard: 'wildcard `{arg}` nằm ngoài /var/log',
    'flags-only': '`{name}` chỉ được tự chạy với cờ kiểm cấu hình / hỏi phiên bản',
    haproxy: '`haproxy` chỉ được tự chạy ở chế độ kiểm cấu hình (-c)',
    interpreter: '`{name}` chạy được mã / lệnh tuỳ ý',
    'db-client': '`{name}` là client cơ sở dữ liệu — câu lệnh bên trong không kiểm được',
    'prints-secrets': '`{name}` có thể in ra biến môi trường / lịch sử chứa bí mật',
    subcommand: 'lệnh con của `{name}` không nằm trong danh sách chỉ-đọc',
    'git-output': '`git --output` ghi ra file',
    'state-change': '`{name} {arg}` có thể đổi trạng thái máy',
    'grep-recursive': '`grep -r` ngoài /var/log đọc nội dung cả cây thư mục',
    'ps-env': '`ps e` in kèm biến môi trường của tiến trình',
    'uniq-output': '`uniq <vào> <ra>` ghi ra file',
    'top-batch': '`{name}` cần chạy ở chế độ batch (-b)',
    'unknown-command': '`{name}` không nằm trong danh sách lệnh đọc đã biết'
  },
  en: {
    'host-ask': 'this host is set to "always ask"',
    multiline: 'the command spans several lines',
    'shell-vars': 'the command uses shell variables, command substitution or escape characters',
    'shell-syntax': 'the command uses a subshell, redirection or brace expansion',
    'unclosed-quote': 'a quote is not closed',
    'no-command': 'no command could be recognized',
    sensitive: 'the command touches {what}',
    prefix: 'the command prefix (environment variables, or sudo with unusual flags) cannot be checked',
    wildcard: 'the wildcard `{arg}` is outside /var/log',
    'flags-only': '`{name}` only runs on its own with config-check or version flags',
    haproxy: '`haproxy` only runs on its own in config-check mode (-c)',
    interpreter: '`{name}` can run any code or command',
    'db-client': '`{name}` is a database client, and the statements it runs cannot be checked',
    'prints-secrets': '`{name}` may print environment variables or history that contain secrets',
    subcommand: 'this `{name}` subcommand is not on the read-only list',
    'git-output': '`git --output` writes to a file',
    'state-change': '`{name} {arg}` may change the state of the machine',
    'grep-recursive': '`grep -r` outside /var/log reads the contents of a whole directory tree',
    'ps-env': '`ps e` also prints the environment of each process',
    'uniq-output': '`uniq <input> <output>` writes to a file',
    'top-batch': '`{name}` has to run in batch mode (-b)',
    'unknown-command': '`{name}` is not on the list of known read-only commands'
  },
  ja: {
    'host-ask': 'このホストは「毎回確認」に設定されています',
    multiline: 'コマンドが複数行です',
    'shell-vars': 'シェルの変数・コマンド置換・エスケープ文字を使っています',
    'shell-syntax': 'サブシェル・リダイレクト・ブレース展開を使っています',
    'unclosed-quote': '引用符が閉じていません',
    'no-command': 'コマンドを認識できません',
    sensitive: '{what}に触れるコマンドです',
    prefix: 'コマンドの前置き（環境変数、見慣れないフラグ付きの sudo）を検査できません',
    wildcard: 'ワイルドカード `{arg}` が /var/log の外にあります',
    'flags-only': '`{name}` を自動で実行できるのは設定チェック／バージョン確認のフラグだけです',
    haproxy: '`haproxy` を自動で実行できるのは設定チェックモード（-c）だけです',
    interpreter: '`{name}` は任意のコードやコマンドを実行できます',
    'db-client': '`{name}` はデータベースクライアントで、中で実行する文を検査できません',
    'prints-secrets': '`{name}` は秘密を含む環境変数や履歴を表示するおそれがあります',
    subcommand: '`{name}` のこのサブコマンドは読み取り専用の一覧にありません',
    'git-output': '`git --output` はファイルに書き込みます',
    'state-change': '`{name} {arg}` はマシンの状態を変えるおそれがあります',
    'grep-recursive': '/var/log 以外での `grep -r` はディレクトリツリー全体の内容を読みます',
    'ps-env': '`ps e` は各プロセスの環境変数も表示します',
    'uniq-output': '`uniq <入力> <出力>` はファイルに書き込みます',
    'top-batch': '`{name}` はバッチモード（-b）で実行する必要があります',
    'unknown-command': '`{name}` は既知の読み取り専用コマンドの一覧にありません'
  }
}

const SENSITIVE_TEXT: Readonly<Record<McpReasonLang, Readonly<Record<McpSensitiveKind, string>>>> = {
  vi: {
    'system-passwords': 'file mật khẩu / sudoers của hệ thống',
    'ssh-keys': 'khoá SSH',
    'private-keys': 'file khoá / chứng chỉ riêng',
    'password-config': 'file cấu hình chứa mật khẩu',
    'cloud-credentials': 'thông tin đăng nhập cloud',
    'app-secrets': 'cấu hình ứng dụng chứa bí mật',
    'env-history': 'biến môi trường / lịch sử lệnh',
    'db-tls': 'dữ liệu DB / khoá TLS',
    'password-file': 'file có vẻ chứa mật khẩu',
    'systemd-env': 'biến môi trường của systemd'
  },
  en: {
    'system-passwords': 'the system password or sudoers files',
    'ssh-keys': 'SSH keys',
    'private-keys': 'private key or certificate files',
    'password-config': 'config files that contain passwords',
    'cloud-credentials': 'cloud credentials',
    'app-secrets': 'application config that contains secrets',
    'env-history': 'environment variables or command history',
    'db-tls': 'database files or TLS keys',
    'password-file': 'a file that looks like it holds passwords',
    'systemd-env': 'the systemd environment'
  },
  ja: {
    'system-passwords': 'システムのパスワード／sudoers ファイル',
    'ssh-keys': 'SSH 鍵',
    'private-keys': '秘密鍵／証明書ファイル',
    'password-config': 'パスワードを含む設定ファイル',
    'cloud-credentials': 'クラウドの認証情報',
    'app-secrets': '秘密を含むアプリ設定',
    'env-history': '環境変数／コマンド履歴',
    'db-tls': 'DB のデータ／TLS 鍵',
    'password-file': 'パスワードを含むとみられるファイル',
    'systemd-env': 'systemd の環境変数'
  }
}

/** Tham số lấy từ lệnh do AI gửi — dài quá thì cắt, kẻo một wildcard 500 ký tự đẩy cả hộp duyệt. */
const MAX_PARAM_CHARS = 60

function clip(value: string): string {
  return value.length > MAX_PARAM_CHARS ? `${value.slice(0, MAX_PARAM_CHARS - 1)}…` : value
}

/** Câu lý do theo ngôn ngữ. Ngôn ngữ lạ → tiếng Việt (nguồn chuẩn). */
export function formatMcpReason(reason: McpApprovalReason, lang: McpReasonLang): string {
  const table = REASON_TEXT[lang] ?? REASON_TEXT.vi
  const sensitive = SENSITIVE_TEXT[lang] ?? SENSITIVE_TEXT.vi
  const params: Record<string, string> = {
    name: 'name' in reason ? clip(reason.name) : '',
    arg: 'arg' in reason ? clip(reason.arg) : '',
    what: 'what' in reason ? sensitive[reason.what] : ''
  }
  // Thay MỘT lượt: tham số lấy từ lệnh của AI có chứa "{what}" cũng không bị thay tiếp
  return table[reason.code].replace(/\{(name|arg|what)\}/g, (_match, key: string) => params[key] ?? '')
}

const has = (table: object, key: unknown): boolean => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key)

/** Đúng hình một lý do dạng mã: mã có trong bảng, đủ tham số mà câu của mã đó cần. */
export function isMcpApprovalReason(value: unknown): value is McpApprovalReason {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  if (!has(REASON_TEXT.vi, v.code)) return false
  const template = REASON_TEXT.vi[v.code as McpApprovalReasonCode]
  if (template.includes('{name}') && typeof v.name !== 'string') return false
  if (template.includes('{arg}') && typeof v.arg !== 'string') return false
  if (template.includes('{what}') && !has(SENSITIVE_TEXT.vi, v.what)) return false
  return true
}

/**
 * Câu lý do cho dữ liệu đi qua IPC / mạng — KHÔNG BAO GIỜ ném lỗi. Chuỗi hiện nguyên (câu của bộ
 * lọc lệnh ghi, hoặc main bản cũ chưa đổi sang mã), mã hợp lệ thì dịch, còn lại trả chuỗi rỗng.
 *
 * Vì sao phải phòng thủ: chạy `pnpm dev`, Vite đẩy renderer mới vào app (HMR) còn main vẫn là code
 * lúc khởi động. Main cũ gửi chuỗi, hộp duyệt gọi `formatMcpReason` với chuỗi → TypeError → cả cây
 * React sập, cửa sổ đen trơn (đã dính thật). Hai tiến trình không bao giờ được giả định cùng phiên bản.
 */
export function mcpReasonText(value: unknown, lang: McpReasonLang): string {
  if (typeof value === 'string') return value
  return isMcpApprovalReason(value) ? formatMcpReason(value, lang) : ''
}

/** Mọi mã lý do — cho test soát đủ bản dịch. */
export const MCP_APPROVAL_REASON_CODES = Object.keys(REASON_TEXT.vi) as McpApprovalReasonCode[]
export const MCP_SENSITIVE_KINDS = Object.keys(SENSITIVE_TEXT.vi) as McpSensitiveKind[]
