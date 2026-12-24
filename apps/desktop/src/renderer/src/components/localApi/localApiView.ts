import type { HostProposalStatus, LocalApiEndpointId, LocalApiErrorName, LocalApiScope, LocalApiStateDto } from '@infra/shared'
import type { I18nKey } from '../../i18n/dict'

/** Nhãn + mô tả của từng quyền — dùng chung cho hộp tạo token, danh sách token và trang tài liệu. */
export const SCOPE_LABEL: Record<LocalApiScope, I18nKey> = {
  'hosts.read': 'lapi.scopeHostsRead',
  'hosts.propose': 'lapi.scopeHostsPropose',
  'monitor.read': 'lapi.scopeMonitorRead',
  'events.read': 'lapi.scopeEventsRead'
}

export const SCOPE_DESC: Record<LocalApiScope, I18nKey> = {
  'hosts.read': 'lapi.scopeHostsReadDesc',
  'hosts.propose': 'lapi.scopeHostsProposeDesc',
  'monitor.read': 'lapi.scopeMonitorReadDesc',
  'events.read': 'lapi.scopeEventsReadDesc'
}

export const PROPOSAL_STATUS_LABEL: Record<HostProposalStatus, I18nKey> = {
  pending: 'lapi.stPending',
  accepted: 'lapi.stAccepted',
  rejected: 'lapi.stRejected',
  expired: 'lapi.stExpired'
}

export const PROPOSAL_STATUS_STYLE: Record<HostProposalStatus, string> = {
  pending: 'border-warning/60 text-warning',
  accepted: 'border-success/60 text-success',
  rejected: 'border-edge-strong text-muted',
  expired: 'border-edge-strong text-subtle'
}

export const ENDPOINT_DESC: Record<LocalApiEndpointId, I18nKey> = {
  ping: 'lapi.epPing',
  hosts: 'lapi.epHosts',
  groups: 'lapi.epGroups',
  proposalCreate: 'lapi.epProposalCreate',
  proposalGet: 'lapi.epProposalGet',
  monitor: 'lapi.epMonitor',
  events: 'lapi.epEvents'
}

/** Mã lỗi → HTTP status + mô tả, cho bảng lỗi trong trang tài liệu. */
export const ERROR_DOC: Record<LocalApiErrorName, { status: number; desc: I18nKey }> = {
  unauthorized: { status: 401, desc: 'lapi.errUnauthorized' },
  forbidden: { status: 403, desc: 'lapi.errForbidden' },
  forbidden_scope: { status: 403, desc: 'lapi.errForbiddenScope' },
  not_found: { status: 404, desc: 'lapi.errNotFound' },
  method_not_allowed: { status: 405, desc: 'lapi.errMethod' },
  unsupported_media_type: { status: 415, desc: 'lapi.errMedia' },
  payload_too_large: { status: 413, desc: 'lapi.errTooLarge' },
  invalid_json: { status: 400, desc: 'lapi.errInvalidJson' },
  invalid_request: { status: 400, desc: 'lapi.errInvalidRequest' },
  secret_field: { status: 400, desc: 'lapi.errSecretField' },
  too_many_pending: { status: 429, desc: 'lapi.errTooManyPending' },
  rate_limited: { status: 429, desc: 'lapi.errRateLimited' },
  vault_locked: { status: 423, desc: 'lapi.errVaultLocked' },
  internal: { status: 500, desc: 'lapi.errInternal' }
}

/** Câu trạng thái của cổng + màu, theo đúng thứ main báo (không đoán). */
export function localApiStatusView(state: LocalApiStateDto, t: (key: I18nKey, params?: Record<string, string | number>) => string): { text: string; className: string } {
  const { settings, status } = state
  if (!settings.enabled) return { text: t('lapi.statusOff'), className: 'text-muted' }
  if (status.running) return { text: t('lapi.statusRunning', { url: status.baseUrl }), className: 'text-success' }
  if (status.errorCode === 'no-token') return { text: t('lapi.errNoToken'), className: 'text-warning' }
  if (status.errorCode === 'port-in-use') return { text: t('lapi.errPortInUse', { port: settings.port }), className: 'text-danger' }
  return { text: t('lapi.errFailed', { error: status.error ?? '?' }), className: 'text-danger' }
}
