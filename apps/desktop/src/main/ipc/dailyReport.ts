import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import {
  AiService,
  buildDailyReportData,
  commandTool,
  dailyShortPrompt,
  mcpActivityEntries,
  parseDailyShort,
  placeDailyWork,
  planDailyWork,
  mergeDailySources,
  dailyAiPrompt,
  dueDailyReports,
  manualDailyTarget,
  parseDailyAiSummary,
  summarizeDailyRules,
  type McpWorkNote,
  type McpWorkResult
} from '@infra/core'
import {
  DAILY_WORK_MAX_ITEMS,
  IPC,
  applyDailyWork,
  cleanDailyWorkEntry,
  dailyCutoff,
  dailyWindow,
  dailyWorkKey,
  dailyWorkLine,
  isDateKey,
  isDailyWorkStatus,
  localDateKey,
  mergeDailyWorks,
  normalizeDailyReportSettings,
  shiftDateKey,
  type DailyActivityKind,
  type DailyAiIssue,
  type DailyReportDto,
  type DailyReportLang,
  type DailyReportListItem,
  type DailyReportSettings,
  type DailyReportStateDto,
  type DailyWorkEdit,
  type DailyWorkEntry,
  type McpActivityDto
} from '@infra/shared'
import { uiLanguage } from '../tray'
import { CODEX_AI, aiRuntimeConfig } from './aiRuntime'
import { CodexTextError } from './codex'
import { recordEvent } from './events'
import { getVault, onVaultUnlocked, touchActivity } from './vault'

/**
 * Báo cáo hằng ngày — phần main: nhật ký việc đã làm (`recordDailyActivity`, gọi từ các công cụ),
 * bộ hẹn giờ mỗi phút tạo báo cáo khi tới giờ chốt, tạo bù ngày bị lỡ, và IPC cho màn hình.
 *
 * Cài đặt nằm ngoài vault (`daily-report.json`): đọc được khi vault khoá, không chứa gì nhạy cảm.
 * Nhật ký và báo cáo nằm trong vault (mã hoá): vault khoá thì không ghi, không tạo — tới lúc mở khoá
 * sẽ tạo bù.
 *
 * Bộ hẹn giờ KHÔNG gọi `touchActivity()`: tạo báo cáo không phải là người dùng đang dùng app, không
 * được giữ vault mở mãi.
 */

interface StoredSettings extends DailyReportSettings {
  /** Ngày gần nhất bộ hẹn giờ đã xử lý (kể cả ngày trống). */
  processedThrough: string | null
  /** Lần dọn nhật ký gần nhất. */
  prunedAt: number
}

const TICK_MS = 60_000
/** Cùng một việc (loại + chi tiết + host) trong ngần này chỉ ghi một lần: mở lại tab tiến trình 10 lần không thành 10 dòng. */
const THROTTLE_MS = 10 * 60_000
const AI_TIMEOUT_MS = 60_000
const PRUNE_EVERY_MS = 24 * 3_600_000

const settingsPath = (): string => join(app.getPath('userData'), 'daily-report.json')

function readSettings(): StoredSettings {
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Record<string, unknown>
    return {
      ...normalizeDailyReportSettings(raw),
      processedThrough: isDateKey(raw.processedThrough) ? raw.processedThrough : null,
      prunedAt: typeof raw.prunedAt === 'number' ? raw.prunedAt : 0
    }
  } catch {
    return { ...normalizeDailyReportSettings(null), processedThrough: null, prunedAt: 0 }
  }
}

function writeSettings(value: StoredSettings): void {
  try {
    mkdirSync(dirname(settingsPath()), { recursive: true })
    writeFileSync(settingsPath(), JSON.stringify(value, null, 2), { mode: 0o600 })
  } catch (error) {
    console.error('[daily-report] cannot save settings:', error instanceof Error ? error.message : error)
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

const vaultUnlocked = (): boolean => getVault().state() === 'unlocked'

// --- Nhật ký ------------------------------------------------------------------------------------

const recent = new Map<string, number>()

/**
 * Nhật ký MCP sẵn có (`mcp-activity.json`, 300 lời gọi gần nhất). mcp.ts đăng ký vào đây thay vì
 * module này import mcp.ts — mcp.ts đã import `recordDailyActivity` nên import ngược lại là vòng.
 */
let mcpActivitySource: () => readonly McpActivityDto[] = () => []
export function setDailyMcpActivitySource(source: () => readonly McpActivityDto[]): void {
  mcpActivitySource = source
}

/**
 * Ghi một việc người dùng vừa làm. `hosts` là id host (tự đổi ra tên) hoặc tên sẵn. Không bao giờ
 * ném: nhật ký hỏng không được làm hỏng công cụ đang chạy. Vault khoá thì bỏ qua.
 */
export function recordDailyActivity(
  kind: DailyActivityKind,
  input: {
    hostIds?: readonly (string | null | undefined)[]
    hostLabels?: readonly string[]
    detail?: string | null
    /** Lệnh vừa chạy — lưu bản đã che mật khẩu làm mẫu (suy ra việc cụ thể) + tên công cụ làm chi tiết. */
    command?: string
    /** Mẫu cụ thể khác (câu hỏi…). Kho che mật khẩu trước khi lưu. */
    samples?: readonly string[]
    /** Có giá trị = luôn ghi, không gộp theo 10 phút (việc chạy một lần rõ ràng như lệnh hàng loạt). */
    count?: number
    failed?: number
  } = {}
): void {
  try {
    const vault = getVault()
    if (vault.state() !== 'unlocked') return
    const labels = new Set<string>()
    for (const id of input.hostIds ?? []) {
      if (!id) continue
      const host = vault.getHost(id)
      if (host) labels.add(host.label)
    }
    for (const l of input.hostLabels ?? []) if (l) labels.add(l)
    const hostLabels = [...labels].sort()
    const detail = input.detail?.trim() || (typeof input.command === 'string' ? commandTool(input.command) : null)
    const now = Date.now()
    const samples = [...(input.samples ?? []), ...(typeof input.command === 'string' && input.command.trim() ? [input.command] : [])]
    // Mẫu nằm trong khoá chống lặp: trợ lý MCP chạy 5 lệnh khác nhau trong 10 phút là 5 việc, không phải 1
    const key = `${kind}\u0000${detail ?? ''}\u0000${hostLabels.join('\u0001')}\u0000${samples.join('\u0001')}`
    const last = recent.get(key)
    if (last !== undefined && now - last < THROTTLE_MS && input.count === undefined) return
    recent.set(key, now)
    if (recent.size > 500) {
      for (const [k, ts] of recent) if (now - ts >= THROTTLE_MS) recent.delete(k)
    }
    vault.dailyReports.recordActivity({ ts: now, kind, hostLabels, detail, count: input.count, failed: input.failed, samples })
  } catch (error) {
    console.warn('[daily-report] cannot record activity:', error instanceof Error ? error.message : error)
  }
}

// --- Đầu việc (công cụ MCP `log_work` + người dùng tự thêm) ---------------------------------------

/** Cài đặt đang dùng — bộ IPC gán lại khi đăng ký; trước đó đọc thẳng từ file. */
let liveSettings: () => StoredSettings = readSettings

const workLang = (settings: StoredSettings): DailyReportLang => (settings.workLang === 'ui' ? uiLanguage() : settings.workLang)

/** Ngôn ngữ trợ lý phải viết đầu việc; null = người dùng tắt báo cáo hoặc không cho trợ lý ghi. */
export function dailyWorkNotesLang(): DailyReportLang | null {
  const settings = liveSettings()
  return settings.enabled && settings.workNotes ? workLang(settings) : null
}

/** Lưu lại đầu việc của một báo cáo đã có, dựng lại tóm tắt nếu nó do luật viết. */
function applyWorkToReport(report: DailyReportDto, entry: DailyWorkEntry): DailyReportDto {
  const works = applyDailyWork(report.data.works ?? [], entry)
  const summary =
    report.data.summarySource === 'rules' ? summarizeDailyRules(report.data.activities, report.data.stats, report.data.lang, works) : null
  const saved = getVault().dailyReports.updateWorks(report.dateKey, works, summary)
  broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, report.dateKey)
  return saved
}

/** Trợ lý AI ghi một đầu việc (công cụ MCP `log_work`). Thuộc báo cáo nào: xem `placeDailyWork`. */
export function recordDailyWork(note: McpWorkNote): McpWorkResult {
  const lang = dailyWorkNotesLang()
  if (!lang) return { ok: false, reason: 'disabled' }
  const store = getVault().dailyReports
  const now = Date.now()
  const key = dailyWorkKey(note.title)
  const report = store.getReport(localDateKey(now))
  const place = placeDailyWork({ now, time: liveSettings().time, key, todayWorks: report?.data.works ?? null })
  const entry: DailyWorkEntry = {
    ts: place.ts,
    key,
    title: note.title,
    status: note.status,
    result: note.result,
    hostLabels: note.hostLabels,
    lang,
    by: note.client.replace(/\s+v?\d[\w.+-]*$/i, '') || note.client
  }
  const plan = planDailyWork(store.listWorkEntries(place.window.start, place.window.end), entry)
  if (!plan.ok) return plan
  const saved = store.recordWork(entry)
  // Báo cáo hôm nay đang có sẵn (vừa chốt, hoặc bản tạm "Tạo ngay") thì cho hiện luôn, khỏi bấm tạo lại
  if (report && (place.closedReport || now <= dailyCutoff(report.dateKey, liveSettings().time))) applyWorkToReport(report, saved)
  return { ok: true, updated: plan.updated, line: dailyWorkLine(plan.item) }
}

// --- Tạo báo cáo --------------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(timer)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    )
  })
}

export function registerDailyReportIpc(): () => void {
  let settings = readSettings()
  liveSettings = () => settings
  let generating = false
  let ticking = false
  const ai = new AiService()

  const aiConfigured = (): boolean => {
    try {
      return vaultUnlocked() && getVault().getAiConfig() !== null
    } catch {
      return false
    }
  }

  const state = (): DailyReportStateDto => ({
    settings: {
      enabled: settings.enabled,
      time: settings.time,
      aiSummary: settings.aiSummary,
      aiEngine: settings.aiEngine,
      shortSamples: settings.shortSamples,
      shortInstructions: settings.shortInstructions,
      workNotes: settings.workNotes,
      workLang: settings.workLang
    },
    aiConfigured: aiConfigured(),
    aiReady: settings.aiEngine === 'codex' || aiConfigured(),
    vaultLocked: !vaultUnlocked(),
    generating
  })

  const pushState = (): void => broadcast(IPC.DAILY_REPORT_STATE_EVENT, state())

  /** Hỏi AI đang chọn (theo Cài đặt AI, hoặc luôn dùng Codex); chưa cấu hình → null. Ném lỗi khi AI lỗi / quá giờ. */
  const askAi = async (prompt: { system: string; input: string }): Promise<{ text: string; finish?: string | null } | null> => {
    const config = settings.aiEngine === 'codex' ? CODEX_AI : aiRuntimeConfig()
    if (!config) return null
    const answer = ai.askPlugin(config, { ...prompt, maxTokens: null })
    // Codex tự giới hạn giờ (lâu hơn, vì phải khởi động CLI) và tự tắt tiến trình
    return config.provider === 'codex' ? answer : withTimeout(answer, AI_TIMEOUT_MS)
  }

  const aiIssueOf = (error: unknown): DailyAiIssue =>
    error instanceof CodexTextError && error.code !== 'failed' && error.code !== 'timeout' ? `codex-${error.code}` : 'failed'

  const timeLabel = (ts: number): string => {
    const d = new Date(ts)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  /**
   * Tạo / làm mới báo cáo của `dateKey`, khung tới `end`. Tự động mà ngày không có việc nào thì
   * không tạo (null). Báo cáo người dùng đã sửa thì giữ tóm tắt của họ (kho lo).
   */
  const generate = async (dateKey: string, end: number, auto: boolean): Promise<DailyReportDto | null> => {
    const vault = getVault()
    const store = vault.dailyReports
    const window = dailyWindow(dateKey, settings.time)
    const range = { start: window.start, end: Math.min(end, window.end) }
    // Chỉ việc người dùng làm: không lấy cảnh báo của giám sát hay việc app tự chạy
    const sources = [...store.collectSources(range.start, range.end), ...mcpActivityEntries(mcpActivitySource(), range.start, range.end)]
    const entries = mergeDailySources(store.listActivity(range.start, range.end), sources)
    const lang = workLang(settings)
    const works = mergeDailyWorks(store.listWorkEntries(range.start, range.end))
    const data = buildDailyReportData(entries, range, lang, works)
    if (auto && data.stats.activities === 0 && works.length === 0) return null

    const existing = store.getReport(dateKey)
    if (settings.aiSummary && (data.stats.activities > 0 || works.length > 0) && !existing?.edited) {
      // AI không viết được thì vẫn có báo cáo — tóm tắt bằng luật đã sẵn trong `data`, kèm lý do để màn hình nói ra
      try {
        const result = await askAi(dailyAiPrompt(data.activities, data.stats, lang, timeLabel, works))
        const lines = result ? parseDailyAiSummary(result.text) : null
        if (lines) {
          data.summary = lines
          data.summarySource = 'ai'
        } else {
          data.aiIssue = result ? 'empty' : 'not-configured'
          if (result) console.warn(`[daily-report] AI summary empty (finish=${result.finish ?? 'none'}), using rules`)
        }
      } catch (error) {
        data.aiIssue = aiIssueOf(error)
        console.warn('[daily-report] AI summary failed, using rules:', error instanceof Error ? error.message : error)
      }
    }
    if (!vaultUnlocked()) return null // vault khoá trong lúc chờ AI
    const report = store.saveReport({ dateKey, windowStart: range.start, windowEnd: range.end, auto, data })
    broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, dateKey)
    return report
  }

  const tick = async (): Promise<void> => {
    if (ticking || !settings.enabled || !vaultUnlocked()) return
    ticking = true
    try {
      const store = getVault().dailyReports
      const now = Date.now()
      if (now - settings.prunedAt > PRUNE_EVERY_MS) {
        store.pruneActivity(now)
        settings = { ...settings, prunedAt: now }
        writeSettings(settings)
      }
      const due = dueDailyReports({ now, time: settings.time, existing: store.reportWindows(), processedThrough: settings.processedThrough })
      if (due.length === 0) return
      generating = true
      pushState()
      const made: string[] = []
      for (const key of due) {
        const report = await generate(key, dailyCutoff(key, settings.time), true)
        if (report) made.push(key)
      }
      // Ngày cuối đã qua giờ chốt = hôm nay (nếu đã qua) hoặc hôm qua
      const today = localDateKey(now)
      settings = { ...settings, processedThrough: dailyCutoff(today, settings.time) <= now ? today : shiftDateKey(today, -1) }
      writeSettings(settings)
      if (made.length > 0) {
        const last = made[made.length - 1]!
        recordEvent({
          kind: 'info',
          source: 'app',
          severity: 'info',
          title: made.length === 1 ? `Đã tạo báo cáo hằng ngày ${last}` : `Đã tạo ${made.length} báo cáo hằng ngày (tới ${last})`,
          detail: null
        })
      }
    } catch (error) {
      console.error('[daily-report] scheduled run failed:', error instanceof Error ? error.message : error)
    } finally {
      ticking = false
      if (generating) {
        generating = false
        pushState()
      }
    }
  }

  const timer = setInterval(() => void tick(), TICK_MS)
  const firstRun = setTimeout(() => void tick(), 15_000)
  const offUnlocked = onVaultUnlocked(() => {
    pushState()
    setTimeout(() => void tick(), 3_000)
  })

  const requireUnlocked = (): void => {
    if (!vaultUnlocked()) throw new Error('Vault đang khoá — mở khoá để xem báo cáo')
  }

  ipcMain.handle(IPC.DAILY_REPORT_STATE, (): DailyReportStateDto => state())

  ipcMain.handle(IPC.DAILY_REPORT_SET_SETTINGS, (_e, patch: Partial<DailyReportSettings>): DailyReportStateDto => {
    touchActivity()
    const next = normalizeDailyReportSettings({ ...settings, ...(patch && typeof patch === 'object' ? patch : {}) })
    let processedThrough = settings.processedThrough
    // Dời giờ chốt về sau khi hôm nay đã chốt theo giờ cũ: cho hôm nay chốt lại theo giờ mới, kẻo
    // việc làm giữa hai mốc giờ rơi khỏi mọi báo cáo.
    const today = localDateKey(Date.now())
    if (next.time !== settings.time && processedThrough === today && dailyCutoff(today, next.time) > Date.now()) {
      processedThrough = shiftDateKey(today, -1)
    }
    settings = { ...settings, ...next, processedThrough }
    writeSettings(settings)
    pushState()
    return state()
  })

  ipcMain.handle(IPC.DAILY_REPORT_LIST, (): DailyReportListItem[] => {
    if (!vaultUnlocked()) return []
    return getVault().dailyReports.listReports()
  })

  ipcMain.handle(IPC.DAILY_REPORT_GET, (_e, dateKey: string): DailyReportDto | null => {
    if (!vaultUnlocked() || !isDateKey(dateKey)) return null
    return getVault().dailyReports.getReport(dateKey)
  })

  ipcMain.handle(IPC.DAILY_REPORT_GENERATE, async (): Promise<DailyReportDto> => {
    touchActivity()
    requireUnlocked()
    if (generating) throw new Error('DAILY_REPORT_BUSY')
    generating = true
    pushState()
    try {
      const target = manualDailyTarget(Date.now(), settings.time)
      const report = await generate(target.dateKey, target.end, false)
      if (!report) throw new Error('Vault đang khoá — mở khoá để tạo báo cáo')
      return report
    } finally {
      generating = false
      pushState()
    }
  })

  ipcMain.handle(IPC.DAILY_REPORT_UPDATE_SUMMARY, (_e, dateKey: string, lines: unknown): DailyReportDto => {
    touchActivity()
    requireUnlocked()
    if (!isDateKey(dateKey) || !Array.isArray(lines)) throw new Error('DAILY_REPORT_INVALID')
    const report = getVault().dailyReports.updateSummary(dateKey, lines)
    broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, dateKey)
    return report
  })

  // Bản rút gọn theo văn phong của người dùng (dán vào timesheet / logtime). Luôn do người dùng bấm.
  const shortening = new Set<string>()
  ipcMain.handle(IPC.DAILY_REPORT_SHORTEN, async (_e, dateKey: string): Promise<DailyReportDto> => {
    touchActivity()
    requireUnlocked()
    if (!isDateKey(dateKey)) throw new Error('DAILY_REPORT_INVALID')
    if (shortening.has(dateKey)) throw new Error('DAILY_REPORT_BUSY')
    const report = getVault().dailyReports.getReport(dateKey)
    if (!report) throw new Error('DAILY_REPORT_NOT_FOUND')
    shortening.add(dateKey)
    try {
      let result: Awaited<ReturnType<typeof askAi>>
      try {
        result = await askAi(dailyShortPrompt(report.data, settings, workLang(settings)))
      } catch (error) {
        console.warn('[daily-report] short version failed:', error instanceof Error ? error.message : error)
        const issue = aiIssueOf(error)
        throw new Error(issue === 'failed' ? 'DAILY_REPORT_AI_FAILED' : `DAILY_REPORT_AI_ISSUE:${issue}`)
      }
      if (!result) throw new Error('DAILY_REPORT_AI_NOT_CONFIGURED')
      const text = parseDailyShort(result.text)
      // AI trả rỗng (thường là model suy luận hết token) — nói rõ thay vì lưu một bản trống
      if (!text) throw new Error('DAILY_REPORT_AI_EMPTY')
      if (!vaultUnlocked()) throw new Error('DAILY_REPORT_LOCKED')
      const saved = getVault().dailyReports.updateShort(dateKey, text, false)
      broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, dateKey)
      return saved
    } finally {
      shortening.delete(dateKey)
    }
  })

  ipcMain.handle(IPC.DAILY_REPORT_UPDATE_SHORT, (_e, dateKey: string, text: unknown): DailyReportDto => {
    touchActivity()
    requireUnlocked()
    if (!isDateKey(dateKey) || (text !== null && typeof text !== 'string')) throw new Error('DAILY_REPORT_INVALID')
    const saved = getVault().dailyReports.updateShort(dateKey, text, true)
    broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, dateKey)
    return saved
  })

  // Người dùng thêm / sửa / xoá một đầu việc. Ghi cả nhật ký (để tới giờ chốt tạo lại vẫn giữ) lẫn báo cáo.
  ipcMain.handle(IPC.DAILY_REPORT_SAVE_WORK, (_e, dateKey: string, edit: DailyWorkEdit): DailyReportDto => {
    touchActivity()
    requireUnlocked()
    if (!isDateKey(dateKey) || !edit || typeof edit !== 'object' || !isDailyWorkStatus(edit.status)) throw new Error('DAILY_REPORT_INVALID')
    const store = getVault().dailyReports
    const report = store.getReport(dateKey)
    if (!report) throw new Error('DAILY_REPORT_NOT_FOUND')
    const works = report.data.works ?? []
    const current = typeof edit.key === 'string' ? works.find((w) => w.key === edit.key) : undefined
    if (typeof edit.key === 'string' && !current) throw new Error('DAILY_REPORT_NOT_FOUND')
    const end = Math.max(report.windowEnd, dailyWindow(dateKey, settings.time).end)
    const entry = cleanDailyWorkEntry({
      ts: Math.min(Date.now(), end),
      key: current?.key,
      title: edit.title,
      status: edit.status,
      result: typeof edit.result === 'string' ? edit.result : '',
      hostLabels: [],
      lang: current?.lang ?? workLang(settings),
      by: null,
      removed: edit.removed === true
    })
    if (!entry) throw new Error('DAILY_WORK_EMPTY')
    if (!current && works.length >= DAILY_WORK_MAX_ITEMS) throw new Error('DAILY_WORK_FULL')
    return applyWorkToReport(report, store.recordWork(entry))
  })

  ipcMain.handle(IPC.DAILY_REPORT_DELETE, (_e, dateKey: string): void => {
    touchActivity()
    requireUnlocked()
    if (!isDateKey(dateKey)) return
    getVault().dailyReports.deleteReport(dateKey)
    broadcast(IPC.DAILY_REPORT_CHANGED_EVENT, dateKey)
  })

  ipcMain.handle(IPC.DAILY_REPORT_EXPORT, async (_e, dateKey: string, markdown: string): Promise<boolean> => {
    touchActivity()
    if (!isDateKey(dateKey) || typeof markdown !== 'string' || markdown.length > 1_000_000) throw new Error('DAILY_REPORT_INVALID')
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Export daily report',
      defaultPath: `daily-report-${dateKey}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const pick = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (pick.canceled || !pick.filePath) return false
    await writeFile(pick.filePath, markdown, 'utf8')
    return true
  })

  ipcMain.handle(IPC.DAILY_REPORT_RECORD_COMMAND, (_e, input: { hostId?: unknown; command?: unknown }): void => {
    const hostId = typeof input?.hostId === 'string' ? input.hostId : ''
    const command = typeof input?.command === 'string' ? input.command.trim() : ''
    if (!hostId || hostId.length > 100 || !command || command.length > 2000) return
    // Kho tự che mật khẩu thêm một lần (`cleanSamples`), nơi gọi đã che bằng `prepareForStore`
    recordDailyActivity('commands', { hostIds: [hostId], detail: commandTool(command), command })
  })

  return () => {
    clearInterval(timer)
    clearTimeout(firstRun)
    offUnlocked()
  }
}
