import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import {
  REMOTE_INPUT_MAX_CHARS,
  mcpReasonText,
  type RemoteCommandReason,
  type RemoteTermAttachResult,
  type RemoteTermCmdResult,
  type RemoteTermInfo,
  type RemoteTermKey
} from '@infra/shared'
import { client } from '../lib/client'
import { callErrorText, errorCode, type Notify } from '../lib/errors'
import { exitText, lang, t } from '../lib/i18n'
import { Button, ConfirmSheet, Sheet, Spinner } from '../ui'

export interface OpenRequest {
  hostId: string
  label: string
  at: number
}

interface PendingConfirm {
  command: string
  reason: RemoteCommandReason | null
  typePhrase: string | null
}

/** Thanh phím: bàn phím ảo không gõ được mấy phím này. Ngoài chế độ gõ trực tiếp chỉ Ctrl+C dùng được. */
/** Dải cuộn ngang không hiện thanh cuộn (trình duyệt máy tính / WebView có thanh cuộn cố định). */
const NO_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

const KEYS: Array<{ key: RemoteTermKey; label: string }> = [
  { key: 'ctrl-c', label: '^C' },
  { key: 'esc', label: 'Esc' },
  { key: 'tab', label: 'Tab' },
  { key: 'up', label: '↑' },
  { key: 'down', label: '↓' },
  { key: 'left', label: '←' },
  { key: 'right', label: '→' },
  { key: 'ctrl-d', label: '^D' },
  { key: 'ctrl-z', label: '^Z' },
  { key: 'ctrl-l', label: '^L' },
  { key: 'home', label: 'Home' },
  { key: 'end', label: 'End' },
  { key: 'pgup', label: 'PgUp' },
  { key: 'pgdn', label: 'PgDn' }
]

const THEME = {
  background: '#05050c',
  foreground: '#d8e1f5',
  cursor: '#22d3ee',
  cursorAccent: '#05050c',
  selectionBackground: '#22d3ee55'
}

export function TerminalView({
  active,
  ready,
  openReq,
  onOpenHandled,
  notify
}: {
  active: boolean
  ready: boolean
  openReq: OpenRequest | null
  onOpenHandled: () => void
  notify: Notify
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [terms, setTerms] = useState<RemoteTermInfo[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const currentRef = useRef<string | null>(null)
  /** Phiên mà desktop đang đẩy output cho kết nối này. */
  const attachedRef = useRef<string | null>(null)
  /** Đang chờ `term.attach`: output tới trong lúc đó xếp hàng, ghi SAU backlog. */
  const attachingRef = useRef<{ sid: string; queue: string[] } | null>(null)
  const rawRef = useRef(false)
  const [exitReasons, setExitReasons] = useState<Record<string, string | null>>({})
  const [opening, setOpening] = useState<string | null>(null)
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null)
  const [typed, setTyped] = useState('')
  const [rawAsk, setRawAsk] = useState(false)
  const [closeAsk, setCloseAsk] = useState(false)
  const resizeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const info = terms.find((x) => x.sid === current) ?? null
  const live = info !== null && info.status !== 'exited'
  const rawOn = live && info?.raw === true
  // Đang mở phiên thì hiện sẵn dải tab + khung điều khiển (khoá): cỡ đo lúc mở phải bằng cỡ thật,
  // không thì máy chủ nhận số dòng sai rồi phải đổi cỡ ngay sau đó.
  const showControls = live || opening !== null
  currentRef.current = current
  rawRef.current = info?.raw === true

  const upsert = useCallback((next: RemoteTermInfo) => {
    setTerms((list) => (list.some((x) => x.sid === next.sid) ? list.map((x) => (x.sid === next.sid ? next : x)) : [...list, next]))
  }, [])

  // ── xterm: tạo MỘT lần, đổi phiên thì xoá màn hình và ghi backlog của phiên mới ─────────
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const term = new Terminal({
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      scrollback: 3000,
      cursorBlink: false,
      disableStdin: true,
      theme: THEME
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(box)
    termRef.current = term
    fitRef.current = fit

    // Gõ trực tiếp: gom phím trong một nhịp ngắn rồi gửi một lần
    let buffer = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = (): void => {
      timer = null
      const sid = currentRef.current
      const data = buffer
      buffer = ''
      if (!sid || !data) return
      for (let i = 0; i < data.length; i += REMOTE_INPUT_MAX_CHARS) {
        client.call('term.input', { sid, data: data.slice(i, i + REMOTE_INPUT_MAX_CHARS) }).catch((error: unknown) => notify(callErrorText(error), 'error'))
      }
    }
    const input = term.onData((data) => {
      if (!rawRef.current) return
      buffer += data
      timer ??= setTimeout(flush, 15)
    })
    const observer = new ResizeObserver(() => scheduleFit())
    observer.observe(box)
    return () => {
      input.dispose()
      observer.disconnect()
      if (timer) clearTimeout(timer)
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
    // scheduleFit đọc ref, không cần nằm trong deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Chế độ gõ trực tiếp ↔ chỉ xem: tắt thì bàn phím ảo không bật lên khi chạm vào terminal
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    const raw = info?.raw === true && live
    term.options.disableStdin = !raw
    const area = term.textarea
    if (area) {
      area.readOnly = !raw
      area.inputMode = raw ? 'text' : 'none'
    }
    if (raw) term.focus()
    else area?.blur()
  }, [info?.raw, live])

  /** Đo lại theo khung; đổi cỡ thì báo desktop (PTY theo cỡ điện thoại). */
  const scheduleFit = (): void => {
    if (resizeTimer.current) clearTimeout(resizeTimer.current)
    resizeTimer.current = setTimeout(() => {
      resizeTimer.current = null
      const term = termRef.current
      const fit = fitRef.current
      const box = boxRef.current
      if (!term || !fit || !box || box.offsetParent === null || box.clientHeight < 20) return
      fit.fit()
      const sid = attachedRef.current
      if (!sid || client.phase.k !== 'ready') return
      client
        .call<RemoteTermInfo>('term.resize', { sid, cols: term.cols, rows: term.rows })
        .then(upsert)
        .catch(() => undefined)
    }, 200)
  }

  useEffect(() => {
    if (active) scheduleFit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // ── Sự kiện từ desktop ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const offData = client.on('term.data', (raw) => {
      const { sid, data } = raw as { sid: string; data: string }
      const attaching = attachingRef.current
      if (attaching?.sid === sid) attaching.queue.push(data)
      else if (attachedRef.current === sid) termRef.current?.write(data)
    })
    const offStatus = client.on('term.status', (raw) => {
      const { sid, status } = raw as { sid: string; status: RemoteTermInfo['status'] }
      setTerms((list) => list.map((x) => (x.sid === sid ? { ...x, status } : x)))
    })
    const offExit = client.on('term.exit', (raw) => {
      const { sid, reason, closed } = raw as { sid: string; reason: string | null; closed?: boolean }
      if (closed) {
        setTerms((list) => list.filter((x) => x.sid !== sid))
        if (attachedRef.current === sid) attachedRef.current = null
        if (currentRef.current === sid) setCurrent(null)
        if (reason && reason !== 'closed') notify(exitText(reason), 'error')
        return
      }
      setTerms((list) => list.map((x) => (x.sid === sid ? { ...x, status: 'exited', raw: false } : x)))
      setExitReasons((map) => ({ ...map, [sid]: reason }))
    })
    // Kết nối mới không còn "đang xem" phiên nào phía desktop
    const offClosed = client.on('closed', () => {
      attachedRef.current = null
      attachingRef.current = null
    })
    return () => {
      offData()
      offStatus()
      offExit()
      offClosed()
    }
  }, [notify])

  const attach = useCallback(
    async (sid: string | null): Promise<void> => {
      const term = termRef.current
      if (!term) return
      const prev = attachedRef.current
      if (prev && prev !== sid) {
        attachedRef.current = null
        client.call('term.detach', { sid: prev }).catch(() => undefined)
      }
      if (!sid || attachedRef.current === sid) return
      term.reset()
      const pending = { sid, queue: [] as string[] }
      attachingRef.current = pending
      try {
        const result = await client.call<RemoteTermAttachResult>('term.attach', { sid })
        if (attachingRef.current !== pending) return
        attachingRef.current = null
        if (currentRef.current !== sid) {
          client.call('term.detach', { sid }).catch(() => undefined)
          return
        }
        attachedRef.current = sid
        term.reset()
        term.write(result.backlog)
        for (const chunk of pending.queue) term.write(chunk)
        upsert(result.info)
        scheduleFit()
      } catch (error) {
        if (attachingRef.current === pending) attachingRef.current = null
        if (errorCode(error) === 'no-term') {
          setTerms((list) => list.filter((x) => x.sid !== sid))
          if (currentRef.current === sid) setCurrent(null)
        } else {
          notify(callErrorText(error), 'error')
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notify, upsert]
  )

  // Vào được (lần đầu hoặc sau khi nối lại): lấy danh sách phiên, xem lại phiên đang mở
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    client
      .call<RemoteTermInfo[]>('term.list')
      .then((list) => {
        if (cancelled) return
        setTerms(list)
        const keep = currentRef.current && list.some((x) => x.sid === currentRef.current) ? currentRef.current : (list.at(-1)?.sid ?? null)
        attachedRef.current = null
        currentRef.current = keep
        setCurrent(keep)
        void attach(keep)
      })
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
    return () => {
      cancelled = true
    }
  }, [ready, attach, notify])

  const select = (sid: string): void => {
    if (sid === current) return
    currentRef.current = sid
    setCurrent(sid)
    setCmd('')
    void attach(sid)
  }

  // ── Mở phiên mới (bấm Terminal ở tab Host) ──────────────────────────────────────────────
  useEffect(() => {
    if (!openReq || !ready) return
    onOpenHandled()
    const request = openReq
    void (async () => {
      setOpening(request.label)
      // Chờ tab terminal hiện ra để đo đúng cỡ
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const term = termRef.current
      const fit = fitRef.current
      if (!term || !fit) return setOpening(null)
      fit.fit()
      try {
        const result = await client.call<RemoteTermAttachResult>(
          'term.open',
          { hostId: request.hostId, cols: term.cols, rows: term.rows },
          90_000
        )
        const prev = attachedRef.current
        if (prev && prev !== result.info.sid) client.call('term.detach', { sid: prev }).catch(() => undefined)
        attachingRef.current = null
        attachedRef.current = result.info.sid
        currentRef.current = result.info.sid
        term.reset()
        upsert(result.info)
        setCurrent(result.info.sid)
        setCmd('')
      } catch (error) {
        notify(callErrorText(error), 'error')
      } finally {
        setOpening(null)
      }
    })()
  }, [openReq, ready, onOpenHandled, notify, upsert])

  // ── Lệnh, phím, chế độ ──────────────────────────────────────────────────────────────────
  const sendCommand = async (command: string, confirmed: boolean, typedValue: string): Promise<void> => {
    if (!info || !command.trim()) return
    setBusy(true)
    try {
      const result = await client.call<RemoteTermCmdResult>('term.cmd', { sid: info.sid, command, confirmed, typed: typedValue })
      if (result.result === 'confirm') {
        setTyped('')
        setConfirm({ command, reason: result.reason, typePhrase: result.typePhrase })
        return
      }
      setConfirm(null)
      setCmd('')
    } catch (error) {
      notify(callErrorText(error), 'error')
      if (errorCode(error) !== 'phrase-mismatch') setConfirm(null)
    } finally {
      setBusy(false)
    }
  }

  const sendKey = (key: RemoteTermKey): void => {
    if (!info) return
    client.call('term.key', { sid: info.sid, key }).catch((error: unknown) => notify(callErrorText(error), 'error'))
    if (info.raw) termRef.current?.focus()
  }

  const setRaw = (on: boolean): void => {
    if (!info) return
    client
      .call<RemoteTermInfo>('term.raw', { sid: info.sid, on })
      .then(upsert)
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
  }

  const closeCurrent = (): void => {
    if (!info) return
    const sid = info.sid
    client
      .call('term.close', { sid })
      .then(() => {
        setTerms((list) => list.filter((x) => x.sid !== sid))
        if (attachedRef.current === sid) attachedRef.current = null
        if (currentRef.current === sid) {
          currentRef.current = null
          setCurrent(null)
          termRef.current?.reset()
        }
      })
      .catch((error: unknown) => notify(callErrorText(error), 'error'))
  }

  const confirmReason = confirm ? mcpReasonText(confirm.reason, lang) : ''
  const phraseOk = !confirm?.typePhrase || typed.trim() === confirm.typePhrase.trim()

  return (
    <>
      {(terms.length > 0 || opening) && (
        <div className={`flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/10 px-3 py-2 ${NO_SCROLLBAR}`}>
          {terms.map((term) => (
            <button
              key={term.sid}
              onClick={() => select(term.sid)}
              className={`flex max-w-[60%] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] ${
                term.sid === current ? 'border-cyan-400/60 bg-cyan-400/10 text-cyan-100' : 'border-white/10 text-slate-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  term.status === 'connected' ? 'bg-emerald-400' : term.status === 'exited' ? 'bg-slate-500' : 'bg-amber-400'
                }`}
              />
              <span className="truncate">{term.title}</span>
              {term.raw && <span className="text-rose-300">●</span>}
            </button>
          ))}
          {opening && (
            <span className="flex max-w-[60%] shrink-0 items-center gap-1.5 rounded-full border border-dashed border-white/20 px-3 py-1 text-[13px] text-slate-400">
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-400" />
              <span className="truncate">{opening}</span>
            </span>
          )}
          {info && !opening && (
            <button className="ml-auto shrink-0 rounded-lg px-2 py-1 text-[13px] text-slate-400 active:bg-white/10" onClick={() => setCloseAsk(true)}>
              ✕ {t('term.close')}
            </button>
          )}
        </div>
      )}

      {info?.raw && live && (
        <div className="shrink-0 bg-rose-600/90 px-3 py-1 text-center text-[12px] font-semibold tracking-wide text-white">{t('term.rawOn')}</div>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#05050c]">
        <div ref={boxRef} className="absolute inset-0 overflow-hidden px-1 pt-1" />
        {!info && !opening && (
          <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-[15px] text-slate-400">{t('term.empty')}</div>
        )}
        {opening && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#05050c]/90">
            <Spinner label={t('term.opening', { host: opening })} />
          </div>
        )}
        {info && info.status !== 'connected' && info.status !== 'exited' && !opening && (
          <div className="pointer-events-none absolute right-2 top-2 rounded bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-200">
            {info.status === 'reconnecting' ? t('term.reconnecting') : t('term.connecting')}
          </div>
        )}
        {info && info.status === 'exited' && (
          <div className="absolute inset-x-3 bottom-3 rounded-lg border border-white/10 bg-[#11111f]/95 p-3 text-sm text-slate-200">
            <p className="mb-2">{exitText(exitReasons[info.sid] ?? null)}</p>
            <Button className="min-h-9 w-full" onClick={closeCurrent}>
              {t('common.close')}
            </Button>
          </div>
        )}
      </div>

      {showControls && (
        <div className="shrink-0 border-t border-white/10 bg-[#0b0b16] pb-[env(safe-area-inset-bottom)]">
          <div className={`flex gap-1.5 overflow-x-auto px-2 py-2 ${NO_SCROLLBAR}`}>
            <button
              disabled={!live}
              onClick={() => (rawOn ? setRaw(false) : setRawAsk(true))}
              className={`shrink-0 rounded-md px-3 py-2 text-[13px] font-medium disabled:opacity-30 ${
                rawOn ? 'bg-rose-600 text-white' : 'border border-white/15 text-slate-200'
              }`}
            >
              {t('term.raw')}
            </button>
            {KEYS.map((k) => (
              <button
                key={k.key}
                disabled={!live || (!rawOn && k.key !== 'ctrl-c')}
                onClick={() => sendKey(k.key)}
                className="shrink-0 rounded-md border border-white/15 bg-white/5 px-3 py-2 font-mono text-[13px] text-slate-100 active:bg-white/15 disabled:opacity-30"
              >
                {k.label}
              </button>
            ))}
          </div>
          {!rawOn && (
            <form
              className="flex gap-2 px-2 pb-2"
              onSubmit={(e) => {
                e.preventDefault()
                void sendCommand(cmd, false, '')
              }}
            >
              <input
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                placeholder={t('term.cmdPlaceholder')}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="send"
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-white/15 bg-white/5 px-3 font-mono text-[16px] text-slate-50 outline-none focus:border-cyan-400"
              />
              <Button kind="primary" type="submit" disabled={busy || !cmd.trim() || !ready || !live}>
                {t('term.run')}
              </Button>
            </form>
          )}
        </div>
      )}

      <Sheet open={confirm !== null} onClose={() => setConfirm(null)}>
        {confirm && info && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (phraseOk) void sendCommand(confirm.command, true, typed)
            }}
          >
            <h2 className="mb-1 text-[17px] font-semibold text-slate-50">{t('confirm.title')}</h2>
            <p className="mb-3 text-sm text-slate-400">{t('confirm.on', { host: info.title })}</p>
            <pre className="mb-3 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/50 p-3 font-mono text-[14px] text-cyan-100">
              {confirm.command}
            </pre>
            {/* Mã → dịch theo ngôn ngữ của điện thoại; chuỗi là câu của bộ lọc lệnh ghi (chỉ tiếng Việt).
                `mcpReasonText` không ném lỗi với dữ liệu lạ từ máy tính (khác phiên bản). Đoạn trong dấu `
                là tên lệnh / tham số. */}
            {confirmReason && (
              <p className="mb-3 text-sm text-amber-200">
                <span className="text-slate-400">{t('confirm.reason')}: </span>
                {confirmReason.split('`').map((part, i) =>
                  i % 2 === 1 ? (
                    <code key={i} className="rounded bg-white/10 px-1 font-mono text-[13px]">
                      {part}
                    </code>
                  ) : (
                    part
                  )
                )}
              </p>
            )}
            {confirm.typePhrase && (
              <label className="mb-3 flex flex-col gap-1.5 text-sm text-fuchsia-200">
                {t('confirm.typeHost', { name: confirm.typePhrase })}
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-11 rounded-lg border border-fuchsia-500/40 bg-white/5 px-3 font-mono text-[16px] text-slate-50 outline-none focus:border-fuchsia-400"
                />
              </label>
            )}
            <div className="flex gap-3">
              <Button className="flex-1" onClick={() => setConfirm(null)}>
                {t('common.cancel')}
              </Button>
              <Button className="flex-1" kind={confirm.typePhrase ? 'danger' : 'primary'} type="submit" disabled={busy || !phraseOk}>
                {t('confirm.run')}
              </Button>
            </div>
          </form>
        )}
      </Sheet>

      <ConfirmSheet
        open={rawAsk}
        text={t('term.rawConfirm')}
        okLabel={t('term.raw')}
        danger
        onCancel={() => setRawAsk(false)}
        onOk={() => {
          setRawAsk(false)
          setRaw(true)
        }}
      />
      <ConfirmSheet
        open={closeAsk}
        text={t('term.closeConfirm')}
        okLabel={t('term.close')}
        danger
        onCancel={() => setCloseAsk(false)}
        onOk={() => {
          setCloseAsk(false)
          closeCurrent()
        }}
      />
    </>
  )
}
