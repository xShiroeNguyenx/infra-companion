import { useEffect, useState } from 'react'
import type { HostProposalDetailDto } from '@infra/shared'
import { Button, ConfirmModal, Modal } from '../ui'
import { useT } from '../../i18n'
import { useDataStore } from '../../stores/data'
import { ipcErrorText } from '../../lib/mcpView'

/**
 * Hộp duyệt một đề xuất GỠ host của plugin. Plugin chỉ đề xuất được host do chính nó thêm; main kiểm
 * lại lúc mở hộp (cột tình trạng) và lúc bấm gỡ. Mỗi dòng ghi rõ cái gì mất theo (tunnel, cặp
 * replication, host đang dùng nó làm jump host) và bấm gỡ phải xác nhận thêm một lần.
 */
export function RemovalReview({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (removed: number) => void }) {
  const t = useT()
  const [detail, setDetail] = useState<HostProposalDetailDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [confirming, setConfirming] = useState(false)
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
        // Tick sẵn chỉ dòng còn gỡ được: host còn đó và vẫn do plugin này thêm
        setSelected(new Set(next.rows.filter((row) => row.removal?.exists && row.removal.owned).map((row) => row.index)))
      })
      .catch((err: unknown) => alive && setError(ipcErrorText(err)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const rows = detail?.rows ?? []
  const pending = detail?.status === 'pending'
  const removable = (index: number): boolean => {
    const removal = rows.find((row) => row.index === index)?.removal
    return Boolean(removal?.exists && removal.owned)
  }

  const toggle = (index: number): void => {
    if (!removable(index)) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const accept = async (): Promise<void> => {
    if (!detail) return
    setConfirming(false)
    setBusy(true)
    setError(null)
    try {
      const result = await window.infra.localApi.acceptRemoval({ id: detail.id, rows: [...selected] })
      await useDataStore.getState().refreshAll()
      onDone(result.removed)
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(false)
    }
  }

  const tunnels = rows.filter((row) => selected.has(row.index)).reduce((sum, row) => sum + (row.removal?.tunnels ?? 0), 0)

  const footer = detail && pending && (
    <div className="flex flex-wrap items-center gap-2">
      {tunnels > 0 && <span className="text-warning min-w-0 flex-1 text-[11px]">{t('lapi.removeTunnelsWarn', { n: tunnels })}</span>}
      <div className="ml-auto flex gap-2">
        <Button type="button" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="danger" disabled={busy || selected.size === 0} onClick={() => setConfirming(true)}>
          {t('lapi.removeAccept', { n: selected.size })}
        </Button>
      </div>
    </div>
  )

  const stateCell = (row: HostProposalDetailDto['rows'][number]) => {
    const removal = row.removal
    if (!removal || !removal.exists) return <span className="text-subtle">{t('lapi.removeGone')}</span>
    if (!removal.owned) return <span className="text-warning">{t('lapi.removeNotOwned')}</span>
    const parts = [
      removal.tunnels > 0 ? t('lapi.removeTunnels', { n: removal.tunnels }) : null,
      removal.replPairs > 0 ? t('lapi.removeRepl', { n: removal.replPairs }) : null,
      removal.jumpFor.length > 0 ? t('lapi.removeJumpFor', { names: removal.jumpFor.slice(0, 3).join(', ') + (removal.jumpFor.length > 3 ? '…' : '') }) : null
    ].filter(Boolean)
    return parts.length > 0 ? <span className="text-warning">{parts.join(' · ')}</span> : <span className="text-muted">{t('lapi.removeNothingElse')}</span>
  }

  return (
    <Modal title={t('lapi.removeTitle')} onClose={onClose} closeOnBackdrop={false} width="w-[min(980px,92vw)]" footer={footer || undefined}>
      {error && <div className="border-danger text-danger mb-3 rounded-md border px-3 py-2 text-xs">{error}</div>}
      {!detail ? (
        !error && <div className="text-muted p-4 text-sm">…</div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-content text-sm leading-relaxed">{t('lapi.removeIntro', { name: detail.tokenName, n: rows.length })}</p>
          {detail.note && <p className="text-muted border-edge rounded-md border px-3 py-2 text-xs">{detail.note}</p>}
          <div className="flex items-center">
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
                  <th className="px-2 py-1.5 font-medium">{t('lapi.removeColImpact')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const can = pending && removable(row.index)
                  return (
                    <tr
                      key={row.index}
                      className={`border-edge/70 border-t ${can ? 'hover:bg-hover/60 cursor-pointer' : ''} ${selected.has(row.index) ? '' : 'opacity-60'}`}
                      onClick={() => can && toggle(row.index)}
                    >
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          className="accent-danger"
                          disabled={!can}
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
                      <td className="text-muted px-2 py-1.5 font-mono text-[11px]">{row.username ?? '—'}</td>
                      <td className="px-2 py-1.5 text-[11px]">{stateCell(row)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-subtle text-[11px] leading-relaxed">{t('lapi.removeHint')}</p>
        </div>
      )}
      {confirming && detail && (
        <ConfirmModal
          title={t('lapi.removeTitle')}
          message={t('lapi.removeConfirm', { n: selected.size, name: detail.tokenName })}
          confirmLabel={t('lapi.removeAccept', { n: selected.size })}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void accept()}
        />
      )}
    </Modal>
  )
}
