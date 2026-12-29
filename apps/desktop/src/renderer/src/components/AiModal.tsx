import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AI_DEFAULT_MODEL,
  effectiveAiModel,
  AI_CHAT_TERMINAL_LINES,
  chatScopeHostIds,
  isModelNotFoundError,
  type AiChatMessageDto,
  type AiConfigDto,
  type AiModelOptionDto,
  type AiProviderDto
} from '@infra/shared'
import { useT } from '../i18n'
import { loadUnavailableModels, noteModelResult } from '../lib/aiUnavailableModels'
import { type CodeInsert } from '../lib/miniMarkdown'
import { ChatHistory, ChatMessages, ChatSidebar } from './AiChatParts'
import { currentTerminalHost, useAiChatStore } from '../stores/aiChat'
import { useDataStore } from '../stores/data'
import { useRdpStore } from '../stores/rdp'
import { terminalTargetPane, useTabsStore } from '../stores/tabs'
import { errorMessage, useToastsStore } from '../stores/toasts'
import type { AiDockPaneSpec } from './AiDock'
import { CodexStatusLine } from './CodexStatusLine'
import { HostPickerPopover } from './HostPickerPopover'
import { OpenInTabButton } from './OpenInTabButton'
import { SaveSkillButton, SkillLearnBanner } from './skills/SkillLearnControls'
import { Button, Field, Modal, Select, TextInput } from './ui'

const MODEL_HINT = AI_DEFAULT_MODEL

const BASEURL_HINT: Record<AiProviderDto, string> = {
  claude: '',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  ollama: 'http://localhost:11434',
  codex: '',
}

/**
 * Trợ lý AI — MỘT khung chat thay cho ✨ Trợ lý + 🩺 Chẩn đoán cũ.
 *
 * Hai công cụ cũ vô dụng vì cùng một lý do: AI không biết mình đang ở đâu. Trợ lý cũ không có
 * ngữ cảnh, không nhớ câu trước, bị ép trả về đúng một lệnh; Chẩn đoán cũ bắt đầu bằng `uptime`
 * trong khi app đã có sẵn số liệu, lịch sử, cảnh báo — và mỗi lệnh phải bấm duyệt. Nay AI có công
 * cụ (đường của MCP server, phạm vi host riêng): tự xem monitoring / lịch sử / cảnh báo, tự chạy
 * lệnh chỉ-đọc quen thuộc, lệnh lạ thì hộp duyệt hỏi. Lệnh SỬA thì AI viết ra trong khối ```sh,
 * mỗi khối có nút "Chèn vào terminal" (không kèm Enter).
 *
 * **Là DOCK cạnh terminal, không phải modal** — hỏi AI là vừa hỏi vừa đọc output; nút ⛶ mở thành
 * TAB khi câu trả lời dài. Cuộc trò chuyện ở store (`stores/aiChat`) nên dock ↔ tab không mất gì.
 *
 * Cấu hình (provider/model/API key) vẫn là **modal**: form điền một lần, có ô mật khẩu.
 */
export function AiModal({
  onClose,
  embedded,
  renderSpec,
  onCollapseToCharacter,
}: {
  onClose?: () => void
  embedded?: boolean
  /** Có = hiện nút 💬 "thu về nhân vật" (dock chỉ truyền khi nhân vật VRM đang hiện). */
  onCollapseToCharacter?: () => void
  /** Chế độ dock: đưa spec lên `AiDockShell` thay vì tự vẽ khung. */
  renderSpec?: (spec: AiDockPaneSpec) => ReactNode
}) {
  const t = useT()
  const [config, setConfig] = useState<AiConfigDto | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [view, setView] = useState<'chat' | 'history'>('chat')
  const [input, setInput] = useState('')

  const messages = useAiChatStore((s) => s.messages)
  const live = useAiChatStore((s) => s.live)
  const running = useAiChatStore((s) => s.running)
  const pinned = useAiChatStore((s) => s.pinnedHostIds)
  const attach = useAiChatStore((s) => s.attachTerminal)
  const hosts = useDataStore((s) => s.hosts)

  /**
   * Pane terminal nhận lệnh chèn + host đang làm. `terminalTargetPane()` chứ không đọc tab active:
   * ở chế độ TAB thì tab active LÀ màn hình AI này, helper tự rơi về tab terminal gần nhất.
   */
  const tabsSnapshot = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeId)
  const lastTerminalTabId = useTabsStore((s) => s.lastTerminalTabId)
  const target = useMemo(
    () => ({ pane: terminalTargetPane(), host: currentTerminalHost() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cố ý phụ thuộc vào 3 giá trị store
    [tabsSnapshot, activeTabId, lastTerminalTabId],
  )
  const currentHostId = target.host?.hostId ?? null

  useEffect(() => {
    void window.infra.ai.getConfig().then((c) => {
      setConfig(c)
      if (!c) setShowSettings(true)
    })
  }, [])

  const send = (text: string = input): void => {
    if (!text.trim() || running) return
    if (!config) {
      setShowSettings(true)
      return
    }
    setInput('')
    setView('chat')
    void useAiChatStore.getState().send(text)
  }

  /**
   * Chèn lệnh vào terminal — **KHÔNG kèm Enter**, KHÔNG đóng panel: chạy thử xong thường còn hỏi
   * tiếp ("lệnh này báo lỗi này thì sao").
   */
  const insert: CodeInsert = {
    label: t('ai.insert'),
    title: target.pane ? t('ai.insertHint') : t('ai.insertNeedTab'),
    disabled: !target.pane,
    onInsert: (code) => {
      const pane = terminalTargetPane()
      if (!pane) return
      window.infra.terminal.write(pane.pane.sessionId, code)
      useToastsStore.getState().push(t('ai.inserted'), 'info')
      // Ở TAB thì terminal nằm ở tab khác — không chuyển sang thì user tưởng chèn không được
      if (embedded) useTabsStore.getState().setActive(pane.tabId)
    },
  }

  // Phạm vi host: host đang làm + host ghim + host được nhắc tên — tính cả câu ĐANG GÕ để user
  // thấy host sắp được thêm trước khi bấm gửi. Cùng hàm main dùng để quyết phạm vi thật.
  const draft: AiChatMessageDto[] = input.trim() ? [{ role: 'user', text: input, ts: 0 }] : []
  const scope = chatScopeHostIds({ currentHostId, pinnedHostIds: pinned, messages: [...messages, ...draft], hosts })

  const settings = showSettings ? (
    <AiSettings
      current={config}
      onClose={() => (config || embedded ? setShowSettings(false) : onClose?.())}
      onSaved={(c) => {
        setConfig(c)
        setShowSettings(false)
      }}
    />
  ) : null

  // Ô lỗi "model không dùng được" cần biết model nào và đường mở Cài đặt
  const errorProps = {
    modelName: config ? effectiveAiModel(config.provider, config.model) || undefined : undefined,
    onOpenSettings: () => setShowSettings(true),
  }

  /** Nút "Dùng model X và hỏi lại" ở ô lỗi: lưu model mới (giữ key cũ) rồi gửi lại câu hỏi. */
  const switchModel = async (model: string, question: string): Promise<void> => {
    if (!config) return
    try {
      await window.infra.ai.setConfig({ provider: config.provider, model, baseUrl: config.baseUrl })
      const c = await window.infra.ai.getConfig()
      if (!c || c.model !== model) throw new Error(t('aichat.useModelFailed', { model }))
      setConfig(c)
      useToastsStore.getState().push(t('aichat.modelSwitched', { model }), 'info')
      void useAiChatStore.getState().send(question)
    } catch (error) {
      useToastsStore.getState().push(errorMessage(error))
    }
  }

  // Lượt chat vừa xong: nhớ model có dùng được không, để danh sách ở Cài đặt đánh dấu model hỏng
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running && config) {
      const last = messages[messages.length - 1]
      if (last?.role === 'assistant' && last.model) {
        if (last.error && isModelNotFoundError(last.error)) noteModelResult(config.provider, last.model, false)
        else if (!last.error && last.steps.length > 0) noteModelResult(config.provider, last.model, true)
      }
    }
    wasRunning.current = running
  }, [running, messages, config])

  const currentHostLabel = hosts.find((h) => h.id === currentHostId)?.label
  const newChat = (): void => {
    useAiChatStore.getState().newChat()
    setView('chat')
  }
  // Mẫu câu hỏi: ĐIỀN vào ô nhập để user sửa (vd tên dịch vụ) rồi tự gửi
  const fillInput = (text: string): void => {
    setView('chat')
    setInput(text)
  }

  const body =
    view === 'history' ? (
      <ChatHistory onPicked={() => setView('chat')} />
    ) : messages.length === 0 && !live ? (
      <EmptyState hostLabel={currentHostLabel} onPick={(q) => send(q)} />
    ) : (
      <ChatMessages
        messages={messages}
        live={live}
        insert={insert}
        modelName={errorProps.modelName}
        onOpenSettings={errorProps.onOpenSettings}
        onAsk={running ? undefined : (q) => send(q)}
        onUseModel={running ? undefined : (m, q) => void switchModel(m, q)}
      />
    )

  const toolbar = (
    <>
      <IconButton title={t('aichat.new')} onClick={newChat}>＋</IconButton>
      <IconButton
        title={t('aichat.history')}
        active={view === 'history'}
        onClick={() => setView(view === 'history' ? 'chat' : 'history')}
      >
        ⟲
      </IconButton>
    </>
  )

  const composer = (
    <>
    <SkillLearnBanner />
    <Composer
      input={input}
      setInput={setInput}
      onSend={() => send()}
      running={running}
      scope={scope}
      currentHostId={currentHostId}
      attach={attach}
      canAttach={target.host !== null}
      config={config}
      targetLabel={target.pane ? (target.pane.pane.subtitle ?? target.pane.pane.title) : null}
      onOpenSettings={() => setShowSettings(true)}
    />
    </>
  )

  if (embedded) {
    // TAB: đủ rộng (≥ 56rem) thì có cột trái — cuộc trò chuyện · mẫu câu hỏi · lệnh vừa chạy;
    // hẹp hơn thì như dock (lịch sử qua nút ⟲).
    return (
      <div className="@container flex min-h-0 flex-1">
        {settings}
        <div className="hidden min-h-0 @4xl:flex">
          <ChatSidebar hostLabel={currentHostLabel} onTemplate={fillInput} onNew={newChat} insert={insert} />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="border-edge flex shrink-0 items-center gap-2 border-b px-4 py-2">
            <span className={`size-2 rounded-full ${currentHostLabel ? 'bg-success' : 'bg-subtle'}`} />
            <span className="text-content truncate text-sm font-semibold">{currentHostLabel ?? t('aichat.noHost')}</span>
            <span className="text-subtle text-xs">· {t('ai.title')}</span>
            <span className="flex-1" />
            <span className="flex items-center gap-1 @4xl:hidden">{toolbar}</span>
            <SaveSkillButton wide />
            <button
              className="ui-tbtn border-edge-strong text-muted hover:bg-hover hover:text-content rounded-md border px-2 py-0.5 text-[11px]"
              title={t('ai.configure')}
              onClick={() => setShowSettings(true)}
            >
              ⚙ {t('ai.configure')}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            <div className="mx-auto w-full max-w-4xl">{body}</div>
          </div>
          <div className="border-edge bg-panel shrink-0 border-t px-5 py-3">
            <div className="mx-auto w-full max-w-4xl">{composer}</div>
          </div>
        </div>
      </div>
    )
  }

  return renderSpec?.({
    id: 'ai',
    icon: '✨',
    title: t('ai.title'),
    headerExtra: (
      <>
        {toolbar}
        <SaveSkillButton />
        {onCollapseToCharacter && (
          <IconButton title={t('ai.collapseToCharacter')} onClick={onCollapseToCharacter}>
            💬
          </IconButton>
        )}
        <OpenInTabButton kind="ai" onDone={onClose} compact />
        <IconButton title={t('ai.configure')} onClick={() => setShowSettings(true)}>
          ⚙
        </IconButton>
      </>
    ),
    footer: (
      <>
        {settings}
        {composer}
      </>
    ),
    children: body,
  })
}

function IconButton({
  title,
  onClick,
  active,
  children,
}: {
  readonly title: string
  readonly onClick: () => void
  readonly active?: boolean
  readonly children: ReactNode
}) {
  return (
    <button
      className={`shrink-0 rounded px-1 py-0.5 text-sm leading-none ${
        active ? 'bg-accent-soft/50 text-accent' : 'text-subtle hover:bg-hover hover:text-content'
      }`}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** Màn hình trống: nói AI làm được gì + vài câu hỏi mẫu theo host đang làm. */
function EmptyState({ hostLabel, onPick }: { readonly hostLabel?: string; readonly onPick: (q: string) => void }) {
  const t = useT()
  const suggestions = hostLabel
    ? [t('aichat.suggestSlow', { host: hostLabel }), t('aichat.suggestDisk', { host: hostLabel }), t('aichat.suggestErrors', { host: hostLabel })]
    : [t('aichat.suggestNoHost')]
  return (
    <div className="flex flex-col gap-3 py-2">
      <div>
        <div className="text-content text-sm font-semibold">{t('aichat.emptyTitle')}</div>
        <p className="text-muted mt-1 text-xs leading-relaxed">{t('aichat.emptyBody')}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        {suggestions.map((q) => (
          <button
            key={q}
            onClick={() => onPick(q)}
            className="border-edge hover:border-accent/60 hover:bg-hover text-content rounded-lg border px-3 py-2 text-left text-xs"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Khe ĐÁY: các host trong cuộc trò chuyện · ô nhập · hàng điều khiển (đính kèm terminal · model ·
 * gửi/dừng) · máy sẽ nhận lệnh chèn. Neo ở đáy như mọi khung chat.
 */
function Composer({
  input,
  setInput,
  onSend,
  running,
  scope,
  currentHostId,
  attach,
  canAttach,
  config,
  targetLabel,
  onOpenSettings,
}: {
  readonly input: string
  readonly setInput: (v: string) => void
  readonly onSend: () => void
  readonly running: boolean
  readonly scope: string[]
  readonly currentHostId: string | null
  readonly attach: boolean
  readonly canAttach: boolean
  readonly config: AiConfigDto | null
  readonly targetLabel: string | null
  readonly onOpenSettings: () => void
}) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const pinned = useAiChatStore((s) => s.pinnedHostIds)
  const pendingPlugin = useAiChatStore((s) => s.pendingPlugin)

  // Ô nhập tự cao theo nội dung — bằng JS (`field-sizing: content` đo thật ra 0px ở Electron này)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  const [picking, setPicking] = useState(false)
  const addRef = useRef<HTMLButtonElement | null>(null)
  const closePicker = useCallback(() => setPicking(false), [])
  // Máy đã nằm trong cuộc trò chuyện vẫn hiện trong hộp chọn (để thấy vì sao không chọn được),
  // chỉ khoá lại kèm nhãn
  const marks = new Map(scope.map((id) => [id, id === currentHostId ? t('hostpick.working') : t('hostpick.inChat')]))
  const current = currentHostId ? hosts.find((h) => h.id === currentHostId) : undefined
  const others = scope.filter((id) => id !== currentHostId)
  const model = config ? effectiveAiModel(config.provider, config.model) : null
  const pill = 'border-edge-strong bg-input text-content inline-flex items-center gap-1.5 rounded-lg border px-2 py-1'

  return (
    <>
      {/* Host AI được xem / chạy lệnh trong cuộc trò chuyện này */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className={pill} title={t('aichat.scopeCurrent')}>
          <span className={`size-2 rounded-full ${current ? 'bg-success' : 'bg-subtle'}`} />
          <span className="text-subtle">{t('aichat.workingOn')}</span>
          <span className="font-semibold">{current?.label ?? t('aichat.noHost')}</span>
        </span>
        {others.map((id) => {
          const label = hosts.find((h) => h.id === id)?.label ?? id
          const isPinned = pinned.includes(id)
          return (
            <span key={id} title={isPinned ? undefined : t('aichat.scopeMentioned')} className={pill}>
              <span className="text-subtle">{isPinned ? '📌' : '@'}</span> {label}
              {isPinned && (
                <button
                  className="text-subtle hover:text-content leading-none"
                  title={t('aichat.scopeRemove')}
                  aria-label={t('aichat.scopeRemove')}
                  onClick={() => useAiChatStore.getState().unpinHost(id)}
                >
                  ✕
                </button>
              )}
            </span>
          )
        })}
        <button
          ref={addRef}
          type="button"
          onClick={() => setPicking((v) => !v)}
          title={t('aichat.scopeAdd')}
          aria-label={t('aichat.scopeAdd')}
          aria-haspopup="dialog"
          aria-expanded={picking}
          className={`hp-add border-edge-strong text-muted hover:bg-hover hover:text-content inline-flex h-[26px] w-7 items-center justify-center rounded-lg border border-dashed text-sm leading-none ${picking ? 'border-accent text-content' : ''}`}
        >
          ＋
        </button>
        {picking && (
          <HostPickerPopover
            anchorRef={addRef}
            title={t('hostpick.title')}
            subtitle={t('hostpick.subtitleChat')}
            marks={marks}
            confirmLabel={t('hostpick.add')}
            confirmOpenLabel={t('hostpick.addOpen')}
            openTerminalOption
            onClose={closePicker}
            onPick={(host, openTerminal) => {
              useAiChatStore.getState().pinHost(host.id)
              setPicking(false)
              if (!openTerminal) return
              // Như bấm host ở sidebar: VNC/RDP mở đúng loại phiên của nó
              if (host.protocol === 'vnc') void useTabsStore.getState().openVnc(host.id)
              else if (host.protocol === 'rdp') void useRdpStore.getState().open(host.id)
              else void useTabsStore.getState().openSsh(host.id)
            }}
          />
        )}
        {!current && scope.length === 0 && <span className="text-subtle italic">{t('aichat.scopeNone')}</span>}
      </div>

      <div className="ui-field border-edge-strong bg-input focus-within:border-accent rounded-xl border px-3 pt-2.5 pb-2 transition-colors focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--c-accent)_18%,transparent)]">
        {/* Dữ liệu plugin chờ đi kèm câu kế tiếp: hiện trước để user biết thứ gì sẽ gửi đi, và bỏ được */}
        {pendingPlugin && (
          <div className="border-edge bg-panel text-muted mb-2 flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]">
            <span className="shrink-0">🧩</span>
            <span className="min-w-0 flex-1 truncate" title={pendingPlugin.title}>
              {t('aichat.pluginPending', { name: pendingPlugin.pluginName, title: pendingPlugin.title })}
            </span>
            <button
              type="button"
              className="text-subtle hover:text-content shrink-0 px-1"
              title={t('aichat.pluginDrop')}
              onClick={() => useAiChatStore.getState().dropPendingPlugin()}
            >
              ✕
            </button>
          </div>
        )}
        <div className="flex gap-2">
          <span className="text-accent mt-0.5 shrink-0 text-sm" aria-hidden="true">
            ✦
          </span>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter GỬI, Shift+Enter xuống dòng
              if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                // Đang gõ tiếng Việt/Nhật bằng IME: Enter là để CHỌN chữ, không phải gửi
                if (e.nativeEvent.isComposing) return
                e.preventDefault()
                onSend()
                return
              }
              if (e.key === 'Escape' && input !== '') {
                e.stopPropagation()
                setInput('')
              }
            }}
            placeholder={t('aichat.placeholder')}
            className="text-content placeholder:text-subtle max-h-40 min-h-[3rem] w-full resize-none border-0 bg-transparent text-sm outline-none"
          />
        </div>

        <div className="mt-1.5 flex items-center gap-2">
          <label
            className={`flex shrink-0 items-center gap-1 text-[11px] ${canAttach ? 'text-muted cursor-pointer' : 'text-subtle opacity-50'}`}
            title={t('aichat.attachHint', { n: AI_CHAT_TERMINAL_LINES })}
          >
            <input
              type="checkbox"
              className="accent-[var(--c-accent)]"
              checked={attach}
              disabled={!canAttach}
              onChange={(e) => useAiChatStore.getState().setAttachTerminal(e.target.checked)}
            />
            📎 {t('aichat.attach')}
          </label>
          <button
            type="button"
            onClick={onOpenSettings}
            title={t('aichat.modelHint')}
            className="border-edge text-muted hover:bg-hover hover:text-content inline-flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px]"
          >
            <span className="text-subtle shrink-0">{t('aichat.modelLabel')}</span>
            <span className="min-w-0 truncate font-mono">{model ?? t('ai.notSetUp')}</span>
            <span className="text-subtle shrink-0">▾</span>
          </button>
          <span className="flex-1" />
          <kbd className="border-edge text-subtle hidden shrink-0 rounded border px-1.5 py-0.5 font-sans text-[10px] @lg:inline">
            {t('aichat.enterHint')}
          </kbd>
          {running ? (
            <button
              onClick={() => useAiChatStore.getState().stop()}
              title={t('aichat.stop')}
              className="bg-danger/85 hover:bg-danger inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
            >
              <span className="text-[9px]">■</span> {t('aichat.stop')}
            </button>
          ) : (
            <button
              onClick={onSend}
              disabled={!input.trim()}
              title={t('ai.sendHint')}
              className="bg-accent hover:bg-accent-hover inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-[0_0_14px_-4px_var(--c-accent)] transition-colors disabled:opacity-35 disabled:shadow-none"
            >
              ➤ {t('aichat.send')}
            </button>
          )}
        </div>
      </div>

      {/* Lệnh chèn sẽ đi tới máy NÀO — KHÔNG mờ kiểu ghi chú: người ta đổi tab liên tục, bỏ qua dòng
          này là chèn lệnh vào máy khác. */}
      <p className="mt-1.5 truncate text-[11px]">
        {targetLabel ? (
          <>
            <span className="text-subtle">{t('ai.targetLabel')} </span>
            <span className="text-content font-medium">{targetLabel}</span>
          </>
        ) : (
          <span className="text-warning">{t('ai.noTarget')}</span>
        )}
      </p>
    </>
  )
}

function AiSettings({
  current,
  onClose,
  onSaved,
}: {
  current: AiConfigDto | null
  onClose: () => void
  onSaved: (c: AiConfigDto) => void
}) {
  const t = useT()
  const [provider, setProvider] = useState<AiProviderDto>(current?.provider ?? 'claude')
  // effectiveAiModel: cấu hình cũ còn lưu mặc định đã bị tắt (gemini-2.0-flash) thì hiện luôn tên sẽ dùng
  const [model, setModel] = useState(current ? effectiveAiModel(current.provider, current.model) : MODEL_HINT.claude)
  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  /** Danh sách model tải từ nhà cung cấp: null = chưa tải; string = lỗi (đã dịch). */
  const [models, setModels] = useState<AiModelOptionDto[] | string | null>(null)
  const [loadingModels, setLoadingModels] = useState(false)
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set())

  const changeProvider = (p: AiProviderDto): void => {
    setProvider(p)
    setModels(null)
    if (!current || current.provider !== p) setModel(MODEL_HINT[p])
    if (p === 'ollama' && !baseUrl) setBaseUrl('http://localhost:11434')
  }

  const loadModels = async (): Promise<void> => {
    setLoadingModels(true)
    try {
      const list = await window.infra.ai.listModels({ provider, baseUrl: baseUrl.trim(), apiKey: apiKey || undefined })
      // Model đã từng báo "không dùng được" với key này: xuống cuối (API danh sách không biết chuyện đó)
      const bad = new Set(loadUnavailableModels()[provider] ?? [])
      const sorted = [...list.filter((m) => !bad.has(m.id)), ...list.filter((m) => bad.has(m.id))]
      setUnavailable(bad)
      setModels(sorted.length ? sorted : t('aichat.modelsEmpty'))
    } catch (error) {
      const msg = errorMessage(error)
      setModels(
        msg.includes('AI_LIST_NEED_KEY_FOR_TARGET')
          ? t('aichat.modelsNeedKeyTarget')
          : msg.includes('AI_LIST_NEED_KEY')
            ? t('aichat.modelsNeedKey')
            : t('aichat.modelsError', { error: msg }),
      )
    } finally {
      setLoadingModels(false)
    }
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.infra.ai.setConfig({
        provider,
        model: model.trim() || MODEL_HINT[provider],
        baseUrl: baseUrl.trim(),
        // undefined = giữ key cũ; chỉ gửi khi user nhập mới
        apiKey: apiKey ? apiKey : undefined,
      })
      const cfg = await window.infra.ai.getConfig()
      if (cfg) onSaved(cfg)
    } catch (error) {
      useToastsStore.getState().push(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={t('ai.configTitle')} onClose={onClose}>
      <div className="w-[440px] max-w-full">
        <Field label={t('ai.provider')}>
          <Select value={provider} onChange={(e) => changeProvider(e.target.value as AiProviderDto)}>
            <option value="claude">Claude (Anthropic)</option>
            <option value="openai">OpenAI</option>
            <option value="gemini">Gemini (Google)</option>
            <option value="ollama">{t('ai.ollamaOption')}</option>
            <option value="codex">{t('ai.codexOption')}</option>
          </Select>
          {provider === 'codex' && (
            <div className="mt-1.5">
              <CodexStatusLine onOpen={onClose} />
            </div>
          )}
        </Field>
        <Field label={t('ai.model')}>
          <div className="flex gap-2">
            <TextInput value={model} onChange={(e) => setModel(e.target.value)} placeholder={provider === 'codex' ? t('ai.codexModelAuto') : MODEL_HINT[provider]} />
            <Button className="shrink-0 whitespace-nowrap" disabled={loadingModels} onClick={() => void loadModels()} title={provider === 'codex' ? t('ai.codexLoadModelsHint') : t('aichat.loadModelsHint')}>
              {loadingModels ? t('aichat.loadingModels') : t('aichat.loadModels')}
            </Button>
          </div>
          {typeof models === 'string' && <p className="text-danger mt-1 text-[11px] break-words">{models}</p>}
          {Array.isArray(models) && (
            <Select
              className="mt-1.5"
              value={models.some((m) => m.id === model) ? model : ''}
              onChange={(e) => e.target.value && setModel(e.target.value)}
            >
              <option value="">{t('aichat.modelsPick', { n: models.length })}</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {m.label && m.label !== m.id ? ` — ${m.label}` : ''}
                  {m.shutdownDate ? ` (${t('aichat.modelShutdown', { date: m.shutdownDate })})` : ''}
                  {unavailable.has(m.id) ? ` ⚠ ${t('aichat.modelUnavailable')}` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {provider !== 'claude' && provider !== 'codex' && (
          <Field label={provider === 'ollama' ? t('ai.ollamaUrl') : t('ai.baseUrl')}>
            <TextInput
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={BASEURL_HINT[provider]}
            />
          </Field>
        )}
        {provider !== 'ollama' && provider !== 'codex' && (
          <Field label={current?.hasApiKey ? t('ai.apiKeyKeep') : t('ai.apiKey')}>
            <TextInput
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                current?.hasApiKey
                  ? `••••••••${current.apiKeyHint ?? ''}`
                  : provider === 'claude'
                    ? 'sk-ant-…'
                    : provider === 'gemini'
                      ? 'AIza…'
                      : 'sk-…'
              }
            />
          </Field>
        )}
        {provider !== 'ollama' && current?.apiKeyHint && current.provider === provider && (
          <p className="text-muted -mt-1 mb-2 text-[11px]">
            {t('ai.keyInUse', { hint: current.apiKeyHint })}
          </p>
        )}
        {provider === 'codex' ? (
          <p className="text-subtle mb-3 text-[11px]">{t('ai.codexNote')}</p>
        ) : (
          <>
            <p className="text-subtle mb-1 text-[11px]">{t('ai.keyNote')}</p>
            {/* Trợ lý gọi công cụ: model phải hỗ trợ function calling (Ollama: llama3.1, qwen2.5…) */}
            <p className="text-subtle mb-3 text-[11px]">{t('aichat.modelNote')}</p>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? t('ai.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
