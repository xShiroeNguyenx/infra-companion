import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  METRIC_HISTORY_PRESETS,
  METRIC_TEN_MIN_KEEP_MS,
  checkMetricHistoryRange,
  isLocalMidnight,
  latestMetric,
  markerX,
  maxMetric,
  metricHistoryResolution,
  metricTimeTicks,
  niceAxis,
  toChartMarkers,
  type AppEventDto,
  type ChartMarker,
  type MetricHistoryField,
  type MetricHistoryPointDto,
  type MetricHistoryPreset,
  type MetricHistoryRangeError
} from '@infra/shared'
import { useSettingsStore } from '../stores/settings'
import { Button, Modal } from './ui'
import { HeaderWave } from './HeaderWave'
import { ServerStack } from './ServerStack'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { toneStyle, type Tone } from './surface'
import { useT, type I18nKey } from '../i18n'

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const
const MIN = 60_000
const DAY = 24 * 60 * MIN
const REFRESH_MS = 60_000

/** Màu vạch sự kiện theo tone — biến CSS của theme để đổi màu cùng bảng màu tuỳ chỉnh. */
const TONE_COLOR: Record<ChartMarker['tone'], string> = {
  accent: 'var(--c-accent)',
  warning: 'var(--c-warning)',
  danger: 'var(--c-danger)',
  success: 'var(--c-success)'
}

const PRESETS: readonly { id: MetricHistoryPreset; label: I18nKey }[] = [
  { id: '1h', label: 'monitor.range1h' },
  { id: '6h', label: 'monitor.range6h' },
  { id: '24h', label: 'monitor.range24h' },
  { id: '7d', label: 'monitor.range7d' }
]

interface MetricSpec {
  field: MetricHistoryField
  /** Khoá dịch, hoặc chữ giữ nguyên ở mọi ngôn ngữ (CPU, RAM…). */
  label: { key: I18nKey } | { text: string }
  tone: Tone
  icon: MonGlyphId
  /**
   * Đỉnh trục Y tối thiểu. RAM/Disk = 100 → luôn 0–100% (đổi chậm, giãn trục sẽ phóng một
   * thay đổi 2% lên kín khung). Load/Kết nối vượt được 100 nên trục giãn theo dữ liệu.
   */
  minTop: number
  unit: string
}

const METRICS: readonly MetricSpec[] = [
  { field: 'loadPct', label: { key: 'monitor.historyLoadCard' }, tone: 'pink', icon: 'pulse', minTop: 10, unit: '%' },
  { field: 'cpuPct', label: { text: 'CPU' }, tone: 'blue', icon: 'cpu', minTop: 10, unit: '%' },
  { field: 'stealPct', label: { text: 'CPU steal' }, tone: 'cyan', icon: 'layers', minTop: 4, unit: '%' },
  { field: 'memPct', label: { text: 'RAM' }, tone: 'success', icon: 'ram', minTop: 100, unit: '%' },
  { field: 'diskPct', label: { text: 'Disk' }, tone: 'amber', icon: 'disk', minTop: 100, unit: '%' },
  { field: 'conns', label: { key: 'monitor.metricConn' }, tone: 'violet', icon: 'net', minTop: 10, unit: '' }
]

/** Khoảng đang xem: một mốc có sẵn (tính lùi từ lúc tải) hoặc khoảng tự chọn cố định. */
type Span = { preset: MetricHistoryPreset } | { from: number; to: number }

function spanWindow(span: Span, now: number): { from: number; to: number } {
  if ('preset' in span) return { from: now - METRIC_HISTORY_PRESETS[span.preset], to: now }
  return { from: span.from, to: Math.min(span.to, now) }
}

/** Một lần tải: dữ liệu đi kèm đúng khoảng đã hỏi, để trục X không lệch với điểm khi đang đổi khoảng. */
interface Loaded {
  from: number
  to: number
  res: 1 | 10
  points: MetricHistoryPointDto[]
  events: AppEventDto[]
}

type Status = { tone: 'success' | 'warning' | 'danger'; text: string }

const pad = (n: number): string => String(n).padStart(2, '0')

/** Giá trị cho `<input type="datetime-local">` — giờ địa phương, không kèm múi giờ. */
function toLocalInput(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Chuỗi `datetime-local` không có múi giờ → JS hiểu là giờ địa phương. Rỗng → NaN (= 'invalid'). */
function fromLocalInput(value: string): number {
  return value ? new Date(value).getTime() : Number.NaN
}

function fmtNum(v: number): string {
  return Math.abs(v) >= 10 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(1)
}

function fmtAxis(v: number): string {
  return v >= 1000 ? `${Number((v / 1000).toPrecision(3))}k` : String(v)
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** F32 — Lịch sử metrics một host: thẻ số hiện tại, 6 biểu đồ có trục, sự kiện, ghi chú nhanh, xuất CSV. */
export function MetricsHistoryModal({ hostId, label, onClose }: { hostId: string; label: string; onClose: () => void }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const [span, setSpan] = useState<Span>({ preset: '1h' })
  const [data, setData] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [big, setBig] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [exporting, setExporting] = useState(false)
  const [markerTitle, setMarkerTitle] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [draftFrom, setDraftFrom] = useState('')
  const [draftTo, setDraftTo] = useState('')
  const [rangeErr, setRangeErr] = useState<MetricHistoryRangeError | null>(null)

  useEffect(() => {
    let alive = true
    const load = (): void => {
      const now = Date.now()
      const { from, to } = spanWindow(span, now)
      const res = metricHistoryResolution(from, to, now)
      setLoading(true)
      Promise.all([window.infra.monitor.queryHistory(hostId, from, to, res), window.infra.events.timeline(hostId, from, to)])
        .then(([points, events]) => {
          if (!alive) return
          setData({ from, to, res, points, events })
          setLoadError(null)
        })
        .catch((err: unknown) => {
          if (alive) setLoadError(errText(err))
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    }
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [hostId, span, reloadTick])

  const points = data?.points ?? []
  const hasData = points.length > 0
  const events = data?.events ?? []
  const markers = toChartMarkers(events)
  const from = data?.from ?? 0
  const to = data?.to ?? 1
  const longSpan = to - from > DAY
  const tz = new Date().getTimezoneOffset()
  const timeAxis = metricTimeTicks(from, to, tz, big ? 9 : 6)

  // en: "2:20 PM" thay vì "02:20 PM" cho nhãn trục ngắn lại; vi/ja giữ "09:05" để các mốc thẳng cột
  const hour = locale === 'en-US' ? 'numeric' : '2-digit'
  const fmtTime = (ts: number): string => new Date(ts).toLocaleTimeString(locale, { hour, minute: '2-digit' })
  const fmtDay = (ts: number): string => new Date(ts).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })
  const fmtWhen = (ts: number): string => (longSpan ? `${fmtDay(ts)} ${fmtTime(ts)}` : fmtTime(ts))
  const fmtTick = (ts: number): string => (timeAxis.step >= DAY || isLocalMidnight(ts, tz) ? fmtDay(ts) : fmtTime(ts))
  const metricLabel = (spec: MetricSpec): string => ('key' in spec.label ? t(spec.label.key) : spec.label.text)
  const fmtValue = (spec: MetricSpec, v: number | null): string => (v === null ? '—' : `${fmtNum(v)}${spec.unit}`)

  const pickPreset = (id: MetricHistoryPreset): void => {
    setSpan({ preset: id })
    setCustomOpen(false)
    setRangeErr(null)
  }

  const toggleCustom = (): void => {
    if (customOpen) {
      setCustomOpen(false)
      return
    }
    const w = data ?? spanWindow(span, Date.now())
    setDraftFrom(toLocalInput(w.from))
    setDraftTo(toLocalInput(w.to))
    setRangeErr(null)
    setCustomOpen(true)
  }

  const applyCustom = (e: FormEvent): void => {
    e.preventDefault()
    const f = fromLocalInput(draftFrom)
    const tt = fromLocalInput(draftTo)
    const err = checkMetricHistoryRange(f, tt, Date.now())
    setRangeErr(err)
    if (err) return
    setSpan({ from: f, to: tt })
  }

  const exportCsv = async (): Promise<void> => {
    if (!data) return
    setExporting(true)
    try {
      const r = await window.infra.monitor.exportHistoryCsv(hostId, label, data.from, data.to, data.res)
      if (r.ok) setStatus({ tone: 'success', text: t('monitor.historyExported', { path: r.path }) })
      else if (r.error === 'empty') setStatus({ tone: 'warning', text: t('monitor.historyExportEmpty') })
      else if (r.error === 'failed') setStatus({ tone: 'danger', text: t('monitor.historyExportFailed', { detail: r.detail ?? '' }) })
      // 'canceled': user tự đóng hộp lưu — không có gì để báo
    } catch (err) {
      setStatus({ tone: 'danger', text: t('monitor.historyExportFailed', { detail: errText(err) }) })
    } finally {
      setExporting(false)
    }
  }

  const addMarker = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const title = markerTitle.trim()
    if (!title) return
    try {
      await window.infra.events.addMarker({ hostId, title })
      setMarkerTitle('')
      setReloadTick((n) => n + 1)
    } catch (err) {
      setStatus({ tone: 'danger', text: t('monitor.historyMarkFailed', { detail: errText(err) }) })
    }
  }

  const removeEvent = async (id: number): Promise<void> => {
    try {
      await window.infra.events.remove(id)
      setReloadTick((n) => n + 1)
    } catch (err) {
      setStatus({ tone: 'danger', text: t('monitor.historyMarkFailed', { detail: errText(err) }) })
    }
  }

  const header = (
    <div className="flex items-center gap-4 pr-24">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="trend" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('monitor.historyTitle', { host: label })}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('monitor.historySubtitle')}</div>
      </div>
      <HeaderWave />
      <span className="pointer-events-none absolute top-1/2 right-12 -translate-y-1/2" style={toneStyle('violet')}>
        <ServerStack live className="" size={54} />
      </span>
    </div>
  )

  const footer = (
    <form className="flex items-center gap-2.5" onSubmit={(e) => void addMarker(e)}>
      <label className="ui-well border-edge-strong bg-input focus-within:border-accent flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 py-1.5">
        <MonGlyph id="term" size={16} className="text-subtle shrink-0" />
        <input
          value={markerTitle}
          onChange={(e) => setMarkerTitle(e.target.value)}
          placeholder={t('events.markerPh')}
          className="text-content placeholder-subtle min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <Button type="submit" variant="primary" className="ui-mon-start inline-flex shrink-0 items-center gap-2 px-4" disabled={!markerTitle.trim()}>
        <MonGlyph id="plus" size={15} />
        {t('monitor.markNow')}
      </Button>
    </form>
  )

  const now = Date.now()
  const customApplied = 'from' in span

  return (
    <Modal
      title={t('monitor.historyTitle', { host: label })}
      header={header}
      footer={footer}
      width={big ? 'w-[92vw]' : 'w-[min(1100px,92vw)]'}
      onClose={onClose}
    >
      <div className="@container flex flex-col gap-3 py-1">
        {/* Thanh công cụ: khoảng thời gian bên trái, thao tác bên phải */}
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={'preset' in span && span.preset === p.id}
              onClick={() => pickPreset(p.id)}
              className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs"
            >
              <MonGlyph id="clock" size={13} />
              {t(p.label)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={customApplied}
            aria-expanded={customOpen}
            onClick={toggleCustom}
            className="ui-pill inline-flex min-w-0 items-center gap-1.5 px-3 py-1 text-xs"
          >
            <MonGlyph id="calendar" size={13} />
            <span className="truncate">
              {customApplied ? `${fmtDay(span.from)} ${fmtTime(span.from)} → ${fmtDay(span.to)} ${fmtTime(span.to)}` : t('monitor.rangeCustom')}
            </span>
          </button>
          <span className="flex-1" />
          <IconButton icon="refresh" label={t('monitor.historyRefresh')} spin={loading} onClick={() => setReloadTick((n) => n + 1)} />
          <IconButton icon="download" label={t('monitor.historyExport')} disabled={!hasData || exporting} onClick={() => void exportCsv()} />
          <IconButton icon={big ? 'shrink' : 'expand'} label={big ? t('monitor.historyShrink') : t('monitor.historyExpand')} onClick={() => setBig((b) => !b)} />
        </div>

        {/* noValidate: min/max chỉ để giới hạn lịch chọn ngày. Để Chromium tự kiểm thì nó chặn nút Xem
            bằng tooltip của trình duyệt (theo ngôn ngữ hệ điều hành, không theo app) và câu báo lỗi
            của app không bao giờ hiện — kiểm bằng `checkMetricHistoryRange` cho cả hai đường. */}
        {customOpen && (
          <form noValidate className="ui-card flex flex-wrap items-center gap-2.5 px-3 py-2 text-xs" onSubmit={applyCustom}>
            <label className="text-muted flex items-center gap-1.5">
              {t('monitor.rangeFrom')}
              <input
                type="datetime-local"
                value={draftFrom}
                min={toLocalInput(now - METRIC_TEN_MIN_KEEP_MS)}
                max={toLocalInput(now)}
                onChange={(e) => setDraftFrom(e.target.value)}
                className="ui-field border-edge-strong bg-input text-content focus:border-accent rounded border px-2 py-1 outline-none"
              />
            </label>
            <label className="text-muted flex items-center gap-1.5">
              {t('monitor.rangeTo')}
              <input
                type="datetime-local"
                value={draftTo}
                min={toLocalInput(now - METRIC_TEN_MIN_KEEP_MS)}
                onChange={(e) => setDraftTo(e.target.value)}
                className="ui-field border-edge-strong bg-input text-content focus:border-accent rounded border px-2 py-1 outline-none"
              />
            </label>
            <Button type="submit" variant="primary" className="px-3 py-1 text-xs">
              {t('monitor.rangeApply')}
            </Button>
            {rangeErr && <span className="text-danger">{t(`monitor.rangeErr.${rangeErr}`)}</span>}
          </form>
        )}

        {status && (
          <div className="ui-status flex items-center gap-2 px-3 py-1 text-xs" style={toneStyle(status.tone)}>
            <span className="min-w-0 flex-1 truncate" title={status.text}>
              {status.text}
            </span>
            <button type="button" onClick={() => setStatus(null)} aria-label={t('common.close')} className="shrink-0 opacity-70 hover:opacity-100">
              <MonGlyph id="x" size={12} />
            </button>
          </div>
        )}
        {loadError && (
          <div className="ui-status px-3 py-1 text-xs" style={toneStyle('danger')}>
            {t('monitor.historyLoadFailed', { detail: loadError })}
          </div>
        )}

        {data === null && !loadError && <p className="text-subtle py-10 text-center text-xs">…</p>}
        {data !== null && !hasData && <p className="text-subtle py-10 text-center text-xs leading-relaxed">{t('monitor.historyEmpty')}</p>}

        {hasData && (
          <>
            {/* Số mới nhất + đỉnh trong khoảng, mỗi chỉ số một màu — cùng màu với biểu đồ của nó */}
            <div className="grid grid-cols-2 gap-2.5 @xl:grid-cols-3 @4xl:grid-cols-6">
              {METRICS.map((spec) => {
                const latest = latestMetric(points, spec.field)
                return (
                  <div key={spec.field} className="ui-card flex min-w-0 items-center gap-2.5 px-3 py-2.5" style={toneStyle(spec.tone)}>
                    <span className="ui-mon-tile border-edge bg-input grid size-9 shrink-0 place-items-center rounded-lg border" style={{ color: 'var(--tone)' }}>
                      <MonGlyph id={spec.icon} size={19} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-muted truncate text-[11px]">{metricLabel(spec)}</div>
                      <div className="truncate text-lg leading-tight font-bold tabular-nums" style={{ color: 'color-mix(in srgb, var(--tone) 78%, var(--c-content))' }}>
                        {fmtValue(spec, latest)}
                      </div>
                      <div className="text-subtle truncate text-[10px] tabular-nums">
                        {latest === null ? t('monitor.historyNoValue') : t('monitor.historyPeak', { v: fmtValue(spec, maxMetric(points, spec.field)) })}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className={`grid gap-3 @3xl:grid-cols-2 ${big ? '@6xl:grid-cols-3' : ''}`}>
              {METRICS.filter((spec) => points.some((p) => p[spec.field] !== null)).map((spec) => (
                <HistoryChart
                  key={spec.field}
                  spec={spec}
                  title={metricLabel(spec)}
                  sub={spec.field === 'loadPct' ? t('monitor.loadNorm') : undefined}
                  value={fmtValue(spec, latestMetric(points, spec.field))}
                  points={points}
                  from={from}
                  to={to}
                  resMs={(data?.res ?? 1) * MIN}
                  markers={markers}
                  height={big ? 180 : 120}
                  timeTicks={timeAxis.ticks}
                  fmtTick={fmtTick}
                  fmtWhen={fmtWhen}
                />
              ))}
            </div>

            <p className="text-subtle text-[11px]">{t('monitor.historyRes', { n: data?.res ?? 1 })}</p>
          </>
        )}

        {events.length > 0 && (
          <div className="ui-card px-3 py-2.5">
            <div className="text-subtle mb-1.5 text-[10px] font-semibold tracking-wider uppercase">
              {t('monitor.timeline')} · {events.length}
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {[...events].reverse().map((ev) => {
                const tone = toChartMarkers([ev])[0]?.tone ?? 'accent'
                return (
                  <div key={ev.id} className="group flex items-center gap-2 text-[11px]">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: TONE_COLOR[tone] }} />
                    <span className="text-subtle shrink-0 tabular-nums">{fmtWhen(ev.ts)}</span>
                    <span className="text-muted min-w-0 flex-1 truncate">{ev.title}</span>
                    {ev.kind === 'marker' && (
                      <button
                        type="button"
                        className="text-subtle hover:text-danger shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                        onClick={() => void removeEvent(ev.id)}
                      >
                        <MonGlyph id="x" size={12} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
  spin = false
}: {
  readonly icon: MonGlyphId
  readonly label: string
  readonly onClick: () => void
  readonly disabled?: boolean
  readonly spin?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="ui-pill grid size-8 shrink-0 place-items-center disabled:pointer-events-none disabled:opacity-40"
    >
      <MonGlyph id={icon} size={16} className={spin ? 'animate-spin' : ''} />
    </button>
  )
}

const VB_W = 1000
const VB_H = 100

/**
 * Một biểu đồ có trục: nhãn Y (HTML, không bị kéo méo như chữ trong SVG co giãn), vùng tô + đường
 * theo `--tone` của thẻ, vạch sự kiện, nhãn giờ theo mốc địa phương. Đường tách đoạn ở chỗ thiếu dữ
 * liệu (offline / app tắt) — nối qua chỗ trống là vẽ ra số liệu không có thật.
 */
function HistoryChart({
  spec,
  title,
  sub,
  value,
  points,
  from,
  to,
  resMs,
  markers,
  height,
  timeTicks,
  fmtTick,
  fmtWhen
}: {
  readonly spec: MetricSpec
  readonly title: string
  readonly sub?: string
  readonly value: string
  readonly points: readonly MetricHistoryPointDto[]
  readonly from: number
  readonly to: number
  readonly resMs: number
  readonly markers: readonly ChartMarker[]
  readonly height: number
  readonly timeTicks: readonly number[]
  readonly fmtTick: (ts: number) => string
  readonly fmtWhen: (ts: number) => string
}) {
  const gid = `hist${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const axis = niceAxis(maxMetric(points, spec.field), spec.minTop)
  const span = Math.max(to - from, 1)
  const X = (ts: number): number => Math.min(VB_W, Math.max(0, ((ts - from) / span) * VB_W))
  const Y = (v: number): number => VB_H - (Math.min(axis.top, Math.max(0, v)) / axis.top) * VB_H

  // Đoạn liên tục: ngắt ở giá trị null hoặc khi hai điểm cách nhau quá 2 bucket
  const segments: { ts: number; v: number }[][] = []
  let current: { ts: number; v: number }[] | null = null
  let prevTs: number | null = null
  for (const p of points) {
    const v = p[spec.field]
    if (v === null || !Number.isFinite(v)) {
      current = null
      continue
    }
    if (current === null || (prevTs !== null && p.ts - prevTs > 2 * resMs)) {
      current = []
      segments.push(current)
    }
    current.push({ ts: p.ts, v })
    prevTs = p.ts
  }

  const paths = segments.map((seg) => {
    // Một bucket lẻ loi: kéo ngang hết bề rộng bucket cho nhìn thấy được
    const pts = seg.length === 1 ? [seg[0]!, { ts: seg[0]!.ts + resMs, v: seg[0]!.v }] : seg
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${X(p.ts).toFixed(1)} ${Y(p.v).toFixed(2)}`).join(' ')
    const area = `${line} L${X(pts[pts.length - 1]!.ts).toFixed(1)} ${VB_H} L${X(pts[0]!.ts).toFixed(1)} ${VB_H} Z`
    return { line, area }
  })

  const pct = (ts: number): number => ((ts - from) / span) * 100

  return (
    <div className="ui-card min-w-0 px-3 pt-2.5 pb-2" style={toneStyle(spec.tone)}>
      <div className="mb-2.5 flex min-w-0 items-center gap-2">
        <span className="shrink-0" style={{ color: 'var(--tone)' }}>
          <MonGlyph id={spec.icon} size={16} />
        </span>
        <span className="text-content truncate text-xs font-semibold">{title}</span>
        {sub && <span className="text-subtle hidden truncate text-[10px] @lg:inline">{sub}</span>}
        <span className="flex-1" />
        <span className="ui-status shrink-0 px-2 py-0.5 text-[11px] font-semibold tabular-nums">{value}</span>
      </div>
      <div className="flex gap-1.5">
        {/* Nhãn trục Y */}
        <div className="text-subtle relative w-9 shrink-0 text-right text-[10px] tabular-nums" style={{ height }}>
          {axis.ticks.map((v) => (
            <span key={v} className="absolute right-0 -translate-y-1/2 leading-none" style={{ top: `${(1 - v / axis.top) * 100}%` }}>
              {fmtAxis(v)}
              {spec.unit}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }}>
            <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
              {axis.ticks.map((v) => (
                <line
                  key={v}
                  x1="0"
                  x2={VB_W}
                  y1={Y(v)}
                  y2={Y(v)}
                  strokeWidth="1"
                  strokeDasharray={v === 0 ? undefined : '3 4'}
                  vectorEffect="non-scaling-stroke"
                  style={{ stroke: 'var(--c-edge)' }}
                />
              ))}
              {timeTicks.map((ts) => (
                <line
                  key={ts}
                  x1={X(ts)}
                  x2={X(ts)}
                  y1="0"
                  y2={VB_H}
                  strokeWidth="1"
                  strokeDasharray="2 5"
                  vectorEffect="non-scaling-stroke"
                  style={{ stroke: 'var(--c-edge)', opacity: 0.6 }}
                />
              ))}
              {markers.map((m, i) => {
                const x = markerX(m.ts, from, to)
                if (x === null) return null
                return (
                  <line
                    key={`m${i}`}
                    x1={x * 10}
                    x2={x * 10}
                    y1="0"
                    y2={VB_H}
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                    style={{ stroke: TONE_COLOR[m.tone] }}
                  />
                )
              })}
            </svg>
            <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" className="ui-hist-plot absolute inset-0 h-full w-full overflow-visible" aria-hidden>
              <defs>
                <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" style={{ stopColor: 'var(--tone)', stopOpacity: 0.38 }} />
                  <stop offset="1" style={{ stopColor: 'var(--tone)', stopOpacity: 0 }} />
                </linearGradient>
              </defs>
              {paths.map((p, i) => (
                <g key={i}>
                  <path d={p.area} style={{ fill: `url(#${gid})` }} />
                  <path d={p.line} fill="none" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: 'var(--tone)' }} />
                </g>
              ))}
            </svg>
            {/* Vùng rê chuột của vạch sự kiện (tooltip gốc) + chấm ở đỉnh — SVG co giãn làm méo chấm tròn */}
            {markers.map((m, i) => {
              const x = markerX(m.ts, from, to)
              if (x === null) return null
              return (
                <span
                  key={`h${i}`}
                  title={`${fmtWhen(m.ts)} — ${m.label}`}
                  className="absolute inset-y-0 w-2.5 -translate-x-1/2 cursor-help"
                  style={{ left: `${x}%` }}
                >
                  <span className="absolute top-0 left-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: TONE_COLOR[m.tone] }} />
                </span>
              )
            })}
          </div>
          {/* Nhãn trục X — mốc sát mép canh vào trong để không tràn sang cột nhãn Y */}
          <div className="text-subtle relative mt-1.5 h-3.5 text-[10px] tabular-nums">
            {timeTicks.map((ts) => {
              const x = pct(ts)
              const shift = x < 6 ? '' : x > 94 ? '-translate-x-full' : '-translate-x-1/2'
              return (
                <span key={ts} className={`absolute top-0 leading-none whitespace-nowrap ${shift}`} style={{ left: `${x}%` }}>
                  {fmtTick(ts)}
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
