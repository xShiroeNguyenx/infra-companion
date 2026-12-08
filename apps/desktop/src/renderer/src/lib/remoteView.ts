import type { RemoteErrorCode, RemoteHostAccess, RemoteStatusDto } from '@infra/shared'
import type { I18nKey } from '../i18n/dict'
import { ipcErrorText } from './mcpView'

/**
 * Phần hiển thị dùng chung của "Điều khiển từ điện thoại": trang cấu hình (`RemotePanel`), hộp duyệt
 * ghép và chỉ báo ở thanh trạng thái phải nói cùng một câu cho cùng một trạng thái.
 */

type T = (key: I18nKey, params?: Record<string, string | number>) => string

/** Mỗi mã lỗi một câu nói được nguyên nhân + việc cần làm (CLAUDE.md §8: không "đỏ mà không rõ vì sao"). */
export const REMOTE_ERROR_KEY: Record<RemoteErrorCode, I18nKey> = {
  'port-busy': 'remote.err.port-busy',
  'unsupported-platform': 'remote.err.unsupported-platform',
  download: 'remote.err.download',
  checksum: 'remote.err.checksum',
  'binary-missing': 'remote.err.binary-missing',
  spawn: 'remote.err.spawn',
  'no-url': 'remote.err.no-url',
  health: 'remote.err.health',
  exited: 'remote.err.exited',
  'rate-limited': 'remote.err.rate-limited',
  'no-token': 'remote.err.no-token',
  'no-fixed-url': 'remote.err.no-fixed-url',
  internal: 'remote.err.internal'
}

export const REMOTE_ACCESS_LABEL: Record<RemoteHostAccess, I18nKey> = {
  hidden: 'remote.accessHidden',
  data: 'remote.accessData',
  ask: 'remote.accessAsk',
  auto: 'remote.accessAuto'
}

/** Câu trạng thái + màu chữ. */
export function remotePhaseView(status: RemoteStatusDto, t: T): { text: string; className: string } {
  switch (status.phase) {
    case 'off':
      return { text: t('remote.phaseOff'), className: 'text-subtle' }
    case 'waiting-vault':
      return { text: t('remote.phaseWaitingVault'), className: 'text-warning' }
    case 'downloading':
      return { text: t('remote.phaseDownloading', { pct: Math.round((status.progress ?? 0) * 100) }), className: 'text-accent' }
    case 'starting':
      return { text: t('remote.phaseStarting'), className: 'text-accent' }
    case 'ready':
      return { text: t('remote.phaseReady'), className: 'text-success' }
    case 'error':
      return { text: t('remote.phaseError'), className: 'text-danger' }
  }
}

/** Câu giải thích lỗi khởi động (null khi không lỗi). */
export function remoteErrorText(status: RemoteStatusDto, port: number, t: T): string | null {
  if (status.phase !== 'error' || !status.error) return null
  return t(REMOTE_ERROR_KEY[status.error], { port })
}

const IPC_ERROR_KEY: Record<string, I18nKey> = {
  'remote:bad-fixed-url': 'remote.ipc.bad-fixed-url',
  'remote:vault-locked': 'remote.ipc.vault-locked',
  'remote:not-ready': 'remote.ipc.not-ready'
}

/** Lỗi từ IPC: mã `remote:*` của main → câu đã dịch; lỗi khác giữ nguyên nội dung. */
export function remoteIpcErrorText(err: unknown, t: T): string {
  const text = ipcErrorText(err)
  const key = IPC_ERROR_KEY[text]
  return key ? t(key) : text
}

/** Số giây còn lại (làm tròn lên, không âm). */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000))
}

/** Câu cho thanh trạng thái khi có điện thoại đang kết nối; null = không ai. */
export function remoteControllingText(status: RemoteStatusDto | null, t: T): string | null {
  const sessions = status?.sessions ?? []
  if (sessions.length === 0) return null
  const names = [...new Set(sessions.map((s) => s.deviceName))]
  return names.length === 1 ? t('remote.controlling', { name: names[0] ?? '' }) : t('remote.controllingMany', { n: names.length })
}
