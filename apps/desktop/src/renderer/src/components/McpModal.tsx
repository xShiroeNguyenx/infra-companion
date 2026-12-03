import { useEffect, useMemo, useState } from 'react'
import { mcpClientSnippets, type McpActivityDto, type McpHostAccess, type McpStateDto } from '@infra/shared'
import { Button, ConfirmModal, Modal, Select, TextInput } from './ui'
import { useT } from '../i18n'
import type { I18nKey } from '../i18n/dict'
import { useDataStore } from '../stores/data'

/**
 * F50 — cài đặt MCP server của app: bật/tắt cổng, token, host nào AI được thấy và được làm gì,
 * và nhật ký những gì AI đã gọi.
 *
 * Token chỉ nằm trong state của component này, đúng một lần sau khi tạo — main chỉ giữ bản băm
 * nên đóng hộp thoại là không còn đường nào xem lại (muốn có lại thì tạo token mới).
 */

const ACCESS_LABEL: Record<McpHostAccess, I18nKey> = {
  hidden: 'mcp.accessHidden',
  data: 'mcp.accessData',
  ask: 'mcp.accessAsk',
  auto: 'mcp.accessAuto'
}

const OUTCOME_STYLE: Record<McpActivityDto['outcome'], string> = {
  ok: 'text-success',
  error: 'text-warning',
  blocked: 'text-danger',
  denied: 'text-danger',
  pending: 'text-subtle'
}

const OUTCOME_LABEL: Record<McpActivityDto['outcome'], I18nKey> = {
  ok: 'mcp.outcomeOk',
  error: 'mcp.outcomeError',
  blocked: 'mcp.outcomeBlocked',
  denied: 'mcp.outcomeDenied',
  pending: 'mcp.outcomePending'
}

const MAX_ACTIVITY_SHOWN = 100

function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      className="shrink-0 px-2 py-1 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? t('mcp.copied') : label}
    </Button>
  )
}

export function McpModal({ onClose }: { onClose: () => void }) {
  const t = useT()
  const hosts = useDataStore((s) => s.hosts)
  const groups = useDataStore((s) => s.groups)
  const [state, setState] = useState<McpStateDto | null>(null)
  const [activity, setActivity] = useState<McpActivityDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [portText, setPortText] = useState('')
  const [token, setToken] = useState('')
  const [confirmToken, setConfirmToken] = useState(false)
  const [snippetId, setSnippetId] = useState('claude-code')
  const [filter, setFilter] = useState('')

  useEffect(() => {
    void window.infra.mcp
      .get()
      .then((next) => {
        setState(next)
        setPortText(String(next.settings.port))
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
    void window.infra.mcp.activity().then(setActivity)
    const offState = window.infra.mcp.onState(setState)
    const offActivity = window.infra.mcp.onActivity((entry) => setActivity((prev) => [entry, ...prev].slice(0, 300)))
    return () => {
      offState()
      offActivity()
    }
  }, [])

  /** Chạy một lệnh đổi cấu hình; lỗi (vault khoá, cổng sai…) hiện ngay trong hộp thoại. */
  const run = async (action: () => Promise<McpStateDto>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setState(await action())
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setBusy(false)
    }
  }

  const generate = (): Promise<void> =>
    run(async () => {
      const result = await window.infra.mcp.generateToken()
      setToken(result.token)
      return result.state
    })

  const groupName = useMemo(() => new Map(groups.map((group) => [group.id, group.name])), [groups])
  const needle = filter.trim().toLowerCase()
  const shownHosts = useMemo(
    () =>
      hosts
        .filter((host) => !needle || host.label.toLowerCase().includes(needle) || (groupName.get(host.groupId ?? '') ?? '').toLowerCase().includes(needle))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [hosts, needle, groupName]
  )

  if (!state) {
    return (
      <Modal title={t('mcp.title')} onClose={onClose}>
        <div className="text-muted w-[420px] max-w-full text-sm">{error ?? '…'}</div>
      </Modal>
    )
  }

  const { settings, status } = state
  const accessOf = (hostId: string): McpHostAccess => settings.hosts[hostId] ?? 'hidden'
  const sharedCount = hosts.filter((host) => accessOf(host.id) !== 'hidden').length
  const snippets = mcpClientSnippets(settings.port, token)
  const snippet = snippets.find((item) => item.id === snippetId) ?? snippets[0]
  const portNumber = Number(portText)
  const portValid = Number.isInteger(portNumber) && portNumber >= 1024 && portNumber <= 65535

  const statusText = !settings.enabled
    ? t('mcp.statusOff')
    : status.running
      ? t('mcp.statusRunning', { url: status.url })
      : status.errorCode === 'port-in-use'
        ? t('mcp.errPortInUse', { port: settings.port })
        : status.errorCode === 'no-token'
          ? t('mcp.errNoToken')
          : t('mcp.errFailed', { error: status.error ?? '' })
  const statusClass = !settings.enabled ? 'text-subtle' : status.running ? 'text-success' : 'text-danger'

  return (
    <Modal title={t('mcp.title')} onClose={onClose} closeOnBackdrop={false}>
      <div className="flex max-h-[76vh] w-[720px] max-w-full flex-col gap-4 overflow-y-auto pr-1">
        <p className="text-muted text-xs leading-relaxed">{t('mcp.desc')}</p>

        {error && <div className="border-danger text-danger rounded border px-3 py-2 text-xs">{error}</div>}

        {/* --- Bật/tắt + cổng --- */}
        <section className="border-edge rounded border p-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-content flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={settings.enabled}
                disabled={busy}
                onChange={(e) => void run(() => window.infra.mcp.setEnabled(e.target.checked))}
              />
              {t('mcp.enable')}
            </label>
            <span className={`text-xs ${statusClass}`}>{statusText}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-muted text-xs">{t('mcp.port')}</span>
            <TextInput className="!w-24" value={portText} inputMode="numeric" onChange={(e) => setPortText(e.target.value)} />
            <Button
              type="button"
              className="px-2 py-1 text-xs"
              disabled={busy || !portValid || portNumber === settings.port}
              onClick={() => void run(() => window.infra.mcp.setPort(portNumber))}
            >
              {t('mcp.applyPort')}
            </Button>
            <span className="text-subtle text-xs">{t('mcp.portHint')}</span>
          </div>
        </section>

        {/* --- Token + cấu hình client --- */}
        <section className="border-edge rounded border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-content text-sm font-medium">{t('mcp.token')}</span>
            <span className="text-subtle text-xs">{settings.hasToken ? t('mcp.tokenSet') : t('mcp.tokenNone')}</span>
            <Button
              type="button"
              className="ml-auto px-2 py-1 text-xs"
              disabled={busy}
              onClick={() => (settings.hasToken ? setConfirmToken(true) : void generate())}
            >
              {settings.hasToken ? t('mcp.tokenRegenerate') : t('mcp.tokenGenerate')}
            </Button>
          </div>
          {token && (
            <div className="mt-2">
              <div className="border-edge-strong bg-input flex items-center gap-2 rounded border px-2 py-1.5">
                <code className="text-content min-w-0 flex-1 font-mono text-[11px] break-all">{token}</code>
                <CopyButton text={token} label={t('mcp.copy')} />
              </div>
              <p className="text-warning mt-1 text-xs">{t('mcp.tokenOnce')}</p>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-1">
            <span className="text-muted mr-1 text-xs">{t('mcp.connect')}</span>
            {snippets.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSnippetId(item.id)}
                className={`rounded px-2 py-0.5 text-xs ${item.id === snippet?.id ? 'bg-accent text-white' : 'text-muted hover:bg-hover'}`}
              >
                {item.title}
              </button>
            ))}
          </div>
          {snippet && (
            <div className="border-edge-strong bg-input mt-1 flex items-start gap-2 rounded border px-2 py-1.5">
              <pre className="text-content min-w-0 flex-1 font-mono text-[11px] break-all whitespace-pre-wrap">{snippet.text}</pre>
              <CopyButton text={snippet.text} label={t('mcp.copy')} />
            </div>
          )}
          <p className="text-subtle mt-1 text-xs">{token ? t('mcp.snippetHasToken') : t('mcp.snippetNoToken')}</p>
        </section>

        {/* --- Host được chia sẻ --- */}
        <section className="border-edge rounded border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-content text-sm font-medium">{t('mcp.hosts')}</span>
            <span className="text-subtle text-xs">{t('mcp.hostsShared', { n: sharedCount, total: hosts.length })}</span>
            <TextInput className="ml-auto !w-44" value={filter} placeholder={t('mcp.hostFilter')} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <p className="text-muted mb-2 text-xs leading-relaxed">{t('mcp.hostsHint')}</p>
          {hosts.length === 0 ? (
            <div className="text-subtle text-xs">{t('mcp.noHosts')}</div>
          ) : (
            <div className="border-edge max-h-56 overflow-y-auto rounded border">
              {shownHosts.map((host) => {
                const access = accessOf(host.id)
                // Lệnh chỉ chạy qua SSH: host loại khác chỉ chia sẻ được dữ liệu
                const options: McpHostAccess[] = host.protocol === 'ssh' ? ['hidden', 'data', 'ask', 'auto'] : ['hidden', 'data']
                return (
                  <div key={host.id} className="border-edge flex items-center gap-2 border-b px-2 py-1 last:border-b-0">
                    <span className="text-content min-w-0 flex-1 truncate text-xs">{host.label}</span>
                    <span className="text-subtle w-28 shrink-0 truncate text-[11px]">{groupName.get(host.groupId ?? '') ?? ''}</span>
                    <span className="text-subtle w-10 shrink-0 text-[11px] uppercase">{host.protocol}</span>
                    <Select
                      className={`!w-52 !py-0.5 !text-xs ${access === 'auto' ? '!border-warning' : ''}`}
                      value={options.includes(access) ? access : 'data'}
                      disabled={busy}
                      onChange={(e) => void run(() => window.infra.mcp.setHostAccess({ [host.id]: e.target.value as McpHostAccess }))}
                    >
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {t(ACCESS_LABEL[option])}
                        </option>
                      ))}
                    </Select>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* --- Nhật ký --- */}
        <section className="border-edge rounded border p-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-content text-sm font-medium">{t('mcp.activity')}</span>
            <Button
              type="button"
              className="ml-auto px-2 py-1 text-xs"
              disabled={activity.length === 0}
              onClick={() => void window.infra.mcp.clearActivity().then(() => setActivity([]))}
            >
              {t('mcp.activityClear')}
            </Button>
          </div>
          {activity.length === 0 ? (
            <div className="text-subtle text-xs">{t('mcp.activityEmpty')}</div>
          ) : (
            <div className="border-edge max-h-56 overflow-y-auto rounded border font-mono text-[11px]">
              {activity.slice(0, MAX_ACTIVITY_SHOWN).map((entry, index) => (
                <div key={`${entry.ts}-${index}`} className="border-edge border-b px-2 py-1 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="text-subtle">{new Date(entry.ts).toLocaleString()}</span>
                    <span className={OUTCOME_STYLE[entry.outcome]}>{t(OUTCOME_LABEL[entry.outcome])}</span>
                    <span className="text-content">{entry.tool}</span>
                    {entry.hostLabel && <span className="text-muted">@ {entry.hostLabel}</span>}
                    <span className="text-subtle ml-auto truncate">{entry.client}</span>
                  </div>
                  {entry.command && <div className="text-content break-all">$ {entry.command}</div>}
                  {entry.detail && <div className="text-subtle break-all">{entry.detail}</div>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {confirmToken && (
        <ConfirmModal
          title={t('mcp.tokenRegenerate')}
          message={t('mcp.tokenRegenerateConfirm')}
          confirmLabel={t('mcp.tokenRegenerate')}
          onCancel={() => setConfirmToken(false)}
          onConfirm={() => {
            setConfirmToken(false)
            void generate()
          }}
        />
      )}
    </Modal>
  )
}
