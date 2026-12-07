import { DatabaseIcon, DiagramCaption, DiagramLinks, type DiagramLink } from './diagram'
import { useT } from '../i18n'

/**
 * Sơ đồ một cụm replication: master bên trái, mỗi replica một đường nối. Độ trễ ghi ngay trên
 * đường; replica gãy (thread dừng, không đọc được) thì đường đỏ và đứng yên.
 *
 * Thuần trình bày: mọi con số và câu chữ đã được `ReplicationModal` tính sẵn (cùng hàm với thẻ
 * chi tiết bên dưới) nên sơ đồ và thẻ không bao giờ nói hai điều khác nhau về cùng một replica.
 */

export type ReplicaTone = 'ok' | 'lag' | 'broken' | 'unknown' | 'none'

export interface ReplicaNode {
  id: string
  label: string
  /** Câu tóm tắt (đồng bộ / trễ 2m / gãy…); rỗng khi chưa đo. */
  headline: string
  /** Chữ trên đường nối: độ trễ, hoặc ký hiệu khi không có số. */
  lagText: string
  tone: ReplicaTone
  /** Trạng thái thread; null = chưa đo hoặc không phải replica. */
  io: boolean | null
  sql: boolean | null
  issues: number
}

const ROW = 64
const PAD_TOP = 34
const PAD_BOTTOM = 12
const MIN_HEIGHT = 170

const LINK: Record<ReplicaTone, string> = {
  ok: 'text-success link-flow',
  lag: 'text-warning link-flow',
  unknown: 'text-accent link-flow',
  broken: 'text-danger link-idle',
  none: 'text-edge-strong link-idle'
}

const BORDER: Record<ReplicaTone, string> = {
  ok: 'border-success/70',
  lag: 'border-warning',
  unknown: 'border-edge-strong',
  broken: 'border-danger',
  none: 'border-edge'
}

const TEXT: Record<ReplicaTone, string> = {
  ok: 'text-success',
  lag: 'text-warning',
  unknown: 'text-muted',
  broken: 'text-danger',
  none: 'text-subtle'
}

function Led({ label, on }: { label: string; on: boolean | null }) {
  return (
    <span className="text-subtle inline-flex items-center gap-1 text-[10px]">
      <span className={`size-1.5 rounded-full ${on === null ? 'bg-edge-strong' : on ? 'bg-success' : 'bg-danger'}`} />
      {label}
    </span>
  )
}

export function ReplicationTopology({
  masterLabel,
  masterPos,
  masterTracked,
  masterError,
  replicas,
  onPick
}: {
  masterLabel: string
  /** `file:pos` của master, rỗng khi chưa đọc được. */
  masterPos: string
  /** false = cụm chỉ theo dõi slave (không có đường tới master). */
  masterTracked: boolean
  masterError: boolean
  replicas: ReplicaNode[]
  onPick: (replicaId: string) => void
}) {
  const t = useT()
  const height = Math.max(MIN_HEIGHT, replicas.length * ROW + PAD_TOP + PAD_BOTTOM)
  const blockTop = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM - replicas.length * ROW) / 2
  const rowY = (row: number): number => blockTop + row * ROW + ROW / 2
  const centerY = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) / 2
  const flowing = replicas.some((replica) => replica.tone === 'ok' || replica.tone === 'lag' || replica.tone === 'unknown')

  const links: DiagramLink[] = replicas.map((replica, row) => ({
    key: replica.id,
    y1: centerY,
    y2: rowY(row),
    className: LINK[replica.tone],
    strokeWidth: replica.tone === 'none' ? 1.4 : 1.8
  }))

  return (
    <div className="overflow-x-auto">
      <div className="ui-panel border-edge bg-panel relative flex min-w-[640px] items-stretch rounded-lg border px-3" style={{ height }}>
        {/* ── master ── */}
        <div className="relative w-60 shrink-0">
          <DiagramCaption>{t('repl.masterLabel')}</DiagramCaption>
          <div className="absolute inset-x-0 -translate-y-1/2" style={{ top: centerY }}>
            <div
              className={`bg-elevated flex items-center gap-3 rounded-lg border px-3 py-2.5 ${
                !masterTracked ? 'border-edge-strong border-dashed' : masterError ? 'border-warning' : flowing ? 'border-accent' : 'border-edge-strong'
              }`}
              style={masterTracked && flowing && !masterError ? { boxShadow: '0 0 14px -4px var(--c-accent)' } : undefined}
            >
              <span className={masterTracked && flowing ? 'text-accent' : 'text-muted'}>
                <DatabaseIcon size={32} />
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="text-content truncate text-sm font-semibold" title={masterLabel}>
                  {masterLabel}
                </div>
                <div className={`truncate font-mono text-[10px] ${masterError ? 'text-warning' : 'text-subtle'}`} title={masterPos}>
                  {!masterTracked ? t('repl.diag.noMaster') : masterPos || '—'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── đường replication + độ trễ ── */}
        <div className="relative min-w-28 flex-1">
          <DiagramLinks height={height} links={links} />
          {replicas.map((replica, row) =>
            replica.lagText ? (
              // Điểm giữa của đường cong nằm đúng (50%, trung bình hai đầu) — xem `DiagramLinks`
              <span
                key={replica.id}
                className={`bg-panel absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border px-1.5 font-mono text-[10px] leading-4 whitespace-nowrap ${BORDER[replica.tone]} ${TEXT[replica.tone]}`}
                style={{ top: (centerY + rowY(row)) / 2 }}
              >
                {replica.lagText}
              </span>
            ) : null
          )}
        </div>

        {/* ── replica ── */}
        <div className="relative w-80 shrink-0">
          <DiagramCaption>{t('repl.diag.replicas', { n: replicas.length })}</DiagramCaption>
          {replicas.map((replica, row) => (
            <div key={replica.id} className="absolute inset-x-0 -translate-y-1/2" style={{ top: rowY(row) }}>
              <button
                type="button"
                title={t('repl.diag.openDetail')}
                onClick={() => onPick(replica.id)}
                className={`bg-elevated hover:bg-hover flex h-[54px] w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-left ${BORDER[replica.tone]}`}
              >
                <span className={TEXT[replica.tone]}>
                  <DatabaseIcon size={26} />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="text-content truncate text-xs font-semibold" title={replica.label}>
                    {replica.label}
                  </div>
                  <div className={`truncate text-[11px] ${TEXT[replica.tone]}`}>{replica.headline || t('repl.notMeasuredYet')}</div>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-0.5">
                  <Led label="IO" on={replica.io} />
                  <Led label="SQL" on={replica.sql} />
                </div>
                {replica.issues > 0 && (
                  <span className={`shrink-0 rounded-full border px-1.5 text-[10px] leading-4 ${BORDER[replica.tone]} ${TEXT[replica.tone]}`}>{replica.issues}</span>
                )}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
