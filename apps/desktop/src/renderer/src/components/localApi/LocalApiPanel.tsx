import { useEffect, useState, type ReactNode } from 'react'
import { LOCAL_API_TOKEN_ENV, type HostProposalRecord, type LocalApiActivityDto, type LocalApiScope, type LocalApiStateDto, type LocalApiTokenDto } from '@infra/shared'
import { Button, ConfirmModal, TextInput } from '../ui'
import { HeaderWave } from '../HeaderWave'
import { MonGlyph, type MonGlyphId } from '../MonitorGlyphs'
import { useT } from '../../i18n'
import { ipcErrorText } from '../../lib/mcpView'
import { useToastsStore } from '../../stores/toasts'
import { CopyButton } from './CopyButton'
import { LocalApiDocs } from './LocalApiDocs'
import { ProposalReview } from './ProposalReview'
import { RemovalReview } from './RemovalReview'
import { TokenDialog } from './TokenDialog'
import { PROPOSAL_STATUS_LABEL, PROPOSAL_STATUS_STYLE, SCOPE_LABEL, localApiStatusView } from './localApiView'

/**
 * API cho công cụ ngoài, mở dạng TAB: đầu trang bật / tắt, bốn thẻ (Đề xuất host · Token & quyền ·
 * Tài liệu · Nhật ký), cột phải là cổng + URL gốc + những gì API KHÔNG làm được.
 *
 * Token mới chỉ nằm trong state của component, đúng một lần sau khi tạo — main chỉ giữ bản băm.
 * Tab không unmount khi chuyển tab khác, nên có nút "Ẩn token".
 */

type PanelTab = 'proposals' | 'tokens' | 'docs' | 'activity'

const MAX_ACTIVITY_SHOWN = 200

function Card({ icon, title, children }: { icon: MonGlyphId; title: string; children: ReactNode }) {
  return (
    <section className="ui-card border-edge bg-elevated rounded-xl border">
      <div className="border-edge flex min-h-11 items-center gap-2 border-b px-3 py-1.5">
        <MonGlyph id={icon} size={16} className="text-accent" />
        <span className="text-content text-sm font-semibold">{title}</span>
      </div>
      {children}
    </section>
  )
}

function StatTile({ icon, tone, value, label, sub }: { icon: MonGlyphId; tone: string; value: ReactNode; label: string; sub?: ReactNode }) {
  return (
    <div className="ui-card border-edge bg-elevated flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5">
      <span className={`grid size-10 shrink-0 place-items-center rounded-lg border ${tone}`}>
        <MonGlyph id={icon} size={19} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="text-content block truncate text-xl font-bold tabular-nums">{value}</span>
        <span className="text-muted block truncate text-[11px]">{label}</span>
        {sub && <span className="text-subtle block truncate text-[10px]">{sub}</span>}
      </span>
    </div>
  )
}

export function LocalApiPanel() {
  const t = useT()
  const [state, setState] = useState<LocalApiStateDto | null>(null)
  const [proposals, setProposals] = useState<HostProposalRecord[]>([])
  const [activity, setActivity] = useState<LocalApiActivityDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [portText, setPortText] = useState('')
  const [tab, setTab] = useState<PanelTab>('proposals')
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null)
  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'edit'; token: LocalApiTokenDto } | null>(null)
  const [revoke, setRevoke] = useState<LocalApiTokenDto | null>(null)
  const [review, setReview] = useState<HostProposalRecord | null>(null)
  const [reject, setReject] = useState<HostProposalRecord | null>(null)

  useEffect(() => {
    void window.infra.localApi
      .get()
      .then((next) => {
        setState(next)
        setPortText(String(next.settings.port))
      })
      .catch((err: unknown) => setError(ipcErrorText(err)))
    void window.infra.localApi.proposals().then(setProposals)
    void window.infra.localApi.activity().then(setActivity)
    const offState = window.infra.localApi.onState(setState)
    const offProposals = window.infra.localApi.onProposals(setProposals)
    const offActivity = window.infra.localApi.onActivity((entry) => setActivity((prev) => [entry, ...prev].slice(0, MAX_ACTIVITY_SHOWN)))
    return () => {
      offState()
      offProposals()
      offActivity()
    }
  }, [])

  /** Chạy một lệnh đổi cấu hình; lỗi (vault khoá, cổng sai…) hiện ngay đầu tab. */
  const run = async (action: () => Promise<LocalApiStateDto>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      setState(await action())
      return true
    } catch (err) {
      setError(ipcErrorText(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!state) return <div className="text-muted p-4 text-sm">{error ?? '…'}</div>

  const { settings, status } = state
  const running = settings.enabled && status.running
  // Bật mà chưa có token: không phải lỗi, chỉ đang chờ token đầu tiên
  const waiting = settings.enabled && !status.running && status.errorCode === 'no-token'
  const failed = settings.enabled && !status.running && !waiting
  const stateLabel = running ? t('lapi.stateOn') : waiting ? t('lapi.stateNoToken') : failed ? t('lapi.stateError') : t('lapi.stateOff')
  const { text: statusText, className: statusClass } = localApiStatusView(state, t)
  const portNumber = Number(portText)
  const portValid = Number.isInteger(portNumber) && portNumber >= 1024 && portNumber <= 65535
  const pending = proposals.filter((p) => p.status === 'pending')

  const submitToken = (input: { name: string; scopes: LocalApiScope[] }): void => {
    if (!dialog) return
    if (dialog.mode === 'edit') {
      const id = dialog.token.id
      void run(() => window.infra.localApi.setTokenScopes(id, input.scopes)).then((ok) => ok && setDialog(null))
      return
    }
    void run(async () => {
      const result = await window.infra.localApi.createToken(input)
      setCreated({ name: input.name, token: result.token })
      return result.state
    }).then((ok) => ok && setDialog(null))
  }

  // ─────────────── đầu trang ───────────────
  const header = (
    <div className="ui-card border-edge bg-elevated relative isolate flex items-center gap-4 overflow-hidden rounded-xl border px-4 py-3">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="webhook" size={26} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">{t('lapi.title')}</div>
        <div className="text-muted mt-0.5 truncate text-xs" title={t('lapi.subtitle')}>
          {t('lapi.subtitle')}
        </div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
      <span
        className={`hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium @3xl:inline-flex ${running ? 'border-success/60 text-success' : waiting ? 'border-warning/60 text-warning' : failed ? 'border-danger/60 text-danger' : 'border-edge-strong text-muted'}`}
      >
        <span className={`size-1.5 rounded-full bg-current ${running ? 'animate-pulse' : ''}`} />
        {stateLabel}
      </span>
      <Button
        type="button"
        variant={settings.enabled ? 'default' : 'primary'}
        className="shrink-0 !text-xs"
        disabled={busy}
        onClick={() => void run(() => window.infra.localApi.setEnabled(!settings.enabled))}
      >
        <span className="inline-flex items-center gap-1.5">
          <MonGlyph id={settings.enabled ? 'x' : 'play'} size={12} />
          {settings.enabled ? t('lapi.turnOff') : t('lapi.turnOn')}
        </span>
      </Button>
    </div>
  )

  const stats = (
    <div className="grid grid-cols-2 gap-2 @4xl:grid-cols-4">
      <StatTile
        icon="pulse"
        tone={running ? 'border-success/40 bg-success/10 text-success' : waiting ? 'border-warning/40 bg-warning/10 text-warning' : failed ? 'border-danger/40 bg-danger/10 text-danger' : 'border-edge-strong text-muted'}
        value={<span className={statusClass}>{stateLabel}</span>}
        label={t('lapi.statStatus')}
        sub={<span className="font-mono">127.0.0.1:{settings.port}</span>}
      />
      <StatTile icon="lock" tone="border-accent/40 bg-accent-soft/40 text-accent" value={settings.tokens.length} label={t('lapi.statTokens')} />
      <StatTile
        icon="clock"
        tone={pending.length > 0 ? 'border-warning/40 bg-warning/10 text-warning' : 'border-edge-strong text-muted'}
        value={pending.length}
        label={t('lapi.statPending')}
      />
      <StatTile icon="list" tone="border-[var(--tone-blue)]/40 text-[var(--tone-blue)]" value={activity.length} label={t('lapi.statCalls')} />
    </div>
  )

  // ─────────────── thẻ: đề xuất ───────────────
  const proposalsView =
    proposals.length === 0 ? (
      <div className="text-subtle px-4 py-8 text-center text-xs leading-relaxed">{t('lapi.proposalsEmpty')}</div>
    ) : (
      <div>
        {proposals.map((p) => (
          <div key={p.id} className="border-edge/70 hover:bg-hover/40 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 last:border-b-0">
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${PROPOSAL_STATUS_STYLE[p.status]}`}>
              {t(p.kind === 'remove' && p.status === 'accepted' ? 'lapi.stRemoved' : PROPOSAL_STATUS_LABEL[p.status])}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-content truncate text-sm font-medium">
                {p.kind === 'remove' ? <span className="text-danger">{t('lapi.removalRows', { n: p.rows.length })}</span> : t('lapi.proposalRows', { n: p.rows.length })}{' '}
                <span className="text-muted font-normal">{t(p.origin === 'plugin' ? 'lapi.proposalFromPlugin' : 'lapi.proposalFrom', { name: p.tokenName })}</span>
              </div>
              <div className="text-subtle truncate text-[11px]">
                {[
                  p.source ? t('lapi.proposalSource', { source: p.source }) : null,
                  p.passwords ? t('lapi.proposalWithPasswords', { n: p.passwords }) : null,
                  new Date(p.createdAt).toLocaleString(),
                  p.status === 'pending' ? t('lapi.proposalExpires', { time: new Date(p.expiresAt).toLocaleString() }) : null,
                  p.status === 'accepted'
                    ? p.kind === 'remove'
                      ? t('lapi.proposalRemoved', { removed: p.removed?.length ?? 0, skipped: p.skipped })
                      : t('lapi.proposalAdded', { added: p.added.length, skipped: p.skipped })
                    : null,
                  p.rows
                    .slice(0, 3)
                    .map((r) => r.label)
                    .join(', ') + (p.rows.length > 3 ? '…' : '')
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            {p.status === 'pending' ? (
              <div className="flex shrink-0 gap-1.5">
                <Button type="button" className="px-2 py-1 text-xs" onClick={() => setReject(p)}>
                  {t('lapi.proposalReject')}
                </Button>
                <Button type="button" variant="primary" className="px-2.5 py-1 text-xs" onClick={() => setReview(p)}>
                  {t('lapi.proposalReview')}
                </Button>
              </div>
            ) : (
              <Button type="button" className="shrink-0 px-2 py-1 text-xs" onClick={() => setReview(p)}>
                {t('lapi.proposalView')}
              </Button>
            )}
          </div>
        ))}
      </div>
    )

  // ─────────────── thẻ: token ───────────────
  const tokensView = (
    <div className="flex flex-col">
      {created && (
        <div className="border-warning bg-warning/5 m-3 rounded-lg border p-3">
          <div className="text-content mb-1.5 text-xs font-semibold">{t('lapi.tokenCreated', { name: created.name })}</div>
          <div className="border-warning bg-input flex items-center gap-2 rounded-md border px-2 py-1.5">
            <code className="text-content min-w-0 flex-1 font-mono text-[11px] break-all">{created.token}</code>
            <CopyButton text={created.token} label={t('lapi.copy')} icon />
          </div>
          <div className="mt-1.5 flex items-start gap-2">
            <p className="text-warning min-w-0 flex-1 text-[11px] leading-relaxed">
              {t('lapi.tokenOnce')} {t('lapi.tokenEnvHint', { env: LOCAL_API_TOKEN_ENV })}
            </p>
            <button type="button" className="text-muted hover:text-content shrink-0 cursor-pointer text-[11px] underline" onClick={() => setCreated(null)}>
              {t('lapi.tokenHide')}
            </button>
          </div>
        </div>
      )}
      <div className="border-edge flex items-center gap-2 border-b px-4 py-2">
        <span className="text-muted min-w-0 flex-1 text-[11px]">{t('lapi.tokensHint')}</span>
        <Button type="button" variant="primary" className="shrink-0 px-2.5 py-1 !text-xs" disabled={busy} onClick={() => setDialog({ mode: 'create' })}>
          <span className="inline-flex items-center gap-1.5">
            <MonGlyph id="plus" size={12} />
            {t('lapi.tokenNew')}
          </span>
        </Button>
      </div>
      {settings.tokens.length === 0 ? (
        <div className="text-subtle px-4 py-8 text-center text-xs leading-relaxed">{t('lapi.tokensEmpty')}</div>
      ) : (
        settings.tokens.map((token) => (
          <div key={token.id} className="border-edge/70 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 last:border-b-0">
            <MonGlyph id="lock" size={15} className="text-accent shrink-0" />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-content truncate text-sm font-medium">{token.name}</div>
              <div className="text-subtle truncate text-[11px]">
                {t('lapi.tokenCreatedAt', { time: new Date(token.createdAt).toLocaleDateString() })} ·{' '}
                {token.lastUsedAt ? t('lapi.tokenLastUsed', { time: new Date(token.lastUsedAt).toLocaleString() }) : t('lapi.tokenNeverUsed')}
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {token.scopes.map((scope) => (
                  <span key={scope} className="border-accent/40 text-accent rounded border px-1.5 py-px text-[10px]" title={scope}>
                    {t(SCOPE_LABEL[scope])}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <Button type="button" className="px-2 py-1 text-xs" disabled={busy} onClick={() => setDialog({ mode: 'edit', token })}>
                {t('lapi.tokenEdit')}
              </Button>
              <Button type="button" className="hover:!text-danger px-2 py-1 text-xs" disabled={busy} onClick={() => setRevoke(token)}>
                {t('lapi.tokenRevoke')}
              </Button>
            </div>
          </div>
        ))
      )}
    </div>
  )

  // ─────────────── thẻ: nhật ký ───────────────
  const activityView = (
    <div>
      <div className="border-edge flex items-center gap-2 border-b px-4 py-2">
        <span className="text-subtle min-w-0 flex-1 text-[11px]">{t('lapi.activityNote')}</span>
        <Button type="button" className="shrink-0 px-2 py-1 text-xs" disabled={activity.length === 0} onClick={() => void window.infra.localApi.clearActivity().then(() => setActivity([]))}>
          {t('lapi.activityClear')}
        </Button>
      </div>
      {activity.length === 0 ? (
        <div className="text-subtle px-4 py-8 text-center text-xs">{t('lapi.activityEmpty')}</div>
      ) : (
        <div className="max-h-[40rem] overflow-y-auto">
          {activity.map((entry, index) => (
            <div key={`${entry.ts}-${index}`} className="border-edge/70 flex items-center gap-2 border-b px-4 py-1.5 font-mono text-[11px] last:border-b-0">
              <span className={`w-9 shrink-0 font-semibold ${entry.status < 300 ? 'text-success' : entry.status < 500 ? 'text-warning' : 'text-danger'}`}>{entry.status}</span>
              <span className="text-muted w-10 shrink-0">{entry.method}</span>
              <span className="text-content min-w-0 flex-1 truncate">{entry.path}</span>
              {entry.error && <span className="text-warning shrink-0">{entry.error}</span>}
              <span className="text-subtle w-28 shrink-0 truncate text-right font-sans text-[10px]">{entry.tokenName ?? t('lapi.activityAnon')}</span>
              <span className="text-subtle w-20 shrink-0 text-right font-sans text-[10px]">{new Date(entry.ts).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  const tabButton = (id: PanelTab, icon: MonGlyphId, label: string): ReactNode => (
    <button type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className="ui-pill inline-flex items-center gap-1.5 px-3 py-1 text-xs">
      <MonGlyph id={icon} size={13} />
      {label}
    </button>
  )

  const main = (
    <section className="ui-card border-edge bg-elevated min-w-0 overflow-hidden rounded-xl border @7xl:flex-1">
      <div className="border-edge flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {tabButton('proposals', 'server', pending.length > 0 ? `${t('lapi.tabProposals')} (${pending.length})` : t('lapi.tabProposals'))}
        {tabButton('tokens', 'lock', `${t('lapi.tabTokens')} (${settings.tokens.length})`)}
        {tabButton('docs', 'book', t('lapi.tabDocs'))}
        {tabButton('activity', 'list', t('lapi.tabActivity'))}
        <div className="flex-1" />
        <span className={`truncate text-[11px] ${statusClass}`} title={statusText}>
          {statusText}
        </span>
      </div>
      {tab === 'proposals' ? proposalsView : tab === 'tokens' ? tokensView : tab === 'docs' ? <LocalApiDocs port={settings.port} /> : activityView}
    </section>
  )

  // ─────────────── cột phải ───────────────
  const aside = (
    <aside className="flex min-w-0 flex-col gap-4 @7xl:w-[360px] @7xl:shrink-0">
      <Card icon="link" title={t('lapi.sectionConnect')}>
        <div className="flex flex-col gap-3 p-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-muted w-16 shrink-0 text-xs">{t('lapi.port')}</span>
              <TextInput className="!w-24 !py-1 font-mono" value={portText} inputMode="numeric" onChange={(e) => setPortText(e.target.value)} />
              <Button
                type="button"
                className="px-2 py-1 text-xs"
                disabled={busy || !portValid || portNumber === settings.port}
                onClick={() => void run(() => window.infra.localApi.setPort(portNumber))}
              >
                {t('lapi.applyPort')}
              </Button>
            </div>
            <p className="text-subtle mt-1 pl-[72px] text-[11px] leading-relaxed">{t('lapi.portHint')}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted w-16 shrink-0 text-xs">{t('lapi.baseUrl')}</span>
            <code className="ui-well border-edge bg-input text-content min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-[11px]" title={status.baseUrl}>
              {status.baseUrl}
            </code>
            <CopyButton text={status.baseUrl} label={t('lapi.copy')} icon />
          </div>
          {settings.tokens.length === 0 && (
            <Button type="button" variant="primary" className="w-full !text-xs" disabled={busy} onClick={() => setDialog({ mode: 'create' })}>
              {t('lapi.tokenFirst')}
            </Button>
          )}
        </div>
      </Card>
      <Card icon="shield" title={t('lapi.safetyTitle')}>
        <ul className="flex flex-col gap-1.5 p-3 text-xs">
          {(['lapi.safety1', 'lapi.safety2', 'lapi.safety3', 'lapi.safety4'] as const).map((key) => (
            <li key={key} className="text-muted flex items-start gap-2 leading-snug">
              <MonGlyph id="x" size={12} className="text-danger mt-0.5 shrink-0" />
              {t(key)}
            </li>
          ))}
        </ul>
      </Card>
    </aside>
  )

  return (
    // Xếp hai cột theo bề rộng của CHÍNH tab (container query), không theo cửa sổ
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex flex-col gap-4 p-4">
        {header}
        {error && <div className="border-danger text-danger rounded-md border px-3 py-2 text-xs">{error}</div>}
        {stats}
        <div className="flex flex-col gap-4 @7xl:flex-row @7xl:items-start">
          {main}
          {aside}
        </div>
      </div>

      {dialog && <TokenDialog token={dialog.mode === 'edit' ? dialog.token : undefined} busy={busy} onCancel={() => setDialog(null)} onSubmit={submitToken} />}
      {revoke && (
        <ConfirmModal
          title={t('lapi.tokenRevoke')}
          message={t('lapi.tokenRevokeConfirm', { name: revoke.name })}
          confirmLabel={t('lapi.tokenRevoke')}
          onCancel={() => setRevoke(null)}
          onConfirm={() => {
            const id = revoke.id
            setRevoke(null)
            void run(() => window.infra.localApi.revokeToken(id))
          }}
        />
      )}
      {reject && (
        <ConfirmModal
          title={t('lapi.proposalReject')}
          message={t(reject.kind === 'remove' ? 'lapi.rejectRemoveConfirm' : 'lapi.rejectConfirm', { n: reject.rows.length, name: reject.tokenName })}
          confirmLabel={t('lapi.proposalReject')}
          onCancel={() => setReject(null)}
          onConfirm={() => {
            const id = reject.id
            setReject(null)
            void window.infra.localApi.rejectProposal(id).catch((err: unknown) => setError(ipcErrorText(err)))
          }}
        />
      )}
      {review &&
        (review.kind === 'remove' ? (
          <RemovalReview
            id={review.id}
            onClose={() => setReview(null)}
            onDone={(removed) => {
              setReview(null)
              useToastsStore.getState().push(t('lapi.removeDone', { n: removed }), 'info')
            }}
          />
        ) : (
          <ProposalReview
            id={review.id}
            onClose={() => setReview(null)}
            onDone={(added) => {
              setReview(null)
              useToastsStore.getState().push(t('lapi.reviewDone', { n: added }), 'info')
            }}
          />
        ))}
    </div>
  )
}
