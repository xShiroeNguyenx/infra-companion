import { useState } from 'react'
import { foldSearchText, type OfficeRoom } from '@infra/shared'
import { useT } from '../../i18n'
import { Surface } from '../surface'

/** Cột nhóm bên trái phòng: tìm và chọn nhanh một nhóm khi phòng có nhiều dãy bàn. */
export function OfficeGroupList({
  rooms,
  colorOf,
  picked,
  onPick
}: {
  readonly rooms: readonly OfficeRoom[]
  readonly colorOf: (index: number) => string
  readonly picked: string | null
  readonly onPick: (key: string) => void
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const needle = foldSearchText(query.trim())
  const rows = rooms
    .map((room, index) => ({ room, key: room.groupId ?? '', name: room.name || t('office.ungrouped'), color: colorOf(index) }))
    // Gõ tên máy cũng ra nhóm chứa nó
    .filter((r) => needle === '' || foldSearchText(r.name).includes(needle) || r.room.desks.some((d) => foldSearchText(d.host.label).includes(needle)))
  return (
    <Surface as="aside" className="flex h-full min-h-0 min-w-0 flex-col">
      <header className="ui-card-head px-3 py-1.5">
        <span className="text-content text-xs font-medium">{t('office.groupsTitle')}</span>
      </header>
      <div className="p-2 pb-1">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('office.groupsSearch')}
          aria-label={t('office.groupsSearch')}
          className="ui-input border-edge bg-input text-content placeholder:text-subtle w-full rounded border px-2 py-1 text-xs outline-none focus:border-[var(--c-accent)]"
        />
      </div>
      <div className="relative min-h-0 flex-1">
        <ul className="absolute inset-0 overflow-y-auto p-2 pt-1">
          {rows.map(({ room, key, name, color }) => {
            const alert = room.desks.some((d) => d.alert === 'critical') ? 'bg-danger' : room.desks.some((d) => d.alert) ? 'bg-warning' : null
            const on = picked === key
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onPick(key)}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-left text-xs ${on ? 'border-accent bg-accent-soft/50 text-content' : 'text-muted hover:bg-hover hover:text-content border-transparent'}`}
                >
                  <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: color }} />
                  <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                  </span>
                  {alert && <span aria-label={t('office.statAlerts')} className={`size-1.5 shrink-0 rounded-full ${alert}`} />}
                  {room.people > 0 && <span className="bg-success size-1.5 shrink-0 rounded-full" title={t('office.hubBusy', { n: room.people })} />}
                  <span className="text-subtle shrink-0 tabular-nums">{room.desks.length}</span>
                </button>
              </li>
            )
          })}
          {rows.length === 0 && <li className="text-subtle px-2 py-3 text-center text-xs">{t('office.groupsNone')}</li>}
        </ul>
      </div>
    </Surface>
  )
}
