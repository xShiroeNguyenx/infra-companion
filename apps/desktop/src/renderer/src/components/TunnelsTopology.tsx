import type { ReactNode } from 'react'
import { groupRows, type TunnelRuleDto, type TunnelStateDto, type TunnelStatus } from '@infra/shared'
import { ComputerIcon, DiagramCaption, DiagramLinks, ServerIcon, type DiagramLink } from './diagram'
import { useT } from '../i18n'

/**
 * Sơ đồ tunnel: máy này → host SSH mà tunnel đi qua → từng tunnel. Tunnel cùng host gom thành một
 * khối hàng liền nhau và chung MỘT đường SSH tới host đó, nên nhìn là biết host nào đang gánh
 * những tunnel nào.
 *
 * Main chỉ báo trạng thái theo TUNNEL (`TunnelStateDto`: status + detail), không tách được lỗi nằm
 * ở chặng SSH hay ở chặng forward. Vì vậy tunnel lỗi tô đỏ đường của CHÍNH nó, còn đường SSH tới
 * host chỉ đỏ khi không tunnel nào của host đó chạy được — sơ đồ không bịa ra chặng hỏng.
 */

const ROW = 58
const PAD_TOP = 34
const PAD_BOTTOM = 12
const MIN_HEIGHT = 190

const STATUS_DOT: Record<TunnelStatus, string> = {
  active: 'bg-success',
  starting: 'bg-warning animate-pulse',
  error: 'bg-danger',
  stopped: 'bg-edge-strong'
}

/** Đường nối tới một tunnel. Tunnel R nhận kết nối ở phía server nên dữ liệu chảy ngược về máy này. */
function ruleLink(status: TunnelStatus, reverse: boolean): string {
  const flow = reverse ? 'link-flow-rev' : 'link-flow'
  if (status === 'active') return `text-success ${flow}`
  if (status === 'starting') return `text-warning ${flow}`
  if (status === 'error') return 'text-danger link-idle'
  return 'text-edge-strong link-idle'
}

/** Đường SSH tới host: lấy trạng thái TỐT NHẤT trong các tunnel của host đó. */
function hostLink(statuses: TunnelStatus[]): string {
  if (statuses.includes('active')) return 'text-success link-flow'
  if (statuses.includes('starting')) return 'text-warning link-flow'
  if (statuses.includes('error')) return 'text-danger link-idle'
  return 'text-edge-strong link-idle'
}

export function TunnelsTopology({
  rules,
  states,
  hostLabel,
  routeOf,
  renderActions
}: {
  /** Đã xếp theo thứ tự hiển thị (ghim trước). */
  rules: TunnelRuleDto[]
  states: Record<string, Pick<TunnelStateDto, 'status' | 'detail'> | undefined>
  hostLabel: (hostId: string) => string
  routeOf: (rule: TunnelRuleDto) => string
  renderActions: (rule: TunnelRuleDto) => ReactNode
}) {
  const t = useT()
  const statusOf = (rule: TunnelRuleDto): TunnelStatus => states[rule.id]?.status ?? 'stopped'
  const groups = groupRows(rules, (rule) => rule.hostId)
  const height = Math.max(MIN_HEIGHT, rules.length * ROW + PAD_TOP + PAD_BOTTOM)
  const blockTop = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM - rules.length * ROW) / 2
  const rowY = (row: number): number => blockTop + row * ROW + ROW / 2
  const centerY = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) / 2
  const activeCount = rules.filter((rule) => statusOf(rule) === 'active').length

  const sshLinks: DiagramLink[] = groups.map((group) => ({
    key: group.key,
    y1: centerY,
    y2: rowY(group.centerRow),
    className: hostLink(group.items.map(statusOf))
  }))
  const ruleLinks: DiagramLink[] = groups.flatMap((group) =>
    group.items.map((rule, index) => ({
      key: rule.id,
      y1: rowY(group.centerRow),
      y2: rowY(group.firstRow + index),
      className: ruleLink(statusOf(rule), rule.type === 'R'),
      strokeWidth: statusOf(rule) === 'active' ? 1.8 : 1.4
    }))
  )

  return (
    <div className="ui-panel border-edge bg-panel relative flex items-stretch rounded-lg border px-3" style={{ height }}>
      {/* ── máy này ── */}
      <div className="relative w-28 shrink-0">
        <DiagramCaption>{t('tunnel.diagThisPc')}</DiagramCaption>
        <div className="absolute inset-x-0 flex -translate-y-1/2 flex-col items-center gap-1" style={{ top: centerY }}>
          <ComputerIcon lit={activeCount > 0} size={64} />
          <span className={`text-[11px] ${activeCount > 0 ? 'text-success' : 'text-muted'}`}>{t('tunnel.activeCount', { n: activeCount, total: rules.length })}</span>
        </div>
      </div>

      {/* ── đường SSH tới từng host ── */}
      <div className="relative min-w-12 flex-1">
        <DiagramLinks height={height} links={sshLinks} />
        <div className="text-muted absolute inset-x-0 top-2 text-center text-[10px]">SSH</div>
      </div>

      {/* ── host mà tunnel đi qua ── */}
      <div className="relative w-44 shrink-0">
        <DiagramCaption>{t('tunnel.diagVia')}</DiagramCaption>
        {groups.map((group) => {
          const statuses = group.items.map(statusOf)
          const live = statuses.includes('active')
          const failed = !live && statuses.includes('error')
          return (
            <div key={group.key} className="absolute inset-x-0 -translate-y-1/2" style={{ top: rowY(group.centerRow) }}>
              <div
                className={`bg-elevated flex h-10 items-center gap-2 rounded-md border px-2 ${
                  live ? 'border-success text-content' : failed ? 'border-danger text-content' : 'border-edge-strong text-muted'
                }`}
              >
                <ServerIcon live={live} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-xs font-medium" title={hostLabel(group.key)}>
                    {hostLabel(group.key)}
                  </div>
                  <div className="text-subtle text-[10px]">{t('tunnel.ruleCount', { n: group.items.length })}</div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* ── đường tới từng tunnel ── */}
      <div className="relative min-w-12 flex-1">
        <DiagramLinks height={height} links={ruleLinks} />
      </div>

      {/* ── tunnel ── */}
      <div className="relative min-w-0 flex-[6]">
        <DiagramCaption>{t('tunnel.diagRules')}</DiagramCaption>
        {rules.length === 0 && (
          <div className="text-subtle absolute inset-x-0 -translate-y-1/2 text-center text-xs" style={{ top: centerY }}>
            {t('tunnel.empty')}
          </div>
        )}
        {groups.flatMap((group) =>
          group.items.map((rule, index) => {
            const status = statusOf(rule)
            const detail = states[rule.id]?.detail
            const route = routeOf(rule)
            const named = Boolean(rule.label) && rule.label !== route
            return (
              <div key={rule.id} className="absolute inset-x-0 -translate-y-1/2" style={{ top: rowY(group.firstRow + index) }}>
                <div
                  className={`bg-input flex h-[50px] min-w-0 items-center gap-2 rounded-md border px-3 ${
                    status === 'active' ? 'border-success/70' : status === 'error' ? 'border-danger/70' : 'border-edge'
                  }`}
                >
                  <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} />
                  <span
                    className="border-edge-strong text-muted shrink-0 rounded border px-1 font-mono text-[10px] leading-4"
                    title={t(rule.type === 'L' ? 'tunnel.typeL' : rule.type === 'R' ? 'tunnel.typeR' : 'tunnel.typeD')}
                  >
                    {rule.type}
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="text-content truncate text-xs font-medium" title={rule.label || route}>
                      {rule.label || route}
                    </div>
                    <div className={`truncate text-[10px] ${detail ? 'text-danger' : 'text-subtle'}`} title={detail ?? route}>
                      {detail ? detail : `${t(rule.type === 'R' ? 'tunnel.listenRemote' : 'tunnel.listenLocal')}${named ? ` · ${route}` : ''}`}
                    </div>
                  </div>
                  {renderActions(rule)}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
