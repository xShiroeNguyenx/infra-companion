import { redactCommand, type AppEventInput, type PluginCheckReason } from '@infra/shared'
import type { CheckEvent } from './checkState'

/**
 * Chuyện đáng báo của một lượt kiểm định kỳ → bản ghi cho Thông báo + câu cho webhook. Hàm thuần.
 *
 * `events.db` không mã hoá và webhook đi ra ngoài: tiêu đề do plugin viết phải qua bộ che, còn phần chi
 * tiết thì không rời vault (bản ghi chỉ nói xem ở đâu).
 */

export interface CheckEventNames {
  /** Nhãn host hoặc kết nối DB. */
  target: string
  /** Tên phép kiểm. */
  check: string
  plugin: string
}

const REASON_TEXT: Record<PluginCheckReason, string> = {
  'vault-locked': 'app đang khoá',
  'no-window': 'cửa sổ app chưa sẵn sàng',
  interrupted: 'bị dừng giữa chừng',
  'not-ready': 'plugin chưa chạy được',
  'target-missing': 'máy hoặc kết nối không còn',
  deadline: 'quá thời gian cho phép',
  'plugin-error': 'plugin báo không đọc được kết quả',
  frame: 'không mở được trang kiểm của plugin',
  'needs-user': 'cần người dùng nhập mật khẩu',
  'host-key': 'host key lạ hoặc đã đổi',
  auth: 'đăng nhập thất bại',
  timeout: 'kết nối quá thời gian',
  unreachable: 'không tới được máy',
  connect: 'không kết nối được'
}

export const checkReasonText = (reason: PluginCheckReason): string => REASON_TEXT[reason]

function sentence(e: CheckEvent, n: CheckEventNames): string {
  const head = `[${n.target}] ${n.check}`
  switch (e.kind) {
    case 'baseline': {
      const parts = [e.danger > 0 ? `${e.danger} nguy hiểm` : '', e.warn > 0 ? `${e.warn} cảnh báo` : ''].filter(Boolean)
      return `⚠ ${head}: ${e.danger + e.warn} vấn đề có sẵn lúc bật kiểm tra (${parts.join(', ')})`
    }
    case 'new':
      return `${e.level === 'danger' ? '🔴' : '⚠'} ${head}: ${e.title}`
    case 'worse':
      return `🔴 ${head} nặng lên: ${e.title}`
    case 'resolved':
      return `✅ ${head} đã hết: ${e.title}`
    case 'failing':
      return `⚠ ${head}: không kiểm được ${e.streak} lượt liền (${checkReasonText(e.reason)})`
    case 'working':
      return `✅ ${head}: đã kiểm lại được`
  }
}

const text = (e: CheckEvent, n: CheckEventNames): string => redactCommand(sentence(e, n)).text

export function checkEventToAppEvent(e: CheckEvent, names: CheckEventNames, hostId: string | null): AppEventInput {
  const recovered = e.kind === 'resolved' || e.kind === 'working'
  const danger = (e.kind === 'new' || e.kind === 'worse') ? e.level === 'danger' : e.kind === 'baseline' && e.danger > 0
  return {
    kind: recovered ? 'recover' : 'alert',
    source: 'check',
    severity: recovered ? 'info' : danger ? 'critical' : 'warning',
    hostId,
    title: text(e, names),
    detail: `Plugin ${names.plugin}. Chi tiết: Lịch chạy tự động → Kiểm tra của plugin.`
  }
}

/** Nhiều vấn đề trong một lượt gộp thành một tin; quá chừng này thì ghi còn bao nhiêu nữa. */
const MESSAGE_LINES = 5

/**
 * Câu gửi ra ngoài (webhook, thông báo khay) cho một lượt. Chỉ mức nguy hiểm: mới, nặng lên, đã hết. Dòng
 * tóm tắt lúc bật không gửi, vì người vừa bật đang nhìn màn hình. null = không có gì để gửi.
 */
export function checkDangerMessage(events: readonly CheckEvent[], names: CheckEventNames, opts: { resolved: boolean }): string | null {
  const lines = events
    .filter((e) => (e.kind === 'new' || e.kind === 'worse' || (opts.resolved && e.kind === 'resolved')) && e.level === 'danger')
    .map((e) => text(e, names))
  if (lines.length === 0) return null
  const more = lines.length - MESSAGE_LINES
  return [...lines.slice(0, MESSAGE_LINES), ...(more > 0 ? [`… và ${more} vấn đề nữa`] : [])].join('\n')
}
