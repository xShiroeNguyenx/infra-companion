import type { ReactNode } from 'react'
import {
  SOCKS_TARGET,
  tunnelName,
  tunnelRoute,
  tunnelTargetKey,
  type TunnelRuleDto,
  type TunnelStateDto,
  type TunnelStatus
} from '@infra/shared'
import { ComputerIcon, DiagramCaption, DiagramLinks, ServerIcon, type DiagramLink } from './diagram'
import { MonGlyph } from './MonitorGlyphs'
import { useT } from '../i18n'

/**
 * Sơ đồ tunnel bốn cột: máy này → host SSH → tunnel của host ĐANG CHỌN → đích của các tunnel đó.
 *
 * Chỉ vẽ một host một lúc để sơ đồ không phải cao bằng tổng số tunnel (bản cũ 58px/tunnel → 20
 * tunnel là phải cuộn cả trang). Đường SSH tới host lấy trạng thái TỐT NHẤT trong các tunnel của
 * host: main chỉ báo trạng thái theo tunnel (`TunnelStateDto`), không tách được lỗi nằm ở chặng SSH
 * hay chặng forward, nên sơ đồ không bịa ra chặng hỏng.
 */

const ROW = 50
const PAD_TOP = 30
const PAD_BOTTOM = 10
const MIN_HEIGHT = 210

const STATUS_DOT: Record<TunnelStatus, string> = {
  active: 'bg-success',
  starting: 'bg-warning animate-pulse',
  error: 'bg-danger',
  stopped: 'bg-edge-strong'
}

function linkClass(status: TunnelStatus, reverse = false): string {
  const flow = reverse ? 'link-flow-rev' : 'link-flow'
  if (status === 'active') return `text-success ${flow}`
  if (status === 'starting') return `text-warning ${flow}`
  if (status === 'error') return 'text-danger link-idle'
  return 'text-edge-strong link-idle'
}

/** Trạng thái tốt nhất của một nhóm tunnel — dùng cho đường/nút gom nhiều tunnel. */
function bestStatus(statuses: TunnelStatus[]): TunnelStatus {
  if (statuses.includes('active')) return 'active'
  if (statuses.includes('starting')) return 'starting'
  if (statuses.includes('error')) return 'error'
  return 'stopped'
}

export function TunnelsTopology({
  rules,
  states,
  hostLabel,
  selectedHost,
  onSelectHost,
  renderToggle
}: {
  /** Đã xếp theo thứ tự hiển thị (ghim trước). */
  rules: TunnelRuleDto[]
  states: Record<string, Pick<TunnelStateDto, 'status' | 'detail'> | undefined>
  hostLabel: (hostId: string) => string
  /** Host đang chọn; null → host đầu tiên. */
  selectedHost: string | null
  onSelectHost: (hostId: string) => void
  renderToggle: (rule: TunnelRuleDto) => ReactNode
}) {
  const t = useT()
  const statusOf = (rule: TunnelRuleDto): TunnelStatus => states[rule.id]?.status ?? 'stopped'

  const hostIds = [...new Set(rules.map((r) => r.hostId))]
  const current = selectedHost && hostIds.includes(selectedHost) ? selectedHost : (hostIds[0] ?? null)
  const shown = rules.filter((r) => r.hostId === current)
  const targetKeys = [...new Set(shown.map(tunnelTargetKey))]

  const rowsMax = Math.max(hostIds.length, shown.length, targetKeys.length, 1)
  const height = Math.max(MIN_HEIGHT, rowsMax * ROW + PAD_TOP + PAD_BOTTOM)
  const avail = height - PAD_TOP - PAD_BOTTOM
  /** Mỗi cột tự căn giữa theo số hàng của nó. */
  const rowY = (i: number, n: number): number => PAD_TOP + (avail - n * ROW) / 2 + i * ROW + ROW / 2
  const centerY = PAD_TOP + avail / 2
  const activeCount = rules.filter((r) => statusOf(r) === 'active').length

  const hostLinks: DiagramLink[] = hostIds.map((id, i) => {
    const st = bestStatus(rules.filter((r) => r.hostId === id).map(statusOf))
    return { key: id, y1: centerY, y2: rowY(i, hostIds.length), className: linkClass(st), strokeWidth: id === current ? 2 : 1.3 }
  })
  const currentY = current ? rowY(hostIds.indexOf(current), hostIds.length) : centerY
  const ruleLinks: DiagramLink[] = shown.map((rule, i) => ({
    key: rule.id,
    y1: currentY,
    y2: rowY(i, shown.length),
    className: linkClass(statusOf(rule), rule.type === 'R'),
    strokeWidth: statusOf(rule) === 'active' ? 1.8 : 1.3
  }))
  const targetLinks: DiagramLink[] = shown.map((rule, i) => ({
    key: rule.id,
    y1: rowY(i, shown.length),
    y2: rowY(targetKeys.indexOf(tunnelTargetKey(rule)), targetKeys.length),
    className: linkClass(statusOf(rule), rule.type === 'R'),
    strokeWidth: statusOf(rule) === 'active' ? 1.8 : 1.3
  }))

  return (
    <div className="ui-panel border-edge bg-panel relative flex items-stretch overflow-hidden rounded-xl border px-3" style={{ height }}>
      {/* ── máy này ── */}
      <div className="relative w-24 shrink-0">
        <DiagramCaption>{t('tunnel.diagThisPc')}</DiagramCaption>
        <div className="absolute inset-x-0 flex -translate-y-1/2 flex-col items-center gap-1" style={{ top: centerY }}>
          <ComputerIcon lit={activeCount > 0} size={56} />
          <span className={`text-[11px] ${activeCount > 0 ? 'text-success' : 'text-muted'}`}>{t('tunnel.activeCount', { n: activeCount, total: rules.length })}</span>
        </div>
      </div>

      <div className="relative min-w-8 flex-1">
        <DiagramLinks height={height} links={hostLinks} />
        <div className="text-muted absolute inset-x-0 top-2 text-center text-[10px]">SSH</div>
      </div>

      {/* ── host SSH: bấm để xem tunnel của host đó ── */}
      <div className="relative w-48 shrink-0">
        <DiagramCaption>{t('tunnel.diagHosts')}</DiagramCaption>
        {hostIds.map((id, i) => {
          const own = rules.filter((r) => r.hostId === id)
          const st = bestStatus(own.map(statusOf))
          const running = own.filter((r) => statusOf(r) === 'active').length
          const selected = id === current
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              title={t('tunnel.pickHostHint')}
              onClick={() => onSelectHost(id)}
              className={`bg-elevated hover:bg-hover absolute inset-x-0 flex h-10 -translate-y-1/2 items-center gap-2 rounded-lg border px-2 text-left ${
                selected ? 'border-accent ring-accent/40 ring-2' : st === 'active' ? 'border-success/60' : st === 'error' ? 'border-danger/60' : 'border-edge-strong'
              }`}
              style={{ top: rowY(i, hostIds.length) }}
            >
              <ServerIcon live={st === 'active'} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="text-content block truncate text-xs font-medium">{hostLabel(id)}</span>
                <span className="text-subtle block text-[10px]">
                  {t('tunnel.ruleCount', { n: own.length })} · <span className={running > 0 ? 'text-success' : ''}>{running}</span>/{own.length}
                </span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="relative min-w-8 flex-1">
        <DiagramLinks height={height} links={ruleLinks} />
      </div>

      {/* ── tunnel của host đang chọn ── */}
      <div className="relative min-w-0 flex-[5]">
        <DiagramCaption>{current ? t('tunnel.listFor', { host: hostLabel(current) }) : t('tunnel.diagRules')}</DiagramCaption>
        {shown.map((rule, i) => {
          const status = statusOf(rule)
          const detail = states[rule.id]?.detail
          return (
            <div
              key={rule.id}
              className={`bg-input absolute inset-x-0 flex h-[42px] min-w-0 -translate-y-1/2 items-center gap-2 rounded-lg border px-2 ${
                status === 'active' ? 'border-success/60' : status === 'error' ? 'border-danger/60' : 'border-edge'
              }`}
              style={{ top: rowY(i, shown.length) }}
            >
              {renderToggle(rule)}
              <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="text-content block truncate text-xs font-medium">{tunnelName(rule)}</span>
                <span className={`block truncate font-mono text-[10px] ${detail ? 'text-danger' : 'text-subtle'}`} title={detail ?? tunnelRoute(rule)}>
                  {detail ?? tunnelRoute(rule)}
                </span>
              </span>
              <span className="border-edge-strong text-muted shrink-0 rounded border px-1 font-mono text-[10px] leading-4">{rule.type}</span>
            </div>
          )
        })}
      </div>

      <div className="relative min-w-8 flex-1">
        <DiagramLinks height={height} links={targetLinks} />
      </div>

      {/* ── đích: host:cổng mà tunnel nối tới (SOCKS = mọi đích) ── */}
      <div className="relative w-44 shrink-0">
        <DiagramCaption>{t('tunnel.diagTargets')}</DiagramCaption>
        {targetKeys.map((key, i) => {
          const sample = shown.find((r) => tunnelTargetKey(r) === key)!
          const st = bestStatus(shown.filter((r) => tunnelTargetKey(r) === key).map(statusOf))
          const socks = key === SOCKS_TARGET
          return (
            <div
              key={key}
              className={`bg-elevated absolute inset-x-0 flex h-10 -translate-y-1/2 items-center gap-2 rounded-lg border px-2 ${
                st === 'active' ? 'border-success/60' : 'border-edge-strong'
              }`}
              style={{ top: rowY(i, targetKeys.length) }}
            >
              <MonGlyph id={socks ? 'globe' : 'server'} size={16} className={st === 'active' ? 'text-success' : 'text-muted'} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="text-content block truncate font-mono text-[11px]" title={socks ? t('tunnel.targetSocks') : `${sample.destHost}:${sample.destPort}`}>
                  {socks ? t('tunnel.targetSocks') : `${sample.destHost}:${sample.destPort}`}
                </span>
                {!socks && (
                  <span className="text-subtle block truncate text-[10px]">{sample.type === 'R' ? t('tunnel.targetThisSide') : t('tunnel.targetViaHost')}</span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
