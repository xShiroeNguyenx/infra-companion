import { useEffect, useMemo, useState } from 'react'
import {
  PLUGIN_CHECK_DEFAULT_EVERY_MINUTES,
  PLUGIN_CHECK_MIN_EVERY_MINUTES,
  pluginCheckWorst,
  type PluginCheckDefDto,
  type PluginCheckIncidentDto,
  type PluginCheckReason,
  type PluginCheckReadiness,
  type PluginCheckRunDto,
  type PluginCheckScheduleDto,
  type PluginChecksOverviewDto,
  type PluginV2Dto
} from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { usePluginChecksStore } from '../../stores/pluginChecks'
import { pluginRunnable, pluginText, usePluginsV2Store } from '../../stores/pluginsV2'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'
import { errorMessage, useToastsStore } from '../../stores/toasts'
import { Button, ConfirmModal, Field, Select } from '../ui'
import { useAgo } from './useAgo'

/**
 * Kiểm tra định kỳ của plugin (docs/plugin-checks.md): bật phép kiểm cho máy hoặc kết nối DB, xem vấn đề
 * đang mở và độ phủ. Nằm trong trang Lịch chạy tự động. Mọi quyết định ở main; ở đây chỉ hiện và chuyển lời.
 */

const LOCALES = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' } as const
const EVERY_PRESETS = [5, 10, 15, 30, 60, 120, 360, 720, 1440]

type T = ReturnType<typeof useT>

export const everyText = (t: T, minutes: number): string =>
  minutes % 1440 === 0 ? t('pchk.everyDay', { n: minutes / 1440 }) : minutes % 60 === 0 ? t('pchk.everyHour', { n: minutes / 60 }) : t('pchk.everyMin', { n: minutes })
/** Các chu kỳ cho chọn: mức hay dùng, mức tối thiểu của phép kiểm và mức đang đặt. */
export function everyOptions(minEvery: number, current: number): number[] {
  const min = Math.max(PLUGIN_CHECK_MIN_EVERY_MINUTES, minEvery)
  return [...new Set([...EVERY_PRESETS, min, current])].filter((m) => m >= min).sort((a, b) => a - b)
}
const reasonText = (t: T, reason: PluginCheckReason): string => t(`pchk.reason.${reason}` as I18nKey)

const checkKey = (pluginId: string, checkId: string): string => `${pluginId}/${checkId}`

/** Vấn đề nặng lên trước, rồi lịch đang không kiểm được, rồi theo tên máy. */
function ordered(list: readonly PluginCheckScheduleDto[]): PluginCheckScheduleDto[] {
  const rank = (s: PluginCheckScheduleDto): number => {
    const worst = pluginCheckWorst(s)
    return worst === 'danger' ? 0 : worst === 'warn' ? 1 : s.readiness !== 'ok' || s.lastFailure ? 2 : 3
  }
  return [...list].sort((a, b) => rank(a) - rank(b) || a.target.label.localeCompare(b.target.label, undefined, { numeric: true }) || a.title.localeCompare(b.title))
}

/** Số lịch đang có vấn đề, cho huy hiệu trên tab. */
export function pluginCheckProblems(overview: PluginChecksOverviewDto | null): number {
  return (overview?.schedules ?? []).filter((s) => s.enabled && pluginCheckWorst(s) !== null).length
}

/** `newFor`: mở sẵn form bật kiểm tra cho plugin này (chỉ đọc lúc mount). */
export function PluginChecksView({ newFor = null }: { newFor?: string | null }) {
  const t = useT()
  const overview = usePluginChecksStore((s) => s.overview)
  const plugins = usePluginsV2Store((s) => s.overview?.plugins)
  const [form, setForm] = useState<'new' | PluginCheckScheduleDto | null>(newFor ? 'new' : null)
  const [confirmDelete, setConfirmDelete] = useState<PluginCheckScheduleDto | null>(null)
  const lang = useSettingsStore((s) => s.language)

  useEffect(() => {
    void usePluginChecksStore.getState().load()
  }, [])

  const offered = useMemo(() => (plugins ?? []).filter((p) => p.checks.length > 0 && pluginRunnable(p)), [plugins])
  const list = useMemo(() => ordered(overview?.schedules ?? []), [overview])

  if (!overview) return <p className="text-subtle py-8 text-center text-xs">…</p>
  if (form) return <CheckForm editing={form === 'new' ? null : form} plugins={offered} preferred={newFor} overview={overview} onDone={() => setForm(null)} />

  return (
    <>
      <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('pchk.hint')}</p>
      {list.length > 0 && !overview.remember && <RememberNote />}
      {list.length === 0 ? (
        <p className="text-subtle py-8 text-center text-xs leading-relaxed">{offered.length === 0 ? t('pchk.noPlugin') : t('pchk.empty')}</p>
      ) : (
        <div className="space-y-1.5">
          {list.map((s) => (
            <CheckRow key={s.id} schedule={s} locked={overview.vaultLocked} onEdit={() => setForm(s)} onDelete={() => setConfirmDelete(s)} />
          ))}
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        {offered.length === 0 && <Button onClick={() => usePluginsV2Store.getState().openCenter('market')}>{t('pchk.openMarket')}</Button>}
        <Button variant="primary" disabled={offered.length === 0 || overview.vaultLocked} onClick={() => setForm('new')}>
          {t('pchk.new')}
        </Button>
      </div>
      {confirmDelete && (
        <ConfirmModal
          title={t('pchk.deleteTitle')}
          message={t('pchk.deleteMsg', { check: pluginText(confirmDelete, lang), target: confirmDelete.target.label })}
          onConfirm={() => {
            void window.infra.pluginChecks.remove(confirmDelete.id)
            setConfirmDelete(null)
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </>
  )
}

/** "Ghi nhớ" tắt thì vault tự khoá và lượt ban đêm bị bỏ: không nói ra thì người dùng tưởng vẫn được kiểm. */
export function RememberNote() {
  const t = useT()
  return <p className="border-warning/40 bg-warning/10 text-content mb-3 rounded border px-3 py-2 text-[11px] leading-relaxed">{t('pchk.rememberOff')}</p>
}

function CheckRow({ schedule: s, locked, onEdit, onDelete }: { schedule: PluginCheckScheduleDto; locked: boolean; onEdit: () => void; onDelete: () => void }) {
  const t = useT()
  const ago = useAgo()
  const lang = useSettingsStore((st) => st.language)
  const hasPage = usePluginsV2Store((st) => st.overview?.plugins.find((p) => p.id === s.pluginId)?.tabs[0]?.id ?? null)
  const [runsOpen, setRunsOpen] = useState(false)
  const toast = (key: I18nKey): void => useToastsStore.getState().push(t(key), 'error')

  const worst = pluginCheckWorst(s)
  const blocked = s.enabled && s.readiness !== 'ok'
  const dot = !s.enabled
    ? 'bg-edge-strong'
    : s.running
      ? 'bg-warning animate-pulse'
      : worst === 'danger'
        ? 'bg-danger'
        : worst === 'warn' || blocked || s.lastFailure
          ? 'bg-warning'
          : s.lastOkAt !== null
            ? 'bg-success'
            : 'bg-edge-strong'

  const danger = (s.incidents ?? []).filter((i) => i.level === 'danger').length
  const warn = (s.incidents ?? []).length - danger
  const state =
    s.incidents === null
      ? t('pchk.locked')
      : worst !== null
        ? [danger > 0 ? t('pchk.nDanger', { n: danger }) : '', warn > 0 ? t('pchk.nWarn', { n: warn }) : ''].filter(Boolean).join(', ')
        : s.lastOkAt !== null
          ? t('pchk.clean')
          : t('pchk.never')

  const run = async (): Promise<void> => {
    try {
      const r = await window.infra.pluginChecks.runNow(s.id)
      if (!r.ok) toast(`pchk.runErr.${r.error}` as I18nKey)
    } catch (e) {
      useToastsStore.getState().push(errorMessage(e), 'error')
    }
  }
  const toggle = async (): Promise<void> => {
    try {
      await window.infra.pluginChecks.save({ id: s.id, pluginId: s.pluginId, checkId: s.checkId, targetId: s.target.id, everyMinutes: s.everyMinutes, enabled: !s.enabled })
    } catch (e) {
      useToastsStore.getState().push(errorMessage(e), 'error')
    }
  }

  return (
    <div className="ui-well border-edge bg-input rounded border">
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} />
        <div className="min-w-52 flex-1">
          <div className="text-content flex min-w-0 items-center gap-1.5 text-xs">
            <span className="truncate font-medium">{s.target.label}</span>
            <span className="text-muted truncate">· {pluginText(s, lang)}</span>
            {!s.enabled && <span className="text-subtle shrink-0 text-[10px]">· {t('jobs.paused')}</span>}
          </div>
          <div className={`text-[11px] ${worst === 'danger' ? 'text-danger' : worst === 'warn' ? 'text-warning' : 'text-subtle'}`}>
            {s.running ? t('pchk.running') : state}
            {s.lastOkAt !== null && <span className="text-subtle"> · {t('pchk.checkedAgo', { ago: ago(s.lastOkAt) })}</span>}
          </div>
          <div className="text-subtle flex flex-wrap gap-x-2 text-[10px]">
            <span>{s.pluginName}</span>
            <span>{everyText(t, s.everyMinutes)}</span>
            {s.enabled && <Coverage schedule={s} />}
          </div>
        </div>
        <button type="button" className="text-subtle hover:text-content shrink-0 text-[11px]" onClick={() => setRunsOpen(!runsOpen)}>
          {runsOpen ? t('jobs.hideRuns') : t('jobs.showRuns')}
        </button>
        {hasPage && (
          <button type="button" className="text-subtle hover:text-content shrink-0 text-[11px]" onClick={() => useTabsStore.getState().openPluginTab(s.pluginId, hasPage)}>
            {t('pchk.openPlugin')}
          </button>
        )}
        <Button type="button" className="!px-2 !py-1 !text-xs" disabled={s.running || locked || s.readiness !== 'ok'} onClick={() => void run()}>
          {s.running ? '…' : `▶ ${t('pchk.runNow')}`}
        </Button>
        <Button type="button" className="!px-2 !py-1 !text-xs" onClick={() => void toggle()}>
          {s.enabled ? t('jobs.pause') : t('jobs.resume')}
        </Button>
        <Button type="button" className="!px-2 !py-1 !text-xs" onClick={onEdit}>
          {t('jobs.edit')}
        </Button>
        <Button type="button" variant="danger" className="!px-2 !py-1 !text-xs" onClick={onDelete}>
          {t('common.delete')}
        </Button>
      </div>

      {blocked && <Notice text={t(`pchk.ready.${s.readiness as Exclude<PluginCheckReadiness, 'ok'>}` as I18nKey)} />}
      {s.enabled && !blocked && s.lastFailure && (
        <Notice
          text={t('pchk.failed', { ago: ago(s.lastFailure.at), reason: reasonText(t, s.lastFailure.reason) })}
          detail={s.lastFailure.message}
        />
      )}
      {(s.incidents ?? []).map((i) => (
        <IncidentRow key={i.key} incident={i} />
      ))}
      {s.notes.length > 0 && (
        <details className="border-edge border-t px-3 py-1.5 text-[11px]">
          <summary className="text-subtle cursor-pointer">{t('pchk.notes', { n: s.notes.length })}</summary>
          <ul className="text-muted mt-1 space-y-0.5">
            {s.notes.map((n) => (
              <li key={n.key}>
                {n.title}
                {n.detail && <span className="text-subtle"> · {n.detail}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {runsOpen && <CheckRuns id={s.id} lastSeen={s.lastRun?.id} />}
    </div>
  )
}

function Notice({ text, detail }: { text: string; detail?: string | null }) {
  return (
    <div className="border-edge text-warning border-t px-3 py-1.5 text-[11px] leading-relaxed">
      {text}
      {detail && <div className="text-subtle break-words">{detail}</div>}
    </div>
  )
}

function IncidentRow({ incident: i }: { incident: PluginCheckIncidentDto }) {
  const t = useT()
  const ago = useAgo()
  return (
    <div className={`border-edge flex min-w-0 items-start gap-2 border-t px-3 py-1.5 text-[11px] ${i.present ? '' : 'opacity-60'}`}>
      <span className={`mt-1 size-1.5 shrink-0 rounded-full ${i.level === 'danger' ? 'bg-danger' : 'bg-warning'}`} />
      <div className="min-w-0 flex-1">
        <div className="text-content break-words">{i.title}</div>
        {i.detail && <div className="text-subtle break-words whitespace-pre-wrap">{i.detail}</div>}
      </div>
      <span className="text-subtle shrink-0 text-right text-[10px]">
        {t('pchk.since', { ago: ago(i.since) })}
        {!i.present && <div>{t('pchk.quiet')}</div>}
        {i.present && !i.notified && <div>{t('pchk.unconfirmed')}</div>}
      </span>
    </div>
  )
}

function Coverage({ schedule: s }: { schedule: PluginCheckScheduleDto }) {
  const t = useT()
  const c = s.coverage
  if (c.expected === 0) return null
  const gaps = [
    c.failed > 0 ? t('pchk.covFailed', { n: c.failed }) : '',
    c.skippedLocked > 0 ? t('pchk.covLocked', { n: c.skippedLocked }) : '',
    c.skippedOther > 0 ? t('pchk.covSkipped', { n: c.skippedOther }) : '',
    c.missed > 0 ? t('pchk.covMissed', { n: c.missed }) : ''
  ].filter(Boolean)
  return (
    <span className={gaps.length > 0 ? 'text-warning' : ''}>
      {t('pchk.coverage', { ok: c.ok, n: c.expected })}
      {gaps.length > 0 && ` (${gaps.join(', ')})`}
    </span>
  )
}

function CheckRuns({ id, lastSeen }: { id: string; lastSeen: number | undefined }) {
  const t = useT()
  const locale = LOCALES[useSettingsStore((s) => s.language)]
  const [runs, setRuns] = useState<PluginCheckRunDto[] | null>(null)
  useEffect(() => {
    let alive = true
    void window.infra.pluginChecks.runs(id).then((rows) => {
      if (alive) setRuns(rows)
    })
    return () => {
      alive = false
    }
  }, [id, lastSeen])
  if (runs === null) return <div className="text-subtle px-3 pb-2 text-[11px]">…</div>
  if (runs.length === 0) return <div className="text-subtle px-3 pb-2 text-[11px]">{t('jobs.noRuns')}</div>
  const resultText = (r: PluginCheckRunDto): string => {
    if (r.outcome !== 'ok') return `${t(r.outcome === 'skipped' ? 'pchk.runSkipped' : 'pchk.runFailed')}: ${r.reason ? reasonText(t, r.reason) : '?'}`
    if (r.danger + r.warn === 0) return t('pchk.clean')
    return [r.danger > 0 ? t('pchk.nDanger', { n: r.danger }) : '', r.warn > 0 ? t('pchk.nWarn', { n: r.warn }) : ''].filter(Boolean).join(', ')
  }
  const tone = (r: PluginCheckRunDto): string => (r.outcome === 'failed' || r.danger > 0 ? 'text-danger' : r.outcome === 'skipped' || r.warn > 0 ? 'text-warning' : 'text-muted')
  return (
    <div className="border-edge max-h-56 overflow-y-auto border-t px-3 py-1.5">
      {runs.map((r) => (
        <div key={r.id} className="flex items-center gap-2 py-0.5 text-[11px]">
          <span className="text-subtle shrink-0 tabular-nums">
            {new Date(r.startedAt).toLocaleString(locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className={`min-w-0 flex-1 truncate ${tone(r)}`}>{resultText(r)}</span>
          {r.outcome !== 'skipped' && <span className="text-subtle shrink-0">{(r.durationMs / 1000).toFixed(1)}s</span>}
        </div>
      ))}
    </div>
  )
}

function CheckForm({
  editing,
  plugins,
  preferred,
  overview,
  onDone
}: {
  editing: PluginCheckScheduleDto | null
  plugins: readonly PluginV2Dto[]
  /** Plugin chọn sẵn khi tạo mới. */
  preferred: string | null
  overview: PluginChecksOverviewDto
  onDone: () => void
}) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const allHosts = useDataStore((s) => s.hosts)
  const start = plugins.find((p) => p.id === preferred) ?? plugins[0]
  const first = start?.checks[0]
  const [picked, setPicked] = useState(editing ? checkKey(editing.pluginId, editing.checkId) : start && first ? checkKey(start.id, first.id) : '')
  const [every, setEvery] = useState(editing?.everyMinutes ?? first?.defaultEveryMinutes ?? PLUGIN_CHECK_DEFAULT_EVERY_MINUTES)
  const [targets, setTargets] = useState<ReadonlySet<string>>(() => new Set())
  const [dbs, setDbs] = useState<Array<{ id: string; label: string }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const plugin = plugins.find((p) => picked.startsWith(`${p.id}/`))
  const check = plugin?.checks.find((c) => checkKey(plugin.id, c.id) === picked)
  const pluginId = plugin?.id ?? null
  const isDb = check?.target === 'db'

  const loadDbs = async (id: string): Promise<void> => setDbs(await window.infra.pluginsV2.dbList(id))
  useEffect(() => {
    if (!isDb || !pluginId) return
    window.infra.pluginsV2
      .dbList(pluginId)
      .then(setDbs)
      .catch((e: unknown) => setError(errorMessage(e)))
  }, [isDb, pluginId])

  const taken = new Set(overview.schedules.filter((s) => checkKey(s.pluginId, s.checkId) === picked).map((s) => s.target.id))
  const options = isDb ? dbs : allHosts.filter((h) => h.protocol === 'ssh')

  const pick = (key: string): void => {
    setPicked(key)
    setTargets(new Set())
    setError(null)
    const next: PluginCheckDefDto | undefined = plugins.flatMap((p) => p.checks.map((c) => ({ key: checkKey(p.id, c.id), c }))).find((x) => x.key === key)?.c
    if (next) setEvery(next.defaultEveryMinutes)
  }
  const toggle = (id: string): void =>
    setTargets((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const manageDbs = async (): Promise<void> => {
    if (!pluginId) return
    try {
      const c = await window.infra.pluginChecks.pickDb(pluginId, null)
      await loadDbs(pluginId)
      if (c && !taken.has(c.id)) setTargets((prev) => new Set([...prev, c.id]))
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const submit = async (): Promise<void> => {
    setError(null)
    if (!editing && targets.size === 0) return setError(t(isDb ? 'pchk.errDb' : 'jobs.errHosts'))
    setBusy(true)
    try {
      if (editing) {
        const r = await window.infra.pluginChecks.save({ id: editing.id, pluginId: editing.pluginId, checkId: editing.checkId, targetId: editing.target.id, everyMinutes: every, enabled: editing.enabled })
        if (!r.ok) return setError(t(`pchk.saveErr.${r.error}` as I18nKey))
        return onDone()
      }
      if (!plugin || !check) return
      const failed: string[] = []
      const left = new Set(targets)
      for (const id of targets) {
        const r = await window.infra.pluginChecks.save({ pluginId: plugin.id, checkId: check.id, targetId: id, everyMinutes: every, enabled: true })
        if (r.ok) left.delete(id)
        else failed.push(`${options.find((o) => o.id === id)?.label ?? id}: ${t(`pchk.saveErr.${r.error}` as I18nKey)}`)
      }
      // Máy nào bật được thì đã bật: chỉ giữ lại những máy hỏng để người dùng thử tiếp
      if (failed.length === 0) onDone()
      else {
        setTargets(left)
        setError(failed.join(' · '))
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="text-content mb-2 text-xs font-semibold">
        {editing ? t('pchk.editTitle', { check: pluginText(editing, lang), target: editing.target.label }) : t('pchk.newTitle')}
      </div>

      {!editing && (
        <Field label={t('pchk.which')}>
          <Select value={picked} onChange={(e) => pick(e.target.value)}>
            {plugins.flatMap((p) =>
              p.checks.map((c) => (
                <option key={checkKey(p.id, c.id)} value={checkKey(p.id, c.id)}>
                  {p.name} · {pluginText(c, lang)}
                </option>
              ))
            )}
          </Select>
        </Field>
      )}

      {!editing && (
        // Không dùng <Field>: nó là <label>, bấm vào khoảng trống sẽ tick nhầm ô đầu tiên
        <div className="mb-2.5">
          <div className="mb-1 flex items-center gap-2">
            <span className="text-muted flex-1 text-[11px] font-medium tracking-wide uppercase">{t(isDb ? 'pchk.dbs' : 'jobs.hosts', { n: targets.size })}</span>
            {isDb && (
              <button type="button" className="text-subtle hover:text-content text-[11px]" onClick={() => void manageDbs()}>
                {t('pchk.manageDb')}
              </button>
            )}
          </div>
          <div className="ui-well border-edge bg-input max-h-44 overflow-y-auto rounded border p-1">
            {options.length === 0 && <p className="text-subtle px-2 py-1 text-[11px]">{t(isDb ? 'pchk.noDb' : 'pchk.noHost')}</p>}
            {options.map((o) => (
              <label key={o.id} className={`flex items-center gap-2 rounded px-2 py-1 text-xs ${taken.has(o.id) ? 'text-subtle' : 'text-muted hover:bg-hover cursor-pointer'}`}>
                <input type="checkbox" className="accent-accent" disabled={taken.has(o.id)} checked={targets.has(o.id) || taken.has(o.id)} onChange={() => toggle(o.id)} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {taken.has(o.id) && <span className="text-[10px]">{t('pchk.already')}</span>}
              </label>
            ))}
          </div>
        </div>
      )}

      <Field label={t('pchk.every')}>
        <Select value={every} onChange={(e) => setEvery(Number(e.target.value))}>
          {everyOptions(check?.minEveryMinutes ?? 0, every).map((m) => (
            <option key={m} value={m}>
              {everyText(t, m)}
            </option>
          ))}
        </Select>
      </Field>

      {check && (
        <div className="border-edge bg-panel mb-3 rounded border px-3 py-2 text-[11px]">
          <div className="text-muted mb-1">{t('pchk.scripts')}</div>
          <ul className="space-y-1">
            {check.scripts.map((s) => (
              <li key={s.id}>
                <span className="text-content font-mono">{s.file}</span> <span className="text-subtle">{s.description}</span>
              </li>
            ))}
          </ul>
          <div className="text-subtle mt-1.5 leading-relaxed">{t('pchk.scriptsNote')}</div>
        </div>
      )}
      {!overview.remember && <RememberNote />}

      {error && <p className="text-danger mb-3 text-xs">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || (!editing && !check)}>
          {editing ? t('common.save') : t('pchk.enable')}
        </Button>
      </div>
    </form>
  )
}
