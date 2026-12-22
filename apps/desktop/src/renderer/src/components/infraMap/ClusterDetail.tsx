import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  MAP_LANES,
  assignNode,
  displayService,
  resetCluster,
  type ClusterView,
  type MapCluster,
  type MapClusterEdits,
  type MapClusterLink,
  type MapEdge,
  type MapEnv,
  type MapLane,
  type MapNode
} from '@infra/shared'
import { useT } from '../../i18n'
import { Button, TextInput } from '../ui'
import type { MapSelection } from './ClusterMatrix'
import { TONE_MARK, clusterIcon, clusterName, fmtConns, linkShort } from './clusterView'
import { STATUS_DOT, edgeText, type HostStatusEntry } from './mapView'

/**
 * Panel bên phải của sơ đồ cụm: chi tiết + SỬA cụm (cụm do app gợi ý, user sửa chỗ sai), hoặc chi
 * tiết một đường gộp (các kết nối máy-máy bên trong). Mọi chỗ sửa chỉ là phần đè lên gợi ý
 * (`MapClusterEdits`), nên "Trả về như gợi ý" luôn làm được.
 */

interface Props {
  view: ClusterView
  selection: Exclude<MapSelection, null>
  statuses: Record<string, HostStatusEntry>
  edits: MapClusterEdits
  nodeOf: (nodeId: string) => MapNode | undefined
  edgeOf: (edgeId: string) => MapEdge | undefined
  labelOf: (nodeId: string) => string
  onSaveEdits: (next: MapClusterEdits) => void
  /** Giả sử cả cụm hỏng (bấm lần nữa để bỏ). */
  onSimulateCluster: (c: MapCluster) => void
  isSimulated: (c: MapCluster) => boolean
  onSelect: (sel: MapSelection) => void
  onOpenHost: (nodeId: string) => void
  onClose: () => void
}

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="border-edge border-t px-3 py-2.5">
      <div className="mb-1.5 flex items-center gap-2">
        <div className="text-muted flex-1 text-[10px] font-semibold tracking-wide uppercase">{title}</div>
        {right}
      </div>
      {children}
    </div>
  )
}

function Seg<V extends string>({ value, options, onChange, label }: { value: V; options: Array<{ v: V; text: string }>; onChange: (v: V) => void; label: string }) {
  return (
    <div className="icl-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} className="icl-seg-btn" onClick={() => onChange(o.v)}>
          {o.text}
        </button>
      ))}
    </div>
  )
}

/** Nút mở danh sách chọn cụm đích (chuyển máy / gộp cụm). Đóng khi bấm ra ngoài, Escape hoặc cuộn. */
function PickMenu({ label, items, onPick, disabled }: { label: string; items: Array<{ id: string; text: string; sub?: string }>; onPick: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      // Bấm hoặc cuộn BÊN TRONG menu (danh sách dài có thanh cuộn riêng) thì không đóng
      if (box.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])
  return (
    <div className="relative shrink-0" ref={box}>
      <button type="button" className="icl-mini" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        {label} ▾
      </button>
      {open && (
        <div className="ui-menu border-edge-strong bg-elevated absolute top-full right-0 z-50 mt-0.5 max-h-64 w-56 overflow-y-auto rounded-md border py-1 shadow-xl">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              className="hover:bg-hover flex w-full flex-col px-2.5 py-1 text-left"
              onClick={() => {
                setOpen(false)
                onPick(it.id)
              }}
            >
              <span className="text-content truncate text-[12px]">{it.text}</span>
              {it.sub && <span className="text-muted truncate text-[10.5px]">{it.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function LinkRow({ link, other, onSelect }: { link: MapClusterLink; other: MapCluster | undefined; onSelect: () => void }) {
  const t = useT()
  return (
    <button type="button" onClick={onSelect} className="hover:bg-hover flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[12px]">
      <span aria-hidden className="shrink-0 text-[12px]">
        {other ? clusterIcon(other) : ''}
      </span>
      <span className="text-content min-w-0 flex-1 truncate">{other ? clusterName(other, t) : link.to}</span>
      {link.crossEnv && <span className="text-warning shrink-0">⇄</span>}
      {link.tone !== 'ok' && <span className={`shrink-0 ${link.tone === 'warn' ? 'text-warning' : 'text-danger'}`}>{TONE_MARK[link.tone]}</span>}
      <span className="text-muted shrink-0 font-mono text-[11px]">{linkShort(link, t)}</span>
    </button>
  )
}

const newClusterId = (): string => `u:${Math.random().toString(36).slice(2, 10)}`

function ClusterBody({ c, props }: { c: MapCluster; props: Props }) {
  const t = useT()
  const { view, edits, statuses, labelOf, nodeOf, onSaveEdits, onSelect, onOpenHost, onSimulateCluster, isSimulated } = props
  const [name, setName] = useState(c.named ? c.label : '')
  useEffect(() => setName(c.named ? c.label : ''), [c.id, c.label, c.named])
  const byId = new Map(view.clusters.map((x) => [x.id, x]))
  const out = view.links.filter((l) => l.from === c.id)
  const inc = view.links.filter((l) => l.to === c.id)
  const masters = new Set(c.repl?.masters ?? [])
  const replicas = new Set(c.repl?.replicas ?? [])
  const hostTargets = view.clusters.filter((x) => x.kind === 'hosts' && x.id !== c.id)
  const targetItems = hostTargets.map((x) => ({ id: x.id, text: clusterName(x, t), sub: `${t('imap.cl.hosts', { n: x.hostIds.length })} · ${t(`imap.lane.${x.lane}`)}${x.env !== 'none' ? ` · ${t(`imap.env.${x.env}`)}` : ''}` }))

  const saveName = (): void => {
    const v = name.trim()
    const names = { ...edits.names }
    if (v) names[c.id] = v.slice(0, 80)
    else delete names[c.id]
    if ((names[c.id] ?? null) !== (edits.names[c.id] ?? null)) onSaveEdits({ ...edits, names })
  }
  const setEnv = (v: MapEnv | 'auto'): void => {
    const env = { ...edits.env }
    if (v === 'auto') delete env[c.id]
    else env[c.id] = v
    onSaveEdits({ ...edits, env })
  }
  const setLane = (v: MapLane | 'auto'): void => {
    const lane = { ...edits.lane }
    if (v === 'auto') delete lane[c.id]
    else lane[c.id] = v
    onSaveEdits({ ...edits, lane })
  }
  const move = (nodeId: string, target: string): void => onSaveEdits(assignNode(edits, view.suggestedOf, nodeId, target))
  const mergeInto = (target: string): void => {
    let next = edits
    for (const n of c.nodeIds) next = assignNode(next, view.suggestedOf, n, target)
    onSaveEdits(next)
    onSelect({ kind: 'cluster', id: target })
  }

  return (
    <>
      {c.kind === 'unknown' && <div className="icl-note mb-3">{t('imap.cl.undeclaredHint')}</div>}
      {c.nodeIds.length > 0 && (
        <div className="px-3 pb-2">
          <Button className="!px-2 !py-1 !text-[11px]" onClick={() => onSimulateCluster(c)} data-simulate-cluster>
            {isSimulated(c) ? t('imap.cl.unsimulate') : t('imap.cl.simulate')}
          </Button>
        </div>
      )}
      {c.kind === 'hosts' && (
        <Section title={t('imap.cl.name')}>
          <TextInput
            className="!py-1 !text-[12px]"
            value={name}
            maxLength={80}
            placeholder={c.named ? '' : clusterName(c, t)}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            }}
          />
          <div className="text-subtle mt-1 text-[10.5px]">{t('imap.cl.nameTip')}</div>
        </Section>
      )}

      {c.kind === 'hosts' && (
        <Section title={t('imap.cl.envTitle')}>
          <Seg<MapEnv | 'auto'>
            label={t('imap.cl.envTitle')}
            value={edits.env[c.id] ?? 'auto'}
            onChange={setEnv}
            options={[
              { v: 'auto', text: t('imap.cl.auto') },
              { v: 'prod', text: t('imap.env.prod') },
              { v: 'staging', text: t('imap.env.staging') },
              { v: 'none', text: t('imap.env.none') }
            ]}
          />
        </Section>
      )}

      <Section title={t('imap.cl.laneTitle')}>
        <Seg<MapLane | 'auto'>
          label={t('imap.cl.laneTitle')}
          value={edits.lane[c.id] ?? 'auto'}
          onChange={setLane}
          options={[{ v: 'auto', text: t('imap.cl.auto') }, ...MAP_LANES.map((l) => ({ v: l, text: t(`imap.laneShort.${l}`) }))]}
        />
      </Section>

      <Section
        title={t('imap.cl.membersTitle', { n: c.nodeIds.length })}
        right={c.kind === 'hosts' && hostTargets.length > 0 ? <PickMenu label={t('imap.cl.mergeInto')} items={targetItems} onPick={mergeInto} /> : undefined}
      >
        <ul className="space-y-0.5">
          {c.nodeIds.map((id) => {
            const n = nodeOf(id)
            const hostId = n?.hostId ?? null
            const st = hostId ? (statuses[hostId]?.status ?? 'unknown') : null
            const svcs = n?.services.map(displayService).filter((s) => s !== 'SSH' && !s.startsWith(':')) ?? []
            return (
              <li key={id} className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="hover:bg-hover flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-left"
                  onClick={() => onOpenHost(id)}
                  title={t('imap.cl.openHostTip')}
                >
                  {st && <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[st]}`} />}
                  <span className="min-w-0 flex-1">
                    <span className="text-content block truncate text-[12px]">{labelOf(id)}</span>
                    {svcs.length > 0 && <span className="text-muted block truncate text-[10.5px]">{[...new Set(svcs)].slice(0, 4).join(' · ')}</span>}
                  </span>
                  {masters.has(id) && <span className="icl-role">{t('imap.cl.master')}</span>}
                  {replicas.has(id) && <span className="icl-role is-replica">{t('imap.cl.replica')}</span>}
                </button>
                {c.kind === 'hosts' && (
                  <PickMenu
                    label={t('imap.cl.move')}
                    items={[{ id: '__new', text: t('imap.cl.newCluster') }, ...targetItems]}
                    onPick={(target) => move(id, target === '__new' ? newClusterId() : target)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      </Section>

      {out.length > 0 && (
        <Section title={t('imap.cl.calls', { n: out.length })}>
          {out.map((l) => (
            <LinkRow key={l.id} link={l} other={byId.get(l.to)} onSelect={() => onSelect({ kind: 'link', id: l.id })} />
          ))}
        </Section>
      )}
      {inc.length > 0 && (
        <Section title={t('imap.cl.calledBy', { n: inc.length })}>
          {inc.map((l) => (
            <LinkRow key={l.id} link={l} other={byId.get(l.from)} onSelect={() => onSelect({ kind: 'link', id: l.id })} />
          ))}
        </Section>
      )}

      {c.edited && (
        <div className="border-edge border-t px-3 py-2.5">
          <button type="button" className="icl-mini" onClick={() => onSaveEdits(resetCluster(edits, c))}>
            ↺ {t('imap.cl.reset')}
          </button>
          <div className="text-subtle mt-1 text-[10.5px]">{t('imap.cl.resetTip')}</div>
        </div>
      )}
    </>
  )
}

function LinkBody({ link, props }: { link: MapClusterLink; props: Props }) {
  const t = useT()
  const { edgeOf, labelOf, onOpenHost } = props
  const edges = link.edgeIds
    .map(edgeOf)
    .filter((e): e is MapEdge => e !== undefined)
    .sort((a, b) => Number(Boolean(b.lostAt) || b.synSent > 0) - Number(Boolean(a.lostAt) || a.synSent > 0) || b.conns - a.conns)
  const shown = edges.slice(0, 200)
  return (
    <>
      <div className="px-3 pb-2.5">
        <div className="grid grid-cols-2 gap-1.5">
          <div className="bg-elevated rounded px-2 py-1">
            <div className="text-muted text-[10px]">{t('imap.cl.statConns')}</div>
            <div className="text-content font-mono text-[13px]">{fmtConns(link.conns)}</div>
          </div>
          <div className="bg-elevated rounded px-2 py-1">
            <div className="text-muted text-[10px]">{t('imap.cl.statEdges')}</div>
            <div className="text-content font-mono text-[13px]">{link.edgeIds.length}</div>
          </div>
        </div>
        {link.services.length > 0 && <div className="text-muted mt-1.5 text-[11.5px]">{link.services.join(' · ')}</div>}
        {link.crossEnv && <div className="icl-note is-warn mt-2">⇄ {t('imap.cl.crossBody')}</div>}
        {link.tone !== 'ok' && (
          <div className={`icl-note mt-2 ${link.tone === 'warn' ? 'is-warn' : 'is-danger'}`}>
            {TONE_MARK[link.tone]} {t(`imap.mx.tipTone.${link.tone}`, { n: link.bad })}
          </div>
        )}
      </div>
      <Section title={t('imap.cl.edgesTitle', { n: edges.length })}>
        <ul className="space-y-0.5">
          {shown.map((e) => {
            const lost = Boolean(e.lostAt)
            const warn = !lost && (e.synSent > 0 || e.closeWait >= 20)
            return (
              <li key={e.id}>
                <button
                  type="button"
                  className="hover:bg-hover flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-[11.5px]"
                  onClick={() => onOpenHost(e.from)}
                  title={t('imap.cl.openHostTip')}
                >
                  <span className="text-content min-w-0 flex-1 truncate">
                    {labelOf(e.from)} <span className="text-subtle">→</span> {labelOf(e.to)}
                  </span>
                  <span className={`shrink-0 font-mono text-[10.5px] ${lost ? 'text-danger' : 'text-muted'}`}>{edgeText(e) ?? ''}</span>
                  {warn && <span className="text-warning shrink-0">▲</span>}
                </button>
              </li>
            )
          })}
        </ul>
        {edges.length > shown.length && <div className="text-subtle mt-1 text-[10.5px]">{t('imap.cl.more', { n: edges.length - shown.length })}</div>}
      </Section>
    </>
  )
}

export function ClusterDetail(props: Props) {
  const t = useT()
  const { view, selection, onClose } = props
  const cluster = selection.kind === 'cluster' ? view.clusters.find((c) => c.id === selection.id) : undefined
  const link = selection.kind === 'link' ? view.links.find((l) => l.id === selection.id) : undefined
  const from = link ? view.clusters.find((c) => c.id === link.from) : undefined
  const to = link ? view.clusters.find((c) => c.id === link.to) : undefined
  if (!cluster && !link) return null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start gap-2 px-3 pt-3 pb-2">
        <span aria-hidden className="mt-0.5 text-[16px] leading-none">
          {cluster ? clusterIcon(cluster) : '↔'}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-content text-[13px] leading-snug font-semibold break-words">
            {cluster ? clusterName(cluster, t) : `${from ? clusterName(from, t) : ''} → ${to ? clusterName(to, t) : ''}`}
          </div>
          {cluster && (
            <div className="text-muted mt-0.5 text-[11px]">
              {cluster.kind === 'hosts'
                ? t('imap.cl.hosts', { n: cluster.hostIds.length })
                : cluster.kind === 'unknown' && cluster.roles.length > 0
                  ? t('imap.cl.undeclared', { n: cluster.nodeIds.length })
                  : t('imap.cl.nodes', { n: cluster.nodeIds.length })}{' '}
              ·{' '}
              {t(`imap.lane.${cluster.lane}`)}
              {cluster.env !== 'none' ? ` · ${t(`imap.env.${cluster.env}`)}` : ''}
              {cluster.groupName && !cluster.label.includes(cluster.groupName) && (cluster.env === 'none' || cluster.groupName.toLowerCase() !== t(`imap.env.${cluster.env}`).toLowerCase())
                ? ` · ${cluster.groupName}`
                : ''}
            </div>
          )}
          {link && <div className="text-muted mt-0.5 text-[11px]">{t('imap.cl.linkSub')}</div>}
        </div>
        <button type="button" className="text-muted hover:text-content hover:bg-hover shrink-0 rounded px-1.5 leading-none" onClick={onClose} aria-label={t('common.close')}>
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {cluster && <ClusterBody c={cluster} props={props} />}
        {link && <LinkBody link={link} props={props} />}
      </div>
    </div>
  )
}
