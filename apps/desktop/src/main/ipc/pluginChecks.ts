import { app, ipcMain, Notification, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  CHECK_MAX_RUNNING,
  CHECK_SCHEDULES_MAX,
  CHECK_COVERAGE_WINDOW_MS,
  CheckRunner,
  applyCheckFailure,
  applyCheckReport,
  type BrokerCheckSchedule,
  buildWebhookRequestFor,
  checkCoverage,
  checkDangerMessage,
  checkEventToAppEvent,
  checkReadiness,
  checkTargetKey,
  clampEveryMinutes,
  nextDueAt,
  pickDueChecks,
  type CheckEvent,
  type CheckEventNames,
  type CheckRunContext,
  type CheckRunResult,
  type CheckState,
  type DiscoveredPluginV2,
  type PluginBrokerAdapters,
  type PluginCheckSchedule,
  type PluginCheckV2,
  type PluginsV2State
} from '@infra/core'
import {
  IPC,
  type PluginCheckFrameDto,
  type PluginCheckReadiness,
  type PluginCheckReason,
  type PluginCheckRunDto,
  type PluginCheckRunNowResult,
  type PluginCheckSaveResult,
  type PluginCheckScheduleDto,
  type PluginChecksOverviewDto
} from '@infra/shared'
import { openMainWindow } from '../mainWindow'
import { uiLanguage } from '../tray'
import { recordEvent } from './events'
import { postWebhook, readMonitorSettings } from './monitorSettings'
import { pluginDbConnection } from './pluginDb'
import { getVault, isRemembered, onVaultLocked, onVaultUnlocked, touchActivity } from './vault'

/**
 * Kiểm tra định kỳ của plugin ở main (docs/plugin-checks.md): đồng hồ, dựng / gỡ iframe của từng lượt, ghi
 * kết quả vào vault, báo khi có gì thay đổi. Mọi quyết định (lượt nào tới hạn, khi nào báo, plugin được
 * gọi gì) nằm trong core và có test; ở đây chỉ có dây nối.
 *
 * Bộ đếm giờ KHÔNG gọi `touchActivity()`: đồng hồ nền không được giữ vault mở mãi. Lượt không chạy được
 * luôn để lại một dòng kèm lý do, vì im lặng ở đây nghĩa là người dùng tưởng máy vẫn được kiểm.
 */

const TICK_MS = 15_000
const PRUNE_EVERY_MS = 6 * 60 * 60_000
const CHANGED_DEBOUNCE_MS = 250
/** Danh sách lượt hiện khi mở "Lịch sử". */
const RUNS_WINDOW_MS = 7 * 24 * 60 * 60_000
const RUNS_MAX = 200

export interface PluginChecksDeps {
  find(pluginId: string): DiscoveredPluginV2 | undefined
  /** Plugin đã mở khoá được trên máy này chưa. */
  isUnlocked(d: DiscoveredPluginV2): boolean
  pluginState(pluginId: string): PluginsV2State['plugins'][string] | undefined
  pickDb: NonNullable<PluginBrokerAdapters['db']>['pick']
  fromApp(event: Pick<IpcMainInvokeEvent, 'senderFrame'>): boolean
  mainSender(): WebContents | null
  /** Lượt đã xong: thu quyền gọi của iframe và dừng việc nó còn chạy trên server. */
  stopRun(runId: string): void
}

export interface PluginChecksHandle {
  /** Lịch của một plugin, phần chính nó được biết. */
  schedulesOf(pluginId: string): BrokerCheckSchedule[]
  context(pluginId: string, runId: string): CheckRunContext | null
  /** Danh sách plugin vừa đổi (cài, tắt, cần duyệt lại…): lượt đang chạy của plugin không còn chạy được thì dừng. */
  onPluginsChanged(): void
  /** Sắp thay / gỡ thư mục plugin. */
  abortPlugin(pluginId: string): void
  onPluginRemoved(pluginId: string): void
  onDbConnectionRemoved(pluginId: string, connectionId: string): void
  /** Trang app nạp lại hoặc sập: mọi iframe đã mất. */
  onPageGone(): void
  dispose(): void
}

/** Trạng thái nói về việc người dùng phải làm gì đó thì mới chạy tiếp được. Tự tắt plugin thì không cần báo lại. */
const NOTIFY_READINESS: Partial<Record<PluginCheckReadiness, string>> = {
  'needs-consent': 'plugin vừa cập nhật, cần duyệt lại trong Plugin Center',
  'check-missing': 'bản plugin mới không còn phép kiểm này',
  'plugin-incompatible': 'plugin cần bản app mới hơn',
  'plugin-locked': 'plugin chưa mở khoá được trên máy này'
}

export function registerPluginChecks(deps: PluginChecksDeps): PluginChecksHandle {
  let disposed = false
  const store = () => getVault().pluginChecks
  const unlocked = (): boolean => getVault().state() === 'unlocked'
  /** Iframe đang phải có, để trang app nạp xong muộn vẫn dựng đủ. */
  const frames = new Map<string, PluginCheckFrameDto>()

  const send = (channel: string, payload: unknown): boolean => {
    const target = deps.mainSender()
    target?.send(channel, payload)
    return target !== null
  }

  // ── lịch nào chạy được ──────────────────────────────────────────────────────

  const targetLabel = (s: PluginCheckSchedule): string | null => {
    try {
      if (s.target.kind === 'host') return getVault().getHost(s.target.id)?.label ?? null
      return pluginDbConnection(s.pluginId, s.target.id)?.label ?? null
    } catch {
      return null // vault khoá: tên kết nối DB nằm trong phần mã hoá
    }
  }

  const readinessOf = (s: Pick<PluginCheckSchedule, 'pluginId' | 'checkId' | 'target'>, targetExists: boolean): { readiness: PluginCheckReadiness; check: PluginCheckV2 | null } => {
    const d = deps.find(s.pluginId)
    const saved = deps.pluginState(s.pluginId)
    const plugin = d
      ? { manifest: d.manifest, scriptDigests: d.scriptDigests, themeDigests: d.themeDigests, enabled: saved?.enabled === true, consent: saved?.consent ?? null }
      : null
    const r = checkReadiness(plugin, s.checkId, s.target.kind, targetExists, app.getVersion())
    return d && r.readiness === 'ok' && !deps.isUnlocked(d) ? { ...r, readiness: 'plugin-locked' } : r
  }

  const checkTitle = (check: PluginCheckV2 | null, fallback: string): string => (check ? (check.titles[uiLanguage()] ?? check.title) : fallback)

  const namesOf = (s: PluginCheckSchedule, check: PluginCheckV2 | null): CheckEventNames => ({
    target: targetLabel(s) ?? s.target.id,
    check: checkTitle(check, s.checkId),
    plugin: deps.find(s.pluginId)?.manifest.name ?? s.pluginId
  })

  // ── báo ra ngoài ────────────────────────────────────────────────────────────

  let changedTimer: ReturnType<typeof setTimeout> | null = null
  const changed = (): void => {
    if (disposed || changedTimer) return
    changedTimer = setTimeout(() => {
      changedTimer = null
      send(IPC.PLUGIN_CHECKS_CHANGED, overview())
    }, CHANGED_DEBOUNCE_MS)
  }

  const notify = (s: PluginCheckSchedule, events: readonly CheckEvent[]): void => {
    if (events.length === 0) return
    const names = namesOf(s, readinessOf(s, true).check)
    for (const e of events) recordEvent(checkEventToAppEvent(e, names, s.target.kind === 'host' ? s.target.id : null))
    const settings = readMonitorSettings()
    const alert = settings.osNotify && Notification.isSupported() ? checkDangerMessage(events, names, { resolved: false }) : null
    if (alert) {
      const n = new Notification({ title: 'Infra Companion — kiểm tra định kỳ', body: alert })
      n.on('click', openMainWindow)
      n.show()
    }
    const text = settings.webhookUrl ? checkDangerMessage(events, names, { resolved: true }) : null
    const req = text ? buildWebhookRequestFor(settings.webhookUrl, text, { source: 'plugin-check', target: names.target, check: names.check, plugin: names.plugin }) : null
    if (req) void postWebhook(req).catch((e: unknown) => console.error('[plugin-checks] webhook failed:', e instanceof Error ? e.message : e))
  }

  /** Lý do của lượt gần nhất trong các lịch này: trùng với lý do sắp ghi nghĩa là chuỗi đang dở, đã báo rồi. */
  const latestReason = (schedules: readonly PluginCheckSchedule[]): PluginCheckReason | null => {
    let latest: PluginCheckRunDto | null = null
    for (const s of schedules) {
      const run = store().lastRun(s.id)
      if (run && (!latest || run.startedAt > latest.startedAt)) latest = run
    }
    return latest?.reason ?? null
  }

  /** Gọi TRƯỚC khi ghi một lượt bỏ vì vault khoá: cả chuỗi chỉ một dòng. */
  const tellLocked = (): void => {
    if (latestReason(store().list()) === 'vault-locked') return
    recordEvent({
      kind: 'info',
      source: 'check',
      severity: 'info',
      title: '⏸ Kiểm tra định kỳ của plugin đang bỏ lượt vì app khoá',
      detail: 'Mở khoá thì chạy lại ngay. Muốn kiểm cả lúc vắng mặt: bật "Ghi nhớ trên máy này" ở màn hình mở khoá.'
    })
  }

  // ── một lượt ────────────────────────────────────────────────────────────────

  /** Lượt không chạy: vẫn tính là đã thử, để nó không lặp lại ở nhịp sau. */
  const skip = (s: PluginCheckSchedule, reason: PluginCheckReason, now: number): void => {
    store().markAttempt(s.id, now)
    store().addRun(s.id, { startedAt: now, durationMs: 0, outcome: 'skipped', reason })
    changed()
  }

  const finish = (result: CheckRunResult): void => {
    const s = store().get(result.scheduleId)
    if (disposed || !s) return // lịch bị xoá giữa chừng
    const run = { startedAt: result.startedAt, durationMs: result.durationMs }
    try {
      const skipped = !unlocked() ? 'vault-locked' : result.outcome === 'skipped' ? result.reason : null
      if (skipped) {
        if (skipped === 'vault-locked') tellLocked()
        store().addRun(s.id, { ...run, outcome: 'skipped', reason: skipped })
        return
      }
      const now = Date.now()
      const prev = store().state(s.id)
      const next: { state: CheckState; events: CheckEvent[] } =
        result.outcome === 'ok' ? applyCheckReport(prev, result.signals, now) : applyCheckFailure(prev, result.reason, now, result.message)
      // Ghi trạng thái TRƯỚC khi báo: hỏng ở đây mà đã báo rồi thì lượt sau báo lại y hệt
      store().saveState(s.id, next.state)
      store().addRun(s.id, { ...run, outcome: result.outcome, reason: result.outcome === 'ok' ? null : result.reason }, result.outcome === 'ok' ? result.signals : [])
      notify(s, next.events)
    } catch (e) {
      console.error('[plugin-checks] cannot save a run:', e instanceof Error ? e.message : e)
    } finally {
      changed()
    }
  }

  const runner = new CheckRunner({
    openFrame: (frame) => {
      if (!deps.mainSender()) return false
      frames.set(frame.runId, frame)
      return send(IPC.PLUGIN_CHECKS_FRAME_OPEN, frame)
    },
    closeFrame: (runId) => {
      frames.delete(runId)
      send(IPC.PLUGIN_CHECKS_FRAME_CLOSE, runId)
    },
    stopWork: deps.stopRun,
    onFinish: finish
  })

  const start = (s: PluginCheckSchedule, check: PluginCheckV2, manual: boolean, now: number): boolean => {
    store().markAttempt(s.id, now)
    const runId = runner.start({
      scheduleId: s.id,
      pluginId: s.pluginId,
      checkId: s.checkId,
      entry: check.entry,
      scripts: check.scripts,
      target: { ...s.target, label: targetLabel(s) ?? s.target.id },
      manual
    })
    if (!runId) skip(s, 'no-window', now)
    changed()
    return runId !== null
  }

  // ── đồng hồ ─────────────────────────────────────────────────────────────────

  const tick = (now: number): void => {
    const all = store().list()
    const due = all.filter((s) => (nextDueAt(s) ?? Infinity) <= now && !runner.isRunning(s.id))
    if (due.length === 0) return
    if (!unlocked()) {
      tellLocked()
      for (const s of due) skip(s, 'vault-locked', now)
      return
    }
    const ready: PluginCheckSchedule[] = []
    const found = new Map<string, PluginCheckV2>()
    for (const s of due) {
      const { readiness, check } = readinessOf(s, targetLabel(s) !== null)
      if (readiness === 'ok' && check) {
        ready.push(s)
        found.set(s.id, check)
        continue
      }
      const why = NOTIFY_READINESS[readiness]
      // Mọi lịch của plugin cùng dừng vì một lý do: báo một lần cho cả plugin
      if (why && latestReason(all.filter((o) => o.pluginId === s.pluginId)) !== 'not-ready') {
        recordEvent({ kind: 'info', source: 'check', severity: 'warning', title: `⏸ Kiểm tra định kỳ của ${deps.find(s.pluginId)?.manifest.name ?? s.pluginId} đang dừng: ${why}` })
      }
      skip(s, readiness === 'target-missing' ? 'target-missing' : 'not-ready', now)
    }
    for (const s of pickDueChecks(ready, runner.runningTargets(), now)) start(s, found.get(s.id)!, false, now)
  }

  let lastPrune = 0
  const timer = setInterval(() => {
    // Chưa có vault (lần chạy đầu) hay DB đang bận: thử lại ở nhịp sau, bộ lịch không được chết theo
    try {
      const now = Date.now()
      if (now - lastPrune > PRUNE_EVERY_MS) {
        lastPrune = now
        store().prune(now)
      }
      tick(now)
    } catch (e) {
      console.error('[plugin-checks] tick failed:', e instanceof Error ? e.message : e)
    }
  }, TICK_MS)
  timer.unref?.()

  // ── cho màn hình ────────────────────────────────────────────────────────────

  const toDto = (s: PluginCheckSchedule, now: number, open: boolean): PluginCheckScheduleDto => {
    const label = targetLabel(s)
    const { readiness, check } = readinessOf(s, label !== null || !open)
    const state = open ? store().state(s.id) : null
    return {
      id: s.id,
      pluginId: s.pluginId,
      pluginName: deps.find(s.pluginId)?.manifest.name ?? s.pluginId,
      checkId: s.checkId,
      title: check?.title ?? s.checkId,
      titles: { ...check?.titles },
      target: { ...s.target, label: label ?? s.target.id },
      everyMinutes: s.everyMinutes,
      enabled: s.enabled,
      readiness,
      running: runner.isRunning(s.id),
      lastAttemptAt: s.lastAttemptAt,
      lastOkAt: state?.lastOkAt ?? null,
      lastRun: store().lastRun(s.id),
      nextDueAt: nextDueAt(s),
      incidents:
        state?.incidents
          .map((i) => ({ key: i.key, level: i.level, title: i.title, detail: i.detail, since: i.since, lastSeenAt: i.lastSeenAt, present: i.missed === 0, notified: i.notified !== null }))
          .sort((a, b) => (a.level === b.level ? a.since - b.since : a.level === 'danger' ? -1 : 1)) ?? null,
      lastFailure: state?.lastFailure ?? null,
      notes: state?.notes ?? [],
      coverage: checkCoverage(s, store().runsSince(s.id, now - CHECK_COVERAGE_WINDOW_MS), now)
    }
  }

  const overview = (): PluginChecksOverviewDto => {
    const now = Date.now()
    const open = unlocked()
    return { schedules: store().list().map((s) => toDto(s, now, open)), vaultLocked: !open, remember: isRemembered() }
  }

  const guard = (event: IpcMainInvokeEvent): void => {
    if (!deps.fromApp(event)) throw new Error('Lời gọi không hợp lệ')
    touchActivity()
  }
  const text = (v: unknown): string => (typeof v === 'string' ? v : '')

  ipcMain.handle(IPC.PLUGIN_CHECKS_OVERVIEW, (event): PluginChecksOverviewDto => {
    if (!deps.fromApp(event)) throw new Error('Lời gọi không hợp lệ')
    return overview()
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_FRAMES, (event): PluginCheckFrameDto[] => (deps.fromApp(event) ? [...frames.values()] : []))

  ipcMain.on(IPC.PLUGIN_CHECKS_FRAME_LOST, (event, runId: unknown) => {
    if (deps.fromApp(event) && typeof runId === 'string') runner.frameLost(runId)
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_SAVE, (event, raw: unknown): PluginCheckSaveResult => {
    guard(event)
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'invalid' }
    const input = raw as Record<string, unknown>
    const every = Number(input.everyMinutes)
    if (!Number.isFinite(every) || typeof input.enabled !== 'boolean') return { ok: false, error: 'invalid' }
    const now = Date.now()

    if (typeof input.id === 'string') {
      const prev = store().get(input.id)
      if (!prev) return { ok: false, error: 'invalid' }
      const { check } = readinessOf(prev, true)
      const saved = store().update(prev.id, { everyMinutes: clampEveryMinutes(every, check ?? { minEveryMinutes: 0 }), enabled: input.enabled }, now)
      if (saved && !saved.enabled) runner.abort((r) => r.scheduleId === saved.id, 'interrupted')
      changed()
      return { ok: true, id: prev.id }
    }

    const pluginId = text(input.pluginId)
    const checkId = text(input.checkId)
    const target = { kind: deps.find(pluginId)?.manifest.contributes.checks.find((c) => c.id === checkId)?.target ?? ('host' as const), id: text(input.targetId) }
    const host = target.kind === 'host' ? getVault().getHost(target.id) : null
    const exists = target.kind === 'host' ? host?.protocol === 'ssh' : pluginDbConnection(pluginId, target.id) !== null
    const { readiness, check } = readinessOf({ pluginId, checkId, target }, exists)
    if (readiness === 'check-missing' || readiness === 'target-missing') return { ok: false, error: readiness }
    if (readiness !== 'ok' || !check) return { ok: false, error: 'not-ready' }
    if (store().list().length >= CHECK_SCHEDULES_MAX) return { ok: false, error: 'too-many' }
    const created = store().create({ pluginId, checkId, target, everyMinutes: clampEveryMinutes(every, check), enabled: input.enabled }, now)
    if (!created) return { ok: false, error: 'duplicate' }
    changed()
    return { ok: true, id: created.id }
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_DELETE, (event, id: unknown): void => {
    guard(event)
    if (typeof id !== 'string') return
    // Xoá trước rồi mới dừng: lượt đang chạy kết thúc mà lịch đã mất thì không ghi gì thêm
    store().delete(id)
    runner.abort((r) => r.scheduleId === id, 'interrupted')
    changed()
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_RUN_NOW, (event, id: unknown): PluginCheckRunNowResult => {
    guard(event)
    const s = typeof id === 'string' ? store().get(id) : null
    if (!s) return { ok: false, error: 'not-found' }
    if (!unlocked()) return { ok: false, error: 'vault-locked' }
    if (runner.isRunning(s.id)) return { ok: false, error: 'running' }
    const { readiness, check } = readinessOf(s, targetLabel(s) !== null)
    if (readiness !== 'ok' || !check) return { ok: false, error: 'not-ready' }
    if (runner.size >= CHECK_MAX_RUNNING || runner.runningTargets().has(checkTargetKey(s.target))) return { ok: false, error: 'busy' }
    return start(s, check, true, Date.now()) ? { ok: true } : { ok: false, error: 'no-window' }
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_RUNS, (event, id: unknown): PluginCheckRunDto[] => {
    guard(event)
    return typeof id === 'string' ? store().runsSince(id, Date.now() - RUNS_WINDOW_MS).slice(0, RUNS_MAX) : []
  })

  ipcMain.handle(IPC.PLUGIN_CHECKS_PICK_DB, async (event, raw: unknown, suggested: unknown): Promise<{ id: string; label: string } | null> => {
    guard(event)
    const d = deps.find(text(raw))
    if (!d) return null
    const id = await deps.pickDb({ pluginId: d.id, pluginName: d.manifest.name, title: null, suggestedId: typeof suggested === 'string' ? suggested : null })
    return id ? pluginDbConnection(d.id, id) : null
  })

  const offLocked = onVaultLocked(() => {
    runner.abort(() => true, 'vault-locked')
    changed()
  })
  const offUnlocked = onVaultUnlocked(changed)

  return {
    schedulesOf: (pluginId) => {
      const now = Date.now()
      const open = unlocked()
      return store()
        .list()
        .filter((s) => s.pluginId === pluginId)
        .map((s) => toDto(s, now, open))
        .map((s) => ({
          checkId: s.checkId,
          target: { kind: s.target.kind, id: s.target.id },
          everyMinutes: s.everyMinutes,
          enabled: s.enabled,
          ready: s.readiness === 'ok',
          running: s.running,
          lastAttemptAt: s.lastAttemptAt,
          lastOkAt: s.lastOkAt,
          nextDueAt: s.nextDueAt,
          lastFailure: s.lastFailure ? { at: s.lastFailure.at, reason: s.lastFailure.reason } : null
        }))
    },
    context: (pluginId, runId) => runner.context(pluginId, runId),
    onPluginsChanged() {
      runner.abort((r) => readinessOf({ pluginId: r.pluginId, checkId: r.checkId, target: r.target }, true).readiness !== 'ok', 'interrupted')
      changed()
    },
    abortPlugin: (pluginId) => runner.abort((r) => r.pluginId === pluginId, 'interrupted'),
    onPluginRemoved(pluginId) {
      store().deleteForPlugin(pluginId)
      changed()
    },
    onDbConnectionRemoved(pluginId, connectionId) {
      store().deleteForDbConnection(pluginId, connectionId)
      runner.abort((r) => r.pluginId === pluginId && r.target.kind === 'db' && r.target.id === connectionId, 'target-missing')
      changed()
    },
    onPageGone: () => runner.abort(() => true, 'interrupted'),
    dispose() {
      disposed = true
      clearInterval(timer)
      if (changedTimer) clearTimeout(changedTimer)
      offLocked()
      offUnlocked()
      runner.abort(() => true, 'interrupted')
    }
  }
}
