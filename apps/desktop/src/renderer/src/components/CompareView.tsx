import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { changedLineRefs, formatConfigDiff } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useToastsStore } from '../stores/toasts'
import { diffLines, type DiffResult, type DiffRow } from '../lib/lineDiff'
import { clearCompareHistory, pushCompareHistory, readCompareHistory } from '../lib/compareHistory'
import { useQuickPickChips } from './quickPick'
import { Button } from './ui'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT, type I18nKey } from '../i18n'

/** Kiểu hiển thị khi so nhiều server. */
type CompareMode = 'baseline' | 'group' | 'columns'
const MODES: { id: CompareMode; icon: MonGlyphId }[] = [
  { id: 'baseline', icon: 'layers' },
  { id: 'group', icon: 'users' },
  { id: 'columns', icon: 'grid' }
]
type Step = 'hosts' | 'path' | 'result'

interface FileResult {
  hostId: string
  label: string
  ok: boolean
  content: string
  error?: string
}

const COLUMNS_MAX_ROWS = 4000
const LIST_KEY = 'infra.compare.hostView'
const CHANGED_LIST_MAX = 60

/**
 * So sánh 1 file config trên NHIỀU host SSH (F49). Ba bước: chọn host → đường dẫn + kiểu xem →
 * kết quả. Đọc nội dung qua kênh exec riêng (hostTools.readFile), CHỈ đọc — không ghi gì lên máy.
 * Kiểu xem đổi được ngay ở bước kết quả (dữ liệu đã đọc xong, không đọc lại):
 * - baseline: 1 server làm chuẩn, chọn 1 server khác để xem diff hai cột + tóm tắt bên phải.
 * - group:    gom server có nội dung GIỐNG nhau, diff nhóm khác vs nhóm lớn nhất.
 * - columns:  N cột cạnh nhau, tô dòng khác biệt (căn theo số dòng).
 * Component layout-neutral: fill chiều cao cha (Modal hoặc Tab đều dùng được).
 */
export function CompareView({ onCancel }: { onCancel?: () => void }) {
  const t = useT()
  const allHosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const hosts = useMemo(() => allHosts.filter((h) => h.protocol === 'ssh'), [allHosts])
  const [step, setStep] = useState<Step>('hosts')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [listView, setListView] = useState(() => localStorage.getItem(LIST_KEY) === 'list')
  const [path, setPath] = useState('')
  const [mode, setMode] = useState<CompareMode>('baseline')
  const [baselineId, setBaselineId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<FileResult[] | null>(null)
  const [readPath, setReadPath] = useState('')
  const [history, setHistory] = useState<string[]>(readCompareHistory())
  const gen = useRef(0)
  const { groupChips, wsChips } = useQuickPickChips(hosts)

  const groupName = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const labelOf = (id: string): string => hosts.find((h) => h.id === id)?.label ?? id
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return hosts
    return hosts.filter((h) => h.label.toLowerCase().includes(q) || h.hostname.toLowerCase().includes(q))
  }, [hosts, query])

  const toggle = (id: string): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  /** Chọn/bỏ nhanh cả 1 cụm host (group/workspace): đã chọn hết → bỏ cả cụm; chưa → thêm cả cụm. */
  const toggleMany = (ids: string[]): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      const allOn = ids.every((id) => next.has(id))
      for (const id of ids) {
        if (allOn) next.delete(id)
        else next.add(id)
      }
      return next
    })
  const allVisibleOn = visible.length > 0 && visible.every((h) => selected.has(h.id))

  const changeListView = (list: boolean): void => {
    setListView(list)
    try {
      localStorage.setItem(LIST_KEY, list ? 'list' : 'grid')
    } catch {
      /* mất persist thì thôi */
    }
  }

  const run = async (): Promise<void> => {
    const ids = hosts.filter((h) => selected.has(h.id)).map((h) => h.id)
    if (ids.length < 2) {
      setError(t('compare.needHostsN'))
      setStep('hosts')
      return
    }
    const p = path.trim()
    if (!p) {
      setError(t('compare.needPath'))
      return
    }
    const my = ++gen.current
    setBusy(true)
    setError(null)
    setHistory(pushCompareHistory(p))
    const reads = await Promise.all(
      ids.map(async (id): Promise<FileResult> => {
        try {
          const r = await window.infra.hostTools.readFile(id, p)
          return { hostId: id, label: labelOf(id), ok: r.ok, content: r.ok ? r.stdout : '', error: r.error }
        } catch (err) {
          return { hostId: id, label: labelOf(id), ok: false, content: '', error: err instanceof Error ? err.message : String(err) }
        }
      })
    )
    if (my !== gen.current) return
    setBusy(false)
    setResults(reads)
    setReadPath(p)
    setStep('result')
    // baseline mặc định = host đầu tiên đọc thành công
    const firstOk = reads.find((r) => r.ok)
    if (firstOk) setBaselineId((cur) => (reads.some((r) => r.hostId === cur && r.ok) ? cur : firstOk.hostId))
  }

  const nSel = selected.size
  const baselineLabel = baselineId ? labelOf(baselineId) : ''

  // ── Bước 1: chọn host ──────────────────────────────────────────────────────
  const hostsStep = (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {(groupChips.length > 0 || wsChips.length > 0) && (
        <Card icon="layers" title={t('compare.quickPick')} extra={<span className="text-subtle text-[11px]">{t('compare.quickPickHint')}</span>}>
          <div className="flex flex-wrap gap-1.5">
            {groupChips.map((g) => (
              <button
                key={`g-${g.id}`}
                type="button"
                aria-pressed={g.hostIds.every((id) => selected.has(id))}
                onClick={() => toggleMany(g.hostIds)}
                className="ui-pill px-3 py-1 text-[11px]"
              >
                {g.name} ({g.hostIds.length})
              </button>
            ))}
            {wsChips.map((w) => (
              <button
                key={`w-${w.id}`}
                type="button"
                aria-pressed={w.hostIds.every((id) => selected.has(id))}
                onClick={() => toggleMany(w.hostIds)}
                className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <MonGlyph id="folder" size={12} />
                {w.name} ({w.hostIds.length})
              </button>
            ))}
          </div>
        </Card>
      )}
      <Card
        icon="grid"
        title={t('compare.selectHosts')}
        className="flex min-h-0 flex-1 flex-col"
        extra={
          <>
            <span className="bg-accent-soft/40 text-accent rounded-full px-2 py-0.5 text-[10px]">{t('compare.nSelected', { n: nSel })}</span>
            <span className="flex-1" />
            <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex w-56 items-center gap-1.5 rounded-md border px-2 py-1">
              <MonGlyph id="search" size={13} className="text-subtle" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('compare.searchPh')}
                className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent text-xs outline-none"
              />
            </label>
            <div className="flex gap-1">
              {([false, true] as const).map((list) => (
                <button
                  key={String(list)}
                  type="button"
                  aria-pressed={listView === list}
                  title={t(list ? 'compare.viewList' : 'compare.viewGrid')}
                  aria-label={t(list ? 'compare.viewList' : 'compare.viewGrid')}
                  onClick={() => changeListView(list)}
                  className="ui-pill grid size-7 place-items-center"
                >
                  <MonGlyph id={list ? 'list' : 'grid'} size={13} />
                </button>
              ))}
            </div>
            <label className="text-muted flex cursor-pointer items-center gap-1.5 text-[11px] select-none">
              <input
                type="checkbox"
                className="accent-accent"
                checked={allVisibleOn}
                onChange={() =>
                  setSelected((prev) => {
                    const next = new Set(prev)
                    for (const h of visible) {
                      if (allVisibleOn) next.delete(h.id)
                      else next.add(h.id)
                    }
                    return next
                  })
                }
              />
              {t('bulk.selectAll')}
            </label>
          </>
        }
      >
        <div className="ui-well border-edge bg-input min-h-0 flex-1 overflow-y-auto rounded-lg border p-1">
          {hosts.length === 0 ? (
            <p className="text-subtle py-6 text-center text-xs">{t('bulk.noSsh')}</p>
          ) : visible.length === 0 ? (
            <p className="text-subtle py-6 text-center text-xs">{t('compare.noMatch')}</p>
          ) : (
            <div className={listView ? 'flex flex-col gap-0.5' : 'grid grid-cols-1 gap-0.5 @2xl:grid-cols-2 @5xl:grid-cols-3'}>
              {visible.map((h) => {
                const on = selected.has(h.id)
                return (
                  <label
                    key={h.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-xs select-none ${
                      on ? 'border-accent/60 bg-accent-soft/25' : 'hover:bg-hover border-transparent'
                    }`}
                  >
                    <input type="checkbox" className="accent-accent shrink-0" checked={on} onChange={() => toggle(h.id)} />
                    <MonGlyph id="server" size={14} className={on ? 'text-accent' : 'text-subtle'} />
                    <span className="text-content min-w-0 flex-1 truncate">{h.label}</span>
                    {listView && (
                      <>
                        <span className="text-subtle w-40 shrink-0 truncate font-mono text-[10px]">{h.hostname}</span>
                        <span className="text-subtle w-32 shrink-0 truncate text-[10px]">{h.groupId ? (groupName.get(h.groupId) ?? '') : ''}</span>
                      </>
                    )}
                  </label>
                )
              })}
            </div>
          )}
        </div>
      </Card>
    </div>
  )

  // ── Bước 2: đường dẫn + kiểu xem ────────────────────────────────────────────
  const pathStep = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <Card icon="folder" title={t('compare.pathTitle')}>
        <label className="ui-field border-edge-strong bg-input focus-within:border-accent flex items-center gap-2 rounded-lg border px-3 py-2">
          <MonGlyph id="folder" size={15} className="text-subtle" />
          <input
            autoFocus
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void run()
            }}
            placeholder={t('compare.pathPh')}
            className="text-content placeholder:text-subtle min-w-0 flex-1 bg-transparent font-mono text-xs outline-none"
          />
        </label>
        {history.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-subtle mr-0.5 inline-flex items-center gap-1 text-[10px] tracking-wider uppercase">
              <MonGlyph id="clock" size={11} />
              {t('compare.history')}
            </span>
            {history.map((h) => (
              <button
                key={h}
                type="button"
                title={h}
                aria-pressed={path === h}
                onClick={() => setPath(h)}
                className="ui-pill max-w-[20rem] truncate px-2.5 py-0.5 font-mono text-[11px]"
              >
                {h}
              </button>
            ))}
            <button type="button" className="text-subtle hover:text-danger text-[10px]" onClick={() => setHistory(clearCompareHistory())}>
              {t('compare.historyClear')}
            </button>
          </div>
        )}
      </Card>
      <Card icon="spark" title={t('compare.modeTitle')}>
        <div className="grid grid-cols-1 gap-2 @3xl:grid-cols-3">
          {MODES.map((m) => (
            <ModeCard key={m.id} id={m.id} icon={m.icon} active={mode === m.id} onClick={() => setMode(m.id)} />
          ))}
        </div>
      </Card>
    </div>
  )

  // ── Thanh tóm tắt + cột phải của bước 1–2 ──────────────────────────────────
  const summary = (
    <aside className="hidden w-72 shrink-0 flex-col gap-3 @4xl:flex">
      <Card icon="shield" title={t('compare.summary')}>
        <SummaryRow icon="users" label={t('compare.sumHosts')} value={nSel} />
        <SummaryRow icon="folder" label={t('compare.sumPath')} value={path.trim() || <span className="text-subtle">{t('compare.notSet')}</span>} mono />
        <SummaryRow icon="spark" label={t('compare.sumMode')} value={t(`compare.mode.${mode}` as I18nKey)} />
      </Card>
      <Card icon="info" title={t('compare.tips')}>
        <ul className="text-muted list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed">
          <li>{t('compare.tip1')}</li>
          <li>{t('compare.tip2')}</li>
          <li>{t('compare.tip3')}</li>
        </ul>
      </Card>
    </aside>
  )

  const footer =
    step === 'result' ? null : (
      <div className="flex shrink-0 items-center gap-2 pt-3">
        {step === 'hosts' ? (
          onCancel && (
            <Button className="inline-flex items-center gap-1.5" onClick={onCancel}>
              {t('compare.cancel')}
            </Button>
          )
        ) : (
          <Button className="inline-flex items-center gap-1.5" onClick={() => setStep('hosts')}>
            <MonGlyph id="chevron" size={13} className="rotate-180" />
            {t('compare.back')}
          </Button>
        )}
        {error && <span className="text-danger min-w-0 truncate text-xs">{error}</span>}
        <span className="flex-1" />
        {step === 'hosts' ? (
          <Button
            variant="primary"
            className="ui-mon-start inline-flex items-center gap-2"
            disabled={nSel < 2}
            title={nSel < 2 ? t('compare.needHostsN') : undefined}
            onClick={() => {
              setError(null)
              setStep('path')
            }}
          >
            {t('compare.nextPath')}
            <MonGlyph id="chevron" size={13} />
          </Button>
        ) : (
          <Button variant="primary" className="ui-mon-start inline-flex items-center gap-2" disabled={busy || !path.trim()} onClick={() => void run()}>
            <MonGlyph id={busy ? 'refresh' : 'play'} size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? t('compare.reading') : t('compare.run')}
          </Button>
        )}
      </div>
    )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <Stepper
        step={step}
        canResult={results !== null}
        canPath={nSel >= 2}
        onStep={(s) => {
          setError(null)
          setStep(s)
        }}
      />
      {step === 'result' && results ? (
        <ResultStage
          results={results}
          path={readPath}
          mode={mode}
          onMode={setMode}
          baselineId={baselineId}
          baselineLabel={baselineLabel}
          onBaseline={setBaselineId}
          busy={busy}
          onReconfigure={() => setStep('path')}
          onReread={() => void run()}
        />
      ) : (
        <>
          <div className="flex min-h-0 flex-1 gap-3">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">{step === 'hosts' ? hostsStep : pathStep}</div>
            {summary}
          </div>
          {footer}
        </>
      )}
    </div>
  )
}

// ── Mảnh giao diện dùng chung ────────────────────────────────────────────────

function Card({ icon, title, extra, children, className = '' }: { icon: MonGlyphId; title: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ui-card border-edge bg-elevated rounded-xl border p-3.5 ${className}`}>
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <MonGlyph id={icon} size={16} className="text-accent" />
        <span className="text-content text-sm font-semibold">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

function SummaryRow({ icon, label, value, mono }: { icon: MonGlyphId; label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="border-edge bg-input mb-1.5 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs last:mb-0">
      <MonGlyph id={icon} size={14} className="text-subtle" />
      <span className="text-muted shrink-0">{label}</span>
      <span className={`text-content min-w-0 flex-1 truncate text-right ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</span>
    </div>
  )
}

function ModeCard({ id, icon, active, onClick }: { id: CompareMode; icon: MonGlyphId; active: boolean; onClick: () => void }) {
  const t = useT()
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex items-start gap-3 rounded-xl border p-3 text-left ${
        active ? 'border-accent bg-accent-soft/30 ring-accent/30 ring-2' : 'border-edge bg-input hover:bg-hover'
      }`}
    >
      <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${active ? 'bg-accent/25 text-accent' : 'bg-hover text-subtle'}`}>
        <MonGlyph id={icon} size={17} />
      </span>
      <span className="min-w-0">
        <span className="text-content block text-xs font-semibold">{t(`compare.mode.${id}` as I18nKey)}</span>
        <span className="text-subtle mt-0.5 block text-[11px] leading-relaxed">{t(`compare.mode.${id}Hint` as I18nKey)}</span>
      </span>
    </button>
  )
}

function Stepper({ step, canPath, canResult, onStep }: { step: Step; canPath: boolean; canResult: boolean; onStep: (s: Step) => void }) {
  const t = useT()
  const steps: { id: Step; label: I18nKey; enabled: boolean }[] = [
    { id: 'hosts', label: 'compare.step1', enabled: true },
    { id: 'path', label: 'compare.step2', enabled: canPath },
    { id: 'result', label: 'compare.step3', enabled: canResult }
  ]
  const at = steps.findIndex((s) => s.id === step)
  return (
    <ol className="mb-3 flex shrink-0 items-center gap-3 px-1">
      {steps.map((s, i) => (
        <li key={s.id} className="flex min-w-0 flex-1 items-center gap-3 last:flex-none">
          <button
            type="button"
            disabled={!s.enabled}
            onClick={() => onStep(s.id)}
            aria-current={i === at ? 'step' : undefined}
            className="flex shrink-0 items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              className={`grid size-7 place-items-center rounded-full border text-xs font-semibold ${
                i === at ? 'border-accent bg-accent text-white shadow-[0_0_14px_-2px_var(--c-accent)]' : i < at ? 'border-accent text-accent' : 'border-edge-strong text-muted'
              }`}
            >
              {i < at ? <MonGlyph id="check" size={13} /> : i + 1}
            </span>
            <span className={`text-xs ${i === at ? 'text-content font-semibold' : 'text-muted'}`}>{t(s.label)}</span>
          </button>
          {i < steps.length - 1 && <span className={`h-px min-w-6 flex-1 ${i < at ? 'bg-accent' : 'bg-edge-strong'}`} />}
        </li>
      ))}
    </ol>
  )
}

// ── Bước 3: kết quả ──────────────────────────────────────────────────────────

function ResultStage({
  results,
  path,
  mode,
  onMode,
  baselineId,
  baselineLabel,
  onBaseline,
  busy,
  onReconfigure,
  onReread
}: {
  results: FileResult[]
  path: string
  mode: CompareMode
  onMode: (m: CompareMode) => void
  baselineId: string
  baselineLabel: string
  onBaseline: (id: string) => void
  busy: boolean
  onReconfigure: () => void
  onReread: () => void
}) {
  const t = useT()
  const failed = results.filter((r) => !r.ok)
  const head = (icon: MonGlyphId, label: string, value: ReactNode, mono = false): ReactNode => (
    <div className="ui-card border-edge bg-elevated flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5">
      <span className="bg-accent-soft/30 text-accent grid size-9 shrink-0 place-items-center rounded-lg">
        <MonGlyph id={icon} size={17} />
      </span>
      <div className="min-w-0">
        <div className="text-content text-xs font-semibold">{label}</div>
        <div className={`text-muted truncate text-[11px] ${mono ? 'font-mono' : ''}`} title={typeof value === 'string' ? value : undefined}>
          {value}
        </div>
      </div>
    </div>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid shrink-0 grid-cols-1 gap-2 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto]">
        {head('users', t('compare.sumHosts'), `${results.length} · ${results.map((r) => r.label).join(', ')}`)}
        {head('folder', t('compare.fileCard'), path, true)}
        {head('spark', t('compare.sumMode'), mode === 'baseline' && baselineLabel ? `${t('compare.mode.baseline')} (${baselineLabel})` : t(`compare.mode.${mode}` as I18nKey))}
        <div className="flex items-center gap-2">
          <Button className="inline-flex items-center gap-1.5 !text-xs" disabled={busy} onClick={onReread} title={t('compare.rereadHint')}>
            <MonGlyph id="refresh" size={13} className={busy ? 'animate-spin' : ''} />
            {t('compare.reread')}
          </Button>
          <Button variant="primary" className="inline-flex items-center gap-1.5 !text-xs" onClick={onReconfigure}>
            <MonGlyph id="pen" size={13} />
            {t('compare.reconfigure')}
          </Button>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={mode === m.id}
            onClick={() => onMode(m.id)}
            title={t(`compare.mode.${m.id}Hint` as I18nKey)}
            className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-[11px]"
          >
            <MonGlyph id={m.icon} size={13} />
            {t(`compare.mode.${m.id}` as I18nKey)}
          </button>
        ))}
        {failed.length > 0 && (
          <span className="text-danger ml-2 inline-flex items-center gap-1 text-[11px]" title={failed.map((r) => `${r.label}: ${r.error ?? ''}`).join('\n')}>
            <MonGlyph id="warn" size={13} />
            {t('compare.readFailed', { n: failed.length })}
          </span>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {mode === 'baseline' && <BaselineView results={results} path={path} baselineId={baselineId} onBaseline={onBaseline} />}
        {mode === 'group' && <GroupView results={results} />}
        {mode === 'columns' && <ColumnsView results={results} />}
      </div>
    </div>
  )
}

// ── Baseline: 1 chuẩn, chọn 1 server khác để xem diff hai cột ──────────────────
function BaselineView({
  results,
  path,
  baselineId,
  onBaseline
}: {
  results: FileResult[]
  path: string
  baselineId: string
  onBaseline: (id: string) => void
}) {
  const t = useT()
  const push = useToastsStore((s) => s.push)
  // Memo: diff LCS tốn kém, không được tính lại mỗi lần render chỉ vì mảng `others` là mảng mới.
  const baseline = useMemo(() => results.find((r) => r.hostId === baselineId && r.ok) ?? results.find((r) => r.ok), [results, baselineId])
  const others = useMemo(() => results.filter((r) => r.hostId !== baseline?.hostId), [results, baseline])
  const [otherId, setOtherId] = useState<string>(others[0]?.hostId ?? '')
  const [diffOnly, setDiffOnly] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  // Đổi chuẩn → server đang xem có thể chính là chuẩn mới; chọn lại server đầu tiên còn lại.
  useEffect(() => {
    if (!others.some((o) => o.hostId === otherId)) setOtherId(others[0]?.hostId ?? '')
  }, [others, otherId])

  const diffs = useMemo(() => {
    const map = new Map<string, DiffResult | null>()
    if (baseline?.ok) for (const o of others) map.set(o.hostId, o.ok ? diffLines(baseline.content, o.content) : null)
    return map
  }, [baseline, others])

  const other = others.find((o) => o.hostId === otherId)
  const d = other ? diffs.get(other.hostId) : undefined
  const changed = useMemo(() => (d ? changedLineRefs(d.rows) : []), [d])

  const copy = (text: string, msg: I18nKey): void => {
    void navigator.clipboard.writeText(text).then(
      () => push(t(msg), 'info'),
      () => push(t('compare.copyFailed'))
    )
  }
  const jump = (index: number): void => {
    if (diffOnly) setDiffOnly(false)
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-row="${index}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }

  if (!baseline) return <p className="text-danger p-3 text-xs">{t('compare.baselineErr')}</p>

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* Chuẩn + server đang so */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs">
        <span className="text-subtle text-[11px]">{t('compare.baselineLabel')}</span>
        <select
          value={baseline.hostId}
          onChange={(e) => onBaseline(e.target.value)}
          className="ui-field border-edge-strong bg-input text-content focus:border-accent rounded-md border px-2 py-1 text-[11px] outline-none"
        >
          {results.map((r) => (
            <option key={r.hostId} value={r.hostId} disabled={!r.ok}>
              {r.label}
              {r.ok ? '' : ` (${t('compare.readErr')})`}
            </option>
          ))}
        </select>
        <span className="text-subtle ml-2 text-[11px]">{t('compare.vs')}</span>
        {others.map((o) => {
          const od = diffs.get(o.hostId)
          return (
            <button
              key={o.hostId}
              type="button"
              aria-pressed={o.hostId === otherId}
              onClick={() => setOtherId(o.hostId)}
              className="ui-pill inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px]"
              title={o.ok ? undefined : (o.error ?? t('compare.readErr'))}
            >
              <span className={`size-1.5 rounded-full ${!o.ok ? 'bg-danger' : od?.identical ? 'bg-success' : 'bg-warning'}`} />
              {o.label}
              {o.ok && od && !od.identical && <span className="opacity-70 tabular-nums">{od.added + od.removed + od.changed}</span>}
            </button>
          )
        })}
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        {/* Diff hai cột */}
        <div className="ui-card border-edge bg-elevated flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border">
          {!other ? (
            <p className="text-subtle p-4 text-xs">{t('compare.pickOther')}</p>
          ) : !other.ok ? (
            <p className="text-danger p-4 text-xs break-words">
              {other.label}: {other.error ?? t('compare.readErr')}
            </p>
          ) : (
            d && (
              <>
                <div className="border-edge grid shrink-0 grid-cols-2 border-b text-xs">
                  <PaneHead label={baseline.label} tag={t('compare.baselineTag')} />
                  <PaneHead label={other.label} border />
                </div>
                <div className="border-edge flex shrink-0 items-center gap-3 border-b px-3 py-1.5 text-[11px]">
                  {d.identical ? (
                    <span className="text-success inline-flex items-center gap-1">
                      <MonGlyph id="check" size={12} />
                      {t('compare.identicalPair')}
                    </span>
                  ) : (
                    <span className="text-muted">{t('compare.nDiffLines', { n: changed.length })}</span>
                  )}
                  <span className="flex-1" />
                  <label className="text-muted flex cursor-pointer items-center gap-1.5 select-none">
                    <input type="checkbox" className="accent-accent" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} />
                    {t('compare.diffOnly')}
                  </label>
                </div>
                <div ref={scroller} className="min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-relaxed">
                  {d.rows.map((row, i) => (diffOnly && row.type === 'same' ? null : <DiffRowView key={i} index={i} row={row} />))}
                  {d.truncated && <div className="text-subtle px-2 py-1 text-[10px]">{t('compare.truncated')}</div>}
                </div>
              </>
            )
          )}
        </div>

        {/* Tóm tắt bên phải */}
        {other?.ok && d && (
          <aside className="hidden w-64 shrink-0 flex-col gap-3 overflow-y-auto @5xl:flex">
            <Card icon="layers" title={t('compare.compareSummary')}>
              <div className="grid grid-cols-3 gap-1.5">
                <CountTile n={d.changed} label={t('compare.changed')} tone="text-warning" bg="bg-warning/10 border-warning/40" />
                <CountTile n={d.added} label={t('compare.added')} tone="text-success" bg="bg-success/10 border-success/40" />
                <CountTile n={d.removed} label={t('compare.removed')} tone="text-danger" bg="bg-danger/10 border-danger/40" />
              </div>
              <div className="mt-2">
                <SummaryRow icon="server" label={t('compare.filesRead')} value={`${results.filter((r) => r.ok).length}/${results.length}`} />
              </div>
            </Card>
            {changed.length > 0 && (
              <Card icon="list" title={t('compare.changedLines')}>
                <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
                  {changed.slice(0, CHANGED_LIST_MAX).map((c) => (
                    <button
                      key={c.index}
                      type="button"
                      onClick={() => jump(c.index)}
                      className="hover:bg-hover flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px]"
                    >
                      <span
                        className={`w-9 shrink-0 text-right font-mono tabular-nums ${
                          c.type === 'add' ? 'text-success' : c.type === 'del' ? 'text-danger' : 'text-warning'
                        }`}
                      >
                        {c.line}
                      </span>
                      <span className="text-muted min-w-0 flex-1 truncate font-mono">{c.text || '∅'}</span>
                      <MonGlyph id="chevron" size={11} className="text-subtle" />
                    </button>
                  ))}
                  {changed.length > CHANGED_LIST_MAX && (
                    <span className="text-subtle px-1.5 py-1 text-[10px]">{t('compare.moreLines', { n: changed.length - CHANGED_LIST_MAX })}</span>
                  )}
                </div>
              </Card>
            )}
            <Card icon="bolt" title={t('compare.actions')}>
              <div className="flex flex-col gap-1.5">
                <ActionButton icon="copy" label={t('compare.copyDiff')} onClick={() => copy(formatConfigDiff(d.rows, baseline.label, other.label, path), 'compare.copiedDiff')} />
                <ActionButton icon="download" label={t('compare.copyFile', { host: other.label })} onClick={() => copy(other.content, 'compare.copiedFile')} />
                <ActionButton icon="download" label={t('compare.copyFile', { host: baseline.label })} onClick={() => copy(baseline.content, 'compare.copiedFile')} />
              </div>
            </Card>
          </aside>
        )}
      </div>
    </div>
  )
}

function PaneHead({ label, tag, border }: { label: string; tag?: string; border?: boolean }) {
  return (
    <div className={`bg-panel flex min-w-0 items-center gap-2 px-3 py-2 ${border ? 'border-edge border-l' : ''}`}>
      <MonGlyph id="server" size={14} className="text-subtle" />
      <span className="bg-success size-1.5 shrink-0 rounded-full" />
      <span className="text-content truncate font-semibold">{label}</span>
      {tag && <span className="border-accent/40 bg-accent-soft/30 text-accent rounded-full border px-2 py-0.5 text-[10px]">{tag}</span>}
    </div>
  )
}

function CountTile({ n, label, tone, bg }: { n: number; label: string; tone: string; bg: string }) {
  return (
    <div className={`rounded-lg border px-1.5 py-2 text-center ${n > 0 ? bg : 'border-edge bg-input'}`}>
      <div className={`text-base leading-tight font-semibold tabular-nums ${n > 0 ? tone : 'text-subtle'}`}>{n}</div>
      <div className="text-subtle text-[10px]">{label}</div>
    </div>
  )
}

function ActionButton({ icon, label, onClick }: { icon: MonGlyphId; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-edge-strong text-muted hover:bg-hover hover:text-content flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px]"
    >
      <MonGlyph id={icon} size={13} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  )
}

// ── Group: gom server có nội dung giống nhau ─────────────────────────────────
function GroupView({ results }: { results: FileResult[] }) {
  const t = useT()
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const ok = useMemo(() => results.filter((r) => r.ok), [results])
  const errored = results.filter((r) => !r.ok)

  const groups = useMemo(() => {
    const map = new Map<string, FileResult[]>()
    for (const r of ok) {
      const arr = map.get(r.content) ?? []
      arr.push(r)
      map.set(r.content, arr)
    }
    return [...map.values()].sort((a, b) => b.length - a.length)
  }, [ok])

  const base = groups[0]
  const toggle = (i: number): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  return (
    <div className="min-h-0 flex-1 overflow-auto text-xs">
      {groups.length === 1 && ok.length > 1 && (
        <p className="text-success mb-2 inline-flex items-center gap-1.5">
          <MonGlyph id="check" size={13} />
          {t('compare.allIdentical', { n: ok.length })}
        </p>
      )}
      {groups.map((g, i) => {
        const isBase = i === 0
        const open = expanded.has(i)
        const d = !isBase && base ? diffLines(base[0]!.content, g[0]!.content) : null
        return (
          <div key={i} className="ui-card border-edge bg-elevated mb-2 overflow-hidden rounded-xl border">
            <div className="flex items-center gap-2 px-3 py-2">
              <span className={`size-2 shrink-0 rounded-full ${isBase ? 'bg-success' : 'bg-warning'}`} />
              <span className="text-content font-semibold">{isBase ? t('compare.groupBase', { n: g.length }) : t('compare.groupN', { i: i + 1, n: g.length })}</span>
              {!isBase && d && (
                <span className="text-[11px]">
                  <span className="text-success">+{d.added}</span> <span className="text-danger">−{d.removed}</span> <span className="text-warning">~{d.changed}</span>
                </span>
              )}
              {!isBase && (
                <button type="button" className="text-accent ml-auto text-[11px] hover:underline" onClick={() => toggle(i)}>
                  {open ? t('compare.hideDiff') : t('compare.showDiffVsBase')}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
              {g.map((r) => (
                <span key={r.hostId} className="border-edge bg-input text-muted inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px]">
                  <MonGlyph id="server" size={11} />
                  {r.label}
                </span>
              ))}
            </div>
            {open && d && (
              <div className="border-edge max-h-[50vh] overflow-auto border-t font-mono text-[11px] leading-relaxed">
                <div className="bg-panel text-subtle sticky top-0 z-10 grid grid-cols-2 border-b text-[10px]">
                  <div className="border-edge truncate border-r px-2 py-1">{t('compare.groupBaseShort')}</div>
                  <div className="truncate px-2 py-1">{t('compare.groupNShort', { i: i + 1 })}</div>
                </div>
                {d.rows.map((row, k) => (
                  <DiffRowView key={k} index={k} row={row} />
                ))}
              </div>
            )}
          </div>
        )
      })}
      {errored.length > 0 && (
        <div className="border-danger/40 bg-danger/5 mt-2 rounded-xl border p-3">
          <div className="text-danger mb-1 text-[11px] font-semibold">{t('compare.readFailed', { n: errored.length })}</div>
          {errored.map((r) => (
            <div key={r.hostId} className="text-subtle truncate text-[11px]">
              {r.label}: {r.error ?? t('compare.readErr')}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Columns: N cột cạnh nhau, tô dòng khác ───────────────────────────────────
function ColumnsView({ results }: { results: FileResult[] }) {
  const t = useT()
  const [diffOnly, setDiffOnly] = useState(true)
  const ok = useMemo(() => results.filter((r) => r.ok), [results])

  const { rows, total } = useMemo(() => {
    const linesPer = ok.map((r) => r.content.replace(/\n$/, '').split('\n'))
    const max = linesPer.reduce((m, l) => Math.max(m, l.length), 0)
    const out: { no: number; cells: string[]; differ: boolean }[] = []
    for (let i = 0; i < max && out.length < COLUMNS_MAX_ROWS; i++) {
      const cells = linesPer.map((l) => l[i] ?? '')
      const differ = new Set(cells).size > 1
      if (diffOnly && !differ) continue
      out.push({ no: i + 1, cells, differ })
    }
    return { rows: out, total: max }
  }, [ok, diffOnly])

  // ≤5 cột: nhét vừa hết bề ngang (cột co đều, dòng dài tự wrap) → CHỈ cuộn DỌC. >5 cột: giữ bề
  // rộng tối thiểu mỗi cột + cho cuộn ngang (ép vừa hết thì quá hẹp không đọc được).
  const fitAll = ok.length <= 5
  const gridCols = fitAll ? `3rem repeat(${ok.length}, minmax(0, 1fr))` : `3.5rem repeat(${ok.length}, minmax(11rem, 1fr))`

  return (
    <div className="ui-card border-edge bg-elevated flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border">
      <div className="border-edge flex shrink-0 items-center gap-3 border-b px-3 py-1.5 text-[11px]">
        <label className="text-muted flex cursor-pointer items-center gap-1.5 select-none">
          <input type="checkbox" className="accent-accent" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} />
          {t('compare.diffOnly')}
        </label>
        {rows.length >= COLUMNS_MAX_ROWS && <span className="text-subtle text-[10px]">{t('compare.truncated')}</span>}
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto font-mono text-[11px] leading-relaxed ${fitAll ? 'overflow-x-hidden' : 'overflow-x-auto'}`}>
        <div style={{ display: 'grid', gridTemplateColumns: gridCols, ...(fitAll ? {} : { minWidth: 'max-content' }) }}>
          <div className="bg-panel text-subtle border-edge sticky top-0 z-10 border-r border-b px-2 py-1.5 text-[10px]">#</div>
          {ok.map((r) => (
            <div key={r.hostId} className="bg-panel text-content border-edge sticky top-0 z-10 truncate border-r border-b px-2 py-1.5 text-[10px] font-semibold" title={r.label}>
              {r.label}
            </div>
          ))}
          {rows.map((row) => (
            <ColRow key={row.no} no={row.no} cells={row.cells} differ={row.differ} />
          ))}
        </div>
        {rows.length === 0 && <p className="text-subtle py-6 text-center text-xs">{diffOnly ? t('compare.noDiff', { n: total }) : t('compare.emptyFiles')}</p>}
      </div>
    </div>
  )
}

function ColRow({ no, cells, differ }: { no: number; cells: string[]; differ: boolean }) {
  return (
    <>
      <div className={`text-subtle border-edge/50 border-r border-b px-2 text-right select-none ${differ ? 'bg-warning/10' : ''}`}>{no}</div>
      {cells.map((c, i) => (
        <div key={i} className={`border-edge/50 text-content border-r border-b px-2 break-all whitespace-pre-wrap ${differ ? 'bg-warning/10' : ''}`}>
          {c}
        </div>
      ))}
    </>
  )
}

// ── Một dòng diff hai cột (baseline + group) ───────────────────────────────────
function DiffRowView({ row, index }: { row: DiffRow; index: number }) {
  const leftBg = row.type === 'del' || row.type === 'change' ? 'bg-danger/15' : ''
  const rightBg = row.type === 'add' || row.type === 'change' ? 'bg-success/15' : ''
  return (
    <div className="grid grid-cols-2" data-row={index}>
      <Cell no={row.leftNo} text={row.left} bg={leftBg} mark={leftBg ? '−' : ''} markTone="text-danger" />
      <Cell no={row.rightNo} text={row.right} bg={rightBg} mark={rightBg ? '+' : ''} markTone="text-success" border />
    </div>
  )
}

function Cell({ no, text, bg, mark, markTone, border }: { no?: number; text?: string; bg: string; mark: string; markTone: string; border?: boolean }) {
  return (
    <div className={`flex ${border ? 'border-edge border-l' : ''} ${bg}`}>
      <span className="text-subtle w-10 shrink-0 px-1 text-right select-none">{no ?? ''}</span>
      <span className={`w-4 shrink-0 text-center select-none ${markTone}`}>{mark}</span>
      <span className="text-content min-w-0 flex-1 pr-2 break-all whitespace-pre-wrap">{text ?? ''}</span>
    </div>
  )
}
