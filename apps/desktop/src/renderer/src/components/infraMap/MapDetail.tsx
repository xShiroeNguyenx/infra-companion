import { useState, type ReactNode } from 'react'
import { IMPACT_EDGE_KINDS, type InfraGraph, type MapEdge, type MapNode, type MapSuggestion } from '@infra/shared'
import { useInfraMapStore } from '../../stores/infraMap'
import { useMonitorStore } from '../../stores/monitor'
import { useTabsStore } from '../../stores/tabs'
import { useT } from '../../i18n'
import { Button, TextInput } from '../ui'
import { CUSTOM_ICON, NODE_ICON, STATUS_DOT, edgeText, fmtBytesRate, fmtKbps, type HostStatusEntry } from './mapView'

/**
 * Panel bên phải của sơ đồ hạ tầng: chi tiết node / đường đang chọn, hoặc danh sách máy lạ phát
 * hiện được. Chỉ đọc + vài nút điều hướng (mở terminal, quét lại, giả sử hỏng): không có lệnh nào
 * chạy lên server từ đây ngoài lệnh quét chỉ-đọc.
 */

interface Props {
  node: MapNode | null
  edge: MapEdge | null
  graph: InfraGraph
  label: (nodeId: string) => string
  statuses: Record<string, HostStatusEntry>
  /** Độ sâu ảnh hưởng của node đang chọn (1 = trực tiếp); null = không bị ảnh hưởng. */
  impactDepth: number | null
  isFailed: boolean
  isSimulated: boolean
  suggestions: MapSuggestion[] | null
  scanning: boolean
  onSelect: (nodeId: string) => void
  onSimulate: (nodeId: string) => void
  /** Chế độ tập trung: chỉ hiện máy này và hàng xóm 1–2 bước. */
  isFocused: boolean
  onFocus: (nodeId: string) => void
  onUnfocus: () => void
  onScan: (hostId: string) => void
  onAddHost: (ip: string) => void
  onRenameCustom: (customId: string, label: string) => void
  onDeleteCustom: (customId: string) => void
  onDeleteManual: (manualId: string) => void
  onClose: () => void
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-edge border-t px-3 py-2.5">
      <div className="text-muted mb-1.5 text-[10px] font-semibold tracking-wide uppercase">{title}</div>
      {children}
    </div>
  )
}

function ago(ts: number | null, t: ReturnType<typeof useT>): string {
  if (ts === null) return t('imap.never')
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 60) return t('imap.agoSec', { n: sec })
  if (sec < 3600) return t('imap.agoMin', { n: Math.round(sec / 60) })
  return t('imap.agoHour', { n: Math.round(sec / 3600) })
}

function EdgeRow({ edge, otherId, label, onSelect }: { edge: MapEdge; otherId: string; label: string; onSelect: (id: string) => void }) {
  const t = useT()
  const warn = edge.synSent > 0 || edge.closeWait >= 20
  const lost = Boolean(edge.lostAt)
  // Đường đã mất: chữ đã có '✕ Redis' — tô đỏ cả chữ thay vì thêm một dấu ✕ nữa
  return (
    <button
      type="button"
      onClick={() => onSelect(otherId)}
      className="hover:bg-hover flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[12px]"
    >
      <span className="text-content min-w-0 flex-1 truncate">{label}</span>
      <span className={`shrink-0 font-mono text-[11px] ${lost ? 'text-danger' : 'text-muted'}`} title={lost ? t('imap.lostTip') : undefined}>
        {edgeText(edge) ?? ''}
      </span>
      {!lost && warn && (
        <span className="text-warning shrink-0" title={t('imap.edgeWarnTip', { syn: edge.synSent, cw: edge.closeWait })}>
          ⚠
        </span>
      )}
    </button>
  )
}

function HostMetrics({ hostId }: { hostId: string }) {
  const t = useT()
  const sample = useMonitorStore((s) => s.data[hostId]?.sample ?? null)
  if (!sample) return null
  if (!sample.ok) return <div className="text-danger text-[12px]">{sample.error ?? t('imap.st.monitor-down')}</div>
  const pct = (v: number | null): string => (v === null ? '–' : `${Math.round(v)}%`)
  const cells: Array<[string, string]> = [
    ['CPU', pct(sample.cpuPct)],
    ['RAM', pct(sample.memUsedPct)],
    [t('imap.disk'), pct(sample.diskUsedPct)],
    ['Load', sample.loadText ?? '–'],
    ['↓ / ↑', `${fmtKbps(sample.netRxKbps)} / ${fmtKbps(sample.netTxKbps)}`],
    ['TCP', sample.tcpConns === null ? '–' : String(sample.tcpConns)]
  ]
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {cells.map(([k, v]) => (
        <div key={k} className="bg-elevated rounded px-1.5 py-1">
          <div className="text-muted text-[10px]">{k}</div>
          <div className="text-content font-mono text-[12px]">{v}</div>
        </div>
      ))}
    </div>
  )
}

/** Trạng thái đo lưu lượng của host (ở lần quét gần nhất). */
function TrafficState({ hostId }: { hostId: string }) {
  const t = useT()
  const scan = useInfraMapStore((s) => s.scans[hostId]?.scan ?? null)
  const state = scan?.trafficState
  if (!state) return null
  if (state === 'ok') {
    const ms = scan.trafficWindowMs ?? 0
    const dur = ms >= 90_000 ? t('imap.durMin', { n: Math.round(ms / 60_000) }) : t('imap.durSec', { n: Math.round(ms / 1000) })
    return <div>{t('imap.trafficState.ok', { t: dur })}</div>
  }
  return <div>{t(`imap.trafficState.${state}`)}</div>
}

/**
 * Quét bằng `sudo -n` cho từng host (lưu trong cấu hình sơ đồ). Không bao giờ hỏi mật khẩu: sudo
 * đòi mật khẩu thì lệnh tự quay về quét thường và lần quét ghi lại kết quả (`scanRoot = false`).
 */
function SudoOption({ hostId, scanRoot }: { hostId: string; scanRoot: boolean | null }) {
  const t = useT()
  const on = useInfraMapStore((s) => s.config.rootScan.includes(hostId))
  const saveConfig = useInfraMapStore((s) => s.saveConfig)
  const toggle = (next: boolean): void => {
    const cur = useInfraMapStore.getState().config.rootScan.filter((id) => id !== hostId)
    void saveConfig({ rootScan: next ? [...cur, hostId] : cur })
  }
  return (
    <div className="mt-2 text-[11px]">
      <label className="text-content flex cursor-pointer items-start gap-1.5 select-none" title={t('imap.sudoTip')}>
        <input type="checkbox" className="mt-0.5" checked={on} onChange={(e) => toggle(e.target.checked)} />
        <span>{t('imap.sudo')}</span>
      </label>
      {on && (
        <div className={`mt-1 pl-5 ${scanRoot === false ? 'text-warning' : 'text-muted'}`}>
          {scanRoot === true ? t('imap.sudoOk') : scanRoot === false ? t('imap.sudoNeedsPw') : t('imap.sudoPending')}
        </div>
      )}
      <div className="text-muted mt-1 pl-5">{t('imap.sudoTip')}</div>
    </div>
  )
}

export function MapDetail(props: Props) {
  const t = useT()
  const { node, edge, graph, label, statuses, onSelect } = props
  const monitored = useMonitorStore((s) => (node?.hostId ? s.data[node.hostId] !== undefined : false))
  const [renaming, setRenaming] = useState<string | null>(null)

  const header = (icon: string, title: string, sub: ReactNode): ReactNode => (
    <div className="flex items-start gap-2 px-3 py-2.5">
      <span className="text-lg leading-none">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-content truncate text-sm font-semibold" title={title}>
          {title}
        </div>
        <div className="text-muted text-[11px]">{sub}</div>
      </div>
      <button type="button" onClick={props.onClose} className="text-muted hover:text-content -mt-0.5 px-1 text-sm" aria-label={t('common.close')}>
        ✕
      </button>
    </div>
  )

  // ── Danh sách máy lạ ──
  if (!node && !edge && props.suggestions) {
    return (
      <div className="flex h-full flex-col overflow-y-auto">
        {header('💡', t('imap.suggestTitle'), t('imap.suggestSub'))}
        {props.suggestions.length === 0 && <div className="text-muted px-3 py-2 text-[12px]">{t('imap.suggestNone')}</div>}
        {props.suggestions.map((s) => (
          <div key={s.ip} className="border-edge flex items-center gap-2 border-t px-3 py-2">
            <div className="min-w-0 flex-1">
              <button type="button" onClick={() => onSelect(`ip:${s.ip}`)} className="text-content hover:text-accent font-mono text-[12px]">
                {s.ip}
              </button>
              <div className="text-muted truncate text-[11px]">
                {t('imap.suggestRow', { ports: s.ports.map((p) => `:${p}`).join(' '), hosts: s.seenFrom.map((h) => label(`h:${h}`)).join(', '), n: s.conns })}
              </div>
            </div>
            <Button className="shrink-0 !px-2 !py-1 !text-[11px]" onClick={() => props.onAddHost(s.ip)}>
              {t('imap.addHost')}
            </Button>
          </div>
        ))}
      </div>
    )
  }

  // ── Đường đang chọn ──
  if (edge && !node) {
    return (
      <div className="flex h-full flex-col overflow-y-auto">
        {header('↘', `${label(edge.from)} → ${label(edge.to)}`, t(`imap.ek.${edge.kind}`))}
        <Section title={t('imap.edgeInfo')}>
          <div className="text-content space-y-1 text-[12px]">
            {edge.service && (
              <div>
                {t('imap.service')}: <span className="font-mono">{edge.service}</span>
                {edge.port !== null ? <span className="text-muted font-mono"> :{edge.port}</span> : null}
              </div>
            )}
            {edge.kind === 'conn' && edge.lostAt ? (
              <div className="text-danger">{t('imap.lostSince', { ago: ago(edge.lostAt, t) })}</div>
            ) : (
              edge.kind === 'conn' && <div>{t('imap.connCount', { n: edge.conns })}</div>
            )}
            {edge.synSent > 0 && <div className="text-warning">{t('imap.synSent', { n: edge.synSent })}</div>}
            {edge.closeWait > 0 && <div className={edge.closeWait >= 20 ? 'text-warning' : 'text-muted'}>{t('imap.closeWait', { n: edge.closeWait })}</div>}
            {edge.label && <div className="text-muted">{edge.label}</div>}
            <div className="text-muted pt-1 text-[11px]">{t(`imap.ekTip.${edge.kind}`)}</div>
          </div>
          {edge.kind === 'manual' && edge.refId && (
            <Button variant="danger" className="mt-2 !px-2 !py-1 !text-[11px]" onClick={() => props.onDeleteManual(edge.refId!)}>
              {t('imap.deleteEdge')}
            </Button>
          )}
        </Section>
        {edge.kind === 'conn' && !edge.lostAt && (
          <Section title={t('imap.traffic')}>
            {edge.txBps != null || edge.rxBps != null ? (
              <div className="text-content space-y-1 text-[12px]">
                <div className="font-mono">{t('imap.trafficRow', { from: label(edge.from), to: label(edge.to), rate: fmtBytesRate(edge.txBps ?? 0) })}</div>
                <div className="font-mono">{t('imap.trafficRow', { from: label(edge.to), to: label(edge.from), rate: fmtBytesRate(edge.rxBps ?? 0) })}</div>
                <div className="text-muted text-[11px]">{t('imap.trafficAvg')}</div>
              </div>
            ) : (
              <div className="text-muted text-[11px]">{t('imap.trafficNone')}</div>
            )}
          </Section>
        )}
      </div>
    )
  }

  if (!node) return null

  const outgoing = graph.edges.filter((e) => e.from === node.id)
  const incoming = graph.edges.filter((e) => e.to === node.id)
  const dependsOn = outgoing.filter((e) => IMPACT_EDGE_KINDS.has(e.kind))
  const dependents = incoming.filter((e) => IMPACT_EDGE_KINDS.has(e.kind))
  const access = [...outgoing, ...incoming].filter((e) => !IMPACT_EDGE_KINDS.has(e.kind))
  const lostOut = outgoing.filter((e) => e.kind === 'conn' && e.lostAt)
  const status = node.hostId ? statuses[node.hostId] : undefined
  const icon = node.kind === 'custom' ? (CUSTOM_ICON[node.customKind ?? 'other'] ?? '🧩') : NODE_ICON[node.kind]

  const sub: ReactNode =
    node.kind === 'host' ? (
      <span className="inline-flex items-center gap-1">
        <span className={`inline-block h-2 w-2 rounded-full ${STATUS_DOT[status?.status ?? 'unknown']}`} />
        {t(`imap.st.${status?.reason ?? 'none'}`)}
      </span>
    ) : node.kind === 'custom' ? (
      t(`imap.kind.${node.customKind ?? 'other'}`)
    ) : (
      (node.address ?? t(`imap.nk.${node.kind}`))
    )

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {header(icon, node.label, sub)}

      {(props.isFailed || props.impactDepth !== null) && (
        <div className={`mx-3 mb-2 rounded px-2 py-1.5 text-[12px] ${props.isFailed ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning'}`}>
          {props.isFailed
            ? props.isSimulated
              ? t('imap.isSimulated')
              : t('imap.isDown')
            : props.impactDepth === 1
              ? lostOut.length > 0
                ? t('imap.impactLost', { targets: lostOut.map((e) => label(e.to)).join(', ') })
                : t('imap.impactDirect')
              : t('imap.impactIndirect', { n: props.impactDepth ?? 0 })}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
        {node.hostId && (
          <>
            <Button className="!px-2 !py-1 !text-[11px]" onClick={() => void useTabsStore.getState().openSsh(node.hostId!)}>
              {t('imap.openTerm')}
            </Button>
            <Button className="!px-2 !py-1 !text-[11px]" disabled={props.scanning} onClick={() => props.onScan(node.hostId!)}>
              {t('imap.rescanOne')}
            </Button>
            {!monitored && (
              <Button
                className="!px-2 !py-1 !text-[11px]"
                onClick={() => {
                  const mon = useMonitorStore.getState()
                  const cur = Object.values(mon.data).map((h) => ({ id: h.hostId, label: h.label }))
                  void mon.start([...cur, { id: node.hostId!, label: node.label }])
                }}
              >
                {t('imap.monitor')}
              </Button>
            )}
          </>
        )}
        {node.kind === 'unknown' && node.address && (
          <Button variant="primary" className="!px-2 !py-1 !text-[11px]" onClick={() => props.onAddHost(node.address!)}>
            {t('imap.addHost')}
          </Button>
        )}
        <Button className="!px-2 !py-1 !text-[11px]" onClick={() => (props.isFocused ? props.onUnfocus() : props.onFocus(node.id))} data-focus-node>
          {props.isFocused ? t('imap.unfocus') : t('imap.focus')}
        </Button>
        {(dependents.length > 0 || node.kind === 'host' || node.kind === 'custom') && (
          <Button className="!px-2 !py-1 !text-[11px]" onClick={() => props.onSimulate(node.id)}>
            {props.isSimulated ? t('imap.unsimulate') : t('imap.simulate')}
          </Button>
        )}
      </div>

      {node.hostId && monitored && (
        <Section title={t('imap.live')}>
          <HostMetrics hostId={node.hostId} />
        </Section>
      )}

      {node.kind === 'custom' && (
        <Section title={t('imap.customSection')}>
          {renaming !== null ? (
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                if (renaming.trim()) props.onRenameCustom(node.id.slice(2), renaming.trim())
                setRenaming(null)
              }}
            >
              <TextInput value={renaming} onChange={(e) => setRenaming(e.target.value)} autoFocus maxLength={80} />
              <Button type="submit" className="!px-2 !py-1 !text-[11px]">
                {t('common.save')}
              </Button>
            </form>
          ) : (
            <div className="flex gap-1.5">
              <Button className="!px-2 !py-1 !text-[11px]" onClick={() => setRenaming(node.label)}>
                {t('imap.rename')}
              </Button>
              <Button variant="danger" className="!px-2 !py-1 !text-[11px]" onClick={() => props.onDeleteCustom(node.id.slice(2))}>
                {t('imap.deleteNode')}
              </Button>
            </div>
          )}
          <p className="text-muted mt-1.5 text-[11px]">{t('imap.customTip')}</p>
        </Section>
      )}

      {node.services.length > 0 && (
        <Section title={t('imap.services')}>
          <div className="space-y-0.5">
            {node.services.map((s) => (
              <div key={s.port} className="flex items-center gap-2 text-[12px]">
                <span className="text-content min-w-0 flex-1 truncate">
                  {s.name}
                  {s.guessed && <span className="text-muted text-[10px]"> ({t('imap.guessed')})</span>}
                  {s.isNew && <span className="bg-accent/15 text-accent ml-1 rounded px-1 text-[9px] font-semibold">{t('imap.new')}</span>}
                </span>
                <span className="text-muted font-mono text-[11px]">:{s.port}</span>
                <span className="text-muted w-14 text-right font-mono text-[11px]">{t('imap.clients', { n: s.clients })}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {node.localLinks.length > 0 && (
        <Section title={t('imap.localLinks')}>
          {node.localLinks.map((l) => (
            <div key={`${l.process ?? '?'}:${l.port}`} className={`flex gap-2 text-[12px] ${l.lostAt ? 'text-danger' : 'text-content'}`}>
              <span className="min-w-0 flex-1 truncate">
                {l.process ?? '?'} → {l.service}
              </span>
              <span className={`font-mono text-[11px] ${l.lostAt ? '' : 'text-muted'}`} title={l.lostAt ? t('imap.lostSince', { ago: ago(l.lostAt, t) }) : undefined}>
                :{l.port} {l.lostAt ? `✕ ${t('imap.lostLink')}` : `×${l.count}`}
              </span>
            </div>
          ))}
        </Section>
      )}

      <Section title={t('imap.dependsOn', { n: dependsOn.length })}>
        {dependsOn.length === 0 ? (
          <div className="text-muted text-[12px]">{t('imap.none')}</div>
        ) : (
          dependsOn.map((e) => <EdgeRow key={e.id} edge={e} otherId={e.to} label={label(e.to)} onSelect={onSelect} />)
        )}
      </Section>

      <Section title={t('imap.dependents', { n: dependents.length })}>
        {dependents.length === 0 ? (
          <div className="text-muted text-[12px]">{t('imap.none')}</div>
        ) : (
          dependents.map((e) => <EdgeRow key={e.id} edge={e} otherId={e.from} label={label(e.from)} onSelect={onSelect} />)
        )}
      </Section>

      {access.length > 0 && (
        <Section title={t('imap.access')}>
          {access.map((e) => (
            <EdgeRow key={e.id} edge={e} otherId={e.from === node.id ? e.to : e.from} label={label(e.from === node.id ? e.to : e.from)} onSelect={onSelect} />
          ))}
        </Section>
      )}

      {node.peers.length > 0 && (
        <Section title={t('imap.peers', { n: node.peers.length })}>
          {node.peers.slice(0, 25).map((p) => (
            <div key={`${p.ip}:${p.port}`} className="text-content flex gap-2 font-mono text-[11px]">
              <span className="min-w-0 flex-1 truncate">{p.ip}</span>
              <span className="text-muted">
                :{p.port} ×{p.count}
              </span>
            </div>
          ))}
          {node.peers.length > 25 && <div className="text-muted text-[11px]">{t('imap.morePeers', { n: node.peers.length - 25 })}</div>}
        </Section>
      )}

      {node.kind === 'host' && (
        <Section title={t('imap.scanSection')}>
          <div className="text-muted space-y-1 text-[11px]">
            <div>{t('imap.lastScan', { ago: ago(node.scanAt, t) })}</div>
            {node.scanError && <div className="text-danger break-words">{node.scanError}</div>}
            {node.scanTruncated && <div className="text-warning">{t('imap.truncated')}</div>}
            {node.hostId && <TrafficState hostId={node.hostId} />}
            <div>{t('imap.scanReadOnly')}</div>
          </div>
          {node.hostId && <SudoOption hostId={node.hostId} scanRoot={node.scanRoot ?? null} />}
        </Section>
      )}
    </div>
  )
}
