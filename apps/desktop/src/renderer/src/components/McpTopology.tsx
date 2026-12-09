import type { McpHostAccess } from '@infra/shared'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { DiagramCaption as Caption, ServerIcon } from './diagram'

/**
 * Sơ đồ "MCP đang hoạt động thế nào": AI bên ngoài → máy tính MCP (máy này) → các host đang
 * chia sẻ. Thuần trình bày — không tự gọi IPC, mọi thứ đi qua props, nên `McpPanel` vẫn là nơi
 * duy nhất giữ state.
 *
 * Hình học cố định (không đo DOM): sơ đồ cao đúng `height` px, cột server gồm các hàng cao `ROW`
 * xếp giữa theo chiều dọc, nên toạ độ y của từng đường nối tính được bằng số học. SVG đường nối
 * dùng `preserveAspectRatio="none"` (trục x co giãn theo bề rộng cột, trục y = px thật) cùng
 * `vector-effect: non-scaling-stroke` để nét không bị kéo dẹt.
 */

export interface McpTopologyNode {
  id: string
  label: string
  /** Dòng phụ: nhóm · giao thức. */
  sub: string
  access: Exclude<McpHostAccess, 'hidden'>
  /** AI vừa gọi tới host này — đường nối sáng lên một nhịp. */
  pulsing: boolean
  /** Số lời gọi tới host theo từng khoảng trong 1 giờ qua (cũ → mới) — đường nhỏ cạnh tên. */
  spark: number[]
}

/** Đường nhỏ số lời gọi; toàn 0 thì vẽ vạch phẳng mờ (host được chia sẻ nhưng chưa ai gọi). */
function Spark({ values, live }: { values: number[]; live: boolean }) {
  const max = Math.max(1, ...values)
  const w = 46
  const h = 16
  const step = values.length > 1 ? w / (values.length - 1) : w
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${(h - 1 - (v / max) * (h - 3)).toFixed(1)}`).join(' ')
  const any = values.some((v) => v > 0)
  return (
    <svg width={w} height={h} className={`shrink-0 ${any && live ? 'text-accent' : 'text-edge-strong'}`} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

interface Props {
  enabled: boolean
  running: boolean
  busy: boolean
  port: number
  /** Câu trạng thái đầy đủ (đang chạy tại…, cổng bị chiếm…) — hiện dưới máy tính. */
  statusText: string
  /** Tên client đã gọi vào gần đây (mới nhất trước). Rỗng = chưa ai gọi. */
  clients: string[]
  nodes: McpTopologyNode[]
  onToggle: () => void
  onUnshare: (hostId: string) => void
}

const ROW = 40
const PAD_TOP = 34
const PAD_BOTTOM = 46
const MIN_HEIGHT = 320
/** Quá ngần này host thì xếp hai cột — một cột 30 hàng là sơ đồ cao hơn cả màn hình. */
const TWO_COLUMNS_FROM = 11

const LINE_CLASS: Record<McpTopologyNode['access'], string> = {
  data: 'text-muted',
  ask: 'text-accent',
  auto: 'text-warning'
}

const BADGE_CLASS: Record<McpTopologyNode['access'], string> = {
  data: 'border-edge-strong text-muted',
  ask: 'border-accent text-accent',
  auto: 'border-warning text-warning'
}

const BADGE_LABEL: Record<McpTopologyNode['access'], I18nKey> = {
  data: 'mcp.badgeData',
  ask: 'mcp.badgeAsk',
  auto: 'mcp.badgeAuto'
}

function lineClass(node: McpTopologyNode, running: boolean): string {
  if (!running) return 'text-edge-strong link-idle'
  if (node.pulsing) return 'text-success link-flow'
  return `${LINE_CLASS[node.access]} link-flow`
}

/** Cái máy tính = công tắc. Bật và cổng nghe thật thì màn hình sáng; bật mà lỗi thì màn hình đỏ. */
function Computer({ enabled, running, port }: { enabled: boolean; running: boolean; port: number }) {
  const failed = enabled && !running
  const screenFill = running ? 'var(--c-accent)' : failed ? 'var(--c-danger)' : 'var(--c-app)'
  return (
    <svg
      width="168"
      height="132"
      viewBox="0 0 168 132"
      aria-hidden
      className="transition-[filter] duration-300"
      style={{ filter: running ? 'drop-shadow(0 0 16px var(--c-accent))' : failed ? 'drop-shadow(0 0 10px var(--c-danger))' : 'none' }}
    >
      {/* chân + đế */}
      <path d="M72 98 L66 118 H102 L96 98 Z" className="text-edge-strong" fill="currentColor" />
      <rect x="48" y="117" width="72" height="7" rx="3.5" className="text-edge-strong" fill="currentColor" />
      {/* vỏ màn hình */}
      <rect x="6" y="4" width="156" height="96" rx="9" fill="var(--c-elevated)" stroke="var(--c-edge-strong)" strokeWidth="1.5" />
      {/* màn hình */}
      <rect x="14" y="12" width="140" height="74" rx="4" fill={screenFill} opacity={running ? 0.92 : failed ? 0.28 : 1} className="transition-all duration-300" />
      {running ? (
        <g fill="#fff">
          <text x="84" y="50" textAnchor="middle" fontSize="24" fontWeight="700" letterSpacing="2" fontFamily="ui-sans-serif, system-ui, sans-serif">
            MCP
          </text>
          <text x="84" y="70" textAnchor="middle" fontSize="11" opacity="0.9" fontFamily="ui-monospace, monospace">
            127.0.0.1:{port}
          </text>
        </g>
      ) : failed ? (
        <g className="text-danger" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M84 30 L104 66 H64 Z" />
          <path d="M84 43 V54 M84 60 V60.5" />
        </g>
      ) : (
        // Biểu tượng nguồn
        <g className="text-subtle" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round">
          <path d="M73.5 39.5 A15 15 0 1 0 94.5 39.5" />
          <path d="M84 32 V49" />
        </g>
      )}
      {/* đèn nguồn */}
      <circle cx="84" cy="93" r="2.2" className={running ? 'text-success' : failed ? 'text-danger' : 'text-subtle'} fill="currentColor" />
    </svg>
  )
}

export function McpTopology({ enabled, running, busy, port, statusText, clients, nodes, onToggle, onUnshare }: Props) {
  const t = useT()
  const cols = nodes.length >= TWO_COLUMNS_FROM ? 2 : 1
  const rows = Math.max(1, Math.ceil(nodes.length / cols))
  const height = Math.max(MIN_HEIGHT, rows * ROW + PAD_TOP + PAD_BOTTOM)
  // Khối server xếp giữa phần còn lại sau khi trừ lề trên/dưới → y giữa hàng thứ i
  const blockTop = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM - rows * ROW) / 2
  const centerY = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) / 2
  const rowY = (row: number): number => blockTop + row * ROW + ROW / 2
  const failed = enabled && !running
  const anyPulse = running && nodes.some((node) => node.pulsing)

  return (
    <div className="overflow-x-auto">
      <div className="relative flex min-w-[720px] items-stretch" style={{ height }}>
        {/* ── AI bên ngoài ── */}
        <div className="relative flex w-40 shrink-0 flex-col justify-center gap-2" style={{ paddingTop: PAD_TOP, paddingBottom: PAD_BOTTOM }}>
          <Caption>{t('mcp.diagClients')}</Caption>
          {clients.length === 0 ? (
            <div className="border-edge-strong text-subtle rounded-lg border border-dashed px-3 py-2 text-center text-[11px] leading-relaxed">
              Claude Code · Codex
              <br />
              Claude Desktop
              <div className="mt-1 text-[10px]">{t('mcp.diagClientsIdle')}</div>
            </div>
          ) : (
            clients.map((client) => (
              <div
                key={client}
                title={client}
                className={`bg-elevated flex items-center gap-2 rounded-lg border px-3 py-2 ${running ? 'border-accent text-content' : 'border-edge text-muted'}`}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" className="text-accent shrink-0" aria-hidden>
                  <path d="M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z" fill="currentColor" />
                </svg>
                <span className="min-w-0 truncate text-xs">{client}</span>
              </div>
            ))
          )}
        </div>

        {/* ── đường vào: HTTP trên loopback + token ── */}
        <div className="relative w-28 shrink-0">
          <div className="absolute inset-x-0 flex flex-col items-center" style={{ top: centerY - 22 }}>
            <span className="text-muted text-[10px]">{t('mcp.diagLinkIn')}</span>
            <svg width="100%" height="8" className={`my-1 ${running ? (anyPulse ? 'text-success link-flow' : 'text-accent link-flow') : 'text-edge-strong link-idle'}`} aria-hidden>
              <line x1="0" y1="4" x2="100%" y2="4" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            <span className="text-subtle font-mono text-[10px]">127.0.0.1:{port}</span>
          </div>
        </div>

        {/* ── máy tính MCP = công tắc ── */}
        <div className="relative w-44 shrink-0">
          <Caption>{t('mcp.diagThisPc')}</Caption>
          <div className="absolute inset-x-0 flex flex-col items-center" style={{ top: centerY - 58 }}>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('mcp.enable')}
              title={enabled ? t('mcp.powerOff') : t('mcp.powerOn')}
              disabled={busy}
              onClick={onToggle}
              className="focus-visible:outline-accent cursor-pointer rounded-xl p-1 transition-transform hover:scale-[1.03] focus-visible:outline-2 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
            >
              <Computer enabled={enabled} running={running} port={port} />
            </button>
            <span
              className={`mt-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                running ? 'border-success text-success' : failed ? 'border-danger text-danger' : 'border-edge-strong text-muted'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full bg-current ${running ? 'animate-pulse' : ''}`} />
              {running ? t('mcp.stateOn') : failed ? t('mcp.stateError') : t('mcp.powerOn')}
            </span>
            {failed && <span className="text-danger mt-1 w-56 text-center text-[10px] leading-snug">{statusText}</span>}
          </div>
        </div>

        {/* ── đường ra: mỗi hàng server một đường ── */}
        <div className="relative min-w-14 flex-1">
          {nodes.length > 0 && (
            <>
              <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
                {Array.from({ length: rows }, (_, row) => {
                  const node = nodes[row * cols]!
                  const pulsing = nodes.slice(row * cols, row * cols + cols).some((item) => item.pulsing)
                  const y = rowY(row)
                  return (
                    <path
                      key={node.id}
                      d={`M0 ${centerY} C 55 ${centerY}, 45 ${y}, 100 ${y}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={running && pulsing ? 2.4 : 1.5}
                      vectorEffect="non-scaling-stroke"
                      className={lineClass({ ...node, pulsing }, running)}
                    />
                  )
                })}
              </svg>
              <div className="text-muted absolute inset-x-0 top-2 text-center text-[10px]">{t('mcp.diagLinkOut')}</div>
            </>
          )}
        </div>

        {/* ── host đang chia sẻ ── */}
        <div className="relative shrink-0" style={{ width: cols === 2 ? 532 : 272 }}>
          <Caption>{t('mcp.diagShared', { n: nodes.length })}</Caption>
          {nodes.length === 0 ? (
            <div className="absolute inset-x-0 flex -translate-y-1/2 justify-center" style={{ top: centerY }}>
              <div className="border-edge-strong text-subtle w-52 rounded-lg border border-dashed px-3 py-3 text-center text-[11px] leading-relaxed">{t('mcp.diagEmpty')}</div>
            </div>
          ) : (
            <div
              className="absolute inset-x-0 grid"
              style={{ top: blockTop, gridTemplateColumns: `repeat(${cols}, 256px)`, gridAutoRows: ROW, columnGap: 20, paddingLeft: 0 }}
            >
              {nodes.map((node, index) => (
                <div key={node.id} className="relative flex items-center">
                  {/* cột hai nối tiếp từ ô bên trái, cùng hàng */}
                  {index % cols === 1 && (
                    <svg width="20" height="8" className={`absolute top-1/2 -left-5 -translate-y-1/2 ${lineClass(node, running)}`} aria-hidden>
                      <line x1="0" y1="4" x2="20" y2="4" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                  )}
                  <div
                    className={`bg-elevated flex h-[34px] w-full items-center gap-2 rounded-md border px-2 transition-colors ${
                      running ? (node.pulsing ? 'border-success text-content' : 'border-edge-strong text-content') : 'border-edge text-muted'
                    }`}
                  >
                    <ServerIcon live={running} />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-xs font-medium" title={node.label}>
                        {node.label}
                      </div>
                      {node.sub && <div className="text-subtle truncate text-[10px]">{node.sub}</div>}
                    </div>
                    <span className="flex shrink-0 items-center" title={t('mcp.sparkTitle', { n: node.spark.reduce((a, b) => a + b, 0) })}>
                      <Spark values={node.spark} live={running} />
                    </span>
                    <span className={`shrink-0 rounded border px-1 text-[10px] leading-4 ${BADGE_CLASS[node.access]}`}>{t(BADGE_LABEL[node.access])}</span>
                    <button
                      type="button"
                      title={t('mcp.unshare')}
                      aria-label={`${t('mcp.unshare')}: ${node.label}`}
                      disabled={busy}
                      onClick={() => onUnshare(node.id)}
                      className="text-muted hover:text-danger shrink-0 cursor-pointer rounded px-0.5 text-sm leading-4"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── chú giải ── */}
        <div className="text-subtle absolute inset-x-0 bottom-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px]">
          {(['data', 'ask', 'auto'] as const).map((access) => (
            <span key={access} className="inline-flex items-center gap-1.5">
              <svg width="22" height="6" className={LINE_CLASS[access]} aria-hidden>
                <line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 5" />
              </svg>
              {t(`mcp.access${access === 'data' ? 'Data' : access === 'ask' ? 'Ask' : 'Auto'}` as I18nKey)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
