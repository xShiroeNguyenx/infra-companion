import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CodexItemDto, CodexReadinessDto, McpStateDto } from '@infra/shared'
import artMascot from '../assets/terminal/connect-mascot.webp?inline'
import { useT, type I18nKey } from '../i18n'
import { MiniMarkdown } from '../lib/miniMarkdown'
import { useCodexStore } from '../stores/codex'
import { useTabsStore } from '../stores/tabs'
import type { AiDockPaneSpec } from './AiDock'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { OpenInTabButton } from './OpenInTabButton'
import { toneStyle, type Tone } from './surface'
import { Button, Select, TextInput } from './ui'

/**
 * Agent Codex — mở dạng TAB (không phải cột dock).
 *
 * **Xác thực bằng GÓI ChatGPT, không API key**: app spawn `codex app-server` và nó tự đọc
 * `~/.codex/auth.json` do user tạo bằng `codex login`. Panel này không có ô nhập key nào, và
 * app không đọc file đó.
 *
 * Vì sao TAB chứ không phải tab thứ ba trong cột dock AI: dock rộng tối đa 720px (mặc định 400)
 * và tồn tại để *hỗ trợ* việc đọc terminal. Codex thì **là** việc chính — output có diff, danh
 * sách file, khối lệnh kèm kết quả. Một diff trong cột 400px không đọc nổi, mà hộp duyệt lệnh
 * (GĐ3) lại là chỗ phải đọc HẾT trước khi bấm.
 */
export function CodexPanel({
  embedded,
  onClose,
  renderSpec,
}: {
  embedded?: boolean
  onClose?: () => void
  /** Chế độ dock: góp spec vào cột AI dùng chung — xem `AiDockShell`. */
  renderSpec?: (spec: AiDockPaneSpec) => ReactNode
}) {
  const t = useT()
  const readiness = useCodexStore((s) => s.readiness)
  const settings = useCodexStore((s) => s.settings)
  const sessionId = useCodexStore((s) => s.sessionId)
  const state = useCodexStore((s) => s.state)
  const items = useCodexStore((s) => s.items)
  const log = useCodexStore((s) => s.log)
  const busy = useCodexStore((s) => s.busy)
  const startError = useCodexStore((s) => s.startError)

  const refreshStatus = useCodexStore((s) => s.refreshStatus)
  const loadSettings = useCodexStore((s) => s.loadSettings)
  const restore = useCodexStore((s) => s.restore)
  const probe = useCodexStore((s) => s.probe)
  const pickBinary = useCodexStore((s) => s.pickBinary)
  const pickCwd = useCodexStore((s) => s.pickCwd)
  const start = useCodexStore((s) => s.start)
  const stop = useCodexStore((s) => s.stop)
  const send = useCodexStore((s) => s.send)
  const cancel = useCodexStore((s) => s.cancel)

  const [cwd, setCwd] = useState('')
  const [input, setInput] = useState('')
  const [showLog, setShowLog] = useState(false)

  useEffect(() => {
    void refreshStatus()
    void loadSettings()
    // Nối lại phiên còn sống: phiên nằm ở MAIN nên nó vẫn chạy sau khi renderer reload hoặc sau
    // khi user đóng rồi mở lại panel. Không làm bước này thì UI hiện "Bắt đầu phiên" trong khi
    // một lượt đang chạy dở, và phiên đó chỉ bị dọn sau TTL 5 phút.
    void restore()
  }, [refreshStatus, loadSettings, restore])

  /**
   * Điền sẵn thư mục làm việc — main chọn thư mục vừa dùng, hoặc một thư mục code hay gặp **đã
   * kiểm tồn tại**. User không phải bấm gì cũng bắt đầu được; muốn đổi thì bấm "Chọn…".
   *
   * `pickedRef` chặn việc ghi đè lựa chọn của user: hàm này chạy lại mỗi khi `settings` đổi (và
   * `settings` đổi sau mỗi lần start vì `recentCwds` được cập nhật), nên không có cờ thì thư mục
   * user vừa chọn tay sẽ bị nhảy về mặc định.
   */
  const pickedRef = useRef(false)
  useEffect(() => {
    if (pickedRef.current) return
    let alive = true
    void window.infra.codex.defaultCwd().then((d) => {
      if (alive && !pickedRef.current && d !== '') setCwd(d)
    })
    return () => {
      alive = false
    }
  }, [settings.recentCwds])

  /**
   * Ô nhập tự cao theo nội dung — làm bằng JS vì `field-sizing: content` **không chạy** ở
   * Electron này (xem chú thích ở chỗ `<textarea>`).
   *
   * Đặt `height = 'auto'` trước rồi mới đọc `scrollHeight`: không reset thì `scrollHeight`
   * không bao giờ nhỏ lại, nên xoá bớt chữ mà ô vẫn cao như cũ.
   */
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  const running = state.phase === 'running' || state.phase === 'awaiting-approval'
  const canSend = sessionId !== null && !running && input.trim() !== ''

  const submit = (): void => {
    if (!canSend) return
    send(input.trim())
    setInput('')
  }

  /** Vùng CUỘN — màn hình bắt đầu, hoặc nhật ký lượt. Không chứa ô nhập (xem `composer`). */
  const body = (
    <>
      {sessionId === null ? (
        <StartScreen
          readiness={readiness}
          busy={busy}
          cwd={cwd}
          recent={settings.recentCwds}
          startError={startError}
          onCwdChange={(v) => {
            // User tự chọn → khoá mặc định lại, đừng nhảy về gợi ý ở lượt render sau.
            pickedRef.current = true
            setCwd(v)
          }}
          onPickCwd={async () => {
            const picked = await pickCwd()
            if (picked) {
              pickedRef.current = true
              setCwd(picked)
            }
          }}
          onPickBinary={() => void pickBinary()}
          onProbe={() => void probe()}
          onStart={() => void start(cwd)}
        />
      ) : (
        <>
          {/* Phiên vừa resume: agent NHỚ hội thoại cũ (transcript của Codex), nhưng UI chưa
              dựng lại được nên khung trống. Nói rõ, không để user tưởng nó quên hết. */}
          {items.length === 0 && state.threadId && (
            <p className="text-subtle mb-2 text-[11px] leading-relaxed">{t('codex.resumedNote')}</p>
          )}
          <Transcript items={items} />
        </>
      )}
      {/* Phiên cũ chỉ hiện ở màn hình bắt đầu — đang trong phiên mà đổi sang phiên khác là
          thao tác hiếm, và để nó ở đây thì khung chat đỡ một khối. */}
      {sessionId === null && readiness?.kind !== 'not-installed' && <ThreadList />}

      {log.length > 0 && (
        <div className="border-edge mt-4 border-t pt-2">
          <button className="text-subtle hover:text-content text-[11px]" onClick={() => setShowLog((v) => !v)}>
            {showLog ? '▾' : '▸'} {t('codex.logToggle')} ({log.length})
          </button>
          {showLog && (
            <pre className="ui-well border-edge bg-input text-muted mt-1.5 max-h-48 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
              {log.join('\n')}
            </pre>
          )}
        </div>
      )}
    </>
  )

  /**
   * Khe ĐÁY: trạng thái · ô nhập · nút. Chỉ có khi phiên đang mở — màn hình bắt đầu đã có nút
   * "Bắt đầu phiên" của riêng nó, thêm một khe đáy trống nữa chỉ chiếm chỗ.
   */
  const composer =
    sessionId === null ? null : (
      <>
        <StatusRow />
        {/**
         * MỘT KHUNG LIỀN: ô nhập ở trên, hàng điều khiển ở dưới, chung một viền bo tròn.
         *
         * Bản trước là ba khối rời xếp chồng (ô nhập · hàng model+nút · dòng cwd) nên nhìn rời
         * rạc và nút Gửi to chiếm giữa. Gom vào một khung là khuôn của mọi khung chat hiện nay
         * — mắt đọc ra ngay "đây là chỗ gõ", và hàng dưới thành phụ kiện của nó chứ không phải
         * ba thứ ngang hàng.
         *
         * Viền sáng lên khi focus (`focus-within`) để biết con trỏ đang ở đây.
         */}
        <div className="ui-field border-edge-strong bg-input focus-within:border-accent rounded-xl border px-2.5 pt-2 pb-1.5 transition-colors">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              /**
               * **Enter GỬI, Shift+Enter xuống dòng** — khuôn của mọi khung chat, và của chính
               * Codex app. Ctrl+Enter vẫn gửi (khỏi phải bỏ thói quen cũ).
               */
              if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                // `isComposing` = đang gõ tiếng Việt/Nhật bằng IME: Enter lúc đó là để CHỌN chữ,
                // không phải gửi. Không chặn thì gõ "được" bằng Telex sẽ gửi mất câu dở.
                if (e.nativeEvent.isComposing) return
                e.preventDefault()
                submit()
                return
              }
              if (e.key === 'Escape' && input !== '') {
                e.stopPropagation()
                setInput('')
              }
            }}
            placeholder={t('codex.inputPlaceholder')}
            ref={inputRef}
            /**
             * `bg-transparent` + không viền: ô nhập hoà vào khung, viền là của khung bên ngoài.
             *
             * ⚠️ Ô tự cao theo nội dung làm bằng **JS** (`autoGrow`), KHÔNG bằng
             * `field-sizing: content`: `CSS.supports` báo Chromium hỗ trợ, nhưng đo thật thì
             * cả class Tailwind lẫn inline style đều cho `computedFieldSizing: "fixed"` và ô
             * cao **0px** — tức không thấy chữ mình gõ. Đây đúng loại API im lặng ở mục 8
             * CLAUDE.md, bắt được nhờ đọc `getBoundingClientRect()` sau khi chụp.
             */
            className="text-content placeholder:text-subtle max-h-40 min-h-[3.25rem] w-full resize-none border-0 bg-transparent text-sm outline-none"
          />

          {/* Hàng điều khiển — model bên trái, nút bên phải, cùng một dòng như Claude/Codex. */}
          <div className="mt-1 flex items-center justify-between gap-2">
            <ModelPicker />
            <div className="flex shrink-0 items-center gap-1">
              {/* "Kết thúc phiên" thành nút chữ mờ: nó là thao tác hiếm, để nó cạnh nút Gửi
                  dưới dạng nút đầy đủ thì hai thứ trông ngang hàng nhau. */}
              {running ? (
                <button
                  onClick={cancel}
                  className="text-subtle hover:bg-hover hover:text-content rounded px-2 py-1 text-[11px]"
                >
                  {t('codex.cancelTurn')}
                </button>
              ) : (
                <button
                  onClick={() => void stop()}
                  disabled={busy}
                  className="text-subtle hover:bg-hover hover:text-content rounded px-2 py-1 text-[11px] disabled:opacity-50"
                >
                  {t('codex.endSession')}
                </button>
              )}
              {/* Nút gửi TRÒN, chỉ mũi tên — như Claude. Ở cột 400px thì "Gửi (Ctrl+Enter)"
                  chiếm gần nửa hàng cho một việc mà phím Enter đã làm. Nhãn ở tooltip. */}
              <button
                onClick={submit}
                disabled={!canSend}
                title={running ? t('codex.working') : t('codex.sendHint')}
                aria-label={t('codex.send')}
                className="bg-accent hover:bg-accent-hover flex size-7 shrink-0 items-center justify-center rounded-full text-sm leading-none text-white transition-colors disabled:opacity-30"
              >
                {running ? '…' : '↑'}
              </button>
            </div>
          </div>
        </div>

        {/* cwd dưới khung, mờ và nhỏ — thông tin tham chiếu, không phải điều khiển. */}
        <p className="text-subtle mt-1 truncate font-mono text-[10px]" title={state.cwd}>
          {state.cwd}
        </p>
      </>
    )

  // Chế độ DOCK (tab thứ 3 của cột AI): góp spec, khung do `AiDockShell` vẽ.
  if (renderSpec) {
    return renderSpec({
      id: 'codex',
      icon: '🤖',
      title: t('codex.title'),
      // ⛶ mở sang TAB — cột hẹp đọc diff rất mệt, đó là lý do tab là chế độ chính.
      headerExtra: <OpenInTabButton kind="codex" onDone={onClose} compact />,
      footer: composer,
      children: body,
    })
  }

  return (
    <div className={embedded ? '@container flex min-h-0 flex-1 flex-col' : 'flex h-full flex-col'}>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        <div className="mx-auto w-full max-w-4xl">{body}</div>
      </div>
      {composer && (
        <div className="border-edge bg-panel shrink-0 border-t px-4 py-2.5">
          <div className="mx-auto w-full max-w-4xl">{composer}</div>
        </div>
      )}
    </div>
  )
}

/** Dòng trạng thái phiên: phase + MCP server đang có. */
function StatusRow() {
  const t = useT()
  const state = useCodexStore((s) => s.state)

  const phaseLabel =
    state.phase === 'running'
      ? t('codex.phaseRunning')
      : state.phase === 'awaiting-approval'
        ? t('codex.phaseAwaiting')
        : state.phase === 'failed'
          ? t('codex.phaseFailed')
          : state.phase === 'done'
            ? t('codex.phaseDone')
            : t('codex.phaseIdle')

  return (
    <div className="mb-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={
            state.phase === 'failed'
              ? 'text-danger'
              : state.phase === 'running' || state.phase === 'awaiting-approval'
                ? 'text-warning'
                : 'text-subtle'
          }
        >
          {state.phase === 'running' || state.phase === 'awaiting-approval' ? '● ' : ''}
          {phaseLabel}
        </span>
        {/* Hiện MCP server là CỐ Ý: server trong ~/.codex/config.toml của user tự nạp vào mọi
            thread và app không tắt được từ dòng lệnh — nghĩa là agent có thêm tool ngoài ý muốn
            của app. Không cô lập được thì tối thiểu phải cho user THẤY. */}
        {state.mcpServers.length > 0 && (
          <span className="text-subtle min-w-0 truncate" title={t('codex.mcpHint')}>
            {t('codex.mcpLabel')}{' '}
            {state.mcpServers.map((m) => `${m.name}${m.status === 'ready' ? '' : `(${m.status})`}`).join(', ')}
          </span>
        )}
      </div>
      {/* Kết quả cập nhật CLI hiện NGAY ĐÂY, không chỉ ở thẻ trạng thái của màn hình bắt đầu:
          user bấm "Cập nhật Codex" từ trong phiên (chỗ báo lỗi), nên xác nhận phải về đúng chỗ
          họ đang nhìn — không thì họ chỉ thấy lỗi biến mất mà không biết vì sao. */}
      {!state.error && <InstallProgress />}

      {/* Lý do lỗi trên DÒNG RIÊNG và KHÔNG `truncate`: câu lỗi thật dài hơn chỗ trống cạnh
          nhãn trạng thái, mà đó chính là thông tin duy nhất cho biết phải làm gì tiếp. */}
      {state.error && (
        <div className="mt-1">
          {/* Nhận diện được vấn đề thì nói VIỆC CẦN LÀM trước, câu lỗi gốc để dưới. Dán nguyên
              JSON của server rồi để đấy là bắt user tự đi tra. */}
          {state.issue && (
            <>
              <p className="text-warning font-medium break-words">
                {state.issue === 'outdated-cli'
                  ? t('codex.fixOutdatedCli')
                  : state.issue === 'model-gone'
                    ? t('codex.fixModelGone')
                    : t('codex.fixNotForChatgpt')}
              </p>
              {/* Nút cập nhật NGAY ĐÂY, không bắt user đi tìm: đây là lúc họ vừa gặp lỗi và
                  đang đọc hướng dẫn. `not-for-chatgpt` thì cập nhật cũng có thể giúp (có model
                  mới dùng được bằng gói), nên vẫn hiện. */}
              <div className="mt-1.5">
                <InstallButton />
              </div>
              <InstallProgress />
            </>
          )}
          <p className={`break-words ${state.issue ? 'text-subtle mt-1' : 'text-danger'}`}>{state.error}</p>
        </div>
      )}
    </div>
  )
}

function Transcript({ items }: { items: readonly CodexItemDto[] }) {
  const t = useT()
  const showReasoning = useCodexStore((s) => s.settings.showReasoning)
  const endRef = useRef<HTMLDivElement>(null)

  const visible = useMemo(
    () =>
      items.filter((i) => {
        /**
         * Item chưa có chữ (vừa `item/started`, chưa delta nào) → một dòng trống vô nghĩa.
         * Giữ `command`/`patch` dù rỗng: chúng nói "đang chạy một lệnh", đó là thông tin.
         *
         * ⚠️ Bản trước lọc bỏ HẲN `userMessage` với lý do "hiện lại câu user là lặp" — sai:
         * câu hỏi không hiện ở đâu khác cả, nên bỏ nó đi là mất một nửa hội thoại (chỉ còn
         * câu trả lời, không biết trả lời cho gì). Cái đáng bỏ chỉ là item RỖNG, và luật
         * ngay dưới đã xử.
         */
        if (i.text === '' && i.kind !== 'command' && i.kind !== 'patch') return false
        if (!showReasoning && i.kind === 'reasoning') return false
        return true
      }),
    [items, showReasoning],
  )

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [visible])

  if (visible.length === 0) {
    return <p className="text-subtle text-[11px] leading-relaxed">{t('codex.emptyHint')}</p>
  }

  return (
    <div className="space-y-3">
      {visible.map((item) => (
        <ItemView key={item.id} item={item} />
      ))}
      <div ref={endRef} />
    </div>
  )
}

function ItemView({ item }: { item: CodexItemDto }) {
  /**
   * Câu HỎI của user — vẽ khác câu trả lời để đọc ra ai đang nói.
   *
   * Không dùng bong bóng lệch phải kiểu app chat: cột dock hẹp tới 280px, một khối lệch phải
   * ăn thêm chỗ mà chẳng thêm thông tin. Thay bằng nền nhạt + vạch màu bên trái — đủ để mắt
   * tách hai bên trong một cột hẹp.
   */
  if (item.kind === 'userMessage') {
    return (
      <div className="border-accent bg-hover/40 rounded border-l-2 px-2.5 py-1.5">
        <p className="text-content text-sm whitespace-pre-wrap">{item.text}</p>
      </div>
    )
  }
  if (item.kind === 'agentMessage') {
    return (
      <div className="text-sm">
        <MiniMarkdown source={item.text} />
        {!item.done && <span className="bg-accent ml-0.5 inline-block h-3 w-1.5 animate-pulse align-middle" />}
      </div>
    )
  }
  if (item.kind === 'reasoning') {
    return (
      <div className="border-edge text-muted border-l-2 pl-2.5 text-xs italic">
        <MiniMarkdown source={item.text} />
      </div>
    )
  }
  // command / patch / other: giữ nguyên định dạng, KHÔNG cắt dòng — đây là lệnh và diff, đọc
  // không hết thì không đánh giá được.
  return (
    <pre className="ui-well border-edge bg-input text-content overflow-x-auto rounded border px-2.5 py-2 font-mono text-[11px] whitespace-pre-wrap">
      {item.text}
    </pre>
  )
}

/** Số phiên bản gọn cho viên thuốc ở phần đầu: `codex-cli 0.154.0` → `v0.154.0`. */
function shortVersion(raw: string | undefined): string | null {
  const m = raw ? /\d+\.\d+\.\d+\S*/.exec(raw) : null
  return m ? `v${m[0]}` : null
}

/**
 * Ô icon tô theo `tone` — đầu mọi thẻ của màn hình bắt đầu. Viền, nền và màu nét đều ăn từ
 * `--tone`, nên trạng thái đổi màu (xanh = sẵn sàng, vàng = cần làm gì đó) chỉ bằng một prop.
 */
function Tile({
  glyph,
  tone = 'accent',
  size = 36,
  round,
}: {
  readonly glyph: MonGlyphId
  readonly tone?: Tone
  readonly size?: number
  readonly round?: boolean
}) {
  return (
    <span
      className={`ui-tone-tile grid shrink-0 place-items-center border ${round ? 'rounded-full' : 'rounded-lg'}`}
      style={toneStyle(tone, {
        width: size,
        height: size,
        color: 'var(--tone)',
        borderColor: 'color-mix(in srgb, var(--tone) 45%, transparent)',
        background: 'color-mix(in srgb, var(--tone) 13%, transparent)',
      })}
    >
      <MonGlyph id={glyph} size={Math.round(size * 0.5)} />
    </span>
  )
}

/** Đầu thẻ: ô icon + tiêu đề + một câu nói thẻ này để làm gì. */
function CardHead({
  glyph,
  tone,
  title,
  sub,
}: {
  readonly glyph: MonGlyphId
  readonly tone?: Tone
  readonly title: string
  readonly sub?: string
}) {
  return (
    <div className="flex items-center gap-3">
      <Tile glyph={glyph} tone={tone} />
      <div className="min-w-0 flex-1">
        <h3 className="text-content text-sm leading-tight font-semibold">{title}</h3>
        {sub && <p className="text-muted mt-0.5 text-[11px] leading-snug">{sub}</p>}
      </div>
    </div>
  )
}

/** Dòng ghi chú có icon đầu dòng. `tone` chỉ dùng khi câu đó là việc user phải làm. */
function NoteRow({
  glyph = 'info',
  tone,
  action,
  children,
}: {
  readonly glyph?: MonGlyphId
  readonly tone?: 'warning' | 'danger'
  readonly action?: ReactNode
  readonly children: ReactNode
}) {
  const color = tone === 'warning' ? 'text-warning' : tone === 'danger' ? 'text-danger' : 'text-muted'
  return (
    <div className={`flex items-start gap-2 text-[11px] leading-relaxed ${color}`}>
      <MonGlyph id={glyph} size={14} className="mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  )
}

/**
 * Màn hình bắt đầu: phần đầu · trạng thái CLI · tài khoản · thư mục + nút bắt đầu.
 *
 * Mọi hàng đều `flex-wrap` và thẻ xếp dọc, vì cùng một component này chạy ở cả TAB (rộng tới
 * 896px) lẫn cột dock AI (mặc định 400px). Root là `@container` để phần đầu biết có đủ chỗ cho
 * mascot không — đo theo khung chứa chứ không theo cửa sổ, vì cột dock hẹp trong cửa sổ rộng.
 */
function StartScreen({
  readiness,
  busy,
  cwd,
  recent,
  startError,
  onCwdChange,
  onPickCwd,
  onPickBinary,
  onProbe,
  onStart,
}: {
  readiness: CodexReadinessDto | null
  busy: boolean
  cwd: string
  recent: readonly string[]
  startError: string | null
  onCwdChange: (v: string) => void
  onPickCwd: () => void
  onPickBinary: () => void
  onProbe: () => void
  onStart: () => void
}) {
  const ok = readiness?.kind === 'ready' || readiness?.kind === 'installed-unverified'

  return (
    <div className="@container space-y-3">
      <CodexHero version={readiness?.version} />
      <ReadinessStrip readiness={readiness} busy={busy} onPickBinary={onPickBinary} onProbe={onProbe} />
      {/* Thẻ tài khoản có cả lúc CHƯA đăng nhập: đó là chỗ đăng nhập, và chỗ đổi profile — profile
          khác có thể đã đăng nhập sẵn, nên ẩn nó đi là giấu mất đường ra. */}
      {(ok || readiness?.kind === 'needs-login') && <AccountCard />}
      {ok && (
        <FolderCard
          busy={busy}
          cwd={cwd}
          recent={recent}
          startError={startError}
          onCwdChange={onCwdChange}
          onPickCwd={onPickCwd}
          onStart={onStart}
        />
      )}
    </div>
  )
}

/** Phần đầu: Codex là gì, bản nào. Mascot chỉ ở Neon và chỉ khi khung đủ rộng (tab, không phải dock). */
function CodexHero({ version }: { readonly version: string | undefined }) {
  const t = useT()
  const v = shortVersion(version)
  return (
    <section className="ui-card relative isolate overflow-hidden px-4 py-4">
      <div className="flex items-center gap-3.5 @md:pr-28">
        <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
          <MonGlyph id="agent" size={26} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="ui-mon-title text-content text-lg leading-tight font-bold">{t('codex.cliTitle')}</h2>
            {v && (
              <span className="ui-status px-2 font-mono text-[10px] leading-4" style={toneStyle('accent')}>
                {v}
              </span>
            )}
          </div>
          <p className="text-muted mt-1 text-xs leading-snug">{t('codex.heroSub')}</p>
        </div>
      </div>
      {/* Sóng dồn xuống dải đáy: phủ cả thẻ thì nó chạy ngang dòng phụ đề — ở cột dock 400px
          dòng đó xuống 3 dòng và sóng cắt qua chữ, khó đọc (thấy trên ảnh chụp). */}
      <HeaderWave className="!top-auto !h-8" />
      <img
        src={artMascot}
        alt=""
        draggable={false}
        className="ui-neon-only ui-mcp-mascot pointer-events-none absolute right-3 bottom-0 hidden h-[84px] select-none @md:block"
      />
    </section>
  )
}

/** Màu + icon + tiêu đề của dải trạng thái theo từng kind. */
const STRIP_LOOK: Record<
  CodexReadinessDto['kind'],
  { readonly tone: Tone; readonly glyph: MonGlyphId; readonly title: I18nKey }
> = {
  ready: { tone: 'success', glyph: 'check', title: 'codex.statusReady' },
  'installed-unverified': { tone: 'accent', glyph: 'info', title: 'codex.statusUnverified' },
  'needs-login': { tone: 'warning', glyph: 'user', title: 'codex.statusNeedsLogin' },
  'not-installed': { tone: 'warning', glyph: 'warn', title: 'codex.statusMissing' },
  'found-broken': { tone: 'danger', glyph: 'warn', title: 'codex.statusBroken' },
}

/**
 * Dải trạng thái CLI.
 *
 * Mỗi trạng thái nói được **việc phải làm tiếp**, không chỉ "không dùng được": `not-installed`
 * kèm số đường đã tìm (trên máy có Codex cài ngoài PATH thì câu "không tìm thấy" trần trụi là
 * bắt user đoán), `found-broken` kèm stderr thật. Đăng nhập nằm ở thẻ Tài khoản ngay dưới.
 */
function ReadinessStrip({
  readiness,
  busy,
  onPickBinary,
  onProbe,
}: {
  readiness: CodexReadinessDto | null
  busy: boolean
  onPickBinary: () => void
  onProbe: () => void
}) {
  const t = useT()
  if (!readiness) {
    return (
      <section className="ui-card flex items-center gap-3 px-3.5 py-3">
        <Tile glyph="refresh" round />
        <p className="text-subtle text-xs">{t('codex.checking')}</p>
      </section>
    )
  }

  const look = STRIP_LOOK[readiness.kind]
  const usable = readiness.kind === 'ready' || readiness.kind === 'installed-unverified'
  const sub =
    readiness.kind === 'not-installed'
      ? t('codex.notInstalled')
      : readiness.kind === 'found-broken'
        ? t('codex.broken')
        : [readiness.version, readiness.kind === 'installed-unverified' ? t('codex.unverified') : '']
            .filter(Boolean)
            .join(' · ')

  return (
    <section className="ui-card px-3.5 py-3" style={toneStyle(look.tone)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Tile glyph={look.glyph} tone={look.tone} round />
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-content text-sm leading-tight font-semibold">{t(look.title)}</p>
          {sub && <p className="text-muted mt-0.5 text-[11px] break-words">{sub}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {/* Cập nhật chủ động cũng cần có, không chỉ lúc lỗi: bản CLI cũ dần rồi hỏng lặng lẽ
              (server bỏ model), nên phải có đường sửa trước khi gặp lỗi. */}
          {usable && <InstallButton />}
          <Button className="inline-flex items-center gap-1.5 !px-2.5 !py-1 !text-xs" disabled={busy} onClick={onProbe}>
            <MonGlyph id="refresh" size={13} />
            {busy ? t('codex.checking') : t('codex.recheck')}
          </Button>
        </div>
      </div>

      {readiness.kind === 'not-installed' && (
        <div className="mt-2.5 space-y-2">
          <p className="text-subtle text-[11px] leading-relaxed">
            {t('codex.notInstalledHint')}
            {readiness.searched && readiness.searched.length > 0 && (
              <> {t('codex.searchedCount', { n: String(readiness.searched.length) })}</>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <InstallButton primary />
            <Button className="inline-flex items-center gap-1.5 !px-2.5 !py-1 !text-xs" onClick={onPickBinary}>
              <MonGlyph id="folder" size={13} />
              {t('codex.pickBinary')}
            </Button>
          </div>
        </div>
      )}

      {readiness.kind === 'found-broken' && (
        <div className="mt-2.5 space-y-2">
          <pre className="ui-well border-edge bg-input text-muted max-h-24 overflow-auto rounded border p-2 font-mono text-[10px] whitespace-pre-wrap">
            {readiness.detail}
          </pre>
          {/* Bản quá cũ (thiếu `app-server`) cũng rơi vào đây — tải bản mới là cách sửa. */}
          <InstallButton primary />
        </div>
      )}

      <InstallProgress />
    </section>
  )
}

/** Thẻ Tài khoản: đăng nhập (nếu chưa) · tài khoản đang dùng · auth đọc từ đâu · chọn profile. */
function AccountCard() {
  const t = useT()
  const readiness = useCodexStore((s) => s.readiness)
  if (!readiness) return null
  const needsLogin = readiness.kind === 'needs-login'

  return (
    <section className="ui-card space-y-3 px-3.5 py-3">
      <CardHead glyph="user" tone="violet" title={t('codex.accountTitle')} sub={t('codex.accountSub')} />
      {needsLogin ? <LoginBox /> : <AccountBox />}
      {(readiness.codexHome || !needsLogin) && (
        <div className="ui-well border-edge bg-input rounded-lg border px-2.5 py-2">
          <NoteRow>
            {readiness.codexHome && (
              <p>
                {t('codex.authFrom')} <span className="text-content font-mono break-all">{readiness.codexHome}</span>
              </p>
            )}
            {!needsLogin && <p className="text-subtle">{t('codex.subscriptionNote')}</p>}
          </NoteRow>
        </div>
      )}
      <ProfileRow />
    </section>
  )
}

/** Ô thư mục làm việc + nút bắt đầu phiên. */
function FolderCard({
  busy,
  cwd,
  recent,
  startError,
  onCwdChange,
  onPickCwd,
  onStart,
}: {
  busy: boolean
  cwd: string
  recent: readonly string[]
  startError: string | null
  onCwdChange: (v: string) => void
  onPickCwd: () => void
  onStart: () => void
}) {
  const t = useT()
  // Dropdown khi có nhiều lựa chọn (đã dùng nhiều thư mục), còn không thì hiện đường dẫn dạng
  // chữ. Cả hai đường đều hiện ĐẦY ĐỦ đường dẫn: đây là thư mục agent sắp được quyền sửa file
  // trong đó, nên phải đọc được trước khi bấm.
  const asSelect = recent.length > 1 || (recent.length === 1 && !recent.includes(cwd))

  return (
    <section className="ui-card space-y-3 px-3.5 py-3">
      <CardHead glyph="folder" tone="amber" title={t('codex.cwdLabel')} sub={t('codex.folderSub')} />
      <div className="flex gap-2">
        {asSelect ? (
          <Select value={cwd} onChange={(e) => onCwdChange(e.target.value)} className="min-w-0 flex-1 font-mono !text-xs">
            {cwd !== '' && !recent.includes(cwd) && <option value={cwd}>{cwd}</option>}
            {recent.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        ) : (
          <div
            className="ui-field border-edge-strong bg-input flex min-w-0 flex-1 items-center gap-2 rounded border px-2.5 py-1.5"
            title={cwd}
          >
            <MonGlyph id="folder" size={14} className="text-subtle" />
            <span className={`min-w-0 truncate font-mono text-xs ${cwd === '' ? 'text-subtle' : 'text-content'}`}>
              {cwd === '' ? t('codex.cwdNone') : cwd}
            </span>
          </div>
        )}
        <Button className="inline-flex shrink-0 items-center gap-1.5 !px-2.5 !text-xs" onClick={onPickCwd}>
          <MonGlyph id="folder" size={13} />
          {t('codex.pickCwd')}
        </Button>
      </div>
      <NoteRow tone={cwd === '' ? 'warning' : undefined}>
        {cwd === '' ? t('codex.cwdNoneNote') : t('codex.folderNewSession')}
      </NoteRow>
      <AppServersNote />
      {startError && (
        <NoteRow glyph="warn" tone="danger">
          <span className="break-words">{startError}</span>
        </NoteRow>
      )}
      <div className="flex justify-center pt-1">
        <Button
          variant="primary"
          className="ui-mon-start inline-flex min-w-48 items-center justify-center gap-2 px-6 py-2"
          disabled={busy || cwd.trim() === ''}
          onClick={onStart}
        >
          <MonGlyph id="play" size={15} />
          {busy ? t('codex.starting') : t('codex.startSession')}
        </Button>
      </div>
    </section>
  )
}

/**
 * Codex tới được server của user không — nói TRƯỚC khi bắt đầu phiên.
 *
 * Phiên Codex chỉ tới được host qua MCP server của app (main tự nối bằng token riêng lúc mở phiên).
 * Server đó tắt, hoặc chưa chia sẻ host nào, thì hỏi "máy app-01 có sao không" sẽ không có câu trả
 * lời — nói ra ở đây để user bật trước, thay vì phát hiện giữa cuộc trò chuyện.
 */
function AppServersNote() {
  const t = useT()
  const [state, setState] = useState<McpStateDto | null>(null)

  useEffect(() => {
    let cancelled = false
    const off = window.infra.mcp.onState(setState)
    window.infra.mcp
      .get()
      .then((next) => {
        if (!cancelled) setState(next)
      })
      .catch(() => {
        // Không đọc được trạng thái MCP thì không nói gì — đoán bừa "đang tắt" còn tệ hơn
      })
    return () => {
      cancelled = true
      off()
    }
  }, [])

  if (!state) return null
  const shared = Object.keys(state.settings.hosts).length
  const running = state.status.running
  const text = !running ? t('codex.appMcpOff') : shared === 0 ? t('codex.appMcpNoHosts') : t('codex.appMcpOn', { n: shared })
  const good = running && shared > 0

  return (
    <NoteRow
      glyph={good ? 'server' : 'warn'}
      tone={good ? undefined : 'warning'}
      action={
        !good && (
          <Button
            className="inline-flex shrink-0 items-center gap-1 !px-2 !py-0.5 !text-[11px]"
            onClick={() => useTabsStore.getState().openToolTab('mcp')}
          >
            <MonGlyph id="external" size={12} />
            {t('codex.appMcpOpen')}
          </Button>
        )
      }
    >
      {text}
    </NoteRow>
  )
}

/**
 * Chọn model + mức suy luận, **ngay trong khung chat** (kiểu Codex app: "5.6 Terra · High").
 *
 * Để ở đây chứ không trong Settings vì nó là lựa chọn *theo câu hỏi*: một câu vặt thì `low` cho
 * nhanh, một refactor thì `high`. Chôn trong Settings là biến nó thành thứ đặt một lần rồi quên.
 *
 * Mức suy luận lấy từ `model/list` (`supportedReasoningEfforts`) chứ không hardcode — mỗi model
 * hỗ trợ một bộ khác nhau, và bộ đó đổi theo bản CLI.
 */
function ModelPicker() {
  const t = useT()
  const models = useCodexStore((s) => s.models)
  const chosenModel = useCodexStore((s) => s.chosenModel)
  const chosenEffort = useCodexStore((s) => s.chosenEffort)
  const chooseModel = useCodexStore((s) => s.chooseModel)
  const loadModels = useCodexStore((s) => s.loadModels)

  useEffect(() => {
    void loadModels()
  }, [loadModels])

  // Chưa đọc được danh sách (CLI cũ, mất mạng) → không hiện gì. Một dropdown rỗng còn tệ hơn
  // không có dropdown: nó mời user bấm vào một thứ không làm được gì.
  if (models.length === 0) return null

  const current = models.find((m) => m.id === chosenModel) ?? models[0]!
  const efforts = current.reasoningEfforts

  /**
   * `<select>` KHÔNG viền, nền trong suốt — nó nằm trong khung nhập nên một hộp viền nữa ở đây
   * là hộp trong hộp. Vẫn là `<select>` thật (không phải dropdown tự vẽ): nó cho bàn phím,
   * screen reader và menu hệ điều hành miễn phí, mà việc này không cần gì hơn thế.
   */
  const bare =
    'text-subtle hover:text-content cursor-pointer appearance-none rounded border-0 bg-transparent py-0.5 pr-1 text-[11px] outline-none hover:bg-hover'

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <select
        value={current.id}
        className={`${bare} min-w-0 truncate pl-1`}
        title={current.description ?? current.id}
        onChange={(e) => {
          const next = models.find((m) => m.id === e.target.value)
          // Đổi model thì mức suy luận cũ có thể không tồn tại ở model mới — rơi về mặc định
          // của nó thay vì gửi một mức mà server sẽ từ chối.
          void chooseModel(e.target.value, next?.defaultEffort ?? undefined)
        }}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.displayName ?? m.id}
          </option>
        ))}
      </select>
      {efforts.length > 1 && (
        <select
          value={chosenEffort ?? current.defaultEffort ?? efforts[0]!}
          // Mức suy luận tô ACCENT: nó là thứ user đổi thường xuyên theo từng câu hỏi, và là
          // cách Codex app làm ("5.6 Terra **High**" — chữ High nổi hơn tên model).
          className={`${bare} text-accent-fg pl-1 font-medium`}
          title={t('codex.effortHint')}
          onChange={(e) => void chooseModel(current.id, e.target.value)}
        >
          {efforts.map((ef) => (
            <option key={ef} value={ef}>
              {ef}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/**
 * Danh sách phiên cũ — mở lại và chat tiếp.
 *
 * Codex tự lưu transcript ra `~/.codex/sessions/**.jsonl`, nên app **không lưu bản thứ hai**:
 * hai nguồn sự thật cho cùng một thứ thì sớm muộn lệch nhau, mà bản của Codex mới là bản
 * `thread/resume` đọc được.
 */
function ThreadList() {
  const t = useT()
  const threads = useCodexStore((s) => s.threads)
  const loading = useCodexStore((s) => s.loadingThreads)
  const busy = useCodexStore((s) => s.busy)
  const loadThreads = useCodexStore((s) => s.loadThreads)
  const resumeThread = useCodexStore((s) => s.resumeThread)
  // Đóng mặc định: đa số lần mở panel là để bắt đầu việc mới, không phải tìm việc cũ.
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (open) void loadThreads()
  }, [open, loadThreads])

  return (
    <section className="ui-card mt-3 px-3.5 py-3">
      <button className="flex w-full items-center gap-3 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Tile glyph="clock" tone="cyan" />
        <span className="text-content min-w-0 flex-1 text-sm font-semibold">{t('codex.sessionsTitle')}</span>
        {open && !loading && (
          <span className="text-subtle text-[11px] tabular-nums">{t('codex.sessionCount', { n: String(threads.length) })}</span>
        )}
        <MonGlyph id="chevron" size={16} className={`text-subtle transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <div className="mt-3">
          {loading && <p className="text-subtle text-[11px]">{t('codex.loadingSessions')}</p>}
          {!loading && threads.length === 0 && <p className="text-subtle text-[11px]">{t('codex.noSessions')}</p>}
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {threads.map((th) => (
              <button
                key={th.id}
                disabled={busy}
                onClick={() => void resumeThread(th)}
                className="ui-row border-edge hover:border-edge-strong hover:bg-hover flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left disabled:opacity-50"
              >
                <Tile glyph="term" size={30} />
                <div className="min-w-0 flex-1">
                  <p className="text-content truncate text-xs font-medium">{th.preview}</p>
                  {th.cwd && (
                    <p className="text-subtle mt-0.5 truncate font-mono text-[10px]" title={th.cwd}>
                      {th.cwd}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-subtle flex items-center gap-1 text-[10px] tabular-nums">
                    <MonGlyph id="calendar" size={11} />
                    {THREAD_DATE.format(new Date(th.updatedAt * 1000))}
                  </span>
                  {th.model && (
                    <span className="ui-status inline-block max-w-32 truncate px-1.5 text-[10px] leading-4" style={toneStyle('violet')}>
                      {th.model}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

/** Ngày giờ gọn cho hàng phiên cũ ("Dec 8, 14:05") — năm và giây chỉ chiếm chỗ ở cột hẹp. */
const THREAD_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/**
 * Nút tải/cập nhật Codex CLI.
 *
 * Có vì `codex update` của chính CLI **không dùng được** với bản do Codex desktop app quản (đo
 * thật: *"Could not detect the Codex installation method"*), mà bản cũ thì làm **mọi model đều
 * lỗi**. Nên app tự tải qua npm vào thư mục của mình và ưu tiên dùng bản đó.
 */
function InstallButton({ primary }: { primary?: boolean }) {
  const t = useT()
  const installing = useCodexStore((s) => s.installing)
  const installCli = useCodexStore((s) => s.installCli)
  return (
    <Button
      variant={primary ? 'primary' : undefined}
      className="inline-flex items-center gap-1.5 !px-2.5 !py-1 !text-xs"
      disabled={installing}
      onClick={() => void installCli()}
    >
      <MonGlyph id="download" size={13} />
      {installing ? t('codex.installing') : t('codex.update')}
    </Button>
  )
}

/**
 * Tiến độ / kết quả cài.
 *
 * Xong thì nói **thành công bằng một câu**, không để user tự suy từ dòng log `version: …`. Đã
 * gặp thật: user nhìn `version: codex-cli 0.154.0` nằm cạnh câu lỗi cũ và hiểu là *cập nhật
 * thất bại* — đúng ngược với sự thật.
 */
function InstallProgress() {
  const t = useT()
  const installing = useCodexStore((s) => s.installing)
  const log = useCodexStore((s) => s.installLog)
  const err = useCodexStore((s) => s.installError)
  const done = useCodexStore((s) => s.installedVersion)

  /**
   * Câu "✓ đã cập nhật" tự ẩn sau 20 giây.
   *
   * Nó là **xác nhận một lần**, không phải trạng thái: để mãi thì nó chiếm chỗ trong khe đáy
   * (vốn đã hẹp) suốt phiên, và mất nghĩa vì user không còn liên hệ nó với việc mình vừa làm.
   * Lỗi thì KHÔNG tự ẩn — user cần đọc lại được.
   */
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => useCodexStore.setState({ installedVersion: null }), 20_000)
    return () => clearTimeout(timer)
  }, [done])

  if (!installing && !err && !done) return null

  return (
    <div className="mt-1.5">
      {installing && (
        <>
          <p className="text-warning text-[11px]">● {t('codex.installNote')}</p>
          {log.length > 0 && (
            // Dòng cuối của npm: cho thấy nó đang chạy chứ không treo. Chỉ trong lúc cài.
            <p className="text-subtle truncate font-mono text-[10px]" title={log.join('\n')}>
              {log[log.length - 1]}
            </p>
          )}
        </>
      )}
      {!installing && err && <p className="text-danger text-[11px] break-words">{err}</p>}
      {!installing && !err && done && (
        <p className="text-success text-[11px]">✓ {t('codex.installDone', { version: done })}</p>
      )}
    </div>
  )
}

/**
 * Khối đăng nhập — **ngay trong app**, không bắt user mở terminal.
 *
 * Bản trước chỉ hiện chữ `codex login` rồi để user tự đi tìm terminal, dù app-server có sẵn
 * `account/login/start` qua JSON-RPC. Nút chính mở OAuth trong browser; mã thiết bị là đường thứ
 * hai cho máy không mở được browser (hoặc khi user đang điều khiển máy khác).
 */
function LoginBox() {
  const t = useT()
  const loggingIn = useCodexStore((s) => s.loggingIn)
  const loginHint = useCodexStore((s) => s.loginHint)
  const loginError = useCodexStore((s) => s.loginError)
  const login = useCodexStore((s) => s.login)
  const cancelLogin = useCodexStore((s) => s.cancelLogin)

  return (
    <div>
      <p className="text-warning text-xs">{t('codex.notSignedIn')}</p>
      <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('codex.signInNote')}</p>

      {loginError && <p className="text-danger mt-1.5 text-xs break-words">{loginError}</p>}

      {loginHint && (
        <div className="ui-well border-edge bg-input mt-2 rounded border p-2">
          {loginHint.userCode && (
            <>
              <p className="text-subtle text-[11px]">{t('codex.deviceCodeLabel')}</p>
              <p className="text-content font-mono text-base tracking-widest select-all">{loginHint.userCode}</p>
            </>
          )}
          {/* `authUrl` chỉ về đây khi main KHÔNG mở được browser (hoặc dùng mã thiết bị) — lúc
              đó nó là đường thoát duy nhất nên phải hiện đầy đủ và chọn được. */}
          {loginHint.authUrl && (
            <>
              {!loginHint.userCode && <p className="text-warning text-[11px]">{t('codex.openManually')}</p>}
              <p className="text-subtle mt-1 font-mono text-[11px] break-all select-all">{loginHint.authUrl}</p>
            </>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {loggingIn ? (
          <>
            <span className="text-warning self-center text-[11px]">
              ● {loginHint?.userCode ? t('codex.waitingCode') : t('codex.waitingBrowser')}
            </span>
            <Button className="!px-2 !py-1 !text-xs" onClick={() => void cancelLogin()}>
              {t('common.cancel')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" className="!px-2 !py-1 !text-xs" onClick={() => void login('chatgpt')}>
              {t('codex.signIn')}
            </Button>
            <Button className="!px-2 !py-1 !text-xs" onClick={() => void login('deviceCode')}>
              {t('codex.signInDevice')}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

/** Tài khoản đang dùng + hạn mức gói + nút đổi/đăng xuất. */
function AccountBox() {
  const t = useT()
  const readiness = useCodexStore((s) => s.readiness)
  const busy = useCodexStore((s) => s.busy)
  const loggingIn = useCodexStore((s) => s.loggingIn)
  const loginHint = useCodexStore((s) => s.loginHint)
  const loginError = useCodexStore((s) => s.loginError)
  const login = useCodexStore((s) => s.login)
  const cancelLogin = useCodexStore((s) => s.cancelLogin)
  const logout = useCodexStore((s) => s.logout)
  const acc = readiness?.account
  const rl = readiness?.rateLimit
  if (!acc) return null

  return (
    <div className="ui-well border-edge bg-input rounded-lg border p-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Tile glyph="user" size={34} round />
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-content min-w-0 truncate text-xs font-medium">{acc.email ?? t('codex.authApiKey')}</span>
            {acc.planType && (
              <span className="ui-status px-2 text-[10px] leading-4" style={toneStyle('violet')}>
                {acc.planType}
              </span>
            )}
          </div>
          {rl && (
            <p className={`mt-0.5 text-[11px] ${rl.reached ? 'text-danger' : 'text-subtle'}`}>
              {rl.reached
                ? t('codex.quotaReached')
                : rl.resetsInDays !== undefined
                  ? t('codex.quotaUsedReset', { pct: String(rl.usedPercent), days: String(rl.resetsInDays) })
                  : t('codex.quotaUsed', { pct: String(rl.usedPercent) })}
            </p>
          )}
          <p className="text-success mt-0.5 flex items-center gap-1.5 text-[11px]">
            <span className="size-1.5 rounded-full bg-current" />
            {t('codex.signedIn')}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {/* Đổi tài khoản = login lại: Codex ghi đè credential trong CODEX_HOME này. Không
              phải logout-rồi-login vì như vậy có một quãng không tài khoản nào nếu login lỗi. */}
          <Button
            className="inline-flex items-center gap-1.5 !px-2 !py-1 !text-xs"
            disabled={busy || loggingIn}
            onClick={() => void login('chatgpt')}
          >
            <MonGlyph id="users" size={13} />
            {t('codex.switchAccount')}
          </Button>
          <Button
            className="inline-flex items-center gap-1.5 !px-2 !py-1 !text-xs"
            disabled={busy || loggingIn}
            onClick={() => void logout()}
          >
            <MonGlyph id="logout" size={13} />
            {t('codex.signOut')}
          </Button>
        </div>
      </div>

      {/* Trạng thái chờ để RIÊNG một dòng, không nhét vào nhãn nút: nút đổi chữ thành "đang
          chờ…" làm người ta tưởng mình bấm sai chỗ, và mất luôn nút Huỷ. */}
      {loggingIn && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-warning text-[11px]">● {t('codex.waitingBrowser')}</span>
          <Button className="!px-2 !py-0.5 !text-[11px]" onClick={() => void cancelLogin()}>
            {t('common.cancel')}
          </Button>
          {loginHint?.authUrl && (
            <span className="text-subtle min-w-0 flex-1 font-mono text-[11px] break-all select-all">
              {loginHint.authUrl}
            </span>
          )}
        </div>
      )}
      {loginError && <p className="text-danger mt-1.5 text-xs break-words">{loginError}</p>}
    </div>
  )
}

/**
 * Chọn profile — cách duy nhất giữ NHIỀU tài khoản song song.
 *
 * Codex lưu đúng một tài khoản mỗi `CODEX_HOME`, nên "thêm tài khoản thứ hai" = thêm một thư mục
 * `CODEX_HOME`. Chỉ hiện khối này khi CLI dùng được: bàn chuyện profile lúc chưa cài Codex là
 * dẫn user đi lạc.
 */
function ProfileRow() {
  const t = useT()
  const readiness = useCodexStore((s) => s.readiness)
  const settings = useCodexStore((s) => s.settings)
  const profiles = useCodexStore((s) => s.profiles)
  const busy = useCodexStore((s) => s.busy)
  const loadProfiles = useCodexStore((s) => s.loadProfiles)
  const addProfile = useCodexStore((s) => s.addProfile)
  const removeProfile = useCodexStore((s) => s.removeProfile)
  const useProfile = useCodexStore((s) => s.useProfile)

  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void loadProfiles()
  }, [loadProfiles])

  if (readiness?.kind === 'not-installed' || readiness?.kind === 'found-broken') return null

  const active = settings.activeProfile
  const isSystem = active === 'default'

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted flex shrink-0 items-center gap-1.5 text-[11px]">
          <MonGlyph id="layers" size={14} />
          {t('codex.profileUse')}
        </span>
        <Select
          value={active}
          disabled={busy}
          onChange={(e) => void useProfile(e.target.value)}
          className="min-w-32 flex-1 !py-1 !text-xs"
        >
          {profiles.map((p) => (
            <option key={p.name} value={p.name}>
              {p.isSystem ? t('codex.profileSystem') : p.name}
            </option>
          ))}
        </Select>
        {!adding && (
          <Button className="inline-flex shrink-0 items-center gap-1 !px-2 !py-1 !text-xs" onClick={() => setAdding(true)}>
            <MonGlyph id="plus" size={13} />
            {t('codex.profileAdd')}
          </Button>
        )}
        {!isSystem && !adding && (
          <button
            className="text-subtle hover:text-danger inline-flex shrink-0 items-center gap-1 text-[11px]"
            title={t('codex.profileRemoveHint')}
            onClick={() => void removeProfile(active)}
          >
            <MonGlyph id="x" size={12} />
            {t('codex.profileRemove')}
          </button>
        )}
      </div>

      {adding && (
        <div className="flex flex-wrap items-center gap-2">
          <TextInput
            autoFocus
            value={name}
            placeholder={t('codex.profileNamePlaceholder')}
            className="!w-40 !py-0.5 !text-[11px]"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setAdding(false)
                setErr(null)
              }
            }}
          />
          <Button
            className="!px-2 !py-0.5 !text-[11px]"
            onClick={() => {
              void addProfile(name).then((e) => {
                setErr(e)
                if (!e) {
                  setAdding(false)
                  setName('')
                }
              })
            }}
          >
            {t('common.save')}
          </Button>
          <button
            className="text-subtle hover:text-content text-[11px]"
            onClick={() => {
              setAdding(false)
              setErr(null)
            }}
          >
            {t('common.cancel')}
          </button>
          {err && <span className="text-danger text-[11px]">{err}</span>}
        </div>
      )}

      <p className="text-subtle text-[11px] leading-relaxed">
        {isSystem ? t('codex.profileSystemNote') : t('codex.profileOwnNote')}
      </p>
    </div>
  )
}
