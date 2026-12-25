import { useEffect, useMemo, useState } from 'react'
import type { HostProposalAuth, HostProposalDetailDto } from '@infra/shared'
import { Button, Modal, Select } from '../ui'
import { useT } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { ipcErrorText } from '../../lib/mcpView'

/**
 * Hộp duyệt MỘT đề xuất host: tick từng dòng (mặc định tick mọi host mới, bỏ tick host trùng), chọn
 * nhóm, cách đăng nhập (key trong vault — đề xuất không bao giờ mang credential) và jump host, rồi
 * lưu cả lượt trong một transaction ở main.
 */
export function ProposalReview({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (added: number) => void }) {
  const t = useT()
  const groups = useDataStore((s) => s.groups)
  const keys = useDataStore((s) => s.keys)
  const hosts = useDataStore((s) => s.hosts)
  const [detail, setDetail] = useState<HostProposalDetailDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [groupId, setGroupId] = useState('')
  const [useSuggested, setUseSuggested] = useState(true)
  const [auth, setAuth] = useState('inherit')
  const [jumpHostId, setJumpHostId] = useState('')
  const [usePluginPasswords, setUsePluginPasswords] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    window.infra.localApi
      .proposal(id)
      .then((next) => {
        if (!alive) return
        if (!next) {
          setError(t('lapi.reviewGone'))
          return
        }
        setDetail(next)
        // Bỏ tick sẵn host trùng và host CÙNG TÊN khác địa chỉ (có thể là máy giả mạo một máy quen)
        setSelected(new Set(next.rows.filter((row) => !row.duplicateOf && !row.sameLabelAs).map((row) => row.index)))
      })
      .catch((err: unknown) => alive && setError(ipcErrorText(err)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const groupName = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const sshHosts = useMemo(() => hosts.filter((h) => h.protocol === 'ssh').sort((a, b) => a.label.localeCompare(b.label)), [hosts])
  const sortedGroups = useMemo(() => [...groups].sort((a, b) => a.name.localeCompare(b.name)), [groups])

  const rows = detail?.rows ?? []
  const dupSelected = rows.filter((row) => row.duplicateOf && selected.has(row.index)).length
  const sameLabelSelected = rows.filter((row) => row.sameLabelAs && selected.has(row.index)).length
  const pending = detail?.status === 'pending'

  const toggle = (index: number): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })

  const accept = async (): Promise<void> => {
    if (!detail) return
    setBusy(true)
    setError(null)
    const authInput: HostProposalAuth =
      auth === 'password' ? { type: 'password' } : auth === 'agent' ? { type: 'agent' } : auth.startsWith('key:') ? { type: 'key', keyId: auth.slice(4) } : { type: 'inherit' }
    try {
      const result = await window.infra.localApi.acceptProposal({
        id: detail.id,
        rows: [...selected],
        groupId: groupId || null,
        useSuggestedGroups: useSuggested,
        auth: authInput,
        jumpHostId: jumpHostId || null,
        usePluginPasswords
      })
      await useDataStore.getState().refreshAll()
      onDone(result.added)
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const footer = detail && pending && (
    <div className="flex flex-wrap items-center gap-2">
      {(dupSelected > 0 || sameLabelSelected > 0) && (
        <span className="text-warning min-w-0 flex-1 text-[11px]">
          {[dupSelected > 0 ? t('lapi.reviewDupWarn', { n: dupSelected }) : null, sameLabelSelected > 0 ? t('lapi.reviewSameLabelWarn', { n: sameLabelSelected }) : null].filter(Boolean).join(' ')}
        </span>
      )}
      <div className="ml-auto flex gap-2">
        <Button type="button" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="primary" disabled={busy || selected.size === 0} onClick={() => void accept()}>
          {t('lapi.reviewAccept', { n: selected.size })}
        </Button>
      </div>
    </div>
  )

  return (
    <Modal title={t('lapi.reviewTitle')} onClose={onClose} closeOnBackdrop={false} width="w-[min(1100px,92vw)]" footer={footer || undefined}>
      {error && <div className="border-danger text-danger mb-3 rounded-md border px-3 py-2 text-xs">{error}</div>}
      {!detail ? (
        !error && <div className="text-muted p-4 text-sm">…</div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-content text-sm leading-relaxed">
            {t(detail.origin === 'plugin' ? 'lapi.reviewIntroPlugin' : 'lapi.reviewIntro', { name: detail.tokenName, n: rows.length })}
            {detail.source && <span className="text-muted"> · {t('lapi.proposalSource', { source: detail.source })}</span>}
          </p>
          {detail.note && <p className="text-muted border-edge rounded-md border px-3 py-2 text-xs">{detail.note}</p>}

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="ui-pill px-2.5 py-1 text-[11px]" onClick={() => setSelected(new Set(rows.map((r) => r.index)))}>
              {t('lapi.selectAll')}
            </button>
            <button type="button" className="ui-pill px-2.5 py-1 text-[11px]" onClick={() => setSelected(new Set(rows.filter((r) => !r.duplicateOf && !r.sameLabelAs).map((r) => r.index)))}>
              {t('lapi.selectNew')}
            </button>
            <button type="button" className="ui-pill px-2.5 py-1 text-[11px]" onClick={() => setSelected(new Set())}>
              {t('lapi.selectNone')}
            </button>
            <span className="text-subtle ml-auto text-[11px]">{t('lapi.reviewCount', { n: selected.size, total: rows.length })}</span>
          </div>

          <div className="border-edge max-h-[45vh] overflow-auto rounded-lg border">
            <table className="w-full text-left text-xs">
              <thead className="bg-panel text-muted sticky top-0 text-[11px]">
                <tr>
                  <th className="w-8 px-2 py-1.5" />
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colHost')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colAddress')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colUser')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colGroup')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colTags')}</th>
                  <th className="px-2 py-1.5 font-medium">{t('lapi.colState')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.index}
                    className={`border-edge/70 hover:bg-hover/60 cursor-pointer border-t ${selected.has(row.index) ? '' : 'opacity-60'}`}
                    onClick={() => pending && toggle(row.index)}
                  >
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        className="accent-accent"
                        disabled={!pending}
                        checked={selected.has(row.index)}
                        onChange={() => toggle(row.index)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={row.label}
                      />
                    </td>
                    <td className="text-content px-2 py-1.5 font-medium">{row.label}</td>
                    <td className="text-content px-2 py-1.5 font-mono text-[11px]">
                      {row.hostname}:{row.port}
                      {row.protocol !== 'ssh' && <span className="text-subtle ml-1.5 uppercase">{row.protocol}</span>}
                    </td>
                    <td className="text-muted px-2 py-1.5 font-mono text-[11px]">
                      {row.username ?? '—'}
                      {row.hasPassword && (
                        <span className={`ml-1.5 rounded border px-1 py-px font-sans text-[10px] ${usePluginPasswords ? 'border-accent/50 text-accent' : 'border-edge-strong text-subtle line-through'}`}>
                          {t('lapi.hasPassword')}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {row.group ? (
                        row.groupId ? (
                          <span className="text-content">{groupName.get(row.groupId) ?? row.group}</span>
                        ) : (
                          <span className="text-subtle">{t('lapi.groupNoMatch', { name: row.group })}</span>
                        )
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                    <td className="text-muted px-2 py-1.5 text-[11px]">{row.tags.join(', ') || '—'}</td>
                    <td className="px-2 py-1.5 text-[11px]">
                      {row.duplicateOf ? (
                        <span className="text-warning">{t('lapi.dupOf', { label: row.duplicateOf.label })}</span>
                      ) : row.sameLabelAs ? (
                        <span className="text-danger" title={t('lapi.sameLabelHint')}>
                          {t('lapi.sameLabelAs', { label: row.sameLabelAs.label, hostname: row.sameLabelAs.hostname })}
                        </span>
                      ) : (
                        <span className="text-success">{t('lapi.rowNew')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pending && (
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block">
                <span className="text-muted mb-1 block text-[11px] font-medium tracking-wide uppercase">{t('lapi.optGroup')}</span>
                <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                  <option value="">{t('lapi.optGroupNone')}</option>
                  {sortedGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
                <span className="text-muted mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug">
                  <input type="checkbox" className="accent-accent mt-0.5" checked={useSuggested} onChange={(e) => setUseSuggested(e.target.checked)} />
                  {t('lapi.optUseSuggested')}
                </span>
              </label>
              <label className="block">
                <span className="text-muted mb-1 block text-[11px] font-medium tracking-wide uppercase">{t('lapi.optAuth')}</span>
                <Select value={auth} onChange={(e) => setAuth(e.target.value)}>
                  <option value="inherit">{t('lapi.authInherit')}</option>
                  <option value="password">{t('lapi.authPassword')}</option>
                  <option value="agent">{t('lapi.authAgent')}</option>
                  {keys.map((key) => (
                    <option key={key.id} value={`key:${key.id}`}>
                      {t('lapi.authKey', { name: key.label })}
                    </option>
                  ))}
                </Select>
                <span className="text-subtle mt-1.5 block text-[11px] leading-snug">{t('lapi.authHint')}</span>
                {(detail.passwords ?? 0) > 0 && (
                  <span className="text-muted mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug" title={t('lapi.usePluginPasswordsHint')}>
                    <input type="checkbox" className="accent-accent mt-0.5" checked={usePluginPasswords} onChange={(e) => setUsePluginPasswords(e.target.checked)} />
                    {t('lapi.usePluginPasswords', { n: detail.passwords ?? 0 })}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-muted mb-1 block text-[11px] font-medium tracking-wide uppercase">{t('lapi.optJump')}</span>
                <Select value={jumpHostId} onChange={(e) => setJumpHostId(e.target.value)}>
                  <option value="">{t('lapi.jumpNone')}</option>
                  {sshHosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.label}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
