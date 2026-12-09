import { AI_CHAT_CLIENT, type McpActivityDto, type McpStateDto } from '@infra/shared'
import type { I18nKey } from '../i18n/dict'

/**
 * Phần hiển thị dùng chung của MCP: trang MCP (`McpPanel`) và tab AI ở panel đáy Workbench
 * (`McpActivityPane`) phải nói cùng một câu cho cùng một trạng thái.
 */

/** Màu chữ của kết quả một lời gọi. */
export const MCP_OUTCOME_STYLE: Record<McpActivityDto['outcome'], string> = {
  ok: 'text-success',
  error: 'text-warning',
  blocked: 'text-danger',
  denied: 'text-danger',
  pending: 'text-subtle'
}

/**
 * Tên hiển thị của bên gọi công cụ. Trợ lý AI trong app đi cùng đường với client MCP bên ngoài
 * (cùng nhật ký, cùng hộp duyệt) nhưng KHÔNG nối qua MCP — hiện tên đã dịch, không hiện mã nội bộ.
 */
export function mcpClientName(client: string, t: (key: I18nKey) => string): string {
  return client === AI_CHAT_CLIENT ? t('aichat.client') : client
}

export const MCP_OUTCOME_LABEL: Record<McpActivityDto['outcome'], I18nKey> = {
  ok: 'mcp.outcomeOk',
  error: 'mcp.outcomeError',
  blocked: 'mcp.outcomeBlocked',
  denied: 'mcp.outcomeDenied',
  pending: 'mcp.outcomePending'
}

/**
 * Câu trạng thái + màu. "Bật" mà cổng chưa mở (bị chiếm, thiếu token) thì nói rõ vì sao —
 * KHÔNG hiện là đang chạy.
 */
export function mcpStatusView(
  state: McpStateDto,
  t: (key: I18nKey, params?: Record<string, string | number>) => string
): { text: string; className: string } {
  const { settings, status } = state
  const text = !settings.enabled
    ? t('mcp.statusOff')
    : status.running
      ? t('mcp.statusRunning', { url: status.url })
      : status.errorCode === 'port-in-use'
        ? t('mcp.errPortInUse', { port: settings.port })
        : status.errorCode === 'no-token'
          ? t('mcp.errNoToken')
          : t('mcp.errFailed', { error: status.error ?? '' })
  const className = !settings.enabled ? 'text-subtle' : status.running ? 'text-success' : 'text-danger'
  return { text, className }
}

/** Bỏ tiền tố "Error invoking remote method '…': Error: " mà IPC của Electron gắn vào lỗi từ main. */
export function ipcErrorText(err: unknown): string {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
}
