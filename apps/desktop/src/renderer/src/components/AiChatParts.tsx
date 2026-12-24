import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AI_CHAT_MAX_STEPS,
  chatCommands,
  isModelNotFoundError,
  questionBefore,
  splitConclusion,
  suggestedModel,
  type AiChatAssistantMessageDto,
  type AiChatMessageDto,
  type AiChatToolCallDto
} from '@infra/shared'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { MiniMarkdown, type CodeInsert } from '../lib/miniMarkdown'
import { useAiChatStore } from '../stores/aiChat'
import { useDataStore } from '../stores/data'
import { useGdriveStore } from '../stores/gdrive'

/**
 * Phần HIỂN THỊ của Trợ lý AI (khung chat ở `AiModal`): tin nhắn, thẻ lệnh + kết quả, thẻ kết luận,
 * và cột trái (cuộc trò chuyện · mẫu câu hỏi · lệnh vừa chạy) khi mở thành tab đủ rộng.
 */

// ---------------------------------------------------------------------------------------------
// Tiện ích nhỏ

function useClock(): (ts: number) => string {
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
    const date = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: '2-digit' })
    return (ts: number) => {
      if (!ts) return ''
      const d = new Date(ts)
      return d.toDateString() === new Date().toDateString() ? time.format(d) : `${date.format(d)} ${time.format(d)}`
    }
  }, [])
}

function CopyButton({ text, label, compact }: { readonly text: string; readonly label?: string; readonly compact?: boolean }) {
  const t = useT()
  const [done, setDone] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  return (
    <button
      type="button"
      title={done ? t('md.copied') : t('md.copy')}
      aria-label={t('md.copy')}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setDone(true)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setDone(false), 1500)
      }}
      className={
        compact
          ? `rounded px-1.5 py-0.5 text-[11px] ${done ? 'text-accent' : 'text-subtle hover:bg-hover hover:text-content'}`
          : `ui-tbtn border-edge-strong hover:bg-hover inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] ${done ? 'text-accent' : 'text-muted hover:text-content'}`
      }
    >
      {done ? '✓' : '⧉'}
      {label && <span>{done ? t('md.copied') : label}</span>}
    </button>
  )
}

function Avatar({ kind }: { readonly kind: 'user' | 'ai' }) {
  // Đã kết nối Google (Sync) và tài khoản có ảnh → dùng ảnh đó cho "Bạn"; ảnh lỗi thì về icon người
  const photo = useGdriveStore((s) => (s.status?.connected ? (s.status.avatar ?? null) : null))
  const [broken, setBroken] = useState<string | null>(null)
  if (kind === 'user' && photo && photo !== broken) {
    return (
      <img
        src={photo}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="ring-accent/50 size-7 shrink-0 rounded-full object-cover ring-1"
        onError={() => setBroken(photo)}
      />
    )
  }
  return kind === 'user' ? (
    <span className="bg-accent text-accent-fg grid size-7 shrink-0 place-items-center rounded-full text-[13px]" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
      </svg>
    </span>
  ) : (
    <span
      className="border-accent/60 bg-accent-soft/60 text-accent grid size-7 shrink-0 place-items-center rounded-lg border text-[13px] shadow-[0_0_12px_-4px_var(--c-accent)]"
      aria-hidden="true"
    >
      ✨
    </span>
  )
}

// ---------------------------------------------------------------------------------------------
// Tin nhắn

export function UserMessage({ message }: { readonly message: Extract<AiChatMessageDto, { role: 'user' }> }) {
  const t = useT()
  const clock = useClock()
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2 text-[11px]">
        <span className="text-subtle">{clock(message.ts)}</span>
        <span className="text-content font-semibold">{t('aichat.you')}</span>
        <Avatar kind="user" />
      </div>
      <div className="border-accent/30 bg-accent-soft/40 text-content max-w-[88%] @md:mr-9 rounded-xl rounded-tr-sm border px-3 py-2 text-sm break-words whitespace-pre-wrap">
        {message.text}
      </div>
      {/* Chỉ còn ở cuộc trò chuyện đã lưu từ bản trước — giữ để mở lại vẫn thấy dữ liệu đã gửi kèm */}
      {message.context?.logReport && (
        <span className="text-subtle text-[10px] @md:mr-9">📊 {t('aichat.logReportAttached', { title: message.context.logReport.title })}</span>
      )}
      {message.context?.plugin && (
        <span className="text-subtle text-[10px] @md:mr-9">
          🧩 {t('aichat.pluginAttached', { name: message.context.plugin.pluginName, title: message.context.plugin.title })}
        </span>
      )}
      {message.context?.terminal && (
        <span className="text-subtle text-[10px] @md:mr-9" title={message.context.terminal}>
          📎 {t('aichat.terminalAttached', { host: message.context.hostLabel ?? '' })}
        </span>
      )}
    </div>
  )
}

export function AssistantMessage({
  message,
  insert,
  live,
  modelName,
  onOpenSettings,
  onAskAgain,
  onUseModel
}: {
  readonly message: AiChatAssistantMessageDto
  readonly insert: CodeInsert
  readonly live?: boolean
  /** Model hiện tại — chỉ dùng cho câu báo "model không dùng được" khi lượt này chưa ghi model. */
  readonly modelName?: string
  readonly onOpenSettings?: () => void
  /** Có = hiện nút "Hỏi lại" (gửi lại câu hỏi ngay trước câu trả lời này). */
  readonly onAskAgain?: () => void
  /** Có = lỗi gợi ý model thay thế thì hiện nút "Dùng model đó và hỏi lại". */
  readonly onUseModel?: (model: string) => void
}) {
  const t = useT()
  const clock = useClock()
  const lastStep = message.steps[message.steps.length - 1]
  // Đang chờ model: chưa có bước nào, hoặc mọi lời gọi của bước cuối đã có kết quả
  const waitingModel = live && (!lastStep || (lastStep.calls.length > 0 && lastStep.calls.every((c) => c.result !== undefined)))
  const { work, conclusion } = live ? { work: message.steps, conclusion: null } : splitConclusion(message.steps)
  const answerText = message.steps.map((s) => s.text.trim()).filter(Boolean).join('\n\n')
  const model = message.model ?? modelName
  const suggestion = message.error ? suggestedModel(message.error, model) : undefined

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-[11px]">
        <Avatar kind="ai" />
        <span className="text-content font-semibold">{t('aichat.assistantName')}</span>
        {model && <span className="text-subtle min-w-0 truncate font-mono">({model})</span>}
        <span className="flex-1" />
        <span className="text-subtle shrink-0">{clock(message.ts)}</span>
      </div>

      {/* thụt theo avatar chỉ khi đủ rộng (tab); cột dock 400px không có chỗ để phí */}
      <div className="flex flex-col gap-2 @md:pl-9">
        {work.map((step, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            {step.text.trim() && <MiniMarkdown source={step.text} insert={insert} />}
            {step.calls.map((call) =>
              // suggest_skill không phải việc điều tra: dải gợi ý phía trên ô nhập thay cho nó
              call.name === 'suggest_skill' ? null : call.name === 'run_command' ? (
                <CommandCard key={call.id} call={call} />
              ) : (
                <ToolCallRow key={call.id} call={call} />
              )
            )}
          </div>
        ))}

        {waitingModel && (
          <p className="text-muted flex items-center gap-2 text-xs">
            <span className="border-accent inline-block size-3 animate-spin rounded-full border-2 border-t-transparent" />
            {t('aichat.thinking')}
          </p>
        )}

        {conclusion && (
          <section className="ui-card border-accent/40 bg-panel rounded-xl border">
            <header className="text-content flex items-center gap-2 px-3 pt-2.5 text-xs font-semibold">
              <span className="text-accent">▤</span> {t('aichat.conclusion')}
            </header>
            <div className="px-3 pb-1">
              <MiniMarkdown source={conclusion} insert={insert} />
            </div>
          </section>
        )}

        {message.error && (
          <div className="border-danger/40 bg-danger/10 text-danger rounded-lg border px-3 py-2 text-xs break-words">
            {isModelNotFoundError(message.error) ? (
              <>
                {/* Nói nguyên nhân + cách sửa trước, lỗi gốc để sau cho ai cần tra */}
                <p className="font-medium">{t('aichat.modelNotFound', { model: model ?? '?' })}</p>
                <p className="text-danger/70 mt-1 font-mono text-[10px]">{message.error}</p>
              </>
            ) : (
              <p>{t('aichat.error', { error: message.error })}</p>
            )}
            {suggestion && onUseModel && (
              <button
                type="button"
                onClick={() => onUseModel(suggestion)}
                className="border-danger/50 bg-danger/15 hover:bg-danger/25 mt-1.5 mr-1.5 rounded border px-2 py-0.5 text-[11px] font-medium"
              >
                ↻ {t('aichat.useModel', { model: suggestion })}
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="border-danger/50 hover:bg-danger/15 mt-1.5 rounded border px-2 py-0.5 text-[11px]"
              >
                ⚙ {t('aichat.openSettings')}
              </button>
            )}
          </div>
        )}
        {message.stopped && <p className="text-subtle text-xs">{t('aichat.stopped')}</p>}
        {message.stepLimit && <p className="text-warning text-xs">{t('aichat.stepLimit', { n: AI_CHAT_MAX_STEPS })}</p>}

        {!live && (answerText || onAskAgain) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {answerText && <CopyButton text={answerText} label={t('aichat.copyAnswer')} />}
            {onAskAgain && (
              <button
                type="button"
                onClick={onAskAgain}
                title={t('aichat.askAgainHint')}
                className="ui-tbtn border-edge-strong text-muted hover:bg-hover hover:text-content inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px]"
              >
                ↻ {t('aichat.askAgain')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Toàn bộ cuộc trò chuyện (dùng chung cho dock và tab). */
export function ChatMessages({
  messages,
  live,
  insert,
  modelName,
  onOpenSettings,
  onAsk,
  onUseModel
}: {
  readonly messages: readonly AiChatMessageDto[]
  readonly live: AiChatAssistantMessageDto | null
  readonly insert: CodeInsert
  readonly modelName?: string
  readonly onOpenSettings: () => void
  /** Gửi một câu hỏi (nút "Hỏi lại"). Không có = ẩn nút. */
  readonly onAsk?: (text: string) => void
  /** Đổi sang model lỗi gợi ý rồi gửi lại câu hỏi. Không có = ẩn nút. */
  readonly onUseModel?: (model: string, question: string) => void
}) {
  return (
    <div className="flex flex-col gap-5">
      {messages.map((m, i) => {
        if (m.role === 'user') return <UserMessage key={i} message={m} />
        const q = questionBefore(messages, i)
        return (
          <AssistantMessage
            key={i}
            message={m}
            insert={insert}
            modelName={modelName}
            onOpenSettings={onOpenSettings}
            onAskAgain={onAsk && q ? () => onAsk(q) : undefined}
            onUseModel={onUseModel && q ? (m) => onUseModel(m, q) : undefined}
          />
        )
      })}
      {live && <AssistantMessage message={live} insert={insert} live modelName={modelName} onOpenSettings={onOpenSettings} />}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Lời gọi công cụ

const TOOL_LABEL: Record<string, I18nKey> = {
  list_hosts: 'aichat.toolListHosts',
  get_monitoring: 'aichat.toolMonitoring',
  get_metric_history: 'aichat.toolHistory',
  list_events: 'aichat.toolEvents',
  get_inventory: 'aichat.toolInventory',
  get_infra_map: 'aichat.toolMap',
  impact_of: 'aichat.toolImpact',
  run_command: 'aichat.toolRun',
  skill_view: 'aichat.toolSkill'
}

const OUTCOME_LOOK: Record<string, { icon: string; cls: string; key: I18nKey }> = {
  ok: { icon: '✓', cls: 'text-success', key: 'aichat.outcomeOk' },
  error: { icon: '✕', cls: 'text-danger', key: 'aichat.outcomeError' },
  blocked: { icon: '⛔', cls: 'text-danger', key: 'aichat.outcomeBlocked' },
  denied: { icon: '⏹', cls: 'text-warning', key: 'aichat.outcomeDenied' },
  pending: { icon: '⏳', cls: 'text-warning', key: 'aichat.outcomePending' }
}

function outcomeOf(call: AiChatToolCallDto): (typeof OUTCOME_LOOK)[string] | null {
  if (call.result === undefined) return null
  return OUTCOME_LOOK[call.outcome ?? (call.isError ? 'error' : 'ok')] ?? OUTCOME_LOOK.ok!
}

function Spinner() {
  return <span className="border-accent inline-block size-2.5 animate-spin rounded-full border-2 border-t-transparent" />
}

/** Kết quả dài hơn chừng này dòng thì gập, có nút xem hết. */
const RESULT_PREVIEW_LINES = 12

/**
 * Lệnh AI chạy trên server: thẻ hai tầng — LỆNH (host + `$ lệnh` + chép) và KẾT QUẢ (trạng thái +
 * output). Output ngắn hiện luôn, dài thì hiện đầu rồi "Xem hết": đọc câu trả lời là chính.
 */
function CommandCard({ call }: { readonly call: AiChatToolCallDto }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const [expanded, setExpanded] = useState(false)
  const command = typeof call.args.command === 'string' ? call.args.command : ''
  const hostLabel = typeof call.args.host_id === 'string' ? hosts.find((h) => h.id === call.args.host_id)?.label : undefined
  const look = outcomeOf(call)
  const lines = call.result?.replace(/\s+$/, '').split('\n') ?? []
  const long = lines.length > RESULT_PREVIEW_LINES
  const shown = long && !expanded ? lines.slice(0, RESULT_PREVIEW_LINES).join('\n') : lines.join('\n')

  return (
    <section className="ui-card border-edge bg-panel overflow-hidden rounded-xl border text-[11px]">
      <header className="flex items-center gap-2 px-3 pt-2">
        <span className="text-accent font-mono">&gt;_</span>
        <span className="text-content font-semibold">{t('aichat.cardCommand')}</span>
        {hostLabel && <span className="border-edge text-muted rounded-full border px-1.5 py-px text-[10px]">{hostLabel}</span>}
        <span className="flex-1" />
        <CopyButton text={command} compact />
      </header>
      <pre className="border-edge bg-input text-content mx-3 mt-1.5 mb-2 overflow-x-auto rounded-md border px-2.5 py-1.5 font-mono text-[11px] whitespace-pre-wrap break-all">
        <span className="text-accent select-none">$ </span>
        {command}
      </pre>

      <div className="border-edge border-t px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-content font-semibold">{t('aichat.cardResult')}</span>
          {look ? (
            <span className={`${look.cls} inline-flex items-center gap-1`}>
              {look.icon} {t(look.key)}
            </span>
          ) : (
            <span className="text-accent inline-flex items-center gap-1.5">
              <Spinner /> {t('aichat.resultRunning')}
            </span>
          )}
          <span className="flex-1" />
          {call.result && <CopyButton text={call.result} compact />}
        </div>
        {call.result !== undefined && call.result.trim() !== '' && (
          <>
            <pre className="text-content mt-1.5 max-h-80 overflow-auto font-mono text-[10.5px] leading-snug break-all whitespace-pre-wrap">{shown}</pre>
            {long && (
              <button type="button" onClick={() => setExpanded(!expanded)} className="text-accent mt-1 text-[11px] hover:underline">
                {expanded ? t('aichat.showLess') : t('aichat.showAll', { n: lines.length })}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  )
}

/** Công cụ đọc số liệu (monitoring, lịch sử, cảnh báo…): một dòng gọn, bấm để xem dữ liệu thô. */
function ToolCallRow({ call }: { readonly call: AiChatToolCallDto }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const [open, setOpen] = useState(false)
  const look = outcomeOf(call)
  const runningNow = look === null
  // skill_view: hiện tên skill ở chỗ của nhãn host — user thấy trợ lý đang làm theo quy trình nào
  const hostLabel =
    call.name === 'skill_view' && typeof call.args.name === 'string'
      ? call.args.name
      : typeof call.args.host_id === 'string'
        ? hosts.find((h) => h.id === call.args.host_id)?.label
        : undefined
  const labelKey = TOOL_LABEL[call.name]
  return (
    <div className="border-edge bg-panel/60 rounded-lg border text-[11px]">
      <button
        className="hover:bg-hover flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left"
        onClick={() => !runningNow && setOpen(!open)}
        disabled={runningNow}
      >
        <span className={`w-3.5 shrink-0 text-center ${look?.cls ?? 'text-accent'}`}>{runningNow ? <Spinner /> : look.icon}</span>
        <span className="text-muted shrink-0">{labelKey ? t(labelKey) : call.name}</span>
        {hostLabel && <span className="text-content shrink-0 font-medium">{hostLabel}</span>}
        <span className="flex-1" />
        {look && look.key !== 'aichat.outcomeOk' && <span className={`${look.cls} shrink-0`}>{t(look.key)}</span>}
        {!runningNow && <span className="text-subtle shrink-0">{open ? '▾' : '▸'}</span>}
      </button>
      {open && call.result !== undefined && (
        <pre className="border-edge text-content max-h-72 overflow-auto border-t px-2.5 py-1.5 font-mono text-[10.5px] leading-snug break-all whitespace-pre-wrap">
          {call.result}
        </pre>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Lịch sử + cột trái

function SectionTitle({ icon, children, action }: { readonly icon: string; readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="text-content mb-1.5 flex items-center gap-2 px-1 text-xs font-semibold">
      <span className="text-accent">{icon}</span>
      <span className="flex-1">{children}</span>
      {action}
    </div>
  )
}

/** Danh sách cuộc trò chuyện đã lưu + các phiên 🩺 Chẩn đoán cũ (mở ra thành cuộc trò chuyện để hỏi tiếp). */
export function ChatHistory({ onPicked, compact }: { readonly onPicked: () => void; readonly compact?: boolean }) {
  const t = useT()
  const history = useAiChatStore((s) => s.history)
  const old = useAiChatStore((s) => s.oldDiagnoses)
  const chatId = useAiChatStore((s) => s.chatId)
  const store = useAiChatStore.getState
  const clock = useClock()

  useEffect(() => {
    void useAiChatStore.getState().loadHistory()
  }, [])

  const row = (key: string, title: string, meta: string, active: boolean, onOpen: () => void, onDelete: () => void): ReactNode => (
    <div
      key={key}
      className={`group flex items-center gap-2 rounded-lg border px-2 py-1.5 ${
        active ? 'border-accent/60 bg-accent-soft/40' : 'hover:bg-hover border-transparent'
      } ${compact ? '' : 'border-edge'}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${active ? 'bg-success' : 'border-subtle border'}`} />
      <button className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <div className="text-content truncate text-xs font-medium">{title || '—'}</div>
        <div className="text-subtle truncate text-[10px]">{meta}</div>
      </button>
      <button
        className="text-subtle hover:text-danger shrink-0 px-1 text-xs opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        title={t('aichat.delete')}
        aria-label={t('aichat.delete')}
        onClick={onDelete}
      >
        🗑
      </button>
    </div>
  )

  return (
    <div className="flex flex-col gap-1">
      {!compact && <div className="text-content mb-1 text-xs font-semibold">{t('aichat.history')}</div>}
      {history.length === 0 && old.length === 0 && <p className="text-subtle px-1 text-xs">{t('aichat.historyEmpty')}</p>}
      {history.map((c) =>
        row(
          c.id,
          c.title,
          [c.hostLabels.join(', '), clock(c.updatedAt), compact ? '' : t('aichat.messageCount', { n: c.messageCount })].filter(Boolean).join(' · '),
          c.id === chatId,
          () => void store().openChat(c.id).then(onPicked),
          () => void store().deleteChat(c.id)
        )
      )}
      {old.length > 0 && <div className="text-subtle mt-2 mb-0.5 px-1 text-[11px] font-semibold">🩺 {t(compact ? 'aichat.sideOld' : 'aichat.historyOld')}</div>}
      {old.map((d) =>
        row(
          d.id,
          d.symptom,
          [d.hostLabel, clock(d.createdAt)].join(' · '),
          false,
          () => void store().openDiagnosis(d.id).then(onPicked),
          () => void store().deleteDiagnosis(d.id)
        )
      )}
    </div>
  )
}

const TEMPLATES: { icon: string; label: I18nKey; prompt: I18nKey }[] = [
  { icon: '🩺', label: 'aichat.tplCheck', prompt: 'aichat.tplCheckPrompt' },
  { icon: '📈', label: 'aichat.tplResource', prompt: 'aichat.tplResourcePrompt' },
  { icon: '📜', label: 'aichat.tplLogs', prompt: 'aichat.tplLogsPrompt' },
  { icon: '🛡', label: 'aichat.tplSecurity', prompt: 'aichat.tplSecurityPrompt' },
  { icon: '↻', label: 'aichat.tplRestart', prompt: 'aichat.tplRestartPrompt' }
]

/**
 * Cột trái của chế độ TAB (đủ rộng): cuộc trò chuyện · mẫu câu hỏi · lệnh AI vừa chạy.
 * Mẫu câu hỏi chỉ ĐIỀN vào ô nhập để user sửa rồi gửi — không tự gửi.
 */
export function ChatSidebar({
  hostLabel,
  onTemplate,
  onNew,
  insert
}: {
  readonly hostLabel?: string
  readonly onTemplate: (text: string) => void
  readonly onNew: () => void
  readonly insert: CodeInsert
}) {
  const t = useT()
  const messages = useAiChatStore((s) => s.messages)
  const live = useAiChatStore((s) => s.live)
  const hosts = useDataStore((s) => s.hosts)
  const clock = useClock()
  const commands = chatCommands(live ? [...messages, live] : messages)
  const host = hostLabel ?? t('aichat.tplThisHost')

  return (
    <aside className="border-edge bg-panel flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r px-2.5 py-3">
      <div>
        <SectionTitle
          icon="☰"
          action={
            <button
              type="button"
              onClick={onNew}
              title={t('aichat.new')}
              aria-label={t('aichat.new')}
              className="border-edge-strong text-muted hover:text-content hover:bg-hover grid size-6 place-items-center rounded-md border"
            >
              ＋
            </button>
          }
        >
          {t('aichat.sideSessions')}
        </SectionTitle>
        <ChatHistory onPicked={() => {}} compact />
      </div>

      <div className="border-edge border-t pt-3">
        <SectionTitle icon="⚡">{t('aichat.sideTemplates')}</SectionTitle>
        <div className="flex flex-col">
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => onTemplate(t(tpl.prompt, { host }))}
              title={t(tpl.prompt, { host })}
              className="text-muted hover:bg-hover hover:text-content flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs"
            >
              <span className="w-4 text-center">{tpl.icon}</span>
              {t(tpl.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="border-edge border-t pt-3">
        <SectionTitle icon="⏱">{t('aichat.sideCommands')}</SectionTitle>
        {commands.length === 0 && <p className="text-subtle px-1 text-[11px]">{t('aichat.sideNoCommands')}</p>}
        <div className="flex flex-col gap-0.5">
          {commands.map((c) => {
            const look = c.outcome === 'running' ? null : OUTCOME_LOOK[c.outcome]
            return (
              <button
                key={`${c.hostId}:${c.command}`}
                type="button"
                disabled={insert.disabled}
                onClick={() => insert.onInsert(c.command)}
                title={`${c.command}\n— ${insert.title ?? insert.label}`}
                className="hover:bg-hover flex items-start gap-2 rounded-md px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="text-accent mt-px font-mono text-[10px]">&gt;_</span>
                <span className="min-w-0 flex-1">
                  <span className="text-content block truncate font-mono text-[11px]">{c.command}</span>
                  <span className="text-subtle block truncate text-[10px]">
                    {[hosts.find((h) => h.id === c.hostId)?.label, clock(c.ts)].filter(Boolean).join(' · ')}
                    {look && look.key !== 'aichat.outcomeOk' && <span className={`${look.cls} ml-1`}>· {t(look.key)}</span>}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
