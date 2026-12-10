import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  DbBlockChainDto,
  DbFindingDto,
  DbKillSuggestionDto,
  DbLockReportDto,
  DbLocksCredential,
  DbThreadDto
} from '@infra/shared'
import { useDataStore } from '../stores/data'
import { useReplicationStore } from '../stores/replication'
import { useToastsStore } from '../stores/toasts'
import { Button, ConfirmModal, Select, TextInput } from './ui'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'

/**
 * "DB đang kẹt ở đâu" — tab chụp trạng thái khoá MySQL/MariaDB của một máy.
 *
 * Đường chính là tunnel đã lưu: server SSH thường chỉ là trạm trung chuyển, MySQL nằm ở máy DB
 * phía sau nên chạy `mysql` CLI trên server SSH không vào được. "Host" chỉ cho máy tự chạy MySQL.
 *
 * Toàn bộ phân tích ở `packages/core/src/dblocks` (có test); ở đây chỉ hiển thị. Hai nguyên tắc:
 *  - App KHÔNG chạy KILL. Lệnh chỉ được chép, và chép phải qua một hộp hỏi nói rõ hậu quả.
 *  - Mật khẩu gõ tay chỉ sống trong state của component này, đi một chiều sang main cho từng lượt
 *    quét, không vào store nào.
 */

const AUTO_MS = 10_000
const LONG_CHOICES = [10, 30, 60, 300]
/** Chuỗi kẹt có thể có hàng trăm người chờ — hiện chừng này dòng, còn lại gộp một dòng. */
const WAITERS_SHOWN = 12

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  const h = Math.floor(s / 3600)
  return `${h}h ${Math.floor((s % 3600) / 60)}m`
}

type Target =
  | { kind: 'tunnel'; tunnelId: string }
  | { kind: 'host'; hostId: string }
  | { kind: 'repl'; pairId: string; replicaId: string | null }

function parseTarget(value: string): Target | null {
  if (value.startsWith('tunnel:')) return { kind: 'tunnel', tunnelId: value.slice(7) }
  if (value.startsWith('host:')) return { kind: 'host', hostId: value.slice(5) }
  if (value.startsWith('repl:')) {
    const [, pairId, replica] = value.split(':')
    if (!pairId) return null
    return { kind: 'repl', pairId, replicaId: replica && replica !== 'master' ? replica : null }
  }
  return null
}

const SEVERITY_TONE: Record<DbFindingDto['severity'], string> = {
  critical: 'border-danger/50 bg-danger/10 text-danger',
  warning: 'border-warning/50 bg-warning/10 text-warning',
  info: 'border-edge bg-panel text-muted'
}

export function DbLocksPanel() {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts).filter((h) => h.protocol === 'ssh')
  // Chỉ tunnel loại L mới nối MySQL vào được (main cũng chặn lại lần nữa)
  const tunnels = useDataStore((s) => s.tunnels).filter((r) => r.type === 'L')
  const pairs = useReplicationStore((s) => s.pairs)
  const pairsLoaded = useReplicationStore((s) => s.loaded)
  const [target, setTarget] = useState('')
  const [credMode, setCredMode] = useState<'server' | 'manual'>('server')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [port, setPort] = useState('3306')
  const [binary, setBinary] = useState<'mysql' | 'mariadb'>('mysql')
  const [longSec, setLongSec] = useState(30)
  const [auto, setAuto] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<DbLockReportDto | null>(null)
  const [filter, setFilter] = useState('')
  const [confirmKill, setConfirmKill] = useState<DbKillSuggestionDto | null>(null)
  // Đổi máy giữa chừng → kết quả cũ về muộn không được đè kết quả mới
  const gen = useRef(0)

  useEffect(() => {
    if (!pairsLoaded) void useReplicationStore.getState().loadPairs()
  }, [pairsLoaded])

  const hostLabel = (id: string): string => hosts.find((h) => h.id === id)?.label ?? id
  const parsed = parseTarget(target)
  const isRepl = parsed?.kind === 'repl'
  const isTunnel = parsed?.kind === 'tunnel'
  // Qua tunnel không có ~/.my.cnf nào để đọc → luôn phải nhập user
  const needUser = isTunnel || (!isRepl && credMode === 'manual')
  const canScan = !!parsed && !busy && (!needUser || user.trim() !== '')

  const scan = async (): Promise<void> => {
    const tgt = parseTarget(target)
    if (!tgt) return
    const my = ++gen.current
    setBusy(true)
    setError(null)
    const credential: DbLocksCredential =
      tgt.kind === 'repl'
        ? { kind: 'repl', pairId: tgt.pairId, replicaId: tgt.replicaId }
        : tgt.kind === 'tunnel' || credMode === 'manual'
          ? { kind: 'manual', user: user.trim(), password }
          : { kind: 'server' }
    try {
      const res = await window.infra.dbLocks.scan({
        hostId: tgt.kind === 'host' ? tgt.hostId : '',
        tunnelId: tgt.kind === 'tunnel' ? tgt.tunnelId : undefined,
        credential,
        port: Number(port) || 3306,
        binary,
        longSec
      })
      if (my !== gen.current) return
      setReport(res)
    } catch (e) {
      if (my !== gen.current) return
      // Lỗi IPC của Electron có tiền tố dài "Error invoking remote method…" — chỉ giữ phần có nghĩa
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setAuto(false)
    } finally {
      if (my === gen.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!auto || !parsed) return
    const timer = setInterval(() => {
      if (!busy) void scan()
    }, AUTO_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, target, credMode, user, password, port, binary, longSec, busy])

  const byId = useMemo(() => new Map((report?.threads ?? []).map((th) => [th.id, th])), [report])
  const killFor = useMemo(() => new Map((report?.kills ?? []).map((k) => [k.threadId, k])), [report])
  const blockers = useMemo(() => new Set((report?.edges ?? []).map((e) => e.blockerId)), [report])
  const waiters = useMemo(() => new Set((report?.edges ?? []).map((e) => e.waiterId)), [report])

  const needle = filter.trim().toLowerCase()
  const shownThreads = (report?.threads ?? []).filter(
    (th) =>
      !needle ||
      String(th.id) === needle ||
      [th.user, th.host, th.db ?? '', th.state, th.info ?? '', th.command].some((x) => x.toLowerCase().includes(needle))
  )

  const findingText = (f: DbFindingDto): string => {
    const p = f.params
    const key = `dbl.f.${f.kind}` as I18nKey
    switch (f.kind) {
      case 'blocking-chain':
        return t(key, {
          id: p.id ?? '',
          waiters: p.waiters ?? 0,
          wait: fmtSec(Number(p.waitSec ?? 0)),
          tables: p.tables ? t('dbl.onTables', { tables: String(p.tables) }) : ''
        })
      case 'idle-in-transaction':
        return t(key, { id: p.id ?? '', user: p.user ?? '', host: p.host ?? '', age: fmtSec(Number(p.ageSec ?? 0)), rows: p.rowsLocked ?? 0 })
      case 'long-transaction':
        return t(key, { id: p.id ?? '', age: fmtSec(Number(p.ageSec ?? 0)), rows: p.rowsModified ?? 0 })
      case 'long-query':
        return t(key, { id: p.id ?? '', user: p.user ?? '', time: fmtSec(Number(p.timeSec ?? 0)) })
      case 'limited-privilege':
        // certain = main hỏi được bảng quyền và chắc chắn thiếu PROCESS; 0 = chỉ đoán
        return t(p.certain ? 'dbl.f.no-process' : key, { user: p.user ?? '' })
      default:
        return t(key, { count: p.count ?? 0, user: p.user ?? '' })
    }
  }

  const copyNow = (k: DbKillSuggestionDto): void => {
    void navigator.clipboard.writeText(k.sql).then(
      () => useToastsStore.getState().push(t('dbl.copied', { sql: k.sql }), 'info'),
      (e: unknown) => useToastsStore.getState().push(String(e), 'error')
    )
  }

  const killButton = (id: number) => {
    const k = killFor.get(id)
    if (!k) return null
    return (
      <button
        className="border-danger/50 text-danger hover:bg-danger/10 shrink-0 rounded border px-2 py-0.5 font-mono text-[11px]"
        onClick={() => setConfirmKill(k)}
        title={t('dbl.copyKill')}
      >
        ⧉ {k.sql}
      </button>
    )
  }

  const threadLine = (th: DbThreadDto | undefined, id: number, role: 'root' | 'waiter') => (
    <div className={`flex min-w-0 items-start gap-2 ${role === 'waiter' ? 'pl-6' : ''}`}>
      <span
        className={`mt-0.5 shrink-0 rounded px-1.5 py-px text-[10px] font-semibold uppercase ${role === 'root' ? 'bg-danger/15 text-danger' : 'bg-warning/15 text-warning'}`}
      >
        {role === 'root' ? t('dbl.root') : t('dbl.waiter')}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-content flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-mono font-semibold">#{id}</span>
          {th && (
            <>
              <span className="text-muted">
                {th.user} · {th.host}
                {th.db ? ` · ${th.db}` : ''}
              </span>
              <span className="text-muted">
                {th.command} {fmtSec(th.timeSec)}
                {th.state ? ` · ${th.state}` : ''}
              </span>
              {th.trx && <span className="text-warning">trx {fmtSec(th.trx.ageSec)}</span>}
            </>
          )}
        </div>
        <div className="text-subtle truncate font-mono text-[11px]" title={th?.info ?? ''}>
          {th?.info ?? t('dbl.idle')}
        </div>
      </div>
      {role === 'root' && killButton(id)}
    </div>
  )

  const chainCard = (chain: DbBlockChainDto) => {
    const waiterIds = [...new Set(chain.edges.map((e) => e.waiterId))].filter((id) => id !== chain.rootId)
    const confirmed = chain.confidence === 'confirmed'
    return (
      <div key={chain.rootId} className="border-edge bg-panel space-y-1.5 rounded-lg border p-3">
        <div className="flex items-center gap-2 text-[11px]">
          <span
            className={`rounded px-1.5 py-px font-semibold ${confirmed ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}`}
            title={confirmed ? t('dbl.confirmedHint') : t('dbl.suspectedHint')}
          >
            {confirmed ? t('dbl.confirmed') : t('dbl.suspected')}
          </span>
          {chain.tables.length > 0 && <span className="text-muted font-mono">{chain.tables.join(', ')}</span>}
        </div>
        {!confirmed && <div className="text-subtle text-[11px]">{t('dbl.suspectedHint')}</div>}
        {threadLine(byId.get(chain.rootId), chain.rootId, 'root')}
        {waiterIds.slice(0, WAITERS_SHOWN).map((id) => (
          <div key={id}>{threadLine(byId.get(id), id, 'waiter')}</div>
        ))}
        {waiterIds.length > WAITERS_SHOWN && (
          <div className="text-subtle pl-6 text-[11px]">{t('dbl.moreWaiters', { n: waiterIds.length - WAITERS_SHOWN })}</div>
        )}
      </div>
    )
  }

  // Kill gợi ý cho kết nối KHÔNG nằm trong chuỗi nào (transaction ngủ treo) — hiện cạnh phát hiện của nó
  const chainRoots = new Set((report?.chains ?? []).map((c) => c.rootId))

  const userPassInputs = (
    <>
      <label className="w-32">
        <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.user')}</span>
        <TextInput value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="w-40">
        <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.password')}</span>
        <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
      </label>
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-edge flex shrink-0 flex-wrap items-end gap-2 border-b px-4 py-3">
        <label className="w-80">
          <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.target')}</span>
          <Select
            value={target}
            onChange={(e) => {
              gen.current += 1
              setTarget(e.target.value)
              setReport(null)
              setError(null)
              setBusy(false)
            }}
          >
            <option value="">{t('dbl.pickTarget')}</option>
            {tunnels.length > 0 && (
              <optgroup label={t('dbl.groupTunnels')}>
                {tunnels.map((r) => (
                  <option key={r.id} value={`tunnel:${r.id}`}>
                    {t('dbl.tunnelOpt', {
                      label: r.label || `:${r.bindPort}`,
                      dest: `${r.destHost ?? '?'}:${r.destPort ?? '?'}`,
                      host: hostLabel(r.hostId)
                    })}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t('dbl.groupHosts')}>
              {hosts.map((h) => (
                <option key={h.id} value={`host:${h.id}`}>
                  {h.label}
                </option>
              ))}
            </optgroup>
            {pairs.length > 0 && (
              <optgroup label={t('dbl.groupRepl')}>
                {pairs.flatMap((p) => [
                  ...(p.masterHostId ? [<option key={`${p.id}:m`} value={`repl:${p.id}:master`}>{t('dbl.replMaster', { name: p.name })}</option>] : []),
                  ...p.replicas.map((r) => (
                    <option key={`${p.id}:${r.id}`} value={`repl:${p.id}:${r.id}`}>
                      {t('dbl.replReplica', { name: p.name, label: r.label || hostLabel(r.hostId) })}
                    </option>
                  ))
                ])}
              </optgroup>
            )}
          </Select>
        </label>

        {isTunnel && userPassInputs}

        {!isRepl && !isTunnel && (
          <>
            <label className="w-80">
              <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.cred')}</span>
              <Select value={credMode} onChange={(e) => setCredMode(e.target.value === 'manual' ? 'manual' : 'server')}>
                <option value="server">{t('dbl.credServer')}</option>
                <option value="manual">{t('dbl.credManual')}</option>
              </Select>
            </label>
            {credMode === 'manual' && userPassInputs}
            <label className="w-20">
              <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.port')}</span>
              <TextInput value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" />
            </label>
            <label className="w-28">
              <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.client')}</span>
              <Select value={binary} onChange={(e) => setBinary(e.target.value === 'mariadb' ? 'mariadb' : 'mysql')}>
                <option value="mysql">mysql</option>
                <option value="mariadb">mariadb</option>
              </Select>
            </label>
          </>
        )}

        <label className="w-28">
          <span className="text-muted mb-1 block text-[11px] font-medium uppercase">{t('dbl.longSec')}</span>
          <Select value={String(longSec)} onChange={(e) => setLongSec(Number(e.target.value))}>
            {LONG_CHOICES.map((s) => (
              <option key={s} value={s}>
                {fmtSec(s)}
              </option>
            ))}
          </Select>
        </label>

        <Button variant="primary" disabled={!canScan} onClick={() => void scan()}>
          {busy ? t('dbl.scanning') : t('dbl.scan')}
        </Button>
        <label className="text-muted flex items-center gap-1.5 pb-1.5 text-xs">
          <input type="checkbox" checked={auto} disabled={!parsed} onChange={(e) => setAuto(e.target.checked)} />
          {t('dbl.auto')}
        </label>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-3">
        {error && <div className="border-danger/50 bg-danger/10 text-danger rounded border px-3 py-2 text-sm whitespace-pre-wrap">{error}</div>}

        {!report && !error && (
          <div className="text-muted max-w-2xl text-sm">
            <p>{t('dbl.desc')}</p>
            <p className="mt-2">{t('dbl.empty')}</p>
            {tunnels.length === 0 && <p className="text-warning mt-2">{t('dbl.noTunnels')}</p>}
          </div>
        )}

        {report && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                [t('dbl.cTotal'), report.counts.total, ''],
                [t('dbl.cActive'), report.counts.active, ''],
                [t('dbl.cWaiting'), report.counts.waiting, report.counts.waiting > 0 ? 'text-warning' : ''],
                [t('dbl.cTrx'), report.counts.inTransaction, '']
              ].map(([label, value, tone]) => (
                <div key={String(label)} className="border-edge bg-panel rounded-md border px-3 py-1.5">
                  <div className={`text-lg leading-tight font-semibold ${tone || 'text-content'}`}>{value}</div>
                  <div className="text-muted text-[11px]">{label}</div>
                </div>
              ))}
              <div className="text-subtle ml-auto text-right text-[11px]">
                {report.version && <div className="font-mono">{report.version}</div>}
                <div>{t('dbl.takenAt', { time: new Date(report.takenAt).toLocaleTimeString() })}</div>
              </div>
            </div>

            {report.sourceErrors.map((se) => (
              <div key={se.source} className="border-warning/50 bg-warning/10 text-warning rounded border px-3 py-1.5 text-xs">
                {t('dbl.sourceError', { source: t(`dbl.src.${se.source}` as I18nKey), message: se.message })}
              </div>
            ))}

            {report.findings.length === 0 && report.counts.waiting === 0 && (
              <div className="border-success/50 bg-success/10 text-success rounded border px-3 py-2 text-sm">✓ {t('dbl.allClear')}</div>
            )}

            {report.findings.length > 0 && (
              <section>
                <h3 className="text-content mb-1.5 text-sm font-semibold">{t('dbl.findings')}</h3>
                <div className="space-y-1">
                  {report.findings.map((f, i) => {
                    const ownKill = f.kind === 'idle-in-transaction' && !chainRoots.has(f.threadIds[0]!) ? f.threadIds[0] : undefined
                    return (
                      <div key={i} className={`flex items-center gap-2 rounded border px-3 py-1.5 text-xs ${SEVERITY_TONE[f.severity]}`}>
                        <span className="min-w-0 flex-1">{findingText(f)}</span>
                        {ownKill !== undefined && killButton(ownKill)}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {report.chains.length > 0 && (
              <section>
                <h3 className="text-content mb-1.5 text-sm font-semibold">{t('dbl.chains')}</h3>
                <div className="space-y-2">{report.chains.map(chainCard)}</div>
              </section>
            )}

            {report.openTablesInUse.length > 0 && (
              <section>
                <h3 className="text-content mb-1.5 text-sm font-semibold">{t('dbl.openTables')}</h3>
                <div className="flex flex-wrap gap-1.5">
                  {report.openTablesInUse.slice(0, 40).map((o) => (
                    <span key={o.table} className="border-edge bg-panel rounded border px-2 py-0.5 font-mono text-[11px]">
                      {o.table} <span className="text-muted">· {t('dbl.inUse', { n: o.inUse })}</span>
                    </span>
                  ))}
                </div>
              </section>
            )}

            <section>
              <div className="mb-1.5 flex items-center gap-3">
                <h3 className="text-content text-sm font-semibold">{t('dbl.threads', { n: report.threads.length })}</h3>
                <TextInput className="max-w-72 py-1 text-xs" placeholder={t('dbl.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
              </div>
              <div className="border-edge overflow-x-auto rounded border">
                <table className="w-full text-xs">
                  <thead className="bg-panel text-muted text-left text-[11px]">
                    <tr>
                      <th className="px-2 py-1">ID</th>
                      <th className="px-2 py-1">User</th>
                      <th className="px-2 py-1">Host</th>
                      <th className="px-2 py-1">DB</th>
                      <th className="px-2 py-1 text-right">{t('dbl.colTime')}</th>
                      <th className="px-2 py-1">{t('dbl.colState')}</th>
                      <th className="px-2 py-1 text-right">{t('dbl.colTrx')}</th>
                      <th className="px-2 py-1">{t('dbl.colQuery')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownThreads.slice(0, 500).map((th) => {
                      const tone = blockers.has(th.id) && !waiters.has(th.id) ? 'bg-danger/10' : waiters.has(th.id) ? 'bg-warning/10' : ''
                      return (
                        <tr key={th.id} className={`border-edge border-t ${tone}`}>
                          <td className="px-2 py-1 font-mono">{th.id}</td>
                          <td className="px-2 py-1">{th.user}</td>
                          <td className="text-muted px-2 py-1">{th.host}</td>
                          <td className="text-muted px-2 py-1">{th.db ?? ''}</td>
                          <td className="px-2 py-1 text-right font-mono">{fmtSec(th.timeSec)}</td>
                          <td className="text-muted max-w-48 truncate px-2 py-1" title={th.state}>
                            {th.command === 'Sleep' ? 'Sleep' : th.state || th.command}
                          </td>
                          <td className="px-2 py-1 text-right font-mono">{th.trx ? fmtSec(th.trx.ageSec) : ''}</td>
                          <td className="text-subtle max-w-[40vw] truncate px-2 py-1 font-mono" title={th.info ?? ''}>
                            {th.info ?? ''}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>

      {confirmKill && (
        <ConfirmModal
          title={t('dbl.killTitle', { sql: confirmKill.sql })}
          message={
            confirmKill.kind === 'query'
              ? t('dbl.killQueryMsg', { id: confirmKill.threadId })
              : t('dbl.killConnMsg', { id: confirmKill.threadId })
          }
          confirmLabel={t('dbl.copy')}
          onConfirm={() => {
            const k = confirmKill
            setConfirmKill(null)
            copyNow(k)
          }}
          onCancel={() => setConfirmKill(null)}
        />
      )}
    </div>
  )
}
