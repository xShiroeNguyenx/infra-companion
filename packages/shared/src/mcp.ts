import { PLACEHOLDER_MARK, redactCommand, REDACTED, withSecretPlaceholdersKept } from './commandHistory'
import type { McpApprovalReason } from './mcpReason'

/**
 * MCP server của app (F50) — kiểu dữ liệu + hàm thuần dùng chung main ↔ renderer.
 *
 * App mở một cổng HTTP chỉ nghe trên 127.0.0.1 để AI bên ngoài (Claude Code, Codex, Claude
 * Desktop qua cầu nối…) gọi vào. Ba điều không đổi, mọi chỗ khác dựa vào:
 *  · AI chỉ thấy **nhãn + id** của host — không bao giờ có địa chỉ, user, cổng hay bí mật;
 *  · host mặc định **ẩn**: phải được tick mới hiện ra với AI;
 *  · token chỉ lưu dạng **băm** — app kiểm được chứ không đọc lại được, nên không có đường
 *    "xem lại token" nào phải canh.
 */

/**
 * Mức chia sẻ của MỘT host với AI:
 *  · `hidden` — AI không biết host này tồn tại (mặc định);
 *  · `data`   — hiện trong danh sách + số liệu monitoring/kiểm kê/thông báo, KHÔNG chạy lệnh;
 *  · `ask`    — như `data`, và chạy được lệnh chỉ-đọc nhưng LẦN NÀO cũng hỏi trong app;
 *  · `auto`   — như `data`, và lệnh chỉ-đọc quen thuộc tự chạy; lệnh lạ / đụng file nhạy cảm
 *               vẫn hỏi.
 */
export type McpHostAccess = 'hidden' | 'data' | 'ask' | 'auto'

export const MCP_HOST_ACCESS: readonly McpHostAccess[] = ['hidden', 'data', 'ask', 'auto']

/** Cổng mặc định — cố định để cấu hình phía client không phải sửa mỗi lần mở app. */
export const MCP_DEFAULT_PORT = 47821
export const MCP_PATH = '/mcp'

export interface McpSettingsDto {
  enabled: boolean
  port: number
  /** Đã có token chưa (giá trị thật không lưu ở đâu cả, chỉ có bản băm ở main). */
  hasToken: boolean
  /** hostId → mức chia sẻ. Host không có trong map = `hidden`. */
  hosts: Record<string, McpHostAccess>
  /** AI ngoài được đọc và đề xuất Kỹ năng AI không (mặc định không: skill có thể nhắc tên host chưa chia sẻ). */
  skills: boolean
}

export interface McpStatusDto {
  /** Cổng đang thật sự nghe? (bật mà cổng bị chiếm thì `running=false` + `error`). */
  running: boolean
  url: string
  /** Vì sao bật mà không chạy — renderer dịch theo mã; `failed` kèm `error` là thông báo thô. */
  errorCode?: 'port-in-use' | 'no-token' | 'failed'
  error?: string
}

/** Cấu hình + trạng thái thật, luôn đi cùng nhau để UI không bao giờ hiện "bật" khi cổng chưa mở. */
export interface McpStateDto {
  settings: McpSettingsDto
  status: McpStatusDto
}

/** `pending` = lời gọi đã trả về trong lúc câu hỏi duyệt còn treo; lệnh CHƯA chạy. */
export type McpActivityOutcome = 'ok' | 'error' | 'blocked' | 'denied' | 'pending'

/** Một lời gọi tool từ AI — hiện ở "Hoạt động gần đây". */
export interface McpActivityDto {
  ts: number
  /** Tên client tự khai (không tin được — chỉ để người đọc dễ lần). */
  client: string
  tool: string
  hostId?: string
  hostLabel?: string
  /** Lệnh (đã che bí mật) — chỉ có với `run_command`. */
  command?: string
  outcome: McpActivityOutcome
  /** Vì sao bị chặn / từ chối / lỗi. */
  detail?: string
}

/**
 * Câu trả lời duyệt/từ chối được nhớ bấy lâu cho ĐÚNG cặp host + lệnh, dùng một lần (AI gọi lại
 * trong khoảng này thì nhận kết quả, không bị hỏi lần hai). Hộp duyệt trong app hiện đúng số này.
 */
export const MCP_APPROVAL_TTL_MS = 5 * 60_000

/** Câu hỏi duyệt một lệnh, main gửi sang renderer. Trả lời `true` = cho chạy. */
export interface McpApprovalQuestion {
  requestId: string
  client: string
  hostId: string
  hostLabel: string
  command: string
  /** Vì sao lệnh này phải hỏi — mã, renderer ghép câu theo ngôn ngữ đang dùng (`formatMcpReason`). */
  reason: McpApprovalReason
}

function isAccess(value: unknown): value is McpHostAccess {
  return typeof value === 'string' && (MCP_HOST_ACCESS as readonly string[]).includes(value)
}

/** Cổng hợp lệ cho người dùng thường (không cần quyền admin). */
export function normalizeMcpPort(value: unknown): number {
  const port = typeof value === 'number' ? Math.trunc(value) : Number.NaN
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : MCP_DEFAULT_PORT
}

/**
 * Đọc cấu hình từ đĩa một cách phòng thủ: file hỏng / thiếu trường / giá trị lạ đều rơi về
 * mặc định AN TOÀN (tắt, không host nào được chia sẻ) — không bao giờ "đoán" ra một mức rộng hơn.
 */
export function normalizeMcpHosts(raw: unknown): Record<string, McpHostAccess> {
  const hosts: Record<string, McpHostAccess> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return hosts
  for (const [hostId, access] of Object.entries(raw as Record<string, unknown>)) {
    if (hostId && isAccess(access) && access !== 'hidden') hosts[hostId] = access
  }
  return hosts
}

export function mcpUrl(port: number): string {
  return `http://127.0.0.1:${port}${MCP_PATH}`
}

/** Tên biến môi trường gợi ý để giữ token ngoài file cấu hình của client. */
export const MCP_TOKEN_ENV = 'INFRA_COMPANION_MCP_TOKEN'

export interface McpClientSnippet {
  id: 'claude-code' | 'codex' | 'claude-desktop'
  title: string
  /** Nội dung dán được ngay. `token` rỗng thì chèn chỗ giữ `<token>`. */
  text: string
}

/**
 * Đoạn cấu hình cho từng client. Claude Desktop không tự nối được tới 127.0.0.1 (connector của
 * nó chạy từ hạ tầng bên ngoài) nên phải đi qua cầu stdio `mcp-remote`; giá trị header có dấu
 * cách đặt trong `env` vì bản Windows không escape dấu cách trong `args`.
 */
export function mcpClientSnippets(port: number, token: string): McpClientSnippet[] {
  const url = mcpUrl(port)
  const shown = token || '<token>'
  return [
    {
      id: 'claude-code',
      title: 'Claude Code',
      text: `claude mcp add --transport http -s user infra-companion ${url} --header "Authorization: Bearer ${shown}"`
    },
    {
      id: 'codex',
      title: 'Codex (~/.codex/config.toml)',
      text: [
        '[mcp_servers.infra-companion]',
        `url = "${url}"`,
        `bearer_token_env_var = "${MCP_TOKEN_ENV}"`,
        '',
        `# ${MCP_TOKEN_ENV}=${shown}`
      ].join('\n')
    },
    {
      id: 'claude-desktop',
      title: 'Claude Desktop (claude_desktop_config.json)',
      text: JSON.stringify(
        {
          mcpServers: {
            'infra-companion': {
              command: 'npx',
              args: ['-y', 'mcp-remote@latest', url, '--header', 'Authorization:${INFRA_MCP_AUTH}'],
              env: { INFRA_MCP_AUTH: `Bearer ${shown}` }
            }
          }
        },
        null,
        2
      )
    }
  ]
}

const PEM_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g

/** `<tên có chữ password/secret/token/api key>` + dấu `:` / `=` / `=>` + giá trị (có hoặc không nháy). */
const CONFIG_SECRET =
  /(["']?[\w.-]*(?:passw(?:or)?d|passwd|secret|token|api[_-]?key|private[_-]?key)[\w.-]*["']?\s*(?:=>|:|=)\s*["']?)([^\s"',;]+)/gi

/**
 * Che bí mật trong OUTPUT của một lệnh trước khi trả cho AI: khối private key PEM, và từng dòng
 * đi qua bộ che của lịch sử lệnh (`password=…`, `--token …`, URL có mật khẩu…).
 *
 * Là lớp chắn cuối, best-effort: nó không biết mọi định dạng bí mật. Lớp chắn chính là không
 * tự chạy lệnh đọc file nhạy cảm (xem `classifyMcpCommand`).
 */
export function redactOutput(input: string): { text: string; redacted: boolean } {
  return withSecretPlaceholdersKept(input, redactOutputInner)
}

function redactOutputInner(text: string): { text: string; redacted: boolean } {
  let redacted = false
  const withoutKeys = text.replace(PEM_BLOCK, () => {
    redacted = true
    return REDACTED
  })
  const lines = withoutKeys.split('\n').map((line) => {
    const result = redactCommand(line)
    if (result.redacted) redacted = true
    // File cấu hình viết bí mật theo kiểu mà dòng lệnh không có: `password: x` (YAML),
    // `'DB_PASSWORD' => 'x'` (PHP), `"token": "x"` (JSON)
    return result.text.replace(CONFIG_SECRET, (match, keep: string) => {
      if (match.includes(REDACTED) || match.includes(PLACEHOLDER_MARK)) return match
      redacted = true
      return `${keep}${REDACTED}`
    })
  })
  return { text: lines.join('\n'), redacted }
}

/**
 * Cắt output dài: giữ đầu + đuôi (lỗi thường nằm ở đuôi, ngữ cảnh ở đầu) và nói rõ đã cắt bao
 * nhiêu — AI không được tưởng mình đang đọc toàn bộ.
 */
export function capOutputForMcp(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max * 0.6)
  const tail = max - head
  const dropped = text.length - max
  return `${text.slice(0, head)}\n… [${dropped} characters omitted] …\n${text.slice(text.length - tail)}`
}
