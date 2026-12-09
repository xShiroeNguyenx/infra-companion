import { useEffect, useState, type ReactNode } from 'react'
import {
  AI_CHAT_CLIENT,
  PROMPT_ANSWER_TIMEOUT_MS,
  type HostKeyQuestion,
  type McpApprovalQuestion,
  type PasswordQuestion,
  type PluginPromptDto,
  type RemotePairRequestDto
} from '@infra/shared'
import { Button, Field, Modal, TextInput } from './ui'
import { ErrorBoundary } from './ErrorBoundary'
import { McpApprovalPrompt } from './McpApprovalPrompt'
import { RemotePairPrompt } from './RemotePairPrompt'
import { useT } from '../i18n'
import { onAiChatStop } from '../stores/aiChat'
import { useToastsStore } from '../stores/toasts'
import { useUiStore } from '../stores/ui'

type Question = (
  | { type: 'hostkey'; q: HostKeyQuestion }
  | { type: 'password'; q: PasswordQuestion }
  | { type: 'plugin'; q: PluginPromptDto }
  | { type: 'mcp'; q: McpApprovalQuestion }
  | { type: 'remote-pair'; q: RemotePairRequestDto }
) & {
  /**
   * Mốc renderer coi câu hỏi là hết hạn: main tự trả "từ chối" sau `PROMPT_ANSWER_TIMEOUT_MS` kể từ
   * lúc gửi, nên hộp còn nằm đó thì bấm gì cũng rơi vào khoảng không — người dùng tưởng đã cho phép.
   * Lấy sớm hơn main 1 giây để không bao giờ hiện một hộp mà main đã bỏ. Ghép điện thoại có đường
   * hết hạn riêng (sự kiện `onPairResolved`) nên không dùng mốc này.
   */
  expiresAt: number
}

const expiry = (): number => Date.now() + PROMPT_ANSWER_TIMEOUT_MS - 1000

function withoutPair(queue: Question[], requestId: string): Question[] {
  return queue.filter((item) => !(item.type === 'remote-pair' && item.q.requestId === requestId))
}

/**
 * Hứng câu hỏi từ main (host key TOFU, password Quick Connect, ui.prompt của plugin, duyệt lệnh MCP,
 * duyệt ghép điện thoại) và hiện modal lần lượt.
 */
export function PromptsHost() {
  const t = useT()
  const [queue, setQueue] = useState<Question[]>([])
  const [password, setPassword] = useState('')
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    const offHostKey = window.infra.prompts.onHostKey((q) => setQueue((prev) => [...prev, { type: 'hostkey', q, expiresAt: expiry() }]))
    const offPassword = window.infra.prompts.onPassword((q) => setQueue((prev) => [...prev, { type: 'password', q, expiresAt: expiry() }]))
    const offPlugin = window.infra.plugins.onPrompt((q) => setQueue((prev) => [...prev, { type: 'plugin', q, expiresAt: expiry() }]))
    const offMcp = window.infra.prompts.onMcpApproval((q) => setQueue((prev) => [...prev, { type: 'mcp', q, expiresAt: expiry() }]))
    const offPair = window.infra.remote.onPairRequest((q) =>
      setQueue((prev) => [...prev, { type: 'remote-pair', q, expiresAt: Number.POSITIVE_INFINITY }])
    )
    // Main đã chốt (hết hạn, điện thoại bỏ đi, hoặc chính hộp này vừa trả lời) → gỡ đúng câu đó
    const offPairDone = window.infra.remote.onPairResolved((requestId) => setQueue((prev) => withoutPair(prev, requestId)))
    return () => {
      offHostKey()
      offPassword()
      offPlugin()
      offMcp()
      offPair()
      offPairDone()
    }
  }, [])

  // User bấm Dừng ở Trợ lý AI → hộp duyệt lệnh của trợ lý còn trong hàng đợi là thừa: trả "từ
  // chối" cho main ngay. Để nguyên thì bấm "Cho phép" sau đó vẫn chạy lệnh, không ai đọc kết quả.
  useEffect(
    () =>
      onAiChatStop(() =>
        setQueue((prev) =>
          prev.filter((item) => {
            if (item.type !== 'mcp' || item.q.client !== AI_CHAT_CLIENT) return true
            window.infra.prompts.answer(item.q.requestId, false)
            return false
          })
        )
      ),
    []
  )

  // Panel đáy Workbench (tab AI/MCP) đếm số lệnh đang chờ duyệt — đếm từ chính hàng đợi này.
  const mcpPending = queue.filter((item) => item.type === 'mcp').length
  useEffect(() => {
    useUiStore.getState().setMcpPendingApprovals(mcpPending)
  }, [mcpPending])

  // Gỡ câu hỏi main đã tự từ chối vì hết giờ, và nói cho người dùng biết (không im lặng biến mất)
  useEffect(() => {
    const next = Math.min(...queue.map((item) => item.expiresAt))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => {
      const now = Date.now()
      const expired = queue.filter((item) => item.expiresAt <= now)
      if (expired.length === 0) return
      setQueue((prev) => prev.filter((item) => item.expiresAt > now))
      if (queue[0] && expired.includes(queue[0])) {
        setPassword('')
        setText(null)
      }
      useToastsStore.getState().push(t('prompts.expired', { s: Math.round(PROMPT_ANSWER_TIMEOUT_MS / 1000) }), 'info')
    }, Math.max(0, next - Date.now()) + 20)
    return () => clearTimeout(timer)
  }, [queue, t])

  const current = queue[0]
  if (!current) return null

  const finish = (requestId: string, answer: unknown): void => {
    window.infra.prompts.answer(requestId, answer)
    setQueue((prev) => prev.slice(1))
    setPassword('')
    setText(null)
  }

  const renderPrompt = (current: Question): ReactNode => {
    if (current.type === 'remote-pair') {
      const { q } = current
      return (
        <RemotePairPrompt
          key={q.requestId}
          request={q}
          onDecide={(approve) => {
            void window.infra.remote.decidePairing(q.requestId, approve)
            // Gỡ theo requestId chứ không `slice(1)`: sự kiện "đã chốt" có thể tới trước và đã gỡ rồi
            setQueue((prev) => withoutPair(prev, q.requestId))
          }}
        />
      )
    }

    if (current.type === 'mcp') {
      const { q } = current
      return <McpApprovalPrompt key={q.requestId} question={q} expiresAt={current.expiresAt} onAnswer={(approved) => finish(q.requestId, approved)} />
    }

    if (current.type === 'plugin') {
      const { q } = current
      const value = text ?? q.value ?? ''
      return (
        <Modal title={q.title ?? q.pluginId} onClose={() => finish(q.requestId, null)} closeOnBackdrop={false}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              finish(q.requestId, value)
            }}
          >
            <Field label={q.label ?? ''}>
              <TextInput
                autoFocus
                value={value}
                placeholder={q.placeholder}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => finish(q.requestId, null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary">
                OK
              </Button>
            </div>
          </form>
        </Modal>
      )
    }

    if (current.type === 'password') {
      const { q } = current
      return (
        // closeOnBackdrop=false: misclick không được tính là "Huỷ" với prompt bảo mật
        <Modal title={t('prompts.passwordTitle', { target: q.target })} onClose={() => finish(q.requestId, null)} closeOnBackdrop={false}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              finish(q.requestId, password || null)
            }}
          >
            <Field label={t('prompts.password')}>
              <TextInput
                type="password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => finish(q.requestId, null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary">
                {t('prompts.connect')}
              </Button>
            </div>
          </form>
        </Modal>
      )
    }

    const { q } = current
    const mismatch = q.kind === 'mismatch'
    return (
      <Modal
        title={mismatch ? t('prompts.hostkeyMismatch') : t('prompts.hostkeyNew')}
        danger={mismatch}
        onClose={() => finish(q.requestId, false)}
        closeOnBackdrop={false}
      >
        {mismatch ? (
          <p className="text-danger mb-3 max-w-96 text-xs leading-relaxed">
            {t('prompts.mismatchDesc', { host: q.host, port: q.port })}
          </p>
        ) : (
          <p className="text-muted mb-3 max-w-96 text-xs leading-relaxed">
            {t('prompts.newDesc', { host: q.host, port: q.port })}
          </p>
        )}

        <div className="ui-well border-edge-strong bg-input mb-3 rounded border px-3 py-2 font-mono text-[11px]">
          <div className="text-subtle">{q.keyType}</div>
          <div className="text-content break-all">{q.fingerprint}</div>
          {mismatch && q.knownFingerprint && (
            <div className="border-edge mt-2 border-t pt-2">
              <div className="text-subtle">{t('prompts.savedBefore')}</div>
              <div className="text-danger break-all line-through">{q.knownFingerprint}</div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button onClick={() => finish(q.requestId, false)}>{t('prompts.disconnect')}</Button>
          <Button variant={mismatch ? 'danger' : 'primary'} onClick={() => finish(q.requestId, true)}>
            {mismatch ? t('prompts.trustMismatch') : t('prompts.trustNew')}
          </Button>
        </div>
      </Modal>
    )
  }

  /**
   * Hộp nào ném lỗi lúc render thì chỉ hộp đó hỏng: trả lời "không" cho main ngay (MCP = từ chối,
   * host key = không tin, mật khẩu = huỷ, ghép điện thoại = từ chối) thay vì để main treo tới lúc
   * hết giờ, báo cho người dùng một dòng, rồi chuyển sang câu hỏi kế tiếp. Trước đây lỗi trong một
   * hộp hỏi gỡ cả app.
   */
  const failPrompt = (item: Question, error: Error): void => {
    if (item.type === 'remote-pair') void window.infra.remote.decidePairing(item.q.requestId, false)
    else window.infra.prompts.answer(item.q.requestId, null)
    setQueue((prev) => prev.filter((candidate) => candidate !== item))
    setPassword('')
    setText(null)
    useToastsStore.getState().push(t('prompts.renderFailed', { detail: error.message }), 'error')
  }

  const item = current
  return (
    <ErrorBoundary key={`${item.type}:${item.q.requestId}`} fallback={() => null} onError={(error) => failPrompt(item, error)}>
      {renderPrompt(item)}
    </ErrorBoundary>
  )
}
