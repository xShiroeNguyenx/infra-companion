/**
 * Bối cảnh của phiên Codex NHÚNG trong app: chỉ dẫn (`developerInstructions`) + cấu hình MCP gửi
 * kèm `thread/start` / `thread/resume`.
 *
 * Vì sao cần: trước đây thread mở bằng `{}` — Codex không biết mình đang ở trong Infra Companion,
 * và chỉ có MCP server user tự khai trong `~/.codex/config.toml` (thường KHÔNG có server của app).
 * Hỏi "kiểm tra máy app-01 có sao không" thì nó đi soi chính máy Windows đang chạy app.
 *
 * Cấu hình MCP đi qua tham số `config` của thread chứ KHÔNG qua `-c` lúc spawn: không có gì trên
 * command line nên khỏi lo quote khi Codex chạy qua shim `.cmd`. Token đi qua biến môi trường của
 * tiến trình app-server (`bearer_token_env_var`), không bao giờ nằm trong config hay đối số.
 * Đã chạy thật với codex-cli 0.154.0 (MCP server giả ở cổng ephemeral): cả `config` của thread lẫn
 * `-c` đều nối được, token tới đúng, `default_tools_approval_mode` sai giá trị thì `thread/start`
 * bị từ chối kèm danh sách giá trị hợp lệ.
 */

/**
 * Tên MCP server của app trong phiên nhúng. Trùng tên đoạn cấu hình Codex ở trang MCP
 * (`mcpClientSnippets`): user đã dán đoạn đó vào `config.toml` thì mục của ta ghi đè đúng mục ấy,
 * không thành hai server cùng trỏ một chỗ.
 */
export const CODEX_APP_MCP_SERVER = 'infra-companion'

/**
 * Biến môi trường chở token của phiên nhúng. Tên RIÊNG, khác `INFRA_COMPANION_MCP_TOKEN` (tên gợi ý
 * cho user tự đặt): ghi đè `bearer_token_env_var` của mục user đã dán, để phiên nhúng luôn dùng
 * token của app chứ không phụ thuộc biến user có đặt hay không.
 */
export const CODEX_APP_MCP_TOKEN_ENV = 'INFRA_COMPANION_APP_MCP_TOKEN'

/** MCP server của app có dùng được cho phiên này không (chốt lúc mở phiên). */
export type CodexAppMcp = { readonly kind: 'ready'; readonly url: string } | { readonly kind: 'off' }

/**
 * Phần `config` gửi kèm thread. `undefined` khi MCP server của app không chạy — khai một server
 * không ai nghe thì Codex chỉ báo lỗi nối, chẳng được gì.
 *
 * `default_tools_approval_mode: 'approve'`: Codex KHÔNG tự xin duyệt trước khi gọi tool của app.
 * Cửa chặn thật nằm ở chính MCP server (chỉ cho lệnh đọc, lệnh lạ hiện hộp duyệt trong app, mức
 * chia sẻ theo host); để Codex hỏi thêm một lớp thì câu hỏi đó về panel — nơi chưa có UI duyệt nên
 * bị từ chối — và mọi lần gọi tool đều hỏng.
 */
export function codexAppThreadConfig(mcp: CodexAppMcp): Record<string, unknown> | undefined {
  if (mcp.kind !== 'ready') return undefined
  return {
    mcp_servers: {
      [CODEX_APP_MCP_SERVER]: {
        url: mcp.url,
        bearer_token_env_var: CODEX_APP_MCP_TOKEN_ENV,
        default_tools_approval_mode: 'approve',
      },
    },
  }
}

function osName(platform: string): string {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform
}

/**
 * Chỉ dẫn cho Codex. Viết tiếng Anh (model theo tốt nhất), dặn trả lời theo ngôn ngữ của user.
 *
 * Nói thẳng điều sai đã gặp: host là host lưu trong app, KHÔNG phải máy đang chạy app.
 */
export function codexDeveloperInstructions(mcp: CodexAppMcp, platform: string): string {
  const servers =
    mcp.kind === 'ready'
      ? [
          `- You reach servers only through the tools of the \`${CODEX_APP_MCP_SERVER}\` MCP server. Start with list_hosts and match the name the user gave against the labels and groups (ignore case; a partial match is fine; if several hosts match, ask which one). Refer to hosts by id.`,
          '- To check how a server is doing: call get_monitoring and list_events for that host first, then run a few read-only commands with run_command (for example `uptime`, `free -m`, `df -h`, `top -b -n 1 | head -20`, `systemctl --failed`, `journalctl -p err -n 50 --no-pager`). Summarise what you found and the likely cause.',
          '- run_command is read-only: commands that change a server are refused. On some hosts each command waits for the user to approve it in the app; if the result says it is waiting for approval, call run_command again with exactly the same host_id and command.',
          '- Addresses and credentials are hidden on purpose (you may see "[address]"); do not try to find them.',
          '- If a host is not in list_hosts, it is not shared with AI. Say so and tell the user to share it in Infra Companion → All features → MCP server → Hosts shared with the AI. Do not guess.',
          '- When a fix is needed, explain it and show the commands; the user runs them in an Infra Companion terminal.',
        ]
      : [
          '- In this session you cannot reach the user\'s servers, because Infra Companion\'s MCP server is turned off. If the user asks about a server, say so, and tell them to turn it on in Infra Companion → All features → MCP server, share the host there, then start a new Codex session. Do not try to reach the server any other way, and do not inspect this computer instead.',
        ]

  return [
    `You are the Codex agent built into Infra Companion, a desktop app the user runs to manage their servers over SSH. You run on the user's own computer (${osName(platform)}), in the app's side panel.`,
    '',
    'Servers',
    '- When the user mentions a server, host, label, group or environment (for example "app-01", "the web servers", "production"), they mean a host saved in Infra Companion, never this computer. Do not inspect this computer (its processes, services, event logs, network or registry) to answer a question about a server.',
    ...servers,
    '',
    'Working folder',
    '- Your working folder is on this computer, for files the user asks for (scripts, configs, notes). It is not a server.',
    '',
    'Reply in the language the user writes in.',
  ].join('\n')
}

/**
 * Câu trả lời TỪ CHỐI đúng hình cho một yêu cầu app-server gửi ngược.
 *
 * Panel chưa có UI duyệt nên mọi yêu cầu đều bị từ chối — nhưng mỗi loại có hình trả lời riêng:
 * elicitation của MCP server cần `action`, các loại duyệt lệnh/patch cần `decision`. Trả sai hình
 * thì Codex coi là lỗi giao thức thay vì một lời từ chối rõ ràng.
 */
export function declineServerRequest(method: string): Record<string, unknown> {
  if (method === 'mcpServer/elicitation/request') return { action: 'decline' }
  return { decision: 'decline' }
}
