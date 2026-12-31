import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  buildOffice,
  officeActors,
  officeAgents,
  officeAlerts,
  officeAlertsAt,
  officeBulkReduce,
  officeCarrying,
  officeDeskMatches,
  officeFeed,
  officeHistoryActors,
  officeHistoryBuckets,
  officeHistoryItems,
  officeHistoryLatestBucket,
  officeHistoryWindow,
  officeIslandBlocks,
  officeIslandStrip,
  officeJobProgress,
  officeNextExpiry,
  officeRecentAgents,
  officeResources,
  officeTransfers,
  officeTunnels,
  OFFICE_AGENT_RECENT_MS,
  hostTagsMatch,
  type AppEventDto,
  type McpActivityDto,
  type OfficeActor,
  type OfficeActorKind,
  type OfficeAgent,
  type OfficeBulkEntry,
  type OfficeDesk,
  type OfficeFeedItem,
  type OfficeHistoryItem,
  type OfficeHostFilter,
  type OfficeRoom,
  type OfficeSessionInput,
  type TransferQueueSessionDto
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useEventsStore } from '../stores/events'
import { useJobsStore } from '../stores/jobs'
import { useMonitorStore } from '../stores/monitor'
import { useTabsStore } from '../stores/tabs'
import { useUiStore } from '../stores/ui'
import { useWatcherStore } from '../stores/watcher'
import { Button } from './ui'
import { ServerIcon } from './diagram'
import { ServerStack } from './ServerStack'
import { NavGlyph } from './icons'
import { FilterPill, SectionCard, StatusPill, Surface, toneStyle, type Slant, type Tone } from './surface'
import { OfficeGroupList } from './office/OfficeGroupList'
import { OfficeRoomScene } from './office/OfficeRoomScene'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
// `?inline` ép thành data URI: bản đóng gói nạp renderer qua `file://` mà CSP là `img-src 'self' data:`
import agentBlueUrl from '../assets/office/agent-blue.webp?inline'
// Icon neon của 3 thẻ đếm (phiên của bạn / agent / job): ảnh của user, cắt từng cái và thu về 72px
// (gấp đôi cỡ hiện 36px, cho màn phóng to) — mỗi cái ~2.6 KB.
import statYouUrl from '../assets/office/stat-you.webp?inline'
import statAiUrl from '../assets/office/stat-ai.webp?inline'
import statJobUrl from '../assets/office/stat-job.webp?inline'
import agentVioletUrl from '../assets/office/agent-violet.webp?inline'
import hubRobotUrl from '../assets/office/hub-robot.webp?inline'

/** Màu theo LOẠI người — cố định, không theo theme: phân biệt "ai" quan trọng hơn hợp tông. */
const KIND_COLOR: Record<OfficeActorKind, string> = { you: 'var(--c-accent)', ai: '#a78bfa', job: '#2dd4bf' }
const KINDS: readonly OfficeActorKind[] = ['you', 'ai', 'job']
/** Icon neon theo loại — dùng ở thẻ đếm và nhãn đảo (cùng 3 ảnh đã nhúng, không thêm byte nào). */
const KIND_ICON: Record<OfficeActorKind, string> = { you: statYouUrl, ai: statAiUrl, job: statJobUrl }
/** Màu đảo khi nhóm chưa đặt màu riêng — xoay vòng theo thứ tự nhóm. */
const ISLAND_COLORS = ['#a78bfa', '#f59e0b', '#38bdf8', '#2dd4bf', '#f472b6', '#84cc16'] as const
const BLOCK_IDLE = '#64748b'
/** Hình đại diện agent. App không biết trước có những agent nào nên gán theo TÊN: cùng tên luôn ra cùng hình. */
const AGENT_AVATARS = [agentVioletUrl, agentBlueUrl] as const
function agentAvatar(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return AGENT_AVATARS[hash % AGENT_AVATARS.length]!
}

/** Giữ bao nhiêu lời gọi MCP gần nhất — đủ phủ khoảng AI còn "ghé" và đủ cho cột hoạt động. */
const MCP_KEEP = 200
const FEED_SHOWN = 40
const SEATS_SHOWN = 6
/** Dải thẻ host: hiện chừng này thẻ trước, phần còn lại sau nút "Hiện cả". */
const HOSTS_SHOWN = 60

const HOUR = 3_600_000
const WIDE_KEY = 'infra.office.wide'
/** Các khoảng xem lại. Số ô cố định nên khoảng càng dài thì mỗi ô càng rộng (1 giờ → 75 giây/ô, 7 ngày → 3,5 giờ/ô). */
const RANGES: ReadonlyArray<{ ms: number; key: I18nKey }> = [
  { ms: HOUR, key: 'office.range1h' },
  { ms: 6 * HOUR, key: 'office.range6h' },
  { ms: 24 * HOUR, key: 'office.range24h' },
  { ms: 7 * 24 * HOUR, key: 'office.range7d' }
]
const BUCKETS = 48
/** Cảnh báo nổ ra TRƯỚC khoảng xem lại vẫn có thể còn đỏ trong khoảng đó — đọc lùi thêm chừng này. */
const ALERT_LOOKBACK_MS = 24 * HOUR
/** Danh sách việc ở cột bên: hiện chừng này dòng mới nhất. */
const ITEMS_SHOWN = 150

const FILTERS: ReadonlyArray<{ id: OfficeHostFilter; key: I18nKey }> = [
  { id: 'all', key: 'office.filterAll' },
  { id: 'online', key: 'office.filterOnline' },
  { id: 'job', key: 'office.filterJob' },
  { id: 'you', key: 'office.filterYou' },
  { id: 'ai', key: 'office.filterAi' },
  { id: 'alert', key: 'office.filterAlert' }
]

interface History {
  from: number
  to: number
  items: OfficeHistoryItem[]
  events: AppEventDto[]
}

/**
 * Hình người 2D vài nét. Ba loại khác nhau ở cái ĐẦU để mù màu vẫn phân biệt được. Hai dấu phụ:
 * cái hộp trên tay = phiên SFTP đang truyền file; tia chớp = lượt lệnh hàng loạt.
 */
function Figure({
  kind,
  state = 'working',
  size = 18,
  box,
  bolt,
  x,
  y
}: {
  kind: OfficeActorKind
  state?: OfficeActor['state']
  size?: number
  box?: boolean
  bolt?: boolean
  /** Chỉ dùng khi lồng trong một SVG khác. */
  x?: number
  y?: number
}) {
  const color = KIND_COLOR[kind]
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 18 18" aria-hidden className={`shrink-0 ${state === 'waiting' ? 'opacity-50' : ''}`}>
      {/* thân */}
      <path d="M4 17v-3.2a5 5 0 0 1 10 0V17z" fill={color} />
      {kind === 'you' && <circle cx="9" cy="5" r="3.2" fill={color} />}
      {kind === 'ai' && (
        <>
          <rect x="5.6" y="2.6" width="6.8" height="5.6" rx="1.2" fill={color} />
          <path d="M9 2.6V0.8" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="7.6" cy="5.3" r="0.8" fill="var(--c-app, #0b0e14)" />
          <circle cx="10.4" cy="5.3" r="0.8" fill="var(--c-app, #0b0e14)" />
        </>
      )}
      {kind === 'job' && (
        <>
          <circle cx="9" cy="5" r="3.4" fill="none" stroke={color} strokeWidth="1.4" />
          <path d="M9 3.2V5l1.5 1" fill="none" stroke={color} strokeWidth="1.1" strokeLinecap="round" />
        </>
      )}
      {box && <rect x="10.6" y="10.4" width="6.4" height="5.2" rx="0.9" fill="#f59e0b" stroke="var(--c-app, #0b0e14)" strokeWidth="0.8" />}
      {bolt && <path d="M3.9 0.6 0.9 5.3h2.2L2.2 8.9l3.9-5.2H3.9z" fill="#fbbf24" stroke="var(--c-app, #0b0e14)" strokeWidth="0.5" strokeLinejoin="round" />}
      {state === 'error' && <circle cx="14.5" cy="3.5" r="2.5" fill="var(--c-danger)" />}
    </svg>
  )
}

function ActorFigure({ actor, size }: { actor: OfficeActor; size?: number }) {
  return <Figure kind={actor.kind} state={actor.state} size={size} box={Boolean(actor.carrying)} bolt={actor.session === 'bulk'} />
}

function useReducedMotion(): boolean {
  const [reduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  return reduced
}

const two = (n: number): string => String(n).padStart(2, '0')
function clock(ts: number, seconds = false): string {
  const d = new Date(ts)
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`
}
function dayClock(ts: number): string {
  const d = new Date(ts)
  return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${clock(ts)}`
}
/** 83 000 ms → "01:23"; trên một giờ → "1:02:03". */
function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  return h > 0 ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`
}
/** Kbps → chuỗi gọn, cùng cách viết với Monitoring. */
function rate(kbps: number): string {
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${kbps} Kb/s`
}
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Một khối máy chủ kiểu isometric: ba mặt cùng màu, khác độ đậm. (x, y) là tâm đáy. */
function Cube({ x, y, color, lit }: { x: number; y: number; color: string; lit: boolean }) {
  const w = 9
  const h = 11
  const top = `${x},${y - h - w / 2} ${x + w},${y - h} ${x},${y - h + w / 2} ${x - w},${y - h}`
  const left = `${x - w},${y - h} ${x},${y - h + w / 2} ${x},${y + w / 2} ${x - w},${y}`
  const right = `${x + w},${y - h} ${x},${y - h + w / 2} ${x},${y + w / 2} ${x + w},${y}`
  return (
    <>
      <polygon points={left} fill={color} fillOpacity={lit ? 0.62 : 0.4} />
      <polygon points={right} fill={color} fillOpacity={lit ? 0.42 : 0.26} />
      <polygon points={top} fill={color} fillOpacity={lit ? 0.95 : 0.62} />
      {/* hai vạch khe đĩa ở mặt trái — đủ để đọc ra "máy chủ" chứ không phải cái hộp */}
      <path d={`M${x - w + 2},${y - h + 4.5} L${x - 2},${y - h + 8.5} M${x - w + 2},${y - h + 8} L${x - 2},${y - h + 12}`} stroke="var(--c-app)" strokeOpacity="0.55" strokeWidth="1" />
    </>
  )
}

interface IslandMapProps {
  rooms: OfficeRoom[]
  lobby: OfficeActor[]
  people: number
  selected: string | null
  groupFilter: string | null
  animate: boolean
  onPickGroup: (key: string) => void
  onPickHost: (hostId: string) => void
  describe: (actor: OfficeActor) => string
}

/** Khoá của một nhóm trong bộ lọc: id nhóm, hoặc chuỗi rỗng cho "chưa thuộc nhóm nào". */
const roomKey = (room: OfficeRoom): string => room.groupId ?? ''

/**
 * Dải đảo của Dashboard: máy này bên trái, mỗi nhóm host là một nền nối về đó. Toạ độ tính sẵn trong
 * viewBox (hàm thuần `officeIslandStrip`), không đo DOM. Chỉ đường nối và viền của đảo ĐANG CÓ VIỆC mới
 * chuyển động (class CSS); đảo yên thì là hình tĩnh.
 */
function IslandMap({ rooms, lobby, people, selected, groupFilter, animate, onPickGroup, onPickHost, describe }: IslandMapProps) {
  const t = useT()
  const layout = useMemo(() => officeIslandStrip(rooms.length), [rooms.length])
  const { hub } = layout
  const islands = rooms.map((room, i) => {
    const spot = layout.spots[i]!
    const blocks = officeIslandBlocks(room.desks)
    const alert = room.desks.some((d) => d.alert === 'critical') ? 'critical' : room.desks.some((d) => d.alert === 'warning') ? 'warning' : null
    const counts: Record<OfficeActorKind, number> = { you: 0, ai: 0, job: 0 }
    for (const desk of room.desks) for (const actor of desk.actors) counts[actor.kind] += 1
    return { room, spot, blocks, alert, counts, color: room.color ?? ISLAND_COLORS[i % ISLAND_COLORS.length]!, busy: room.people > 0 }
  })

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="block w-full min-w-[640px]" role="img" aria-label={t('office.title')}>
        {/* Đường nối vẽ trước để nằm dưới mọi đảo */}
        {islands.map(({ room, spot, color, busy }) => {
          // Ra khỏi máy này, chạy ngang dưới chân các đảo, rồi rẽ lên đáy đảo của nó: không đè lên
          // khối máy chủ hay chữ
          const { lane } = spot
          const from = hub.y + 30
          const d = `M${hub.x + 56},${from} C${layout.laneX - 14},${from} ${layout.laneX - 24},${lane} ${layout.laneX + 10},${lane} H${spot.x - 8} Q${spot.x},${lane} ${spot.x},${lane - 8} V${spot.y + 43}`
          return (
            <path
              key={`link:${roomKey(room)}`}
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={busy ? 1.8 : 1.2}
              strokeOpacity={busy ? 0.85 : 0.28}
              className={busy && animate ? 'link-flow' : busy ? '' : 'link-idle'}
            />
          )
        })}

        {islands.map(({ room, spot, blocks, alert, counts, color, busy }) => {
          const { x: cx, y: cy } = spot
          const key = roomKey(room)
          const picked = groupFilter === key
          const edge = alert === 'critical' ? 'var(--c-danger)' : alert === 'warning' ? 'var(--c-warning)' : color
          const cols = Math.min(4, blocks.length)
          const rowsN = Math.ceil(blocks.length / 4)
          const cubes = blocks
            .map((desk, k) => {
              const u = (k % 4) - (cols - 1) / 2
              const v = Math.floor(k / 4) - (rowsN - 1) / 2
              return { desk, x: cx + (u - v) * 17, y: cy + (u + v) * 8 + 4, depth: u + v }
            })
            .sort((a, b) => a.depth - b.depth)
          const kinds = KINDS.filter((kind) => counts[kind] > 0)
          return (
            <g key={key}>
              {/* Nền đảo: bấm để lọc dải thẻ host theo nhóm này */}
              <g className="cursor-pointer" onClick={() => onPickGroup(key)}>
                <title>{t('office.islandHint')}</title>
                <polygon points={`${cx - 78},${cy} ${cx},${cy + 36} ${cx},${cy + 43} ${cx - 78},${cy + 7}`} fill={color} fillOpacity="0.3" />
                <polygon points={`${cx + 78},${cy} ${cx},${cy + 36} ${cx},${cy + 43} ${cx + 78},${cy + 7}`} fill={color} fillOpacity="0.18" />
                <polygon
                  points={`${cx},${cy - 36} ${cx + 78},${cy} ${cx},${cy + 36} ${cx - 78},${cy}`}
                  fill={color}
                  fillOpacity={busy ? 0.2 : 0.09}
                  stroke={edge}
                  strokeOpacity={busy || alert || picked ? 0.95 : 0.5}
                  strokeWidth={picked ? 2.4 : 1.3}
                />
                {(busy || alert) && (
                  <polygon
                    points={`${cx},${cy - 41} ${cx + 88},${cy} ${cx},${cy + 41} ${cx - 88},${cy}`}
                    fill="none"
                    stroke={edge}
                    strokeWidth="1.2"
                    strokeOpacity="0.5"
                    className={animate ? 'office-pulse' : ''}
                  />
                )}
              </g>

              {cubes.map(({ desk, x, y }) => {
                const lit = desk.actors.length > 0 || desk.alert !== null
                const fill = desk.alert === 'critical' ? 'var(--c-danger)' : desk.alert === 'warning' ? 'var(--c-warning)' : desk.actors.length > 0 ? color : BLOCK_IDLE
                return (
                  <g key={desk.host.id} data-office-block={desk.host.id} className="cursor-pointer" onClick={() => onPickHost(desk.host.id)}>
                    <title>{desk.host.label}</title>
                    <Cube x={x} y={y} color={fill} lit={lit} />
                    {selected === desk.host.id && <circle cx={x} cy={y - 20} r="3" fill="var(--c-content)" />}
                  </g>
                )
              })}

              {/* Nhãn nhóm */}
              <g className="cursor-pointer" onClick={() => onPickGroup(key)}>
                <rect x={cx - 76} y={cy - 80} width="152" height="32" rx="6" fill="var(--c-panel)" fillOpacity="0.94" stroke={edge} strokeOpacity={picked ? 1 : 0.55} strokeWidth={picked ? 1.8 : 1} />
                <text x={cx - 68} y={cy - 66} fontSize="11" fontWeight="600" fill="var(--c-content)">
                  {clip(room.name || t('office.ungrouped'), 21)}
                </text>
                <text x={cx - 68} y={cy - 54} fontSize="9" fill="var(--c-muted)">
                  {t('office.islandHosts', { n: room.desks.length })}
                  {room.desks.length > blocks.length ? ` · ${t('office.islandDrawn', { n: blocks.length })}` : ''}
                </text>
                {room.production && (
                  <text x={cx + 68} y={cy - 66} fontSize="7.5" fontWeight="700" textAnchor="end" fill="var(--c-danger)">
                    PRODUCTION
                  </text>
                )}
                {kinds.map((kind, k) => {
                  // Icon neon 16px (nhỏ hơn thì quầng sáng ăn hết, thân icon còn ~8px) — mỗi cặp icon+số rộng 30
                  const right = cx + 68 - (kinds.length - 1 - k) * 30
                  return (
                    <g key={kind}>
                      <image href={KIND_ICON[kind]} x={right - 25} y={cy - 65} width={16} height={16} />
                      <text x={right} y={cy - 54} fontSize="9" fontWeight="600" textAnchor="end" fill="var(--c-content)">
                        {counts[kind]}
                      </text>
                    </g>
                  )
                })}
              </g>
            </g>
          )
        })}

        {/* Máy này: tâm của sơ đồ, mọi kết nối đi từ đây */}
        <g>
          {people > 0 && (
            <ellipse cx={hub.x} cy={hub.y + 22} rx="74" ry="34" fill="none" stroke="#a78bfa" strokeWidth="1.2" strokeOpacity="0.5" className={animate ? 'office-pulse' : ''} />
          )}
          {/* Hình có sẵn bệ đứng; mờ đi khi không có việc nào đang chạy */}
          <image href={hubRobotUrl} x={hub.x - 58} y={hub.y - 62} width="116" height="116" opacity={people > 0 ? 1 : 0.6} />
          {/* Chữ nằm dưới: bên phải là chỗ của các đường nối */}
          <text x={hub.x} y={hub.y + 72} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--c-content)">
            {t('office.hub')}
          </text>
          <text x={hub.x} y={hub.y + 86} textAnchor="middle" fontSize="9.5" fill={people > 0 ? 'var(--c-success)' : 'var(--c-subtle)'}>
            {people > 0 ? t('office.hubBusy', { n: people }) : t('office.hubIdle')}
          </text>
          {/* AI gọi tool cấp fleet (không gắn máy nào) đứng ngay cạnh máy này */}
          {lobby.slice(0, 4).map((actor, i) => (
            <g key={actor.id}>
              <title>{describe(actor)}</title>
              <Figure kind={actor.kind} state={actor.state} size={15} x={4} y={hub.y - 52 + i * 18} />
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}

function StatIcon({ src }: { src: string }) {
  return <img src={src} alt="" className="size-full object-contain" draggable={false} />
}

/** Thẻ đếm một dòng; câu phụ nằm ở tooltip (thẻ "—" thì vẫn phải nói vì sao không có số). */
function StatCard({ value, label, sub, tone, children }: { value: ReactNode; label: string; sub?: string; tone?: 'danger' | 'success' | 'muted'; children?: ReactNode }) {
  return (
    <Surface className="flex min-w-0 items-center gap-2 px-2.5 py-1.5" title={sub ? `${label} · ${sub}` : label}>
      {children && <span className="-my-1 flex size-6 shrink-0 items-center justify-center">{children}</span>}
      <span className={`text-sm leading-none font-semibold tabular-nums ${tone === 'danger' ? 'text-danger' : tone === 'muted' ? 'text-subtle' : 'text-content'}`}>{value}</span>
      <span className="text-content min-w-0 truncate text-[11px]">{label}</span>
      {sub && tone === 'muted' && <span className="text-subtle min-w-0 flex-1 truncate text-[10px]">{sub}</span>}
    </Surface>
  )
}

function Meter({ label, pct, text }: { label: string; pct: number | null; text?: string }) {
  const value = pct ?? 0
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="text-muted w-32 shrink-0 truncate">{label}</span>
      <span className="bg-input h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
        {pct !== null && (
          <span
            className={`ui-meter block h-full rounded-full ${value > 90 ? 'bg-danger' : value > 70 ? 'bg-warning' : 'bg-success'}`}
            style={toneStyle(value > 90 ? 'danger' : value > 70 ? 'warning' : 'success', { width: `${Math.min(100, value)}%` })}
          />
        )}
      </span>
      <span className="text-content w-14 shrink-0 text-right font-mono tabular-nums">{text ?? (pct === null ? '—' : `${Math.round(value)}%`)}</span>
    </div>
  )
}

/** Đường load của một host (30 mẫu gần nhất của Monitoring). Hình tĩnh — chỉ đổi khi có mẫu mới. */
function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const max = Math.max(...values, 0.01)
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(18 - (v / max) * 15).toFixed(1)}`).join(' ')
  return (
    <svg viewBox="0 0 100 20" preserveAspectRatio="none" className="h-4 w-full" aria-hidden>
      <polyline points={points} fill="none" stroke="var(--c-accent-fg)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Thẻ của văn phòng = SectionCard dùng chung (theo theme). `tone` = màu nhấn ở theme Neon. */
function Card({ title, count, tone, slant, children, className = '' }: { title: string; count?: number; tone?: Tone; slant?: Slant; children: ReactNode; className?: string }) {
  return (
    <SectionCard title={title} count={count} tone={tone} slant={slant} className={className}>
      {children}
    </SectionCard>
  )
}

/**
 * "Văn phòng hạ tầng": phòng làm việc nhìn từ phía sau, mỗi nhóm host là một dãy bàn, mỗi máy là một
 * màn hình (`OfficeRoomScene`); quanh phòng là cột nhóm, thẻ đếm, agent đang gọi, job đang chạy, tài nguyên của các máy đang được
 * theo dõi, dòng hoạt động và dải thẻ host có bộ lọc.
 *
 * Mọi thứ trên màn hình là việc ĐANG xảy ra thật mà app biết: phiên terminal/SFTP/VNC của bạn,
 * lượt lệnh hàng loạt, AI gọi qua MCP, job hẹn giờ. Không mở thêm kết nối nào tới server và không
 * có con số trang trí: thứ app không đo được (tiến độ của agent, CPU của agent) thì không vẽ; số
 * ước lượng (thời gian còn lại của job) thì ghi rõ là ước lượng; tài nguyên chỉ tính trên các máy
 * đang bật Monitoring và nói rõ là bao nhiêu máy.
 *
 * Chế độ **Xem lại** dựng cùng màn hình cho một ô thời gian đã qua, từ lịch sử app có lưu.
 *
 * Chuyển động chỉ có ở máy / đảo đang có việc hoặc đang báo động. Đồng hồ 1 giây chỉ chạy
 * trong lúc có job đang chạy; lúc yên thì không có timer nào và không vẽ lại gì.
 *
 * `variant="overview"` là bản gọn nhúng ở trang Home: thẻ đếm một dòng + sơ đồ đảo dạng dải ngang + cột bên (hoạt động
 * gần đây / chi tiết máy). Không có Xem lại, thẻ agent/job/tài nguyên hay dải thẻ host; bấm đảo
 * thì báo cho nơi nhúng (`onPickGroup`) chứ không lọc dải thẻ host vì ở đó không có dải ấy.
 */
export function OfficePanel({
  variant = 'full',
  pickedGroup = null,
  onPickGroup,
  onOpenFull
}: {
  readonly variant?: 'full' | 'overview'
  /** overview: đảo nơi nhúng đang mở (để tô viền). Chuỗi rỗng = các máy chưa thuộc nhóm nào. */
  readonly pickedGroup?: string | null
  /** overview: bấm một đảo → nơi nhúng tự xử lý (Home mở danh sách host của nhóm đó). */
  readonly onPickGroup?: (key: string) => void
  /** overview: nút "Xem đầy đủ" mở tab Văn phòng. */
  readonly onOpenFull?: () => void
} = {}) {
  const overview = variant === 'overview'
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const tabs = useTabsStore((s) => s.tabs)
  const jobs = useJobsStore((s) => s.jobs)
  const runningJobs = useJobsStore((s) => s.running)
  const tunnelRules = useDataStore((s) => s.tunnels)
  const tunnelStates = useDataStore((s) => s.tunnelStates)
  const runningSince = useJobsStore((s) => s.runningSince)
  const latestRuns = useJobsStore((s) => s.latest)
  const events = useEventsStore((s) => s.events)
  const monitorActive = useMonitorStore((s) => s.active)
  const monitorData = useMonitorStore((s) => s.data)
  const watcherOn = useWatcherStore((s) => s.enabled)
  const watcherStatuses = useWatcherStore((s) => s.statuses)
  const reducedMotion = useReducedMotion()

  const [mcp, setMcp] = useState<McpActivityDto[]>([])
  const [bulk, setBulk] = useState<OfficeBulkEntry[]>([])
  const [queues, setQueues] = useState<Record<string, TransferQueueSessionDto>>({})
  const [now, setNow] = useState(() => Date.now())
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<OfficeHostFilter>('all')
  /** null = mọi nhóm; chuỗi rỗng = các máy chưa thuộc nhóm nào. */
  const [groupFilter, setGroupFilter] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [showAllHosts, setShowAllHosts] = useState(false)
  /** Phòng chiếm hết bề ngang, ẩn cột nhóm và cột chi tiết. */
  const [wide, setWide] = useState(() => localStorage.getItem(WIDE_KEY) === '1')
  const [mode, setMode] = useState<'live' | 'replay'>('live')
  const [rangeMs, setRangeMs] = useState(24 * HOUR)
  const [history, setHistory] = useState<History | null>(null)
  const [histBusy, setHistBusy] = useState(false)
  const [histError, setHistError] = useState<string | null>(null)
  const [bucketIdx, setBucketIdx] = useState(0)
  const histGen = useRef(0)

  useEffect(() => {
    // Job và thông báo có store riêng nhưng chỉ nạp khi mở màn hình của chúng — nạp ở đây nếu chưa
    if (!useJobsStore.getState().loaded) void useJobsStore.getState().load().catch(() => undefined)
    if (!useEventsStore.getState().loaded) void useEventsStore.getState().load().catch(() => undefined)
    let alive = true
    void window.infra.mcp
      .activity()
      .then((list) => {
        if (!alive) return
        setMcp(list.slice(-MCP_KEEP))
        setNow(Date.now())
      })
      .catch(() => undefined)
    const offMcp = window.infra.mcp.onActivity((entry) => {
      setMcp((cur) => [...cur, entry].slice(-MCP_KEEP))
      setNow(Date.now())
    })
    // Lệnh hàng loạt: sự kiện từng host của MỌI lượt chạy trong cửa sổ này (kể cả lượt bấm ở tab Bulk)
    const offBulk = window.infra.bulk.onEvent((event) => {
      const at = Date.now()
      setBulk((cur) => officeBulkReduce(cur, event, at))
      setNow(at)
    })
    // Hàng đợi truyền SFTP: phiên nào đang có việc thì người ở máy đó bê thêm cái hộp
    void window.infra.sftp
      .queueGet()
      .then((snapshot) => {
        if (alive) setQueues(snapshot.sessions)
      })
      .catch(() => undefined)
    const offQueue = window.infra.sftp.onQueue((snapshot) => setQueues(snapshot.sessions))
    return () => {
      alive = false
      histGen.current += 1
      offMcp()
      offBulk()
      offQueue()
    }
  }, [])

  // Thẻ agent ghi "x phút trước" và tự rời đi sau 10 phút: nhích đồng hồ mỗi 30 giây, chỉ khi có
  // lời gọi MCP trong cửa sổ đó và đang xem trực tiếp
  const hasRecentCalls = !overview && mode === 'live' && mcp.some((entry) => now - entry.ts <= OFFICE_AGENT_RECENT_MS)
  useEffect(() => {
    if (!hasRecentCalls) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [hasRecentCalls])

  // MỘT timer hẹn đúng lúc người kế tiếp (AI ghé, Bulk nán lại) rời đi — không ai thì không có timer
  useEffect(() => {
    const ms = officeNextExpiry(mcp, now, bulk)
    if (ms === null) return
    const timer = setTimeout(() => setNow(Date.now()), ms)
    return () => clearTimeout(timer)
  }, [mcp, bulk, now])

  const replay = mode === 'replay'

  // Đồng hồ 1 giây cho "đã chạy bao lâu" — chỉ tồn tại trong lúc có job đang chạy và đang xem trực tiếp
  // Bản tổng quan không có thẻ job nên không cần đồng hồ này
  const jobsRunning = runningJobs.size > 0 && !overview
  useEffect(() => {
    if (replay || !jobsRunning) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [replay, jobsRunning])

  const loadHistory = async (range = rangeMs): Promise<void> => {
    const my = ++histGen.current
    setHistBusy(true)
    setHistError(null)
    const to = Date.now()
    const from = to - range
    try {
      const jobsStore = useJobsStore.getState()
      if (!jobsStore.loaded) await jobsStore.load().catch(() => undefined)
      const jobList = useJobsStore.getState().jobs
      const [commands, connections, calls, pastEvents, runs] = await Promise.all([
        window.infra.commandHistory.list({}),
        window.infra.data.listHistory(2000),
        window.infra.mcp.activity(),
        window.infra.events.list({ since: from - ALERT_LOOKBACK_MS, limit: 5000 }),
        // Một job hỏng lịch sử không được làm hỏng cả màn xem lại
        Promise.all(jobList.map((job) => window.infra.jobs.runs(job.id).catch(() => [])))
      ])
      if (my !== histGen.current) return
      const items = officeHistoryWindow(officeHistoryItems({ commands, connections, mcp: calls, jobs: jobList, jobRuns: runs.flat() }), from, to)
      setHistory({ from, to, items, events: pastEvents })
      setBucketIdx(officeHistoryLatestBucket(officeHistoryBuckets(items, from, to, BUCKETS)))
    } catch (e) {
      if (my === histGen.current) setHistError(e instanceof Error ? e.message : String(e))
    } finally {
      if (my === histGen.current) setHistBusy(false)
    }
  }

  const pickMode = (next: 'live' | 'replay'): void => {
    if (next === mode) return
    setMode(next)
    // "Online" là trạng thái lúc này — không có nghĩa gì với một ô thời gian đã qua
    if (next === 'replay' && filter === 'online') setFilter('all')
    if (next === 'replay') void loadHistory()
    else setNow(Date.now())
  }

  const buckets = useMemo(() => (history ? officeHistoryBuckets(history.items, history.from, history.to, BUCKETS) : []), [history])
  const bucket = buckets[Math.min(bucketIdx, buckets.length - 1)] ?? null
  const bucketItems = useMemo(() => (history && bucket ? officeHistoryWindow(history.items, bucket.from, bucket.to) : []), [history, bucket])

  const sessions: OfficeSessionInput[] = []
  for (const tab of tabs) {
    if (tab.kind === 'terminal') {
      for (const pane of tab.panes)
        if (pane.origin?.kind === 'host' && pane.status !== 'exited')
          sessions.push({ id: pane.id, tabId: tab.id, kind: 'terminal', hostId: pane.origin.hostId, connected: pane.status === 'connected' })
    } else if (tab.kind === 'sftp' && tab.sftpHostId) {
      sessions.push({
        id: tab.id,
        tabId: tab.id,
        kind: 'sftp',
        hostId: tab.sftpHostId,
        connected: true,
        carrying: tab.sftpSessionId ? officeCarrying(queues[tab.sftpSessionId]?.summary) : undefined
      })
    } else if (tab.kind === 'vnc' && tab.vncHostId) {
      sessions.push({ id: tab.id, tabId: tab.id, kind: 'vnc', hostId: tab.vncHostId, connected: true })
    }
  }

  const sshHostIds = hosts.filter((h) => h.protocol === 'ssh').map((h) => h.id)
  const liveActors = officeActors({ sessions, mcp, jobs, runningJobIds: runningJobs, sshHostIds, bulk, now })
  const actors = replay ? officeHistoryActors(bucketItems) : liveActors
  const alerts = replay ? (history && bucket ? officeAlertsAt(history.events, bucket.to) : new Map()) : officeAlerts(events)
  const floor = buildOffice(hosts, groups, actors, alerts)
  const agents = officeAgents(actors)
  // Thẻ agent (trực tiếp) giữ 10 phút; người trên đảo và thẻ đếm "đang gọi" vẫn chỉ là lúc này
  const cardAgents: Array<OfficeAgent & { lastTs?: number; live?: boolean }> = replay ? agents : officeRecentAgents(mcp, now)
  const totalPeople = floor.counts.you + floor.counts.ai + floor.counts.job

  const allDesks = floor.rooms.flatMap((r) => r.desks)
  const selectedDesk = allDesks.find((d) => d.host.id === selected) ?? null
  const groupName = (desk: OfficeDesk): string => groups.find((g) => g.id === desk.host.groupId)?.name ?? ''
  const hostLabel = (hostId: string | null): string => (hostId ? (hosts.find((h) => h.id === hostId)?.label ?? '?') : '')
  const onlineOf = (hostId: string): boolean | undefined => (watcherOn ? watcherStatuses[hostId]?.ok : undefined)
  const onlineCount = watcherOn ? hosts.filter((h) => watcherStatuses[h.id]?.ok === true).length : 0
  const watched = watcherOn ? hosts.filter((h) => watcherStatuses[h.id] !== undefined).length : 0
  const busyHosts = allDesks.filter((d) => d.actors.length > 0).length

  // Dải thẻ host: lọc theo nhóm (bấm đảo), theo loại việc, theo ô tìm
  const needle = query.trim().toLowerCase()
  const visibleDesks = floor.rooms
    .filter((room) => groupFilter === null || roomKey(room) === groupFilter)
    .flatMap((room) => room.desks)
    .filter((desk) => officeDeskMatches(desk, filter, onlineOf(desk.host.id)))
    .filter((desk) => needle === '' || desk.host.label.toLowerCase().includes(needle) || hostTagsMatch(desk.host, needle))
  const shownDesks = showAllHosts ? visibleDesks : visibleDesks.slice(0, HOSTS_SHOWN)
  // Màu đảo của từng máy — cùng công thức với IslandMap (màu nhóm, không có thì theo thứ tự đảo)
  const deskColor = new Map<string, string>()
  floor.rooms.forEach((room, i) => {
    for (const desk of room.desks) deskColor.set(desk.host.id, room.color ?? ISLAND_COLORS[i % ISLAND_COLORS.length]!)
  })
  const filterCount = (id: OfficeHostFilter): number => allDesks.filter((d) => officeDeskMatches(d, id, onlineOf(d.host.id))).length
  const filterRoom = groupFilter === null ? null : (floor.rooms.find((r) => roomKey(r) === groupFilter) ?? null)

  const resources = officeResources(Object.values(monitorData).map((d) => d.sample))
  const monitoredCount = Object.keys(monitorData).length

  const feed = useMemo(
    () => (replay ? [] : officeFeed({ mcp, jobs, jobRuns: Object.values(latestRuns), events, limit: FEED_SHOWN })),
    [replay, mcp, jobs, latestRuns, events]
  )

  /** Cột phải đang nói về nhóm nào (chọn nhóm mà chưa chọn máy). */
  const asideRoom = overview || selectedDesk ? null : filterRoom
  const groupHosts = asideRoom ? new Set(asideRoom.desks.map((d) => d.host.id)) : null
  const groupFeed = groupHosts ? feed.filter((item) => item.hostId && groupHosts.has(item.hostId)) : feed

  const describe = (actor: OfficeActor): string => {
    if (actor.id.startsWith('past:')) {
      const n = actor.count ?? 1
      if (actor.kind === 'you') return t('office.pastYou', { n })
      if (actor.kind === 'ai') return t('office.pastAi', { name: actor.name, n })
      return actor.name ? t('office.pastJob', { name: actor.name, n }) : t('office.pastJobUnnamed', { n })
    }
    if (actor.kind === 'you') {
      if (actor.session === 'bulk')
        return t(actor.finished ? (actor.state === 'error' ? 'office.youBulkFailed' : 'office.youBulkDone') : actor.state === 'waiting' ? 'office.youBulkQueued' : 'office.youBulk')
      if (actor.session === 'sftp' && actor.carrying)
        return actor.carrying.pct === null
          ? t('office.youSftpCarryingNoPct', { files: actor.carrying.files })
          : t('office.youSftpCarrying', { files: actor.carrying.files, pct: actor.carrying.pct })
      return t(actor.session === 'sftp' ? 'office.youSftp' : actor.session === 'vnc' ? 'office.youVnc' : actor.state === 'waiting' ? 'office.youConnecting' : 'office.youTerminal')
    }
    if (actor.kind === 'job') return t('office.jobRunning', { name: actor.name })
    const what = actor.tool ?? ''
    if (actor.state === 'waiting') return t('office.aiWaiting', { name: actor.name, tool: what })
    if (actor.state === 'error') return t('office.aiRefused', { name: actor.name, tool: what })
    return t('office.aiCalled', { name: actor.name, tool: what })
  }

  // Xem lại: việc của máy đang chọn, hoặc của cả ô khi chưa chọn máy nào — mới nhất trước
  const listed = replay ? (selectedDesk ? bucketItems.filter((i) => i.hostId === selectedDesk.host.id) : groupHosts ? bucketItems.filter((i) => i.hostId && groupHosts.has(i.hostId)) : bucketItems) : []
  const listedShown = listed.slice(-ITEMS_SHOWN).reverse()
  const bucketMax = Math.max(1, ...buckets.map((b) => b.counts.you + b.counts.ai + b.counts.job))

  // Xem lại: job trong ô, gộp theo tên (một job chạy trên 5 máy là một thẻ)
  const pastJobs = useMemo(() => {
    const map = new Map<string, { name: string; hosts: Set<string>; failed: boolean }>()
    for (const item of bucketItems) {
      if (item.kind !== 'job') continue
      const cur = map.get(item.name) ?? { name: item.name, hosts: new Set<string>(), failed: false }
      if (item.hostId) cur.hosts.add(item.hostId)
      if (item.ok === false) cur.failed = true
      map.set(item.name, cur)
    }
    return [...map.values()]
  }, [bucketItems])
  const liveJobs = jobs.filter((job) => runningJobs.has(job.id))
  // Việc chạy nền: tunnel đang mở + phiên SFTP đang truyền (+ job của app nếu có) — thay cho ô
  // "Job đang chạy" cũ, vì job do app tự chạy hiếm khi có còn tunnel/truyền file thì kéo dài.
  const bgTunnels = officeTunnels(tunnelRules, tunnelStates)
  const sftpTabOf: Record<string, string> = {}
  const hostOfSession: Record<string, string> = {}
  for (const tab of tabs) {
    if (tab.kind !== 'sftp' || !tab.sftpSessionId) continue
    sftpTabOf[tab.sftpSessionId] = tab.id
    if (tab.sftpHostId) hostOfSession[tab.sftpSessionId] = tab.sftpHostId
  }
  const bgTransfers = officeTransfers(queues, hostOfSession)
  const bgCount = bgTunnels.length + bgTransfers.length + liveJobs.length

  // Chi tiết máy nằm ở cột phải: đang phóng rộng (ẩn cột đó) mà bấm một máy thì phải hiện lại cột
  const pickHost = (hostId: string): void => {
    setSelected((cur) => (cur === hostId ? null : hostId))
    if (wide && selected !== hostId) toggleWide()
  }
  const toggleWide = (): void => {
    setWide(!wide)
    localStorage.setItem(WIDE_KEY, wide ? '0' : '1')
  }
  const pickGroup = (key: string): void => {
    if (onPickGroup) {
      onPickGroup(key)
      return
    }
    setGroupFilter((cur) => (cur === key ? null : key))
    setSelected(null)
    setShowAllHosts(false)
  }

  /** Một dòng trạng thái của máy, dùng chung cho thẻ host và danh sách nhóm ở cột phải. */
  const deskStatus = (desk: OfficeDesk): { text: string; color: string } => {
    const online = replay ? undefined : onlineOf(desk.host.id)
    const kindsHere = KINDS.filter((kind) => desk.actors.some((a) => a.kind === kind))
    const text = desk.alert
      ? t(replay ? 'office.alertPast' : desk.alert === 'critical' ? 'office.hostCritical' : 'office.hostWarning')
      : kindsHere.length > 0
        ? kindsHere.map((kind) => t(kind === 'you' ? 'office.hostYou' : kind === 'ai' ? 'office.hostAi' : replay ? 'office.hostJobPast' : 'office.hostJob')).join(' · ')
        : online === true
          ? t('office.hostOnline')
          : online === false
            ? t('office.hostOffline')
            : t('office.hostIdle')
    const color =
      desk.alert === 'critical' ? 'text-danger' : desk.alert === 'warning' ? 'text-warning' : kindsHere.length > 0 || online === true ? 'text-success' : online === false ? 'text-danger' : 'text-subtle'
    return { text, color }
  }

  const itemRow = (item: OfficeHistoryItem, withHost: boolean) => (
    <li key={item.id} className="ui-row border-edge bg-input rounded border px-2 py-1">
      <div className="flex items-center gap-1.5">
        <Figure kind={item.kind} state={item.ok === false ? 'error' : 'working'} size={14} />
        <span className="text-subtle shrink-0 font-mono text-[10px] tabular-nums">{clock(item.ts, true)}</span>
        <span className="text-muted min-w-0 flex-1 truncate text-[10px]">
          {item.name || t(item.source === 'connect' ? 'office.srcConnect' : 'office.srcYou')}
          {withHost && item.hostId ? ` · ${hostLabel(item.hostId)}` : ''}
        </span>
        {item.ok !== null && <span className={`shrink-0 text-[10px] ${item.ok ? 'text-success' : 'text-danger'}`}>{item.ok ? '✓' : '✗'}</span>}
      </div>
      <code className={`mt-0.5 block font-mono text-[10px] break-all ${item.ok === false ? 'text-danger' : 'text-content'}`}>{item.text}</code>
      {item.detail && <p className="text-subtle mt-0.5 text-[10px] leading-snug break-words">{item.detail}</p>}
    </li>
  )

  const feedRow = (item: OfficeFeedItem) => {
    const isEvent = item.kind === 'alert' || item.kind === 'recover'
    const title = isEvent ? item.name : item.kind === 'job' ? item.name || t('office.pastJobUnnamed', { n: 1 }) : item.name
    const text = item.kind === 'job' ? t('office.feedJobHosts', { text: item.text }) : item.text
    return (
      <li key={item.id}>
        <button
          type="button"
          disabled={!item.hostId}
          onClick={() => item.hostId && setSelected(item.hostId)}
          className="ui-row border-edge bg-input enabled:hover:bg-hover w-full rounded border px-2 py-1 text-left enabled:cursor-pointer"
        >
          <div className="flex items-center gap-1.5">
            {isEvent ? (
              <span className={`inline-block size-2 shrink-0 rounded-full ${item.kind === 'alert' ? 'bg-danger' : 'bg-success'}`} />
            ) : (
              <Figure kind={item.kind as OfficeActorKind} state={item.ok === false ? 'error' : item.ok === null ? 'waiting' : 'working'} size={14} />
            )}
            <span className="text-subtle shrink-0 font-mono text-[10px] tabular-nums">{clock(item.ts)}</span>
            <span className={`min-w-0 flex-1 truncate text-[11px] ${item.kind === 'alert' ? 'text-danger' : 'text-content'}`}>
              {isEvent ? `${t(item.kind === 'alert' ? 'office.feedAlert' : 'office.feedRecover')}: ${title}` : title}
            </span>
            {!isEvent && item.ok !== null && <span className={`shrink-0 text-[10px] ${item.ok ? 'text-success' : 'text-danger'}`}>{item.ok ? '✓' : '✗'}</span>}
            {!isEvent && item.ok === null && <span className="text-warning shrink-0 text-[10px]">{t('office.agentWaiting')}</span>}
          </div>
          {(text || item.hostId) && (
            <div className="text-muted mt-0.5 truncate font-mono text-[10px]">
              {item.hostId ? `${hostLabel(item.hostId)}${text ? ' · ' : ''}` : ''}
              {text}
            </div>
          )}
        </button>
      </li>
    )
  }

  const summary = replay
    ? t('office.replayBanner')
    : totalPeople === 0 && bgCount === 0
      ? t('office.summaryIdle')
      : t('office.summaryBusy', { you: floor.counts.you, ai: agents.length, job: bgCount, hosts: busyHosts })

  return (
    // Bản tổng quan nằm trong trang Home: trang đó tự cuộn và tự canh lề
    <div className={overview ? '@container' : '@container flex min-h-0 flex-1 flex-col overflow-y-auto'}>
      <div className={`flex flex-col ${overview ? 'gap-2' : 'gap-3 p-4'}`}>
        {/* ════ Chế độ + câu tóm tắt ════ */}
        {overview ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="text-subtle text-[10px] font-semibold tracking-wider uppercase">🏢 {t('office.homeTitle')}</h2>
            <p className="text-muted min-w-0 flex-1 text-xs">{summary}</p>
            {onOpenFull && (
              <button type="button" className="text-accent shrink-0 cursor-pointer text-[11px] hover:underline" onClick={onOpenFull}>
                {t('office.homeOpenFull')} →
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="ui-seg border-edge flex overflow-hidden rounded border text-xs" role="tablist">
              {(['live', 'replay'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => pickMode(m)}
                  className={`cursor-pointer px-3 py-1 ${mode === m ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                >
                  {t(m === 'live' ? 'office.modeLive' : 'office.modeReplay')}
                </button>
              ))}
            </div>
            <p className={`min-w-0 flex-1 text-xs ${replay ? 'text-warning font-medium' : 'text-muted'}`}>{summary}</p>
          </div>
        )}

        {/* ════ Thẻ đếm ════ */}
        <div className="flex flex-wrap gap-2 [&>*]:flex-auto">
          <StatCard value={floor.rooms.length} label={t('office.statGroups')} />
          <StatCard value={hosts.length} label={t('office.statHosts')} />
          {replay ? (
            <StatCard value="—" label={t('office.statOnline')} sub={t('office.statLiveOnly')} tone="muted" />
          ) : watcherOn ? (
            <StatCard value={onlineCount} label={t('office.statOnline')} sub={t('office.statOnlineOf', { n: watched })} tone={watched > 0 && onlineCount === watched ? 'success' : undefined} />
          ) : (
            <StatCard value="—" label={t('office.statOnline')} sub={t('office.statOnlineOff')} tone="muted" />
          )}
          <StatCard value={floor.counts.you} label={t(replay ? 'office.statYouPast' : 'office.statYou')}>
            <StatIcon src={statYouUrl} />
          </StatCard>
          <StatCard value={agents.length} label={t(replay ? 'office.statAiPast' : 'office.statAi')}>
            <StatIcon src={statAiUrl} />
          </StatCard>
          <StatCard value={replay ? pastJobs.length : bgCount} label={t(replay ? 'office.statJobPast' : 'office.statBg')}>
            <StatIcon src={statJobUrl} />
          </StatCard>
          <StatCard
            value={floor.alerts}
            label={t('office.statAlerts')}
            sub={t(floor.alerts > 0 ? (replay ? 'office.statAlertsPast' : 'office.statAlertsSome') : 'office.statAlertsNone')}
            tone={floor.alerts > 0 ? 'danger' : 'success'}
          />
        </div>

        {/* ════ Thanh thời gian (xem lại) ════ */}
        {replay && (
          <div className="ui-row border-warning/50 bg-input rounded border px-3 py-2" style={toneStyle('warning')}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {bucket && (
                <span className="text-content text-xs font-medium tabular-nums">
                  {dayClock(bucket.from)} – {clock(bucket.to)}
                </span>
              )}
              {history && <span className="text-muted text-[11px]">{history.items.length === 0 ? t('office.replayEmpty') : t('office.replayCount', { n: bucketItems.length })}</span>}
              <div className="ui-seg border-edge ml-auto flex overflow-hidden rounded border text-[11px]">
                {RANGES.map((r) => (
                  <button
                    key={r.ms}
                    type="button"
                    aria-pressed={rangeMs === r.ms}
                    onClick={() => {
                      setRangeMs(r.ms)
                      void loadHistory(r.ms)
                    }}
                    className={`cursor-pointer px-2 py-0.5 ${rangeMs === r.ms ? 'bg-accent-soft/60 text-accent-fg' : 'text-muted hover:bg-hover'}`}
                  >
                    {t(r.key)}
                  </button>
                ))}
              </div>
              <Button className="!px-2 !py-0.5 !text-xs" disabled={bucketIdx <= 0} onClick={() => setBucketIdx((i) => Math.max(0, i - 1))} title={t('office.replayPrev')}>
                ◀
              </Button>
              <Button className="!px-2 !py-0.5 !text-xs" disabled={bucketIdx >= buckets.length - 1} onClick={() => setBucketIdx((i) => Math.min(buckets.length - 1, i + 1))} title={t('office.replayNext')}>
                ▶
              </Button>
              <Button className="!px-2 !py-0.5 !text-xs" disabled={histBusy} onClick={() => void loadHistory()} title={t('office.replayReload')}>
                {histBusy ? '…' : '↻'}
              </Button>
            </div>

            {histError && <p className="text-danger mb-2 text-xs">{histError}</p>}
            {!history && <p className="text-subtle py-4 text-center text-xs">{histBusy ? t('office.replayLoading') : ''}</p>}

            {history && (
              <>
                {/* Mỗi cột = một ô thời gian, chồng theo loại. Bấm cột để xem lúc đó. */}
                <div className="flex h-14 items-end gap-px" role="group" aria-label={t('office.modeReplay')}>
                  {buckets.map((b, i) => {
                    const total = b.counts.you + b.counts.ai + b.counts.job
                    const on = i === bucketIdx
                    return (
                      <button
                        key={b.from}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setBucketIdx(i)}
                        title={`${dayClock(b.from)} – ${clock(b.to)} · ${t('office.replayCount', { n: total })}`}
                        className={`group relative flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-sm ${on ? 'bg-accent-soft/50' : 'hover:bg-hover'}`}
                      >
                        {b.errors > 0 && <span className="bg-danger absolute top-0 left-1/2 size-1 -translate-x-1/2 rounded-full" />}
                        <span className="flex w-full flex-col-reverse overflow-hidden rounded-sm" style={{ height: total > 0 ? `${Math.max(8, (total / bucketMax) * 82)}%` : 2 }}>
                          {total === 0 ? (
                            <span className="bg-edge h-full w-full" />
                          ) : (
                            KINDS.map((kind) => b.counts[kind] > 0 && <span key={kind} style={{ flex: b.counts[kind], background: KIND_COLOR[kind] }} />)
                          )}
                        </span>
                        <span className={`mt-px h-0.5 w-full rounded-sm ${on ? 'bg-accent' : 'bg-transparent'}`} />
                      </button>
                    )
                  })}
                </div>
                <div className="text-subtle mt-0.5 flex justify-between text-[10px] tabular-nums">
                  <span>{dayClock(history.from)}</span>
                  <span>{dayClock(history.to)}</span>
                </div>
              </>
            )}
          </div>
        )}

        {hosts.length === 0 ? (
          <p className="text-subtle border-edge rounded border px-3 py-10 text-center text-xs">{t('office.noHosts')}</p>
        ) : (
          <>
            {/* ════ Sơ đồ đảo + cột bên ════ */}
            {/* Dashboard: cột bên chỉ đứng cạnh khi đủ rộng (@6xl), hẹp hơn thì dải đảo phải lấy trọn bề ngang.
                Tab đầy đủ: cột nhóm · phòng · chi tiết; hẹp thì bỏ cột nhóm trước. */}
            <div
              className={`grid ${
                overview
                  ? 'gap-2 @6xl:grid-cols-[minmax(0,1fr)_340px]'
                  : wide
                    ? 'gap-3'
                    : 'gap-3 @4xl:grid-cols-[minmax(0,1fr)_280px] @6xl:grid-cols-[200px_minmax(0,1fr)_300px]'
              }`}
            >
              {overview ? (
                <Surface as="section" tone="violet" className="min-w-0 p-2">
                  <IslandMap
                    rooms={floor.rooms}
                    lobby={floor.lobby}
                    people={totalPeople}
                    selected={selected}
                    groupFilter={pickedGroup}
                    animate={!reducedMotion}
                    onPickGroup={pickGroup}
                    onPickHost={pickHost}
                    describe={describe}
                  />
                </Surface>
              ) : (
                <>
                  {!wide && (
                    <div className="hidden min-w-0 @6xl:block">
                      <OfficeGroupList rooms={floor.rooms} colorOf={(i) => floor.rooms[i]?.color ?? ISLAND_COLORS[i % ISLAND_COLORS.length]!} picked={groupFilter} onPick={pickGroup} />
                    </div>
                  )}
                  <Surface as="section" tone="violet" className="min-w-0 self-start p-1.5">
                    <OfficeRoomScene
                      rooms={floor.rooms}
                      lobby={floor.lobby}
                      selected={selected}
                      groupFilter={groupFilter}
                      animate={!reducedMotion}
                      onlineOf={(id) => (replay ? undefined : onlineOf(id))}
                      onPickGroup={pickGroup}
                      onPickHost={pickHost}
                      describe={describe}
                      wide={wide}
                      onWide={toggleWide}
                    />
                  </Surface>
                </>
              )}

              {(overview || !wide) && (
              <Surface as="aside" tone="blue" className={`flex min-w-0 flex-col ${overview ? 'max-h-[150px] @6xl:max-h-none @6xl:min-h-[176px]' : 'max-h-[520px] @4xl:max-h-none @4xl:min-h-[320px]'}`}>
                <header className="ui-card-head flex items-center gap-2 px-3 py-1.5">
                  {selectedDesk ? (
                    <>
                      <ServerIcon live={selectedDesk.actors.length > 0} size={16} />
                      <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{selectedDesk.host.label}</span>
                      <button type="button" className="text-muted hover:text-content cursor-pointer text-xs" onClick={() => setSelected(null)} title={t('office.detailClose')}>
                        ✕
                      </button>
                    </>
                  ) : asideRoom ? (
                    <>
                      <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{asideRoom.name || t('office.ungrouped')}</span>
                      <span className="text-subtle shrink-0 text-[11px] tabular-nums">{t('office.islandHosts', { n: asideRoom.desks.length })}</span>
                      <button type="button" className="text-muted hover:text-content cursor-pointer text-xs" onClick={() => setGroupFilter(null)} title={t('office.filterGroupClear')}>
                        ✕
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="text-content text-xs font-medium">{t(replay ? 'office.replayAllItems' : 'office.feedTitle')}</span>
                      {replay && <span className="text-subtle ml-auto text-[11px] tabular-nums">{listed.length}</span>}
                    </>
                  )}
                </header>
                {/* Cột bên cao theo sơ đồ: nội dung dài thì cuộn trong cột, không đẩy trang */}
                <div className={`relative min-h-0 flex-1 ${overview ? 'flex flex-col' : ''}`}>
                  <div className={`overflow-y-auto p-2.5 ${overview ? 'min-h-0 @6xl:absolute @6xl:inset-0' : '@4xl:absolute @4xl:inset-0'}`}>
                    {selectedDesk && (
                      <>
                        <p className="text-subtle mb-2 text-[11px]">{groupName(selectedDesk) || t('office.ungrouped')}</p>

                        {selectedDesk.alert && (
                          <div
                            className={`ui-row mb-2 rounded border px-2.5 py-1.5 text-[11px] ${selectedDesk.alert === 'critical' ? 'border-danger/60 text-danger' : 'border-warning/60 text-warning'}`}
                            style={toneStyle(selectedDesk.alert === 'critical' ? 'danger' : 'warning')}
                          >
                            {t(replay ? 'office.alertPast' : selectedDesk.alert === 'critical' ? 'office.alertCritical' : 'office.alertWarning')}
                            <button type="button" className="ml-2 cursor-pointer underline" onClick={() => useTabsStore.getState().openToolTab('notifications')}>
                              {t('office.openNotifications')}
                            </button>
                          </div>
                        )}

                        {selectedDesk.actors.length === 0 ? (
                          <p className="text-subtle mb-2 text-xs">{t(replay ? 'office.replayDeskNone' : 'office.deskEmpty')}</p>
                        ) : (
                          <ul className="mb-2 flex flex-col gap-1.5">
                            {selectedDesk.actors.map((actor) => (
                              <li key={actor.id} className="ui-row border-edge bg-input rounded border px-2.5 py-1.5">
                                <div className="flex items-center gap-2">
                                  <ActorFigure actor={actor} />
                                  <span className={`min-w-0 flex-1 text-[11px] leading-snug ${actor.state === 'error' ? 'text-danger' : 'text-content'}`}>{describe(actor)}</span>
                                  {!replay && actor.kind === 'you' && actor.tabId && (
                                    <button type="button" className="text-accent-fg shrink-0 cursor-pointer text-[11px] underline" onClick={() => useTabsStore.getState().setActive(actor.tabId!)}>
                                      {t('office.goTab')}
                                    </button>
                                  )}
                                </div>
                                {/* Xem lại: từng việc đã có ở danh sách bên dưới, không lặp lại lệnh ở đây */}
                                {!replay && actor.command && <code className="text-muted mt-1 block font-mono text-[10px] break-all">{actor.command}</code>}
                                {!replay && actor.detail && <p className="text-subtle mt-1 text-[10px] leading-snug break-words">{actor.detail}</p>}
                              </li>
                            ))}
                          </ul>
                        )}

                        {!replay && selectedDesk.host.protocol === 'ssh' && (
                          <Button className="!px-2.5 !py-1 !text-xs" onClick={() => void useTabsStore.getState().openSsh(selectedDesk.host.id)}>
                            {t('office.openTerminal')}
                          </Button>
                        )}
                        {replay && <div className="text-subtle mt-3 mb-1.5 text-[10px] font-semibold tracking-wider uppercase">{t('office.replayDeskItems')}</div>}
                      </>
                    )}

                    {/* Đang chọn một nhóm: mọi máy của nhóm, kể cả máy không đủ chỗ vẽ trong phòng */}
                    {asideRoom && (
                      <>
                        <ul className="mb-3 flex flex-col gap-1">
                          {asideRoom.desks.map((desk) => {
                            const status = deskStatus(desk)
                            const ai = desk.actors.find((a) => a.kind === 'ai')
                            const face = ai ? agentAvatar(ai.name) : desk.actors.some((a) => a.kind === 'you') ? statYouUrl : desk.actors.length > 0 ? statJobUrl : null
                            return (
                              <li key={desk.host.id}>
                                <button
                                  type="button"
                                  onClick={() => pickHost(desk.host.id)}
                                  className="ui-row border-edge bg-input hover:bg-hover flex w-full cursor-pointer items-center gap-2.5 rounded border px-2 py-1.5 text-left"
                                >
                                  <span className="flex size-8 shrink-0 items-center justify-center">
                                    {face ? <img src={face} alt="" className="size-8 object-contain" draggable={false} /> : <ServerIcon live={status.color === 'text-success'} size={18} />}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="text-content block truncate text-xs font-medium">{desk.host.label}</span>
                                    <span className={`block truncate text-[10px] ${status.color}`}>{status.text}</span>
                                  </span>
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                        <div className="text-subtle mb-1.5 text-[10px] font-semibold tracking-wider uppercase">{t(replay ? 'office.replayAllItems' : 'office.feedTitle')}</div>
                      </>
                    )}

                    {replay &&
                      (listed.length === 0 ? (
                        <p className="text-subtle text-xs leading-relaxed">{history ? t(selectedDesk ? 'office.replayDeskNone' : 'office.replayBucketNone') : ''}</p>
                      ) : (
                        <>
                          <ul className="flex flex-col gap-1">{listedShown.map((item) => itemRow(item, !selectedDesk))}</ul>
                          {listed.length > listedShown.length && <p className="text-subtle mt-1.5 text-[10px]">{t('office.replayMore', { n: listed.length - listedShown.length })}</p>}
                        </>
                      ))}

                    {!replay && !selectedDesk && (groupFeed.length === 0 ? <p className="text-subtle text-xs leading-relaxed">{t('office.feedEmpty')}</p> : <ul className="flex flex-col gap-1">{groupFeed.map(feedRow)}</ul>)}
                  </div>
                </div>
              </Surface>
              )}
            </div>

            {/* ════ Agent · Job · Tài nguyên ════ (bản tổng quan ở Home dừng ở sơ đồ) */}
            {!overview && (
              <>
                <div className="grid gap-3 @4xl:grid-cols-3">
                  <Card
                    title={replay ? t('office.agentsTitlePast') : t('office.agentsTitle', { n: OFFICE_AGENT_RECENT_MS / 60_000 })}
                    count={cardAgents.length}
                    tone="violet"
                    slant="start"
                  >
                    {cardAgents.length === 0 ? (
                      <p className="text-subtle text-xs leading-relaxed">
                        {replay ? t('office.agentsEmptyPast') : t('office.agentsEmpty', { n: OFFICE_AGENT_RECENT_MS / 60_000 })}
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {cardAgents.map((agent) => {
                          // Agent đã rời: thẻ còn đó nhưng nhạt đi, huy hiệu nói lần gọi cuối cách đây bao lâu
                          const gone = !replay && agent.live === false
                          const mins = agent.lastTs === undefined ? 0 : Math.floor(Math.max(0, now - agent.lastTs) / 60_000)
                          const ago = mins < 1 ? t('office.agentAgoNow') : t('office.agentAgo', { n: mins })
                          const label = replay
                            ? t('office.agentCalls', { n: agent.count })
                            : gone
                              ? agent.state === 'error'
                                ? `${t('office.agentError')} · ${ago}`
                                : ago
                              : t(agent.state === 'error' ? 'office.agentError' : agent.state === 'waiting' ? 'office.agentWaiting' : 'office.agentWorking')
                          const tone: Tone | undefined = agent.state === 'error' ? 'danger' : gone ? undefined : agent.state === 'waiting' ? 'warning' : 'success'
                          return (
                            <li key={agent.name} className="ui-row border-edge bg-input flex gap-2.5 rounded border px-2.5 py-2">
                              <span className="relative shrink-0">
                                <img
                                  src={agentAvatar(agent.name)}
                                  alt=""
                                  width={44}
                                  height={44}
                                  className={`size-11 ${agent.state === 'waiting' ? 'opacity-50' : gone ? 'opacity-60 saturate-50' : ''}`}
                                  draggable={false}
                                />
                                {agent.state === 'error' && <span className="bg-danger border-panel absolute top-0 right-0 size-2.5 rounded-full border" />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className={`min-w-0 flex-1 truncate text-xs font-medium ${gone ? 'text-muted' : 'text-content'}`}>{agent.name}</span>
                                  <StatusPill tone={tone} title={gone && agent.lastTs !== undefined ? clock(agent.lastTs, true) : undefined}>
                                    {label}
                                  </StatusPill>
                                </div>
                                <div className="text-muted mt-0.5 truncate text-[11px]">{agent.hostIds.length > 0 ? agent.hostIds.map(hostLabel).join(', ') : t('office.agentFleet')}</div>
                                {(agent.command || agent.tool) && <code className="text-subtle mt-0.5 block truncate font-mono text-[10px]">{agent.command ?? agent.tool}</code>}
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </Card>

                  <Card title={t(replay ? 'office.jobsTitlePast' : 'office.bgTitle')} count={replay ? pastJobs.length : bgCount} tone="cyan" slant="middle">
                    {replay ? (
                      pastJobs.length === 0 ? (
                        <p className="text-subtle text-xs leading-relaxed">{t('office.jobsEmptyPast')}</p>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {pastJobs.map((job) => (
                            <li key={job.name} className="ui-row border-edge bg-input flex items-center gap-2.5 rounded border px-2.5 py-2">
                              <Figure kind="job" state={job.failed ? 'error' : 'working'} size={24} />
                              <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{job.name || t('office.pastJobUnnamed', { n: 1 })}</span>
                              <span className="text-muted shrink-0 text-[11px]">{t('office.islandHosts', { n: job.hosts.size })}</span>
                            </li>
                          ))}
                        </ul>
                      )
                    ) : bgCount === 0 ? (
                      <p className="text-subtle text-xs leading-relaxed">{t('office.bgEmpty')}</p>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {/* Truyền file: bấm để sang tab SFTP của phiên đó */}
                        {bgTransfers.map((tr) => (
                          <li key={tr.sessionId}>
                            <button
                              type="button"
                              className="ui-row border-edge bg-input hover:border-accent/50 w-full cursor-pointer rounded border px-2.5 py-2 text-left"
                              onClick={() => {
                                const tabId = sftpTabOf[tr.sessionId]
                                if (tabId) useTabsStore.getState().setActive(tabId)
                              }}
                            >
                              <div className="flex items-center gap-2.5">
                                <span className="text-accent shrink-0">
                                  <NavGlyph id="sftp" size={18} />
                                </span>
                                <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{tr.hostId ? hostLabel(tr.hostId) : 'SFTP'}</span>
                                <span className="text-muted shrink-0 text-[11px] tabular-nums">{t('office.bgFiles', { n: tr.files })}</span>
                              </div>
                              <div className="bg-app mt-2 h-1.5 overflow-hidden rounded-full">
                                {tr.pct !== null && <div className="ui-progress bg-accent h-full rounded-full" style={{ width: `${tr.pct}%` }} />}
                              </div>
                              <div className="text-subtle mt-1 flex flex-wrap gap-x-3 text-[10px] tabular-nums">
                                {tr.bytesPerSec > 0 && <span>{fmtRate(tr.bytesPerSec)}</span>}
                                {tr.failed > 0 && <span className="text-danger">{t('office.bgFailed', { n: tr.failed })}</span>}
                                <span className="ml-auto">
                                  {tr.pct !== null ? `${tr.pct}%` : ''}
                                  {tr.etaMs !== null ? ` · ${t('office.bgEta', { time: span(tr.etaMs) })}` : ''}
                                </span>
                              </div>
                            </button>
                          </li>
                        ))}
                        {/* Tunnel: bấm để mở hộp Tunnels */}
                        {bgTunnels.map((tun) => (
                          <li key={tun.id}>
                            <button
                              type="button"
                              className="ui-row border-edge bg-input hover:border-accent/50 flex w-full cursor-pointer items-center gap-2.5 rounded border px-2.5 py-2 text-left"
                              onClick={() => useUiStore.getState().setModal('tunnels')}
                            >
                              <span className={`shrink-0 ${tun.status === 'active' ? 'text-success' : 'text-warning'}`}>
                                <NavGlyph id="tunnels" size={18} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="text-content block truncate text-xs font-medium">
                                  {tun.label || `:${tun.bindPort}`} <span className="text-muted font-normal">· {hostLabel(tun.hostId)}</span>
                                </span>
                                <code className="text-subtle block truncate font-mono text-[10px]">
                                  {tun.type} :{tun.bindPort}
                                  {tun.dest ? ` → ${tun.dest}` : ' (SOCKS)'}
                                </code>
                              </span>
                              {tun.status === 'starting' && <StatusPill tone="warning">{t('office.bgStarting')}</StatusPill>}
                            </button>
                          </li>
                        ))}
                        {liveJobs.map((job) => {
                          const last = latestRuns[job.id]
                          const progress = officeJobProgress(runningSince[job.id] ?? null, last && last.status !== 'skipped' ? last.durationMs : null, now)
                          return (
                            <li key={job.id} className="ui-row border-edge bg-input rounded border px-2.5 py-2">
                              <div className="flex items-center gap-2.5">
                                <Figure kind="job" size={24} />
                                <span className="text-content min-w-0 flex-1 truncate text-xs font-medium">{job.label}</span>
                                <span className="text-muted shrink-0 text-[11px]">{t('office.islandHosts', { n: job.hostIds.length > 0 ? job.hostIds.length : sshHostIds.length })}</span>
                              </div>
                              <div className="bg-app mt-2 h-1.5 overflow-hidden rounded-full">
                                {progress.pct !== null && <div className="h-full rounded-full" style={{ width: `${progress.pct}%`, background: KIND_COLOR.job }} />}
                              </div>
                              <div className="text-subtle mt-1 flex flex-wrap gap-x-3 text-[10px] tabular-nums">
                                {progress.elapsedMs !== null && <span>{t('office.jobElapsed', { time: span(progress.elapsedMs) })}</span>}
                                <span className="ml-auto">
                                  {progress.pct === null
                                    ? t('office.jobNoEstimate')
                                    : progress.remainingMs === null
                                      ? t('office.jobOver')
                                      : t('office.jobRemaining', { time: span(progress.remainingMs), pct: progress.pct })}
                                </span>
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </Card>

                  <Card title={t('office.resTitle')} tone="amber" slant="end">
                    {replay ? (
                      <p className="text-subtle text-xs leading-relaxed">{t('office.resLiveOnly')}</p>
                    ) : !monitorActive || monitoredCount === 0 ? (
                      <>
                        <p className="text-subtle mb-2 text-xs leading-relaxed">{t('office.resOff')}</p>
                        <Button className="!px-2.5 !py-1 !text-xs" onClick={() => useUiStore.getState().setModal('monitor')}>
                          {t('office.resOpen')}
                        </Button>
                      </>
                    ) : resources.hosts === 0 ? (
                      <p className="text-subtle text-xs leading-relaxed">{t('office.resWaiting')}</p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <Meter label={t('office.resCpu')} pct={resources.cpuPct} />
                        <Meter label={t('office.resMem')} pct={resources.memPct} />
                        <Meter label={t('office.resDisk')} pct={resources.diskMaxPct} />
                        {resources.rxKbps !== null && (
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="text-muted w-32 shrink-0 truncate">{t('office.resNet')}</span>
                            <span className="text-content font-mono tabular-nums">
                              ↓ {rate(resources.rxKbps)} · ↑ {rate(resources.txKbps ?? 0)}
                            </span>
                          </div>
                        )}
                        <p className="text-subtle text-[10px] leading-snug">{t('office.resScope', { n: resources.hosts, total: hosts.length })}</p>
                      </div>
                    )}
                  </Card>
                </div>

                {/* ════ Dải thẻ host ════ */}
                <div className="flex flex-wrap items-center gap-2">
                  {FILTERS.filter((f) => !(f.id === 'online' && (replay || !watcherOn))).map((f) => (
                    <FilterPill
                      key={f.id}
                      active={filter === f.id}
                      count={filterCount(f.id)}
                      onClick={() => {
                        setFilter(f.id)
                        setShowAllHosts(false)
                      }}
                    >
                      {t(f.key)}
                    </FilterPill>
                  ))}
                  {filterRoom && (
                    <FilterPill active onClick={() => setGroupFilter(null)} title={t('office.filterGroupClear')}>
                      {t('office.filterGroup', { name: filterRoom.name || t('office.ungrouped') })} ✕
                    </FilterPill>
                  )}
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('office.searchPh')}
                    className="ui-input border-edge bg-input text-content placeholder:text-subtle ml-auto w-56 rounded border px-2.5 py-1 text-xs outline-none focus:border-[var(--c-accent)]"
                  />
                </div>

                {visibleDesks.length === 0 ? (
                  <p className="text-subtle border-edge rounded border px-3 py-6 text-center text-xs">{t('office.hostsNone')}</p>
                ) : (
                  <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
                    {shownDesks.map((desk) => {
                      const on = selected === desk.host.id
                      const online = replay ? undefined : onlineOf(desk.host.id)
                      const monitor = replay ? undefined : monitorData[desk.host.id]
                      const sample = monitor?.sample?.ok ? monitor.sample : null
                      const status = deskStatus(desk)
                      const live = desk.actors.length > 0 || online === true
                      // Màu thẻ (theme Neon) = màu đảo của nhóm trên sơ đồ; có cảnh báo thì màu cảnh báo
                      const hue = desk.alert === 'critical' ? 'var(--c-danger)' : desk.alert === 'warning' ? 'var(--c-warning)' : (deskColor.get(desk.host.id) ?? 'var(--c-accent)')
                      return (
                        // Lớp bọc giữ quầng sáng: thẻ Neon bị clip-path vát góc nên tự nó không có bóng được
                        <div key={desk.host.id} className="ui-host-wrap flex min-w-0" style={{ ['--tone' as string]: hue } as CSSProperties}>
                        <button
                          type="button"
                          aria-pressed={on}
                          data-office-desk={desk.host.id}
                          onClick={() => pickHost(desk.host.id)}
                          className={`ui-host ${desk.alert ? 'ui-host-alert' : ''} bg-panel hover:bg-hover flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded border px-2.5 py-2 text-left ${
                            on ? 'border-accent' : desk.alert === 'critical' ? 'border-danger' : desk.alert === 'warning' ? 'border-warning' : 'border-edge'
                          }`}
                        >
                          {/* Neon: icon chồng máy lớn nằm bên trái thẻ (CSS chừa chỗ); theme khác giữ icon nhỏ cạnh tên */}
                          <ServerStack live={live} />
                          <div className="flex items-center gap-2">
                            <span className="ui-classic-only">
                              <ServerIcon live={live} size={18} />
                            </span>
                            <span
                              className={`ui-neon-only size-1.5 shrink-0 rounded-full ${desk.alert === 'critical' || online === false ? 'bg-danger' : desk.alert === 'warning' ? 'bg-warning' : live ? 'bg-success' : 'bg-subtle'}`}
                            />
                            <span className={`min-w-0 flex-1 truncate text-xs font-medium ${desk.actors.length > 0 || desk.alert ? 'text-content' : 'text-muted'}`}>{desk.host.label}</span>
                            <span className="flex shrink-0 items-center gap-0.5">
                              {desk.actors.slice(0, SEATS_SHOWN).map((actor) => (
                                <ActorFigure key={actor.id} actor={actor} size={14} />
                              ))}
                              {desk.actors.length > SEATS_SHOWN && <span className="text-subtle text-[9px]">+{desk.actors.length - SEATS_SHOWN}</span>}
                            </span>
                          </div>
                          <div
                            className={`ui-host-status truncate text-[10px] ${status.color}`}
                          >
                            {status.text}
                          </div>
                          {/* Số đo chỉ có ở máy đang bật Monitoring; máy khác để trống chứ không vẽ số giả */}
                          {sample && (
                            <>
                              <Spark values={monitor!.loadHistory} />
                              <div className="text-muted flex justify-between font-mono text-[10px] tabular-nums">
                                <span>CPU {sample.cpuPct === null ? '—' : `${Math.round(sample.cpuPct)}%`}</span>
                                <span>RAM {sample.memUsedPct === null ? '—' : `${Math.round(sample.memUsedPct)}%`}</span>
                              </div>
                            </>
                          )}
                        </button>
                        </div>
                      )
                    })}
                  </div>
                )}
                {visibleDesks.length > shownDesks.length && (
                  <button type="button" className="text-accent-fg cursor-pointer self-start text-xs underline" onClick={() => setShowAllHosts(true)}>
                    {t('office.hostsShowAll', { n: visibleDesks.length })}
                  </button>
                )}
              </>
            )}
          </>
        )}

        {!overview && <p className="text-subtle max-w-5xl text-[10px] leading-relaxed">{t(replay ? 'office.replayNote' : 'office.note')}</p>}
      </div>
    </div>
  )
}

/** Byte/giây → chuỗi gọn: 850 KB/s, 12.3 MB/s. */
function fmtRate(bytesPerSec: number): string {
  if (bytesPerSec >= 1_048_576) return `${(bytesPerSec / 1_048_576).toFixed(1)} MB/s`
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`
  return `${Math.round(bytesPerSec)} B/s`
}
