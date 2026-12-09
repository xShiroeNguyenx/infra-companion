import { useState, type ReactNode } from 'react'
import type { DnsResultDto, HttpQuickResultDto, PingResultDto, PortScanEntryDto, TracerouteResultDto } from '@infra/shared'
import { Button, Modal } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT, type I18nKey } from '../i18n'

type Tool = 'ping' | 'dns' | 'scan' | 'port' | 'trace' | 'http'

type Result =
  | { tool: 'ping'; host: string; data: PingResultDto }
  | { tool: 'dns'; host: string; data: DnsResultDto }
  | { tool: 'scan'; host: string; data: PortScanEntryDto[] }
  | { tool: 'port'; host: string; port: number; data: { open: boolean; ms: number } }
  | { tool: 'trace'; host: string; data: TracerouteResultDto }
  | { tool: 'http'; host: string; data: HttpQuickResultDto }

const TOOLS: { id: Tool; icon: MonGlyphId; title: I18nKey; desc: I18nKey }[] = [
  { id: 'ping', icon: 'pulse', title: 'net.tPing', desc: 'net.dPing' },
  { id: 'dns', icon: 'globe', title: 'net.tDns', desc: 'net.dDns' },
  { id: 'scan', icon: 'server', title: 'net.tScan', desc: 'net.dScan' },
  { id: 'port', icon: 'link', title: 'net.tPort', desc: 'net.dPort' },
  { id: 'trace', icon: 'net', title: 'net.tTrace', desc: 'net.dTrace' },
  { id: 'http', icon: 'webhook', title: 'net.tHttp', desc: 'net.dHttp' }
]

/** Đích thử nhanh: resolver công khai quen thuộc, tên miền tài liệu, máy mình. Không có dữ liệu của user. */
const QUICK = ['1.1.1.1', '8.8.8.8', 'example.com', 'localhost']
const RECENT_KEY = 'infra.net.recent'
const RECENT_MAX = 5

function loadRecent(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

const TRACE_ERR: Record<NonNullable<TracerouteResultDto['error']>, I18nKey> = {
  'invalid-host': 'net.errHost',
  'no-command': 'net.traceNoCmd',
  timeout: 'net.traceTimeout',
  'no-hops': 'net.traceNoHops'
}

/**
 * Network toolbox (F07): ping / DNS / quét port phổ biến / kiểm một port / traceroute / HTTP —
 * tất cả chạy TỪ MÁY NÀY (main process), không qua server nào. Chỉ đọc: không lưu kết quả,
 * chỉ nhớ vài host vừa thử (localStorage) để bấm lại.
 */
export function NetToolboxModal({ onClose, initialTool }: { onClose: () => void; readonly initialTool?: Tool }) {
  const t = useT()
  const [host, setHost] = useState('')
  const [port, setPort] = useState('443')
  const [tool, setTool] = useState<Tool>(initialTool ?? 'ping')
  const [busy, setBusy] = useState<{ tool: Tool; host: string } | null>(null)
  const [results, setResults] = useState<Partial<Record<Tool, Result>>>({})
  const [recent, setRecent] = useState<string[]>(loadRecent)

  const portNum = Number(port)
  const portOk = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535

  const run = async (which: Tool, target = host): Promise<void> => {
    const h = target.trim()
    if (!h || busy) return
    if (which === 'port' && !portOk) return
    setTool(which)
    setBusy({ tool: which, host: h })
    setRecent((prev) => {
      const next = [h, ...prev.filter((x) => x !== h)].slice(0, RECENT_MAX)
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      } catch {
        /* mất persist thì thôi */
      }
      return next
    })
    try {
      let r: Result
      if (which === 'ping') r = { tool: 'ping', host: h, data: await window.infra.net.ping(h) }
      else if (which === 'dns') r = { tool: 'dns', host: h, data: await window.infra.net.dns(h) }
      else if (which === 'scan') r = { tool: 'scan', host: h, data: await window.infra.net.scan(h) }
      else if (which === 'port') r = { tool: 'port', host: h, port: portNum, data: await window.infra.net.portCheck(h, portNum) }
      else if (which === 'trace') r = { tool: 'trace', host: h, data: await window.infra.net.traceroute(h) }
      else r = { tool: 'http', host: h, data: await window.infra.net.http(h) }
      setResults((prev) => ({ ...prev, [which]: r }))
    } finally {
      setBusy(null)
    }
  }

  const pick = (which: Tool): void => {
    setTool(which)
    // Đã có host thì chọn công cụ là chạy luôn (như bản cũ) — trừ khi kết quả cho đúng host này đã có.
    const prev = results[which]
    if (host.trim() && !(prev && prev.host === host.trim())) void run(which)
  }

  const current = results[tool]
  const toolTitle = (id: Tool): string => t(TOOLS.find((x) => x.id === id)!.title)

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="net" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('net.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('net.subtitle')}</div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )

  const chip = (value: string, icon?: MonGlyphId): ReactNode => (
    <button
      key={value}
      type="button"
      disabled={!!busy}
      onClick={() => {
        setHost(value)
        void run(tool, value)
      }}
      className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] disabled:opacity-50"
    >
      {icon && <MonGlyph id={icon} size={12} />}
      {value}
    </button>
  )

  return (
    <Modal title={t('net.title')} header={header} width="w-[min(1040px,94vw)]" onClose={onClose}>
      <div className="@container flex flex-col gap-3 py-1">
        {/* Ô host + nút Chạy */}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void run(tool)
          }}
        >
          <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3.5 py-2.5">
            <MonGlyph id="globe" size={18} className="text-subtle" />
            <input
              autoFocus
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder={tool === 'http' ? t('net.urlPh') : t('net.hostPh')}
              className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
            {host && (
              <button type="button" aria-label={t('net.clear')} title={t('net.clear')} onClick={() => setHost('')} className="text-subtle hover:text-content">
                <MonGlyph id="x" size={15} />
              </button>
            )}
          </label>
          {tool === 'port' && (
            <label className={`ui-field bg-input flex w-28 items-center gap-1.5 rounded-xl border px-3 ${portOk ? 'border-edge-strong focus-within:border-accent' : 'border-danger'}`}>
              <span className="text-subtle text-xs">{t('net.port')}</span>
              <input
                value={port}
                inputMode="numeric"
                onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
                className="text-content min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
              />
            </label>
          )}
          <Button
            type="submit"
            variant="primary"
            className="ui-mon-start inline-flex shrink-0 items-center gap-2 !rounded-xl px-6 text-sm"
            disabled={!!busy || !host.trim() || (tool === 'port' && !portOk)}
          >
            <MonGlyph id={busy ? 'refresh' : 'play'} size={15} className={busy ? 'animate-spin' : ''} />
            {t('net.run')}
          </Button>
        </form>

        {/* Các công cụ */}
        <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3 @4xl:grid-cols-6">
          {TOOLS.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={tool === x.id}
              disabled={!!busy && busy.tool !== x.id}
              onClick={() => pick(x.id)}
              className={`flex min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left disabled:opacity-50 ${
                tool === x.id ? 'border-accent bg-accent-soft/40 ring-accent/30 ring-2' : 'border-edge bg-input hover:bg-hover'
              }`}
            >
              <MonGlyph id={x.icon} size={22} className={tool === x.id ? 'text-accent' : 'text-muted'} />
              <span className="min-w-0">
                <span className="text-content block truncate text-xs font-semibold">{t(x.title)}</span>
                <span className="text-subtle block truncate text-[10px]">{t(x.desc)}</span>
              </span>
            </button>
          ))}
        </div>

        {/* Kết quả */}
        <section className="ui-card border-edge bg-elevated flex min-h-72 flex-col rounded-xl border">
          <div className="min-h-0 flex-1 p-4">
            {busy ? (
              <div className="text-muted flex h-full flex-col items-center justify-center gap-2 py-10 text-center text-xs">
                <MonGlyph id="refresh" size={26} className="text-accent animate-spin" />
                <span>{t('net.runningTool', { tool: toolTitle(busy.tool), host: busy.host })}</span>
                {busy.tool === 'trace' && <span className="text-subtle text-[11px]">{t('net.traceSlow')}</span>}
              </div>
            ) : current ? (
              <ResultView r={current} />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center">
                <span className="border-accent/40 bg-accent-soft/20 text-accent mb-2 grid size-20 place-items-center rounded-full border shadow-[0_0_40px_-8px_var(--c-accent)]">
                  <MonGlyph id={TOOLS.find((x) => x.id === tool)!.icon} size={38} />
                </span>
                <div className="text-content text-base font-semibold">{t('net.emptyTitle')}</div>
                <div className="text-subtle max-w-md text-xs leading-relaxed">{t('net.emptyDesc')}</div>
              </div>
            )}
          </div>
          <div className="border-edge flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <span className="text-muted mr-1 inline-flex items-center gap-1.5 text-xs font-medium">
              <MonGlyph id="bolt" size={14} className="text-accent" />
              {t('net.quick')}
            </span>
            {QUICK.map((q) => chip(q, q === 'localhost' ? 'server' : 'globe'))}
            {recent.filter((r) => !QUICK.includes(r)).length > 0 && (
              <>
                <span className="bg-edge mx-1 h-4 w-px" />
                <span className="text-subtle inline-flex items-center gap-1 text-[11px]">
                  <MonGlyph id="clock" size={12} />
                  {t('net.recent')}
                </span>
                {recent.filter((r) => !QUICK.includes(r)).map((r) => chip(r))}
              </>
            )}
          </div>
        </section>
      </div>
    </Modal>
  )
}

/** Ô số liệu nhỏ trong phần kết quả. */
function Stat({ label, value, tone = 'text-content' }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="border-edge bg-input min-w-28 rounded-lg border px-3 py-2">
      <div className={`text-base leading-tight font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="text-subtle text-[10px]">{label}</div>
    </div>
  )
}

function ResultHead({ ok, text, host }: { ok: boolean | null; text: string; host: string }) {
  const t = useT()
  const tone = ok === null ? 'text-muted' : ok ? 'text-success' : 'text-danger'
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center gap-1.5 text-sm font-semibold ${tone}`}>
        <MonGlyph id={ok === null ? 'info' : ok ? 'check' : 'x'} size={16} />
        {text}
      </span>
      <span className="text-subtle text-[11px]">{t('net.resultFor', { host })}</span>
    </div>
  )
}

function Raw({ text }: { text: string }) {
  const t = useT()
  if (!text) return null
  return (
    <details className="mt-3">
      <summary className="text-subtle hover:text-content cursor-pointer text-[11px]">{t('net.rawOutput')}</summary>
      <pre className="bg-app border-edge text-muted mt-1.5 max-h-56 overflow-auto rounded-lg border p-3 font-mono text-[11px] whitespace-pre-wrap">{text}</pre>
    </details>
  )
}

const ms = (v: number): string => (v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v)))

function ResultView({ r }: { r: Result }) {
  const t = useT()
  if (r.tool === 'ping') {
    const d = r.data
    return (
      <div>
        <ResultHead ok={d.alive} text={t(d.alive ? 'net.stAlive' : 'net.stDead')} host={r.host} />
        {d.avgMs !== null && (
          <div className="flex gap-2">
            <Stat label={t('net.avgLabel')} value={`${d.avgMs} ms`} tone="text-accent" />
          </div>
        )}
        <pre className="bg-app border-edge text-muted mt-3 max-h-56 overflow-auto rounded-lg border p-3 font-mono text-[11px] whitespace-pre-wrap">{d.output}</pre>
      </div>
    )
  }
  if (r.tool === 'dns') {
    const d = r.data
    const rows: [string, string[]][] = [
      ['A (IPv4)', d.a],
      ['AAAA (IPv6)', d.aaaa],
      ['PTR (reverse)', d.reverse]
    ]
    const ok = d.a.length + d.aaaa.length + d.reverse.length > 0
    return (
      <div>
        <ResultHead ok={ok && !d.error} text={d.error ?? t('net.dnsOk', { n: d.a.length + d.aaaa.length })} host={r.host} />
        <div className="flex flex-col gap-2">
          {rows.map(([label, values]) => (
            <div key={label} className="border-edge bg-input flex items-start gap-3 rounded-lg border px-3 py-2">
              <span className="text-subtle w-28 shrink-0 pt-0.5 text-[11px]">{label}</span>
              <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {values.length > 0 ? (
                  values.map((v) => (
                    <span key={v} className="bg-hover text-content rounded px-2 py-0.5 font-mono text-[11px] break-all">
                      {v}
                    </span>
                  ))
                ) : (
                  <span className="text-subtle text-[11px]">—</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (r.tool === 'scan') {
    const open = r.data.filter((e) => e.open).length
    return (
      <div>
        <ResultHead ok={null} text={t('net.openCount', { n: open, total: r.data.length })} host={r.host} />
        <div className="grid grid-cols-2 gap-1.5 @2xl:grid-cols-4">
          {r.data.map((e) => (
            <div
              key={e.port}
              className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${e.open ? 'border-success/50 bg-success/10' : 'border-edge bg-input'}`}
            >
              <span className={`size-2 shrink-0 rounded-full ${e.open ? 'bg-success' : 'bg-edge-strong'}`} />
              <span className={`font-mono text-xs tabular-nums ${e.open ? 'text-content' : 'text-subtle'}`}>{e.port}</span>
              <span className={`min-w-0 flex-1 truncate text-[11px] ${e.open ? 'text-muted' : 'text-subtle'}`}>{e.service}</span>
              <span className={`text-[10px] ${e.open ? 'text-success' : 'text-subtle'}`}>{t(e.open ? 'net.open' : 'net.closed')}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (r.tool === 'port') {
    return (
      <div>
        <ResultHead ok={r.data.open} text={t(r.data.open ? 'net.portOpen' : 'net.portClosed', { port: r.port })} host={r.host} />
        <div className="flex gap-2">
          <Stat label={t('net.time')} value={`${r.data.ms} ms`} tone={r.data.open ? 'text-accent' : 'text-muted'} />
        </div>
      </div>
    )
  }
  if (r.tool === 'trace') {
    const d = r.data
    return (
      <div>
        <ResultHead ok={d.error ? false : null} text={d.error ? t(TRACE_ERR[d.error]) : t('net.hops', { n: d.hops.length })} host={r.host} />
        {d.hops.length > 0 && (
          <div className="border-edge overflow-hidden rounded-lg border">
            <div className="bg-hover text-subtle grid grid-cols-[48px_minmax(0,1fr)_minmax(0,1.2fr)_72px] gap-3 px-3 py-1.5 text-[10px] font-medium tracking-wide uppercase">
              <span>{t('net.hop')}</span>
              <span>{t('net.address')}</span>
              <span>{t('net.times')}</span>
              <span className="text-right">{t('net.avgLabel')}</span>
            </div>
            {d.hops.map((h) => {
              const got = h.ms.filter((v): v is number => v !== null)
              const avg = got.length > 0 ? got.reduce((a, b) => a + b, 0) / got.length : null
              return (
                <div key={h.hop} className="border-edge grid grid-cols-[48px_minmax(0,1fr)_minmax(0,1.2fr)_72px] items-center gap-3 border-t px-3 py-1.5 text-xs">
                  <span className="bg-accent/15 text-accent grid size-6 place-items-center rounded-full text-[10px] font-semibold">{h.hop}</span>
                  <span className={`truncate font-mono ${h.address ? 'text-content' : 'text-subtle italic'}`}>{h.address ?? t('net.noReply')}</span>
                  <span className="text-muted truncate font-mono text-[11px]">{h.ms.map((v) => (v === null ? '*' : `${ms(v)} ms`)).join('  ')}</span>
                  <span className="text-content text-right font-mono text-[11px] tabular-nums">{avg === null ? '—' : `${ms(avg)} ms`}</span>
                </div>
              )
            })}
          </div>
        )}
        <Raw text={d.output} />
      </div>
    )
  }
  const d = r.data
  const s = d.status
  const tone = s === null ? 'text-danger' : s < 300 ? 'text-success' : s < 400 ? 'text-accent' : s < 500 ? 'text-warning' : 'text-danger'
  return (
    <div>
      <ResultHead
        ok={s === null ? false : s < 400}
        text={d.error === 'invalid-url' ? t('net.errUrl') : s === null ? (d.error ?? t('net.httpNoReply')) : t('net.httpStatus', { code: s })}
        host={d.url}
      />
      {s !== null && (
        <div className="flex flex-wrap gap-2">
          <Stat label={t('net.httpCode')} value={s} tone={tone} />
          {d.latencyMs !== null && <Stat label={t('net.time')} value={`${d.latencyMs} ms`} tone="text-accent" />}
          <Stat
            label={t('net.cert')}
            value={d.certDaysLeft === null ? '—' : d.certDaysLeft < 0 ? t('net.certExpired') : t('net.certDays', { n: d.certDaysLeft })}
            tone={d.certDaysLeft === null ? 'text-subtle' : d.certDaysLeft < 14 ? 'text-danger' : 'text-success'}
          />
        </div>
      )}
      <p className="text-subtle mt-3 text-[11px] leading-relaxed">{t('net.httpNote')}</p>
    </div>
  )
}
