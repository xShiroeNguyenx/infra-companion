import { useEffect, useState } from 'react'
import type { HostKeyQuestion, McpApprovalQuestion, PasswordQuestion, PluginPromptDto } from '@infra/shared'
import { Button, Field, Modal, TextInput } from './ui'
import { useT } from '../i18n'
import { useUiStore } from '../stores/ui'

type Question =
  | { type: 'hostkey'; q: HostKeyQuestion }
  | { type: 'password'; q: PasswordQuestion }
  | { type: 'plugin'; q: PluginPromptDto }
  | { type: 'mcp'; q: McpApprovalQuestion }

/** Hứng câu hỏi từ main (host key TOFU, password Quick Connect, ui.prompt của plugin, duyệt lệnh MCP) và hiện modal lần lượt. */
export function PromptsHost() {
  const t = useT()
  const [queue, setQueue] = useState<Question[]>([])
  const [password, setPassword] = useState('')
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    const offHostKey = window.infra.prompts.onHostKey((q) =>
      setQueue((prev) => [...prev, { type: 'hostkey', q }])
    )
    const offPassword = window.infra.prompts.onPassword((q) =>
      setQueue((prev) => [...prev, { type: 'password', q }])
    )
    const offPlugin = window.infra.plugins.onPrompt((q) =>
      setQueue((prev) => [...prev, { type: 'plugin', q }])
    )
    const offMcp = window.infra.prompts.onMcpApproval((q) => setQueue((prev) => [...prev, { type: 'mcp', q }]))
    return () => {
      offHostKey()
      offPassword()
      offPlugin()
      offMcp()
    }
  }, [])

  // Panel đáy Workbench (tab AI/MCP) đếm số lệnh đang chờ duyệt — đếm từ chính hàng đợi này.
  const mcpPending = queue.filter((item) => item.type === 'mcp').length
  useEffect(() => {
    useUiStore.getState().setMcpPendingApprovals(mcpPending)
  }, [mcpPending])

  const current = queue[0]
  if (!current) return null

  const finish = (requestId: string, answer: unknown): void => {
    window.infra.prompts.answer(requestId, answer)
    setQueue((prev) => prev.slice(1))
    setPassword('')
    setText(null)
  }

  if (current.type === 'mcp') {
    const { q } = current
    return (
      // Không có đường tắt nào để "cho chạy": Esc / ✕ / bấm nhầm ra ngoài đều là TỪ CHỐI, và nút
      // mặc định (autoFocus) cũng là từ chối — Enter quen tay không được phép chạy lệnh của AI.
      <Modal title={t('mcp.approveTitle')} onClose={() => finish(q.requestId, false)} closeOnBackdrop={false}>
        <div className="w-[520px] max-w-full">
          <p className="text-muted mb-3 text-xs leading-relaxed">{t('mcp.approveDesc', { client: q.client, host: q.hostLabel })}</p>
          <pre className="ui-well border-edge-strong bg-input text-content mb-2 max-h-48 overflow-auto rounded border px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
            {q.command}
          </pre>
          <p className="text-warning mb-3 text-xs leading-relaxed">{t('mcp.approveReason', { reason: q.reason })}</p>
          <div className="flex justify-end gap-2">
            <Button autoFocus onClick={() => finish(q.requestId, false)}>
              {t('mcp.approveDeny')}
            </Button>
            <Button variant="primary" onClick={() => finish(q.requestId, true)}>
              {t('mcp.approveAllow')}
            </Button>
          </div>
        </div>
      </Modal>
    )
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
