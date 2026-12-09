import { useEffect, useState, type ReactNode } from 'react'
import { AI_CHAT_CLIENT, MCP_APPROVAL_TTL_MS, mcpReasonText, type McpApprovalQuestion } from '@infra/shared'
import artMascot from '../assets/terminal/connect-mascot.webp?inline'
import { mcpClientName } from '../lib/mcpView'
import { useSettingsStore } from '../stores/settings'
import { Button, Modal } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { toneStyle } from './surface'
import { useT } from '../i18n'

/** Giây còn lại tới `deadline`, cập nhật mỗi giây. */
function useSecondsLeft(deadline: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

function mmss(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * Hộp duyệt một lệnh do AI (qua MCP) xin chạy.
 *
 * Ba ô "quyền tạm thời / số lần dùng / phạm vi" nói đúng cách `createMcpToolRunner` giữ câu trả lời:
 * nhớ `MCP_APPROVAL_TTL_MS` cho ĐÚNG cặp host + lệnh, dùng một lần. Đổi cách giữ thì phải đổi chữ ở đây.
 *
 * Không có đường tắt nào để "cho chạy": Esc / ✕ đều là TỪ CHỐI, bấm ra ngoài không làm gì, và nút
 * được focus sẵn cũng là Từ chối — Enter quen tay không được phép chạy lệnh của AI.
 */
export function McpApprovalPrompt({
  question,
  expiresAt,
  onAnswer
}: {
  readonly question: McpApprovalQuestion
  /** Mốc main tự coi là từ chối — hộp đếm ngược tới đây. */
  readonly expiresAt: number
  readonly onAnswer: (approved: boolean) => void
}) {
  const t = useT()
  const language = useSettingsStore((s) => s.language)
  const left = useSecondsLeft(expiresAt)
  // Dấu câu cuối nằm trong bản dịch ("." / "。"); đoạn trong dấu ` là tên lệnh / tham số
  // `mcpReasonText` không ném lỗi: main khác phiên bản (chạy `pnpm dev`, renderer được HMR) từng gửi
  // chuỗi thay vì mã và làm sập cả app. Không có lý do đọc được thì bỏ dòng "Phải hỏi vì".
  const reasonText = mcpReasonText(question.reason, language)
  const reasonParts = reasonText ? t('mcp.approveReasonText', { reason: reasonText }).split('`') : null
  const [copied, setCopied] = useState(false)
  const before = t('mcp.approveWantsBefore')
  const after = t('mcp.approveWantsAfter')
  const inApp = question.client === AI_CHAT_CLIENT

  const copy = (): void => {
    void navigator.clipboard.writeText(question.command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  const header = (
    <div className="flex items-center gap-4 pr-24">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="term" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('mcp.approveTitle')}</div>
        <div className="text-muted mt-0.5 text-xs">{t('mcp.approveSubtitle')}</div>
      </div>
      <HeaderWave />
      <img
        src={artMascot}
        alt=""
        draggable={false}
        className="ui-neon-only ui-mcp-mascot pointer-events-none absolute right-9 bottom-0 h-[78px] select-none"
      />
    </div>
  )

  const footer = (
    <div className="flex flex-wrap items-center gap-2.5">
      <span className="text-subtle flex items-center gap-1.5 text-xs tabular-nums">
        <MonGlyph id="clock" size={14} />
        {t('mcp.approveAutoDeny', { time: mmss(left) })}
      </span>
      <div className="flex-1" />
      <Button autoFocus className="inline-flex items-center gap-2 px-4" onClick={() => onAnswer(false)}>
        <MonGlyph id="x" size={16} />
        {t('mcp.approveDeny')}
      </Button>
      <Button variant="primary" className="ui-mon-start inline-flex items-center gap-2 px-5" onClick={() => onAnswer(true)}>
        <MonGlyph id="play" size={15} />
        {t('mcp.approveAllow')}
      </Button>
    </div>
  )

  return (
    <Modal
      title={t('mcp.approveTitle')}
      header={header}
      footer={footer}
      width="w-[min(680px,92vw)]"
      onClose={() => onAnswer(false)}
      closeOnBackdrop={false}
    >
      <div className="flex flex-col gap-3 py-1">
        {/* Ai xin, cho host nào — tên client do client tự khai, chỉ để người đọc dễ lần */}
        <div className="flex items-center gap-3">
          <span
            className="ui-mon-tile border-edge bg-input grid size-11 shrink-0 place-items-center rounded-xl border"
            style={toneStyle('pink', { color: 'var(--tone)' })}
          >
            <MonGlyph id="spark" size={22} />
          </span>
          <div className="min-w-0">
            <div className="text-content truncate text-sm font-semibold">
              {mcpClientName(question.client, t)}
              {/* Trợ lý trong app không đi qua MCP — "(qua MCP)" ở đây là nói sai */}
              {!inApp && <span className="text-muted font-normal"> {t('mcp.approveVia')}</span>}
            </div>
            <div className="text-muted mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              {before && <span>{before}</span>}
              <span className="ui-status inline-flex items-center gap-1.5 px-2.5 py-0.5 font-semibold" style={toneStyle('violet')}>
                <MonGlyph id="server" size={13} />
                {question.hostLabel}
              </span>
              {after && <span>{after}</span>}
            </div>
          </div>
        </div>

        <div className="ui-well border-edge-strong bg-input relative flex gap-3 rounded-lg border py-2.5 pr-12 pl-3.5">
          <span className="text-accent font-mono text-sm leading-relaxed font-bold select-none">$</span>
          <pre className="text-content max-h-48 min-w-0 flex-1 overflow-auto font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap">
            {question.command}
          </pre>
          <button
            type="button"
            onClick={copy}
            title={copied ? t('mcp.approveCopied') : t('mcp.approveCopy')}
            aria-label={t('mcp.approveCopy')}
            className={`border-edge hover:bg-hover absolute top-2 right-2 grid size-8 place-items-center rounded-md border ${
              copied ? 'text-success' : 'text-muted hover:text-content'
            }`}
          >
            <MonGlyph id={copied ? 'check' : 'copy'} size={15} />
          </button>
        </div>

        <div className="border-edge bg-input/60 flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs leading-relaxed">
          <MonGlyph id="info" size={16} className="text-accent mt-px" />
          <p className="text-muted min-w-0">
            {reasonParts && (
              <>
                <span className="font-semibold" style={{ color: 'var(--tone-pink)' }}>
                  {t('mcp.approveReasonLabel')}
                </span>
                {language === 'ja' ? '' : ' '}
                <span className="text-content">
                  {reasonParts.map((part, i) =>
                    i % 2 === 1 ? (
                      <code key={i} className="bg-hover rounded px-1 font-mono text-[11px]">
                        {part}
                      </code>
                    ) : (
                      part
                    )
                  )}
                </span>
                {/* tiếng Nhật không chèn khoảng trắng sau "。" */}
                {language === 'ja' ? '' : ' '}
              </>
            )}
            {t('mcp.approveSentToAi')}
          </p>
        </div>

        <div className={`border-edge grid grid-cols-1 rounded-lg border ${inApp ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          {/* Thời hạn giữ câu trả lời chỉ có nghĩa với client MCP (nó gọi lại sau); trợ lý trong
              app chờ ngay tại chỗ nên câu trả lời dùng luôn */}
          {!inApp && (
            <Fact icon="clock" title={t('mcp.approveTtlTitle')}>
              {t('mcp.approveTtlValue', { n: Math.round(MCP_APPROVAL_TTL_MS / 60_000) })}
            </Fact>
          )}
          <Fact icon="layers" title={t('mcp.approveUseTitle')} divided={!inApp}>
            {t('mcp.approveUseValue')}
          </Fact>
          <Fact icon="lock" title={t('mcp.approveScopeTitle')} divided>
            {t('mcp.approveScopeValue')}
          </Fact>
        </div>
      </div>
    </Modal>
  )
}

function Fact({ icon, title, divided = false, children }: { icon: MonGlyphId; title: string; divided?: boolean; children: ReactNode }) {
  return (
    <div className={`flex items-center gap-3 px-3.5 py-2.5 ${divided ? 'border-edge border-t sm:border-t-0 sm:border-l' : ''}`}>
      <span className="text-accent ui-mon-field-icon">
        <MonGlyph id={icon} size={22} />
      </span>
      <div className="min-w-0">
        <div className="text-content truncate text-xs font-semibold">{title}</div>
        {/* Không cắt "…": ô Phạm vi en/ja dài hơn bề ngang một ô — xuống dòng còn hơn mất nửa câu */}
        <div className="text-muted text-[11px] leading-snug">{children}</div>
      </div>
    </div>
  )
}
