import { describe, expect, it } from 'vitest'
import {
  MCP_APPROVAL_REASON_CODES,
  MCP_SENSITIVE_KINDS,
  formatMcpReason,
  isMcpApprovalReason,
  mcpReasonText,
  type McpApprovalReason,
  type McpReasonLang
} from '@infra/shared'

const LANGS: readonly McpReasonLang[] = ['vi', 'en', 'ja']

/** Một lý do mẫu cho mỗi mã — dư trường thì hàm cũng chỉ lấy trường mã đó dùng. */
const sample = (code: McpApprovalReason['code']): McpApprovalReason =>
  ({ code, name: 'tool', arg: '-x', what: 'ssh-keys' }) as unknown as McpApprovalReason

describe('formatMcpReason', () => {
  it('mọi mã đều có câu ở cả 3 ngôn ngữ, không sót chỗ trống {…}', () => {
    expect(MCP_APPROVAL_REASON_CODES.length).toBeGreaterThan(15)
    for (const code of MCP_APPROVAL_REASON_CODES) {
      for (const lang of LANGS) {
        const text = formatMcpReason(sample(code), lang)
        expect(text.trim(), `${lang}/${code}`).not.toBe('')
        expect(text, `${lang}/${code}`).not.toMatch(/\{(name|arg|what)\}/)
      }
    }
  })

  it('en / ja là bản dịch thật, không phải bản chép tiếng Việt', () => {
    for (const code of MCP_APPROVAL_REASON_CODES) {
      const vi = formatMcpReason(sample(code), 'vi')
      expect(formatMcpReason(sample(code), 'en'), code).not.toBe(vi)
      expect(formatMcpReason(sample(code), 'ja'), code).not.toBe(vi)
    }
    for (const what of MCP_SENSITIVE_KINDS) {
      const reason: McpApprovalReason = { code: 'sensitive', what }
      const vi = formatMcpReason(reason, 'vi')
      expect(formatMcpReason(reason, 'en'), what).not.toBe(vi)
      expect(formatMcpReason(reason, 'ja'), what).not.toBe(vi)
    }
  })

  it('tiếng Việt giữ đúng câu cũ (nhật ký hoạt động MCP vẫn ghi y như trước)', () => {
    expect(formatMcpReason({ code: 'host-ask' }, 'vi')).toBe('host này đặt "luôn hỏi"')
    expect(formatMcpReason({ code: 'sensitive', what: 'ssh-keys' }, 'vi')).toBe('lệnh đụng tới khoá SSH')
    expect(formatMcpReason({ code: 'state-change', name: 'ip', arg: 'set' }, 'vi')).toBe('`ip set` có thể đổi trạng thái máy')
    expect(formatMcpReason({ code: 'unknown-command', name: 'curl' }, 'vi')).toBe('`curl` không nằm trong danh sách lệnh đọc đã biết')
  })

  it('ghép tham số vào câu dịch', () => {
    expect(formatMcpReason({ code: 'interpreter', name: 'bash' }, 'en')).toBe('`bash` can run any code or command')
    expect(formatMcpReason({ code: 'sensitive', what: 'ssh-keys' }, 'en')).toBe('the command touches SSH keys')
    expect(formatMcpReason({ code: 'sensitive', what: 'ssh-keys' }, 'ja')).toBe('SSH 鍵に触れるコマンドです')
    expect(formatMcpReason({ code: 'host-ask' }, 'ja')).toBe('このホストは「毎回確認」に設定されています')
  })

  it('mcpReasonText không bao giờ ném lỗi — main bản cũ gửi chuỗi, dữ liệu méo thì ra rỗng', () => {
    // Đã dính thật: `pnpm dev` đẩy renderer mới (HMR) trong khi main còn bản cũ gửi chuỗi → app đen trơn
    expect(mcpReasonText('host này đặt "luôn hỏi"', 'en')).toBe('host này đặt "luôn hỏi"')
    expect(mcpReasonText({ code: 'host-ask' }, 'en')).toBe('this host is set to "always ask"')
    for (const bad of [null, undefined, 42, {}, [], { code: 'nope' }, { code: 'interpreter' }, { code: 'sensitive', what: 'x' }, { code: 'toString' }]) {
      expect(() => mcpReasonText(bad, 'vi'), JSON.stringify(bad)).not.toThrow()
      expect(mcpReasonText(bad, 'vi'), JSON.stringify(bad)).toBe('')
    }
    expect(isMcpApprovalReason({ code: 'state-change', name: 'ip', arg: 'set' })).toBe(true)
    expect(isMcpApprovalReason({ code: 'state-change', name: 'ip' })).toBe(false)
  })

  it('tham số lấy từ lệnh của AI: cắt khi quá dài, và "{what}" bên trong không bị thay tiếp', () => {
    const long = formatMcpReason({ code: 'wildcard', arg: `/etc/${'a'.repeat(200)}*` }, 'en')
    expect(long.length).toBeLessThan(120)
    expect(long).toContain('…')
    expect(formatMcpReason({ code: 'unknown-command', name: '{what}' }, 'en')).toBe('`{what}` is not on the list of known read-only commands')
  })
})
