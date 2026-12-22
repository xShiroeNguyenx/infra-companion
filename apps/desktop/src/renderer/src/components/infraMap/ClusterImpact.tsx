import { useState } from 'react'
import type { ClusterImpactRow, ClusterView } from '@infra/shared'
import { useT } from '../../i18n'
import { clusterIcon, clusterName } from './clusterView'

/**
 * "Giả sử hỏng" dạng danh sách theo CỤM: cụm nào có máy hỏng, cụm nào bị kéo theo và bao nhiêu máy.
 * Số liệu đến từ `clusterImpact` (gộp kết quả `impactOf` ở mức máy), nên khớp với banner và sơ đồ
 * từng máy. Bấm một dòng để mở chi tiết cụm đó.
 */
export function ClusterImpact({ view, rows, onSelect }: { view: Pick<ClusterView, 'clusters'>; rows: ClusterImpactRow[]; onSelect: (clusterId: string) => void }) {
  const t = useT()
  const [open, setOpen] = useState(true)
  if (rows.length === 0) return null
  const byId = new Map(view.clusters.map((c) => [c.id, c]))
  return (
    <div className="border-danger/30 bg-danger/5 shrink-0 border-b px-3 py-1.5 text-[12px]" data-cluster-impact>
      <button type="button" className="text-danger flex w-full items-center gap-2 text-left font-medium" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
        {t('imap.impactClusters', { n: rows.length })}
      </button>
      {open && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {rows.map((r) => {
            const c = byId.get(r.clusterId)
            if (!c) return null
            return (
              <li key={r.clusterId}>
                <button type="button" className="hover:bg-danger/10 flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left" onClick={() => onSelect(r.clusterId)}>
                  <span aria-hidden>{clusterIcon(c)}</span>
                  <span className="text-content min-w-0 flex-1 truncate">{clusterName(c, t)}</span>
                  {r.failed > 0 && <span className="text-danger shrink-0 font-semibold">{t('imap.impactFailed', { n: r.failed, total: r.total })}</span>}
                  {r.affected > 0 && (
                    <span className="text-warning shrink-0">
                      {t('imap.impactAffected', { n: r.affected, total: r.total })}
                      {r.depth > 0 ? ` · ${t('imap.impactDepth', { d: r.depth })}` : ''}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
