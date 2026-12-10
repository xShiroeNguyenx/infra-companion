import { useEffect, useMemo, useRef, useState } from 'react'
import {
  SETUP_DEFAULT_DURATION_MIN,
  SETUP_DEFAULT_JOB_TIMEOUT_MIN,
  SETUP_DURATION_OPTIONS,
  SETUP_JOB_TIMEOUT_OPTIONS,
  SETUP_REQUEST_MAX,
  isSetupSessionEnded,
  type McpStateDto,
  type SetupApprovalMode,
  type SetupLogLineDto,
  type SetupReportEntryDto,
  type SetupSessionDto,
  type SetupStartResult
} from '@infra/shared'
import { useT } from '../../i18n'
import { useCodexStore } from '../../stores/codex'
import { useDataStore } from '../../stores/data'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore } from '../../stores/tabs'
import { useToastsStore } from '../../stores/toasts'
import { ipcErrorText } from '../../lib/mcpView'
import { HeaderWave } from '../HeaderWave'
import { MonGlyph } from '../MonitorGlyphs'
import { Button, Select, TextArea, TextInput } from '../ui'
import { SetupSessionPanel } from './SetupSessionPanel'
import { Card, formatClock } from './setupUi'

/**
 * MCP Installer — màn hình bật quyền root cho agent cài một server mới, rồi GIÁM SÁT việc đó.
 *
 * "Giám sát 100%": lệnh đã duyệt chỉ chạy khi màn hình này đang hiện (`watch(active)` + main kiểm
 * thêm cửa sổ không thu nhỏ / không ẩn). Rời tab là lệnh kế tiếp đứng chờ.
 *
 * Mật khẩu master chỉ nằm trong state của ô nhập tới lúc gửi, rồi bị xoá ngay.
 */

type AgentKind = 'codex' | 'external'
type Handoff = 'sent' | 'copied' | 'codex-missing' | 'codex-busy' | 'rotated' | null

const AGENT_KEY = 'infra.setup.agent'
const LOG_KEEP = 4_000
/** Agent coi là "đang kết nối" nếu vừa gọi công cụ trong khoảng này (nó hỏi vòng mỗi ≤ 45 giây). */
const AGENT_ONLINE_MS = 90_000

function readAgent(): AgentKind {
  try {
    return localStorage.getItem(AGENT_KEY) === 'external' ? 'external' : 'codex'
  } catch {
    return 'codex'
  }
}

export function SetupView({ active }: { active: boolean }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const hosts = useDataStore((s) => s.hosts)
  const push = useToastsStore((s) => s.push)
  const [session, setSession] = useState<SetupSessionDto | null>(null)
  const [log, setLog] = useState<SetupLogLineDto[]>([])
  const [mcp, setMcp] = useState<McpStateDto | null>(null)
  const [reports, setReports] = useState<SetupReportEntryDto[]>([])
  const sessionIdRef = useRef<string | null>(null)

  const [hostId, setHostId] = useState('')
  const [request, setRequest] = useState('')
  const [mode, setMode] = useState<SetupApprovalMode>('each')
  const [duration, setDuration] = useState<number>(SETUP_DEFAULT_DURATION_MIN)
  const [jobTimeout, setJobTimeout] = useState<number>(SETUP_DEFAULT_JOB_TIMEOUT_MIN)
  const [advanced, setAdvanced] = useState(false)
  const [agent, setAgentState] = useState<AgentKind>(readAgent)
  const [confirming, setConfirming] = useState(false)
  const [password, setPassword] = useState('')
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [handoff, setHandoff] = useState<Handoff>(null)
  const [rotating, setRotating] = useState(false)

  const sshHosts = useMemo(() => hosts.filter((host) => host.protocol === 'ssh').sort((a, b) => a.label.localeCompare(b.label)), [hosts])

  const refreshReports = (): void => {
    window.infra.setup
      .reports()
      .then(setReports)
      .catch(() => setReports([]))
  }

  useEffect(() => {
    let alive = true
    const adopt = (next: SetupSessionDto | null): void => {
      // Phiên MỚI → nhật ký của phiên cũ không thuộc về nó nữa
      if ((next?.id ?? null) !== sessionIdRef.current) {
        sessionIdRef.current = next?.id ?? null
        setLog([])
        setRotating(false)
      }
      setSession(next)
      if (next && isSetupSessionEnded(next.status)) refreshReports()
    }
    void window.infra.setup.get().then((state) => {
      if (!alive) return
      sessionIdRef.current = state.session?.id ?? null
      setSession(state.session)
      setLog(state.log)
    })
    void window.infra.mcp.get().then((state) => alive && setMcp(state))
    refreshReports()
    const offState = window.infra.setup.onState(adopt)
    const offLog = window.infra.setup.onLog((lines) =>
      setLog((prev) => {
        const next = prev.concat(lines)
        return next.length > LOG_KEEP ? next.slice(-LOG_KEEP) : next
      })
    )
    const offMcp = window.infra.mcp.onState(setMcp)
    return () => {
      alive = false
      offState()
      offLog()
      offMcp()
    }
  }, [])

  // "Giám sát 100%": main chỉ cho lệnh chạy khi màn hình này đang hiện
  useEffect(() => {
    void window.infra.setup.watch(active)
  }, [active])
  useEffect(() => () => void window.infra.setup.watch(false), [])

  useEffect(() => {
    if (!hostId && sshHosts.length > 0) setHostId(sshHosts[0].id)
  }, [hostId, sshHosts])

  const live = !!session && !isSetupSessionEnded(session.status)
  // Phiên đang chạy: form hiện đúng thứ của PHIÊN (mở lại app giữa chừng thì form trống, phiên thì không)
  const shownHostId = live && session ? session.hostId : hostId
  const shownRequest = live && session ? session.request : request
  const shownMode = live && session ? session.approvalMode : mode
  const mcpRunning = mcp?.status.running === true
  const host = sshHosts.find((item) => item.id === hostId)
  const agentOnline = !!session?.lastAgentCallAt && Date.now() - session.lastAgentCallAt < AGENT_ONLINE_MS
  const canStart = !live && mcpRunning && !!host && request.trim().length > 0 && request.length <= SETUP_REQUEST_MAX

  const setAgent = (next: AgentKind): void => {
    setAgentState(next)
    try {
      localStorage.setItem(AGENT_KEY, next)
    } catch {
      /* chế độ riêng tư — chỉ nhớ trong phiên */
    }
  }

  // Lời nhắn mang mã phiên: thiếu mã (phiên đã xong) thì không có gì để giao
  const agentPrompt = (target: SetupSessionDto): string => (target.agentKey ? t('setup.agentPrompt', { host: target.hostLabel, key: target.agentKey }) : '')

  const handOff = async (target: SetupSessionDto): Promise<void> => {
    const prompt = agentPrompt(target)
    if (!prompt) return
    if (agent === 'codex') {
      const codex = useCodexStore.getState()
      if (!codex.sessionId) return setHandoff('codex-missing')
      if (codex.state.phase === 'running' || codex.state.phase === 'awaiting-approval') return setHandoff('codex-busy')
      codex.send(prompt)
      return setHandoff('sent')
    }
    try {
      await navigator.clipboard.writeText(prompt)
      setHandoff('copied')
    } catch (error) {
      push(ipcErrorText(error))
    }
  }

  const startText = (res: Extract<SetupStartResult, { ok: false }>): string => {
    switch (res.code) {
      case 'bad-password':
        return t('setup.err.badPassword', { count: res.remaining ?? 0 })
      case 'locked-out':
        return t('setup.err.lockedOut', { seconds: Math.ceil((res.retryAfterMs ?? 60_000) / 1000) })
      case 'vault-locked':
        return t('setup.err.vaultLocked')
      case 'busy':
        return t('setup.err.busy')
      case 'not-ssh':
        return t('setup.err.notSsh')
      case 'no-host':
        return t('setup.err.noHost')
      default:
        return t('setup.err.invalid')
    }
  }

  const start = async (): Promise<void> => {
    if (!host || !canStart || !password) return
    setStarting(true)
    setStartError(null)
    try {
      const res = await window.infra.setup.start({ hostId: host.id, request: request.trim(), approvalMode: mode, durationMinutes: duration, jobTimeoutMinutes: jobTimeout, masterPassword: password, lang })
      setPassword('')
      if (!res.ok) {
        setStartError(startText(res))
        return
      }
      setConfirming(false)
      sessionIdRef.current = res.session.id
      setLog([])
      setSession(res.session)
      await handOff(res.session)
    } catch (error) {
      setPassword('')
      setStartError(ipcErrorText(error))
    } finally {
      setStarting(false)
    }
  }

  // ─────────────── bước ───────────────
  const stage = !mcpRunning ? 0 : !session || session.status === 'checking' || (session.jobs.length === 0 && session.plan.status === 'none' && live) ? 1 : live ? 2 : 3
  const stepDone = (index: number): boolean => (index === 0 ? mcpRunning : index < stage || (index === 3 && !!session && session.status === 'finished'))
  const steps = [t('setup.stage.mcp'), t('setup.stage.request'), t('setup.stage.execute'), t('setup.stage.report')]

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
      {/* ─────────────── đầu trang ─────────────── */}
      <div className="ui-card border-edge bg-elevated relative isolate flex shrink-0 flex-wrap items-center gap-4 overflow-hidden rounded-xl border px-4 py-3">
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
          <MonGlyph id="server" size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('setup.title')}</span>
            <span className="border-accent/50 bg-accent-soft/40 text-accent shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold">{t('setup.badge')}</span>
          </div>
          <div className="text-muted mt-0.5 truncate text-xs">{t('setup.subtitle')}</div>
        </div>
        <HeaderWave className="!left-auto !w-1/2 right-0" />
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${mcpRunning ? 'border-success/60 text-success' : 'border-edge-strong text-muted'}`}
          title={mcp?.status.url}
        >
          <span className={`size-1.5 rounded-full bg-current ${mcpRunning ? 'animate-pulse' : ''}`} />
          {mcpRunning ? t('setup.mcpOn', { url: mcp?.status.url ?? '' }) : t('setup.mcpOff')}
        </span>
        <label className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${agentOnline ? 'border-success/60 text-success' : 'border-edge-strong text-muted'}`}>
          <span className={`size-1.5 rounded-full bg-current ${agentOnline ? 'animate-pulse' : ''}`} />
          <span>{agentOnline ? t('setup.agentOnline', { name: session?.agentClient ?? '' }) : t('setup.agentLabel')}</span>
          <select
            className="text-content cursor-pointer bg-transparent text-[11px] outline-none"
            value={agent}
            onChange={(e) => setAgent(e.target.value === 'external' ? 'external' : 'codex')}
            aria-label={t('setup.agentLabel')}
          >
            <option value="codex">{t('setup.agent.codex')}</option>
            <option value="external">{t('setup.agent.external')}</option>
          </select>
        </label>
        <Button type="button" className="shrink-0 !px-2 !py-1" title={t('setup.mcpSettings')} onClick={() => useTabsStore.getState().openToolTab('mcp')}>
          <MonGlyph id="webhook" size={14} />
        </Button>
      </div>

      {/* ─────────────── các bước ─────────────── */}
      <ol className="ui-card border-edge bg-elevated grid shrink-0 grid-cols-2 gap-2 rounded-xl border px-4 py-2.5 @4xl:grid-cols-4">
        {steps.map((label, index) => {
          const done = stepDone(index)
          const current = !done && index === stage
          return (
            <li key={label} className="flex min-w-0 items-center gap-2">
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-full border text-xs font-bold ${done ? 'border-success bg-success/15 text-success' : current ? 'border-accent bg-accent-soft/50 text-accent' : 'border-edge-strong text-subtle'}`}
              >
                {done ? <MonGlyph id="check" size={13} /> : index + 1}
              </span>
              <span className={`truncate text-xs font-medium ${done || current ? 'text-content' : 'text-muted'}`}>{label}</span>
              {index < steps.length - 1 && <span className={`hidden h-px flex-1 @4xl:block ${done ? 'bg-success/50' : 'bg-edge-strong'}`} />}
            </li>
          )
        })}
      </ol>

      {/* Màn hình rộng: 2 cột chiếm đúng phần còn lại của cửa sổ, mỗi cột tự cuộn — khung phiên không bị
          log kéo dài ra theo số dòng. min-h ghi rõ để thay `min-height: auto` (= cao bằng nội dung). */}
      <div className="grid shrink-0 gap-3 @5xl:min-h-[600px] @5xl:flex-1 @5xl:grid-cols-[340px_minmax(0,1fr)] @5xl:grid-rows-[minmax(0,1fr)]">
        {/* ─────────────── cột trái ─────────────── */}
        <div className="flex min-w-0 flex-col gap-3 @5xl:min-h-0 @5xl:overflow-y-auto @5xl:pr-1">
          <Card icon="link" title={t('setup.card.mcp')}>
            <div className="space-y-1.5 px-3 py-2.5 text-xs">
              <div className={`flex items-center gap-1.5 font-medium ${mcpRunning ? 'text-success' : 'text-warning'}`}>
                <MonGlyph id={mcpRunning ? 'check' : 'warn'} size={13} />
                {mcpRunning ? t('setup.mcpConnected') : t('setup.mcpNeeded')}
              </div>
              <div className="text-muted">{t('setup.mcpUrl')}</div>
              <div className="border-edge bg-app text-content truncate rounded border px-2 py-1 font-mono text-[11px]">{mcp?.status.url ?? '—'}</div>
              {!mcpRunning && (
                <Button type="button" className="mt-1 w-full !py-1 !text-xs" onClick={() => useTabsStore.getState().openToolTab('mcp')}>
                  {t('setup.openMcp')}
                </Button>
              )}
            </div>
          </Card>

          <Card icon="term" title={t('setup.card.request')}>
            <div className="space-y-2 px-3 py-2.5">
              <label className="block text-xs">
                <span className="text-muted mb-1 block">{t('setup.host')}</span>
                <Select className="w-full" value={shownHostId} disabled={live} onChange={(e) => setHostId(e.target.value)}>
                  {live && session && !sshHosts.some((item) => item.id === session.hostId) && <option value={session.hostId}>{session.hostLabel}</option>}
                  {sshHosts.length === 0 && <option value="">{t('setup.noSshHosts')}</option>}
                  {sshHosts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </label>
              <div className="relative">
                <TextArea
                  className="w-full resize-y !font-sans !text-xs"
                  rows={7}
                  maxLength={SETUP_REQUEST_MAX}
                  disabled={live}
                  value={shownRequest}
                  placeholder={t('setup.requestPh')}
                  onChange={(e) => setRequest(e.target.value)}
                />
                <span className="text-subtle pointer-events-none absolute right-2 bottom-2 text-[10px] tabular-nums">
                  {shownRequest.length}/{SETUP_REQUEST_MAX}
                </span>
              </div>
            </div>
          </Card>

          <Card icon="lock" title={t('setup.card.permission')}>
            <div className="space-y-1.5 px-3 py-2.5">
              {(['each', 'plan'] as const).map((value) => (
                <label
                  key={value}
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${shownMode === value ? 'border-accent/60 bg-accent-soft/25' : 'border-edge hover:bg-hover/40'} ${live ? 'pointer-events-none opacity-60' : ''}`}
                >
                  <input type="radio" className="accent-[var(--color-accent)] mt-0.5" name="setup-mode" checked={shownMode === value} onChange={() => setMode(value)} />
                  <span>
                    <span className="text-content block font-semibold">{value === 'each' ? t('setup.mode.each') : t('setup.mode.plan')}</span>
                    <span className="text-muted block">{value === 'each' ? t('setup.mode.eachDesc') : t('setup.mode.planDesc')}</span>
                  </span>
                </label>
              ))}
              <div className="text-subtle flex items-start gap-1.5 pt-1 text-[11px]">
                <MonGlyph id="info" size={12} className="mt-0.5 shrink-0" />
                {t('setup.rootNote')}
              </div>
            </div>
          </Card>

          <section className="ui-card border-edge bg-elevated rounded-xl border">
            <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setAdvanced((value) => !value)}>
              <MonGlyph id="chevron" size={13} className={`text-muted transition-transform ${advanced ? 'rotate-90' : ''}`} />
              <span className="text-content text-sm font-semibold">{t('setup.advanced')}</span>
            </button>
            {advanced && (
              <div className="border-edge grid grid-cols-2 gap-2 border-t px-3 py-2.5 text-xs">
                <label className="block">
                  <span className="text-muted mb-1 block">{t('setup.duration')}</span>
                  <Select className="w-full" value={duration} disabled={live} onChange={(e) => setDuration(Number(e.target.value))}>
                    {SETUP_DURATION_OPTIONS.map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {t('setup.hours', { count: minutes / 60 })}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="block">
                  <span className="text-muted mb-1 block">{t('setup.jobTimeout')}</span>
                  <Select className="w-full" value={jobTimeout} disabled={live} onChange={(e) => setJobTimeout(Number(e.target.value))}>
                    {SETUP_JOB_TIMEOUT_OPTIONS.map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {t('setup.minutes', { count: minutes })}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>
            )}
          </section>

          {!live && !confirming && (
            <Button type="button" variant="primary" className="w-full !py-2" disabled={!canStart} onClick={() => setConfirming(true)}>
              <span className="inline-flex items-center gap-2">
                <MonGlyph id="send" size={14} />
                {t('setup.send')}
              </span>
            </Button>
          )}
          {!live && !mcpRunning && <div className="text-warning text-[11px]">{t('setup.sendNeedsMcp')}</div>}

          {!live && confirming && host && (
            <form
              className="ui-card border-warning/50 bg-warning/5 space-y-2 rounded-xl border px-3 py-3"
              onSubmit={(e) => {
                e.preventDefault()
                void start()
              }}
            >
              <div className="text-content text-xs font-semibold">{t('setup.confirmTitle', { host: host.label })}</div>
              <div className="text-muted text-[11px]">{t('setup.confirmDesc')}</div>
              <TextInput type="password" autoFocus className="w-full" value={password} placeholder={t('setup.masterPh')} onChange={(e) => setPassword(e.target.value)} />
              {startError && <div className="text-danger text-[11px]">{startError}</div>}
              <div className="flex gap-1.5">
                <Button type="submit" variant="primary" className="flex-1 !py-1 !text-xs" disabled={starting || !password}>
                  {starting ? t('setup.starting') : t('setup.confirm')}
                </Button>
                <Button
                  type="button"
                  className="!py-1 !text-xs"
                  disabled={starting}
                  onClick={() => {
                    setConfirming(false)
                    setPassword('')
                    setStartError(null)
                  }}
                >
                  {t('setup.cancel')}
                </Button>
              </div>
            </form>
          )}

          {live && session && (
            <Card icon="send" title={t('setup.card.handoff')}>
              <div className="space-y-2 px-3 py-2.5 text-xs">
                {handoff === 'sent' && <div className="text-success">{t('setup.handoff.sent')}</div>}
                {handoff === 'copied' && <div className="text-success">{t('setup.handoff.copied')}</div>}
                {handoff === 'codex-missing' && <div className="text-warning">{t('setup.handoff.codexMissing')}</div>}
                {handoff === 'codex-busy' && <div className="text-warning">{t('setup.handoff.codexBusy')}</div>}
                {handoff === 'rotated' && <div className="text-success">{t('setup.handoff.rotated')}</div>}
                {/* Main và renderer có thể lệch phiên bản (`pnpm dev` chỉ HMR renderer): không tin kiểu TS */}
                {!session.agentKey && (
                  <div className="border-warning/40 bg-warning/10 text-warning flex items-start gap-1.5 rounded border px-2 py-1.5 text-[11px]">
                    <MonGlyph id="warn" size={12} className="mt-px" />
                    <span>{t('setup.handoff.noKey')}</span>
                  </div>
                )}
                {(session.rejectedClients ?? []).length > 0 && (
                  <div className="border-warning/40 bg-warning/10 text-warning flex items-start gap-1.5 rounded border px-2 py-1.5 text-[11px]">
                    <MonGlyph id="warn" size={12} className="mt-px" />
                    <span>{t('setup.rejectedNote', { names: (session.rejectedClients ?? []).join(', ') })}</span>
                  </div>
                )}
                <pre className="border-edge bg-app text-content max-h-32 overflow-auto rounded border px-2 py-1.5 font-sans text-[11px] whitespace-pre-wrap">{agentPrompt(session)}</pre>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" className="!py-1 !text-xs" onClick={() => void navigator.clipboard.writeText(agentPrompt(session)).then(() => setHandoff('copied'))}>
                    <span className="inline-flex items-center gap-1">
                      <MonGlyph id="copy" size={11} />
                      {t('setup.copyPrompt')}
                    </span>
                  </Button>
                  {agent === 'codex' && (
                    <Button type="button" className="!py-1 !text-xs" onClick={() => void handOff(session)}>
                      {t('setup.sendToCodex')}
                    </Button>
                  )}
                  <Button type="button" className="ml-auto !py-1 !text-xs" title={t('setup.rotateKeyHint')} disabled={rotating} onClick={() => setRotating(true)}>
                    {t('setup.rotateKey')}
                  </Button>
                </div>
                {rotating && (
                  <div className="border-edge bg-app space-y-1.5 rounded border px-2 py-1.5 text-[11px]">
                    <div className="text-muted">{t('setup.rotateConfirm')}</div>
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        className="!py-1 !text-xs"
                        onClick={() => {
                          setRotating(false)
                          window.infra.setup
                            .rotateKey()
                            .then((next) => {
                              if (!next) return
                              setSession(next)
                              setHandoff('rotated')
                            })
                            .catch((error: unknown) => push(ipcErrorText(error)))
                        }}
                      >
                        {t('setup.rotateDo')}
                      </Button>
                      <Button type="button" className="!py-1 !text-xs" onClick={() => setRotating(false)}>
                        {t('setup.cancel')}
                      </Button>
                    </div>
                  </div>
                )}
                <div className="text-subtle text-[11px]">{t('setup.handoff.keyNote')}</div>
                <div className="text-subtle text-[11px]">{t('setup.handoff.watchNote')}</div>
              </div>
            </Card>
          )}

          <Card icon="save" title={t('setup.card.reports')} extra={<span className="text-subtle ml-auto text-[10px]">{t('setup.reportsWhere')}</span>}>
            {reports.length === 0 ? (
              <div className="text-muted px-3 py-3 text-xs">{t('setup.noReports')}</div>
            ) : (
              <ul className="max-h-56 overflow-auto py-1">
                {reports.slice(0, 20).map((report) => (
                  <li key={report.path} className="hover:bg-hover/40 flex items-center gap-2 px-3 py-1.5 text-xs">
                    <MonGlyph id="save" size={12} className="text-subtle shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="text-content block truncate font-medium">{report.hostLabel}</span>
                      <span className="text-subtle block text-[10px] tabular-nums">
                        {new Date(report.createdAt).toLocaleDateString()} {formatClock(report.createdAt)}
                      </span>
                    </span>
                    <button type="button" className="text-accent shrink-0 hover:underline" onClick={() => window.infra.setup.openReport(report.path).catch((error: unknown) => push(ipcErrorText(error)))}>
                      {t('setup.open')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {/* ─────────────── vùng chính ─────────────── */}
        <SetupSessionPanel session={session} log={log} />
      </div>
    </div>
  )
}
