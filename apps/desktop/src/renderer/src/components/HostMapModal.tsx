import { useEffect, useState, type ReactNode } from 'react'
import type { HostMapGroupDto, HostMapProbeDto, HostMapTargetDto } from '@infra/shared'
import { useHostmapStore } from '../stores/hostmap'
import { useDataStore } from '../stores/data'
import { Button, ConfirmModal, Field, Modal, Select, TextArea, TextInput } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { useT, type I18nKey } from '../i18n'

/**
 * HostMap — "đổi IP của domain" để test đúng 1 server trong cụm load balance.
 *
 * KHÔNG sửa file hosts và KHÔNG cần quyền admin: app mở browser Chromium với
 * `--host-resolver-rules` nên DNS chỉ bị ghi đè trong cửa sổ đó, hostname giữ nguyên (cert vẫn
 * khớp), và mở song song được nhiều cửa sổ tới nhiều server — thứ file hosts không làm được.
 *
 * Trạng thái Online + độ trễ của từng server là một lần bắt tay TCP thật tới cổng của URL sẽ mở
 * (main làm, xem `HOSTMAP_PROBE`), tự chạy khi mở hộp và khi bấm "Kiểm tra lại".
 */

const uid = (): string => Math.random().toString(36).slice(2, 10)

/** IPv4/IPv6 thô — chỉ để UI cảnh báo sớm; main mới là chỗ validate thật (net.isIP). */
const looksLikeIp = (s: string): boolean => /^[0-9.]+$/.test(s) || s.includes(':')

type View = 'cards' | 'table'
const VIEW_KEY = 'infra.hostmap.view'
const loadView = (): View => (localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards')

/** Trạng thái hiển thị của một server: chưa thử / đang thử / kết quả. */
type Status = { kind: 'checking' } | { kind: 'unknown' } | { kind: 'done'; probe: HostMapProbeDto }

const STATUS_TEXT: Record<NonNullable<HostMapProbeDto['error']>, I18nKey> = {
  refused: 'hostmap.stRefused',
  timeout: 'hostmap.stTimeout',
  unreachable: 'hostmap.stUnreachable'
}

function statusOf(probe: HostMapProbeDto | undefined, running: boolean): Status {
  if (probe) return { kind: 'done', probe }
  return running ? { kind: 'checking' } : { kind: 'unknown' }
}

function StatusLine({ status, compact }: { readonly status: Status; readonly compact?: boolean }) {
  const t = useT()
  const dot = 'inline-block size-2 shrink-0 rounded-full'
  if (status.kind !== 'done') {
    return (
      <span className="text-subtle inline-flex min-w-0 items-center gap-1.5">
        <span className={`${dot} bg-subtle/60 ${status.kind === 'checking' ? 'animate-pulse' : ''}`} />
        <span className="truncate">{t(status.kind === 'checking' ? 'hostmap.checking' : 'hostmap.stUnknown')}</span>
      </span>
    )
  }
  const { probe } = status
  const title = t('hostmap.probeHint', { port: String(probe.port) })
  return probe.ok ? (
    <span className="text-success inline-flex min-w-0 items-center gap-1.5" title={title}>
      <span className={`${dot} bg-success shadow-[0_0_6px_var(--c-success)]`} />
      <span className="truncate">{t('hostmap.stOnline')}</span>
    </span>
  ) : (
    <span className="text-danger inline-flex min-w-0 items-center gap-1.5" title={title}>
      <span className={`${dot} bg-danger`} />
      <span className={compact ? 'truncate' : ''}>{t(STATUS_TEXT[probe.error ?? 'unreachable'])}</span>
    </span>
  )
}

const latency = (s: Status): string => (s.kind === 'done' && s.probe.ok && s.probe.ms !== undefined ? `${s.probe.ms} ms` : '—')

export function HostMapModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { groups, browsers, profilesBytes, loaded, refresh, deleteGroup, clearProfiles } = useHostmapStore()
  const [mode, setMode] = useState<'list' | 'edit'>('list')
  const [editing, setEditing] = useState<HostMapGroupDto | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<HostMapGroupDto | null>(null)
  const [view, setView] = useState<View>(loadView)

  useEffect(() => {
    if (!loaded) void refresh()
  }, [loaded, refresh])

  const changeView = (v: View): void => {
    setView(v)
    localStorage.setItem(VIEW_KEY, v)
  }

  const openNew = (): void => {
    setEditing(null)
    setMode('edit')
  }

  if (mode === 'edit') {
    return (
      <GroupForm
        group={editing}
        onDone={() => {
          setMode('list')
          setEditing(null)
        }}
      />
    )
  }

  const header = (
    <div className="flex items-center gap-4 pr-12">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="server" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('hostmap.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs">{t('hostmap.subtitle')}</div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )

  const footer = (
    <div className="flex items-center gap-3">
      <span className="text-muted inline-flex items-center gap-1.5 text-xs">
        <MonGlyph id="folder" size={15} className="text-subtle" />
        {t('hostmap.profilesSize', { mb: String(Math.round(profilesBytes / 1e6)) })}
      </span>
      {profilesBytes > 0 && (
        <>
          <span className="bg-edge h-4 w-px" />
          <button
            type="button"
            className="text-muted hover:text-danger inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline"
            onClick={() => void clearProfiles()}
          >
            <MonGlyph id="trash" size={13} />
            {t('hostmap.clearData')}
          </button>
        </>
      )}
      <span className="flex-1" />
      <Button variant="primary" className="ui-mon-start inline-flex items-center gap-2 px-4" onClick={openNew}>
        <MonGlyph id="plus" size={15} />
        {t('hostmap.addGroup')}
      </Button>
    </div>
  )

  return (
    <Modal title={t('hostmap.title')} header={header} footer={footer} width="w-[min(1100px,94vw)]" onClose={onClose}>
      <div className="flex flex-col gap-3 py-1">
        <div className="ui-well border-accent/30 bg-accent-soft/15 flex items-start gap-3 rounded-xl border px-4 py-3">
          <MonGlyph id="info" size={20} className="text-accent mt-0.5 shrink-0" />
          <p className="text-muted text-xs leading-relaxed">{t('hostmap.hint')}</p>
        </div>

        {browsers.length === 0 && loaded && (
          <p className="border-warning/40 bg-warning/5 text-warning rounded-lg border px-3 py-2 text-xs leading-relaxed">
            {t('hostmap.noBrowser')}
          </p>
        )}

        {loaded && groups.length === 0 && (
          <div className="border-edge-strong text-subtle flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center text-xs">
            <MonGlyph id="server" size={28} className="text-accent/70" />
            {t('hostmap.empty')}
          </div>
        )}

        {groups.map((g) => (
          <GroupCard
            key={g.id}
            group={g}
            view={view}
            onView={changeView}
            onEdit={() => {
              setEditing(g)
              setMode('edit')
            }}
            onDelete={() => setConfirmDelete(g)}
          />
        ))}
      </div>

      {confirmDelete !== null && (
        <ConfirmModal
          title={t('hostmap.deleteTitle')}
          message={<p>{t('hostmap.deleteMsg', { name: confirmDelete.name })}</p>}
          confirmLabel={t('hostmap.delete')}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const id = confirmDelete.id
            setConfirmDelete(null)
            void deleteGroup(id)
          }}
        />
      )}
    </Modal>
  )
}

/** Một nhóm domain: chọn server, xem thông tin server đang chọn, mở browser / curl. */
function GroupCard({
  group: g,
  view,
  onView,
  onEdit,
  onDelete
}: {
  readonly group: HostMapGroupDto
  readonly view: View
  readonly onView: (v: View) => void
  readonly onEdit: () => void
  readonly onDelete: () => void
}) {
  const t = useT()
  const browsers = useHostmapStore((s) => s.browsers)
  const busy = useHostmapStore((s) => s.busyGroupId === g.id)
  const probeState = useHostmapStore((s) => s.probes[g.id])
  const { setActive, open, openAll, copyCurl, probe } = useHostmapStore.getState()
  const [infoOpen, setInfoOpen] = useState(true)

  // Thử kết nối một lần khi nhóm hiện ra (và khi danh sách server đổi sau lúc Sửa)
  const targetsKey = g.targets.map((x) => `${x.id}=${x.ip}`).join(',')
  useEffect(() => {
    if (g.targets.length > 0) void probe(g.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chạy lại khi bộ server đổi
  }, [g.id, targetsKey, g.url])

  const running = probeState?.running ?? false
  const st = (tg: HostMapTargetDto): Status => statusOf(probeState?.results[tg.id], running)
  const active = g.targets.find((x) => x.id === g.activeTargetId) ?? null
  const url = g.url ?? (g.patterns[0] ? `https://${g.patterns[0].replace(/^\*\./, '')}/` : '—')
  const noBrowser = browsers.length === 0

  return (
    <section className="ui-card border-edge-strong bg-panel rounded-2xl border">
      {/* Đầu nhóm: tên, số domain, danh sách domain, Sửa / Xoá */}
      <header className="border-edge flex items-center gap-3 border-b px-4 py-3">
        <span className="border-edge-strong bg-input text-accent grid size-11 shrink-0 place-items-center rounded-xl border">
          <MonGlyph id="globe" size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-content truncate text-base font-bold">{g.name}</span>
            <span className="border-accent/40 text-muted shrink-0 rounded-full border px-2 py-px text-[11px]">
              {t('hostmap.countDomains', { n: String(g.patterns.length) })}
            </span>
          </div>
          <p className="text-muted mt-0.5 flex min-w-0 items-center gap-1.5 text-xs" title={g.patterns.join(', ')}>
            <MonGlyph id="link" size={13} className="text-subtle shrink-0" />
            <span className="truncate">{g.patterns.join(', ') || '—'}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="ui-tbtn border-edge-strong text-muted hover:bg-hover hover:text-content inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs"
        >
          <MonGlyph id="pen" size={14} />
          {t('hostmap.edit')}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="ui-tbtn border-edge-strong text-muted hover:text-danger hover:border-danger/50 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs"
        >
          <MonGlyph id="trash" size={14} />
          {t('hostmap.delete')}
        </button>
      </header>

      <div className="flex flex-col gap-3 px-4 py-3">
        {/* Thanh chọn server: tiêu đề, kiểm tra lại, đổi dạng thẻ / bảng */}
        <div className="flex flex-wrap items-center gap-2">
          <MonGlyph id="server" size={16} className="text-accent" />
          <span className="text-content text-sm font-medium">{t('hostmap.pickServer')}</span>
          <span className="flex-1" />
          {g.targets.length > 0 && (
            <button
              type="button"
              disabled={running}
              onClick={() => void probe(g.id)}
              title={t('hostmap.recheckHint')}
              className="text-muted hover:text-content inline-flex items-center gap-1 text-xs disabled:opacity-60"
            >
              <span className={running ? 'animate-spin' : ''}>
                <MonGlyph id="refresh" size={13} />
              </span>
              {t(running ? 'hostmap.checking' : 'hostmap.recheck')}
            </button>
          )}
          <div className="flex gap-1">
            {(['cards', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => onView(v)}
                className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs"
              >
                <MonGlyph id={v === 'cards' ? 'grid' : 'list'} size={13} />
                {t(v === 'cards' ? 'hostmap.viewCards' : 'hostmap.viewTable')}
              </button>
            ))}
          </div>
        </div>

        {g.targets.length === 0 ? (
          <p className="text-subtle text-xs">{t('hostmap.noTarget')}</p>
        ) : view === 'cards' ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
            {g.targets.map((tg) => {
              const on = tg.id === g.activeTargetId
              const s = st(tg)
              return (
                <button
                  key={tg.id}
                  type="button"
                  aria-pressed={on}
                  title={tg.note ? `${tg.ip} — ${tg.note}` : tg.ip}
                  onClick={() => void setActive(g.id, tg.id)}
                  className={`relative flex flex-col rounded-xl border text-left transition-colors ${
                    on
                      ? 'border-accent bg-accent-soft/30 shadow-[0_0_14px_color-mix(in_srgb,var(--c-accent)_35%,transparent)]'
                      : 'border-edge-strong bg-input hover:border-accent/50'
                  }`}
                >
                  {on && (
                    <span className="bg-accent text-white absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full">
                      <MonGlyph id="check" size={12} />
                    </span>
                  )}
                  <span className="flex items-center gap-2.5 px-3 pt-2.5 pb-2">
                    <MonGlyph id="server" size={26} className={on ? 'text-accent' : 'text-muted'} />
                    <span className="min-w-0">
                      <span className="text-content block truncate text-sm font-semibold">{tg.label}</span>
                      <span className="text-muted block truncate font-mono text-[11px]">{tg.ip}</span>
                    </span>
                  </span>
                  <span className="border-edge flex items-center justify-between gap-2 border-t px-3 py-1.5 text-xs">
                    <StatusLine status={s} compact />
                    <span className="text-muted shrink-0 font-mono text-[11px]">{latency(s)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="border-edge-strong overflow-x-auto rounded-xl border">
            <table className="w-full text-xs">
              <thead className="text-subtle bg-input text-left text-[11px] uppercase">
                <tr>
                  <th className="w-8 px-3 py-2" />
                  <th className="px-3 py-2 font-medium">{t('hostmap.colServer')}</th>
                  <th className="px-3 py-2 font-medium">{t('hostmap.fIp')}</th>
                  <th className="px-3 py-2 font-medium">{t('hostmap.fStatus')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('hostmap.fLatency')}</th>
                  <th className="px-3 py-2 font-medium">{t('hostmap.fNote')}</th>
                </tr>
              </thead>
              <tbody>
                {g.targets.map((tg) => {
                  const on = tg.id === g.activeTargetId
                  const s = st(tg)
                  return (
                    <tr
                      key={tg.id}
                      onClick={() => void setActive(g.id, tg.id)}
                      className={`border-edge cursor-pointer border-t ${on ? 'bg-accent-soft/25' : 'hover:bg-hover'}`}
                    >
                      <td className="px-3 py-2">
                        <span
                          role="radio"
                          aria-checked={on}
                          className={`grid size-3.5 place-items-center rounded-full border ${on ? 'border-accent' : 'border-edge-strong'}`}
                        >
                          {on && <span className="bg-accent size-1.5 rounded-full" />}
                        </span>
                      </td>
                      <td className="text-content px-3 py-2 font-semibold">{tg.label}</td>
                      <td className="text-muted px-3 py-2 font-mono">{tg.ip}</td>
                      <td className="px-3 py-2">
                        <StatusLine status={s} />
                      </td>
                      <td className="text-muted px-3 py-2 text-right font-mono">{latency(s)}</td>
                      <td className="text-muted max-w-[16rem] truncate px-3 py-2">{tg.note ?? '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Thông tin server đang chọn */}
        {active && (
          <div className="ui-well border-edge-strong bg-input rounded-xl border">
            <button
              type="button"
              aria-expanded={infoOpen}
              onClick={() => setInfoOpen((v) => !v)}
              className="text-content flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium"
            >
              <span className={`transition-transform ${infoOpen ? 'rotate-90' : ''}`}>
                <MonGlyph id="chevron" size={13} />
              </span>
              {t('hostmap.info', { name: active.label })}
            </button>
            {infoOpen && (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-y-2 px-3 pb-3">
                <InfoCell icon="term" label={t('hostmap.fIp')} value={<span className="font-mono">{active.ip}</span>} />
                <InfoCell
                  icon="external"
                  label={t('hostmap.fUrl')}
                  value={<span className="block truncate font-mono" title={url}>{url}</span>}
                />
                <InfoCell
                  icon="pulse"
                  label={t('hostmap.fStatus')}
                  value={<StatusLine status={st(active)} />}
                />
                <InfoCell icon="clock" label={t('hostmap.fLatency')} value={latency(st(active))} />
                <InfoCell icon="info" label={t('hostmap.fNote')} value={active.note ?? '—'} />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            className="ui-mon-start inline-flex items-center gap-2 px-4"
            disabled={busy || g.activeTargetId === null || noBrowser}
            onClick={() => void open(g.id)}
          >
            <MonGlyph id="external" size={15} />
            {busy ? '…' : t('hostmap.openBrowser')}
          </Button>
          <Button
            className="inline-flex items-center gap-2 px-4"
            disabled={busy || g.targets.length < 2 || noBrowser}
            title={t('hostmap.openAllHint')}
            onClick={() => void openAll(g.id)}
          >
            <MonGlyph id="layers" size={15} />
            {t('hostmap.openAll', { n: String(g.targets.length) })}
          </Button>
          <Button
            className="inline-flex items-center gap-2 px-4"
            disabled={g.activeTargetId === null}
            title={t('hostmap.curlHint')}
            onClick={() => void copyCurl(g.id)}
          >
            <MonGlyph id="copy" size={15} />
            {t('hostmap.curl')}
          </Button>
        </div>
      </div>
    </section>
  )
}

function InfoCell({ icon, label, value }: { readonly icon: MonGlyphId; readonly label: string; readonly value: ReactNode }) {
  return (
    <div className="border-edge flex min-w-0 items-center gap-2.5 border-l px-3 first:border-l-0">
      <MonGlyph id={icon} size={18} className="text-muted shrink-0" />
      <div className="min-w-0 text-xs">
        <div className="text-subtle text-[11px]">{label}</div>
        <div className="text-content min-w-0">{value}</div>
      </div>
    </div>
  )
}

/** Form thêm/sửa 1 nhóm: domain (mỗi dòng 1) + danh sách server đích. */
function GroupForm({ group, onDone }: { group: HostMapGroupDto | null; onDone: () => void }) {
  const t = useT()
  const saveGroup = useHostmapStore((s) => s.saveGroup)
  const browsers = useHostmapStore((s) => s.browsers)
  const hosts = useDataStore((s) => s.hosts)

  const [name, setName] = useState(group?.name ?? '')
  const [patternsText, setPatternsText] = useState((group?.patterns ?? []).join('\n'))
  const [targets, setTargets] = useState<HostMapTargetDto[]>(group?.targets ?? [])
  const [url, setUrl] = useState(group?.url ?? '')
  const [browserId, setBrowserId] = useState(group?.browserId ?? '')
  const [error, setError] = useState<string | null>(null)

  /** Server đã lưu trong app mà hostname là IP → thêm được trực tiếp làm đích. */
  const ipHosts = hosts.filter((h) => looksLikeIp(h.hostname))

  const patterns = patternsText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  const setTarget = (i: number, patch: Partial<HostMapTargetDto>): void =>
    setTargets((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const submit = async (): Promise<void> => {
    setError(null)
    if (name.trim().length === 0) return setError(t('hostmap.errName'))
    if (patterns.length === 0) return setError(t('hostmap.errDomains'))
    const clean = targets
      .map((x) => {
        const note = x.note?.trim()
        return { id: x.id, label: x.label.trim() || x.ip.trim(), ip: x.ip.trim(), ...(note ? { note } : {}) }
      })
      .filter((x) => x.ip.length > 0)
    if (clean.length === 0) return setError(t('hostmap.errTargets'))
    const ok = await saveGroup({
      ...(group ? { id: group.id } : {}),
      name: name.trim(),
      patterns,
      targets: clean,
      activeTargetId: clean.some((x) => x.id === group?.activeTargetId) ? group!.activeTargetId : (clean[0]?.id ?? null),
      url: url.trim().length > 0 ? url.trim() : null,
      browserId: browserId.length > 0 ? browserId : null
    })
    if (ok) onDone()
  }

  return (
    <Modal title={group ? t('hostmap.editTitle') : t('hostmap.addTitle')} onClose={onDone} closeOnBackdrop={false}>
      <div className="w-[600px] max-w-full">
        <Field label={t('hostmap.name')}>
          <TextInput value={name} placeholder={t('hostmap.namePh')} onChange={(e) => setName(e.target.value)} />
        </Field>

        <Field label={t('hostmap.domains')}>
          <TextArea
            rows={5}
            value={patternsText}
            placeholder={'www.example.com\nvn.example.net\n*.example.net'}
            onChange={(e) => setPatternsText(e.target.value)}
          />
        </Field>
        <p className="text-subtle -mt-1.5 mb-2.5 text-[10px] leading-relaxed">{t('hostmap.domainsHint')}</p>

        <span className="text-muted mb-1 block text-[11px] font-medium tracking-wide uppercase">
          {t('hostmap.targets')}
        </span>
        {targets.map((tg, i) => (
          <div key={tg.id} className="mb-1.5 flex items-center gap-1.5">
            <TextInput
              className="!w-28"
              value={tg.label}
              placeholder={t('hostmap.targetLabelPh')}
              onChange={(e) => setTarget(i, { label: e.target.value })}
            />
            <TextInput
              className="!w-40"
              value={tg.ip}
              placeholder="203.0.113.10"
              onChange={(e) => setTarget(i, { ip: e.target.value })}
            />
            <TextInput
              className="min-w-0 flex-1"
              value={tg.note ?? ''}
              maxLength={120}
              placeholder={t('hostmap.notePh')}
              onChange={(e) => setTarget(i, { note: e.target.value })}
            />
            <button
              className="border-edge-strong text-muted hover:text-danger hover:border-danger/50 shrink-0 rounded border px-2 py-1 text-[11px]"
              title={t('hostmap.removeTarget')}
              onClick={() => setTargets((prev) => prev.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </div>
        ))}

        <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
          <Button
            className="!px-2 !py-1 !text-xs"
            onClick={() => setTargets((prev) => [...prev, { id: uid(), label: '', ip: '' }])}
          >
            {t('hostmap.addTarget')}
          </Button>
          {ipHosts.length > 0 && (
            <Select
              className="!w-auto !text-xs"
              value=""
              onChange={(e) => {
                const h = ipHosts.find((x) => x.id === e.target.value)
                if (h) setTargets((prev) => [...prev, { id: uid(), label: h.label, ip: h.hostname }])
              }}
            >
              <option value="">{t('hostmap.fromServer')}</option>
              {ipHosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label} — {h.hostname}
                </option>
              ))}
            </Select>
          )}
        </div>

        <Field label={t('hostmap.url')}>
          <TextInput
            value={url}
            placeholder={patterns[0] ? `https://${patterns[0].replace(/^\*\./, '')}/` : 'https://…'}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>

        <Field label={t('hostmap.browser')}>
          <Select value={browserId} onChange={(e) => setBrowserId(e.target.value)}>
            <option value="">{t('hostmap.browserAuto')}</option>
            {browsers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>

        {error !== null && <p className="text-danger mb-2 text-[11px]">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button className="!px-3 !py-1 !text-xs" onClick={onDone}>
            {t('hostmap.cancel')}
          </Button>
          <Button variant="primary" className="!px-3 !py-1 !text-xs" onClick={() => void submit()}>
            {t('hostmap.save')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
