import { useEffect, useMemo, useRef, useState } from 'react'
import { groupByOutput, type BulkHostResult } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { Button, TextInput } from './ui'
import { ServerIcon } from './diagram'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

/**
 * Bulk Execution / Runbook (F03): chạy 1 lệnh trên N host song song — mở dạng TAB.
 *
 * Cả fleet là một LƯỚI ô server: bấm ô để chọn, bấm Chạy thì từng ô đổi màu theo tiến độ (chờ →
 * đang chạy → xong / lỗi), và các host cho output giống nhau mang cùng một chữ cái nhóm (A, B…)
 * nên host lệch lộ ra ngay trên lưới, không phải đọc từng khối output. Bấm một ô đã chạy để xem
 * output của riêng nó ở cột phải.
 *
 * Là tab chứ không phải popup: lệnh chạy tới 120s trên mỗi host, popup thì khoá cả app trong lúc
 * chờ. Tab ẩn đi vẫn giữ lượt chạy; ĐÓNG tab mới huỷ (xem effect bên dưới).
 */

const GROUP_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const NO_GROUP = ''

type Tone = 'idle' | 'selected' | 'pending' | 'running' | 'ok' | 'nonzero' | 'error'

const TILE_CLASS: Record<Tone, string> = {
  idle: 'border-edge text-muted hover:border-edge-strong hover:bg-hover',
  selected: 'border-accent bg-accent-soft/25 text-content',
  pending: 'border-edge-strong text-muted',
  running: 'border-warning bg-warning/10 text-content',
  ok: 'border-success bg-success/10 text-content',
  nonzero: 'border-warning bg-warning/10 text-content',
  error: 'border-danger bg-danger/10 text-content'
}

function toneOf(result: BulkHostResult | undefined, selected: boolean): Tone {
  if (!result) return selected ? 'selected' : 'idle'
  if (result.phase === 'pending') return 'pending'
  if (result.phase === 'running') return 'running'
  if (result.phase === 'error') return 'error'
  return result.code === 0 ? 'ok' : 'nonzero'
}

function phaseBadge(phase: string): { dot: string; key: I18nKey } {
  if (phase === 'done') return { dot: 'bg-success', key: 'bulk.phaseDone' }
  if (phase === 'error') return { dot: 'bg-danger', key: 'bulk.phaseError' }
  if (phase === 'running') return { dot: 'bg-warning animate-pulse', key: 'bulk.phaseRunning' }
  return { dot: 'bg-edge-strong', key: 'bulk.phasePending' }
}

export function BulkRunPanel() {
  const t = useT()
  const allHosts = useDataStore((s) => s.hosts)
  const hostGroups = useDataStore((s) => s.groups)
  const hosts = useMemo(() => allHosts.filter((h) => h.protocol === 'ssh').sort((a, b) => a.label.localeCompare(b.label)), [allHosts])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [command, setCommand] = useState('')
  const [results, setResults] = useState<Record<string, BulkHostResult>>({})
  const [running, setRunning] = useState(false)
  const [filter, setFilter] = useState('')
  const [focusId, setFocusId] = useState<string | null>(null)
  const runIdRef = useRef<string | null>(null)

  // Đóng tab giữa chừng: hủy run trong main — không thì lệnh tiếp tục chạy
  // trên N server tới 120s mà không còn ai quan sát (cancel run đã xong là no-op)
  useEffect(() => {
    return () => {
      if (runIdRef.current) void window.infra.bulk.cancel(runIdRef.current)
    }
  }, [])

  useEffect(() => {
    return window.infra.bulk.onEvent((e) => {
      if (e.runId !== runIdRef.current) return
      setResults((prev) => {
        const cur = prev[e.hostId]
        if (!cur) return prev
        return {
          ...prev,
          [e.hostId]: {
            ...cur,
            phase: e.phase,
            stdout: e.stdout ?? cur.stdout,
            stderr: e.stderr ?? cur.stderr,
            code: e.code ?? cur.code,
            error: e.error ?? cur.error,
            durationMs: e.durationMs ?? cur.durationMs
          }
        }
      })
    })
  }, [])

  // Khi mọi host xong → tắt trạng thái running
  useEffect(() => {
    if (!running) return
    const all = Object.values(results)
    if (all.length > 0 && all.every((r) => r.phase === 'done' || r.phase === 'error')) {
      setRunning(false)
    }
  }, [results, running])

  const setMany = (ids: string[], on: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  const run = async (): Promise<void> => {
    if (selected.size === 0 || !command.trim() || running) return
    const initial: Record<string, BulkHostResult> = {}
    for (const id of selected) {
      const host = hosts.find((h) => h.id === id)
      initial[id] = { hostId: id, label: host?.label ?? id, phase: 'pending', stdout: '', stderr: '', code: null }
    }
    setResults(initial)
    setFocusId(null)
    setRunning(true)
    // runId sinh ở renderer và set TRƯỚC khi invoke: event lỗi prepare về trước khi
    // invoke resolve sẽ không bị filter rớt (host kẹt "chờ" vĩnh viễn)
    const runId = crypto.randomUUID()
    runIdRef.current = runId
    try {
      await window.infra.bulk.run(runId, [...selected], command)
    } catch {
      setRunning(false)
    }
  }

  const cancel = (): void => {
    if (runIdRef.current) void window.infra.bulk.cancel(runIdRef.current)
  }

  /** Kết quả của LƯỢT CHẠY (không theo `selected`: chạy xong đổi lựa chọn thì kết quả vẫn còn đó). */
  const resultList = useMemo(() => Object.values(results).sort((a, b) => a.label.localeCompare(b.label)), [results])
  const groups = useMemo(() => groupByOutput(resultList), [resultList])
  /** hostId → chỉ số nhóm output (0 = nhóm đông nhất). */
  const groupIndex = useMemo(() => {
    const map = new Map<string, number>()
    groups.forEach((group, index) => group.forEach((r) => map.set(r.hostId, index)))
    return map
  }, [groups])
  const doneCount = resultList.filter((r) => r.phase === 'done' || r.phase === 'error').length
  const failCount = resultList.filter((r) => r.phase === 'error' || (r.phase === 'done' && r.code !== 0)).length
  const hasRun = resultList.length > 0
  const focused = focusId ? results[focusId] : undefined

  const groupName = useMemo(() => new Map(hostGroups.map((g) => [g.id, g.name])), [hostGroups])
  const needle = filter.trim().toLowerCase()
  /** Host xếp theo nhóm trong danh bạ; host không nhóm đứng cuối. */
  const sections = useMemo(() => {
    const map = new Map<string, typeof hosts>()
    for (const host of hosts) {
      const name = groupName.get(host.groupId ?? '') ?? NO_GROUP
      if (needle && !host.label.toLowerCase().includes(needle) && !name.toLowerCase().includes(needle)) continue
      const list = map.get(name)
      if (list) list.push(host)
      else map.set(name, [host])
    }
    return [...map.entries()].sort(([a], [b]) => (a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : a.localeCompare(b)))
  }, [hosts, groupName, needle])
  const shownIds = sections.flatMap(([, list]) => list.map((h) => h.id))

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {/* ── lệnh ── */}
      <div className="border-edge shrink-0 border-b px-4 py-3">
        <div className="flex gap-2">
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void run()
            }}
            placeholder={t('bulk.cmdPh')}
            className="ui-field border-edge-strong bg-input text-content placeholder-subtle focus:border-accent flex-1 rounded border px-3 py-2 font-mono text-xs outline-none"
          />
          <Button variant="primary" disabled={running || selected.size === 0 || !command.trim()} onClick={() => void run()}>
            {running ? t('bulk.runningBtn', { done: doneCount, total: resultList.length }) : t('bulk.runBtn', { n: selected.size })}
          </Button>
          {running && (
            <Button variant="danger" onClick={cancel}>
              {t('bulk.cancel')}
            </Button>
          )}
        </div>
        {hasRun && (
          <div className="mt-2 flex items-center gap-3">
            <div className="bg-input h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${failCount > 0 ? 'bg-warning' : 'bg-success'}`}
                style={{ width: `${(doneCount / resultList.length) * 100}%` }}
              />
            </div>
            <span className="text-subtle shrink-0 text-[11px]">{t('bulk.resultSummary', { done: doneCount, total: resultList.length, groups: groups.length })}</span>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @5xl:flex-row @5xl:overflow-hidden">
        {/* ── lưới server ── */}
        <div className="min-w-0 p-4 @5xl:flex-1 @5xl:overflow-y-auto">
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-content text-sm font-medium">{t('bulk.chooseHosts', { n: selected.size })}</span>
            <button type="button" className="text-muted hover:text-content cursor-pointer text-xs disabled:opacity-50" disabled={running} onClick={() => setMany(shownIds, true)}>
              {t('bulk.selectAll')}
            </button>
            <button type="button" className="text-muted hover:text-content cursor-pointer text-xs disabled:opacity-50" disabled={running} onClick={() => setSelected(new Set())}>
              {t('bulk.clearSel')}
            </button>
            <TextInput className="ml-auto !w-48 !py-1 !text-xs" value={filter} placeholder={t('bulk.filterPh')} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <p className="text-subtle mb-3 text-[11px] leading-relaxed">{t('bulk.gridHint')}</p>

          {hosts.length === 0 && <p className="text-subtle py-8 text-center text-xs">{t('bulk.noSsh')}</p>}

          {sections.map(([name, list]) => {
            const ids = list.map((h) => h.id)
            const allOn = ids.every((id) => selected.has(id))
            return (
              <section key={name || '-'} className="mb-4">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-subtle text-[10px] font-semibold tracking-wider uppercase">{name || t('bulk.noGroup')}</span>
                  <span className="text-subtle text-[10px]">
                    {ids.filter((id) => selected.has(id)).length}/{ids.length}
                  </span>
                  <button type="button" className="text-muted hover:text-content cursor-pointer text-[10px] underline disabled:opacity-50" disabled={running} onClick={() => setMany(ids, !allOn)}>
                    {allOn ? t('bulk.clearSel') : t('bulk.selectAll')}
                  </button>
                  <span className="border-edge h-px flex-1 border-t" />
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2">
                  {list.map((host) => {
                    const result = results[host.id]
                    const isSelected = selected.has(host.id)
                    const tone = toneOf(result, isSelected)
                    const group = groupIndex.get(host.id)
                    const outlier = group !== undefined && groups.length > 1 && groups[group]!.length === 1
                    return (
                      <div
                        key={host.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        title={host.label}
                        onClick={() => {
                          // Ô đã có kết quả → xem output; ô chưa chạy → chọn / bỏ chọn
                          if (result) setFocusId(host.id)
                          else if (!running) setMany([host.id], !isSelected)
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' && e.key !== ' ') return
                          e.preventDefault()
                          if (result) setFocusId(host.id)
                          else if (!running) setMany([host.id], !isSelected)
                        }}
                        className={`relative flex h-[58px] cursor-pointer items-center gap-2 rounded-md border px-2.5 transition-colors ${TILE_CLASS[tone]} ${
                          focusId === host.id ? 'ring-accent ring-2' : outlier ? 'ring-warning ring-2' : ''
                        }`}
                      >
                        <span className={tone === 'running' ? 'animate-pulse' : ''}>
                          <ServerIcon live={tone === 'ok' || tone === 'running'} size={22} />
                        </span>
                        <div className="min-w-0 flex-1 leading-tight">
                          <div className="truncate text-xs font-medium">{host.label}</div>
                          <div className={`truncate text-[10px] ${tone === 'error' ? 'text-danger' : tone === 'nonzero' ? 'text-warning' : 'text-subtle'}`}>
                            {!result
                              ? isSelected
                                ? t('bulk.tileSelected')
                                : ' '
                              : result.phase === 'done'
                                ? `exit ${result.code ?? '?'}${result.durationMs ? ` · ${result.durationMs}ms` : ''}`
                                : t(phaseBadge(result.phase).key)}
                          </div>
                        </div>
                        {group !== undefined && groups.length > 1 && (
                          <span
                            className={`shrink-0 rounded px-1 font-mono text-[10px] leading-4 font-semibold ${outlier ? 'bg-warning text-black' : 'bg-hover text-muted'}`}
                            title={outlier ? t('bulk.outlierTag') : undefined}
                          >
                            {GROUP_LETTERS[group] ?? '+'}
                          </span>
                        )}
                        <input
                          type="checkbox"
                          aria-label={host.label}
                          checked={isSelected}
                          disabled={running}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => setMany([host.id], !isSelected)}
                          className="accent-accent shrink-0"
                        />
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>

        {/* ── output ── */}
        <aside className="border-edge flex shrink-0 flex-col p-4 @5xl:w-[460px] @5xl:overflow-y-auto @5xl:border-l">
          {!hasRun ? (
            <p className="text-subtle py-8 text-center text-xs leading-relaxed">{t('bulk.outputEmpty')}</p>
          ) : (
            <>
              <div className="text-content mb-1.5 text-sm font-medium">{focused ? t('bulk.outputOf', { host: focused.label }) : t('bulk.outputPick')}</div>
              {focused && (
                <div className="border-accent bg-input mb-4 rounded border">
                  <ResultBlock result={focused} />
                </div>
              )}
              <div className="text-content mb-1.5 text-sm font-medium">{t('bulk.groupByOutput')}</div>
              <div className="ui-well border-edge bg-input rounded border">
                {groups.length === 0 && <p className="text-subtle px-3 py-3 text-xs">…</p>}
                {groups.map((group, i) => (
                  <GroupBlock key={i} group={group} letter={GROUP_LETTERS[i] ?? '+'} total={groups.length} onPick={setFocusId} />
                ))}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}

function ResultBlock({ result }: { result: BulkHostResult }) {
  const t = useT()
  const badge = phaseBadge(result.phase)
  const output = (result.stdout || result.stderr || result.error || '').trimEnd()
  return (
    <div className="px-3 py-2">
      <div className="mb-1 flex items-center gap-2 text-xs">
        <span className={`size-1.5 rounded-full ${badge.dot}`} />
        <span className="text-subtle">
          {t(badge.key)}
          {result.code !== null && result.phase === 'done' ? ` · exit ${result.code}` : ''}
          {result.durationMs ? ` · ${result.durationMs}ms` : ''}
        </span>
      </div>
      {output && (
        <pre className={`max-h-72 overflow-auto text-[11px] whitespace-pre-wrap ${result.error || result.stderr ? 'text-danger' : 'text-muted'}`}>{output}</pre>
      )}
    </div>
  )
}

function GroupBlock({ group, letter, total, onPick }: { group: BulkHostResult[]; letter: string; total: number; onPick: (hostId: string) => void }) {
  const t = useT()
  const sample = group[0]!
  const output = (sample.stdout || sample.stderr || sample.error || '').trimEnd()
  // Nhóm chỉ 1 host trong khi có nhiều nhóm → đánh dấu "lệch" để chú ý
  const outlier = total > 1 && group.length === 1
  return (
    <div className="border-edge/70 border-b px-3 py-2 last:border-0">
      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
        {total > 1 && <span className={`rounded px-1 font-mono text-[10px] leading-4 font-semibold ${outlier ? 'bg-warning text-black' : 'bg-hover text-muted'}`}>{letter}</span>}
        <span className={`rounded px-1.5 py-0.5 text-[10px] ${outlier ? 'bg-warning/20 text-warning' : 'bg-hover text-muted'}`}>
          {t('bulk.hostCount', { n: group.length })}
          {outlier ? t('bulk.outlier') : ''} · exit {sample.code ?? '?'}
        </span>
        {group.map((r) => (
          <button key={r.hostId} type="button" onClick={() => onPick(r.hostId)} className="bg-hover/60 text-content hover:bg-hover cursor-pointer rounded px-1.5 py-0.5 text-[10px]">
            {r.label}
          </button>
        ))}
      </div>
      {output && (
        <pre className={`max-h-40 overflow-auto text-[11px] whitespace-pre-wrap ${sample.error || sample.stderr ? 'text-danger' : 'text-muted'}`}>{output}</pre>
      )}
    </div>
  )
}
