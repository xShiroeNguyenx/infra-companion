import { useEffect, useMemo, useRef, useState } from 'react'
import type { GroupDto, HostDto } from '@infra/shared'
import { useT } from '../i18n'
import { Button } from './ui'

interface Section {
  key: string
  name: string
  hosts: HostDto[]
}

/** Tên nhóm đầy đủ "Cha › Con", chống vòng lặp parentId hỏng. */
function groupPath(id: string, byId: ReadonlyMap<string, GroupDto>): string {
  const names: string[] = []
  const seen = new Set<string>()
  for (let cur = byId.get(id); cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
    seen.add(cur.id)
    names.unshift(cur.name)
  }
  return names.join(' › ')
}

/**
 * Hộp chọn NHIỀU máy: có ô tìm, gom theo nhóm, tick cả nhóm một lần, "chọn các máy đang hiện".
 * Mặc định không chọn gì — việc chọn là của người dùng, hộp này không tự tick.
 */
export function MultiHostPicker({
  hosts,
  groups,
  picked,
  onChange,
  disabled
}: {
  hosts: readonly HostDto[]
  groups: readonly GroupDto[]
  picked: ReadonlySet<string>
  onChange: (next: Set<string>) => void
  disabled?: boolean
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const boxRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    const down = (e: PointerEvent): void => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  const sections = useMemo<Section[]>(() => {
    const byId = new Map(groups.map((g) => [g.id, g]))
    const needle = q.trim().toLowerCase()
    const map = new Map<string, Section>()
    for (const h of hosts) {
      const gname = h.groupId ? groupPath(h.groupId, byId) : ''
      if (needle && !`${h.label} ${gname}`.toLowerCase().includes(needle)) continue
      const key = h.groupId ?? '__none'
      let s = map.get(key)
      if (!s) {
        s = { key, name: gname || t('inv.f.noGroup'), hosts: [] }
        map.set(key, s)
      }
      s.hosts.push(h)
    }
    const list = [...map.values()]
    for (const s of list) s.hosts.sort((a, b) => a.label.localeCompare(b.label))
    list.sort((a, b) => (a.key === '__none' ? 1 : b.key === '__none' ? -1 : a.name.localeCompare(b.name)))
    return list
  }, [hosts, groups, q, t])

  const visible = useMemo(() => sections.flatMap((s) => s.hosts.map((h) => h.id)), [sections])
  const count = hosts.reduce((n, h) => n + (picked.has(h.id) ? 1 : 0), 0)

  const setMany = (ids: readonly string[], on: boolean): void => {
    const next = new Set(picked)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    onChange(next)
  }

  return (
    <div className="relative" ref={boxRef}>
      <Button type="button" className="!px-2 !py-1 !text-xs" onClick={() => setOpen((v) => !v)} disabled={disabled}>
        {count === 0 ? t('mhp.choose') : t('inv.hostsPicked', { n: count })} ▾
      </Button>
      {open && (
        <div
          className="ui-menu border-edge bg-elevated absolute top-full right-0 z-20 mt-1 flex w-80 flex-col overflow-hidden rounded border shadow-xl"
          style={{ maxHeight: 'min(70vh, 460px)' }}
        >
          <div className="border-edge border-b p-2">
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('mhp.search')}
              className="border-edge bg-base text-content w-full rounded border px-2 py-1 text-xs outline-none"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {sections.length === 0 && <div className="text-subtle px-2 py-4 text-center text-xs">{t('mhp.noMatch')}</div>}
            {sections.map((s) => {
              const ids = s.hosts.map((h) => h.id)
              const on = ids.filter((id) => picked.has(id)).length
              return (
                <div key={s.key} className="mb-1">
                  <label className="bg-hover/60 flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11px] font-medium">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={on === ids.length}
                      ref={(el) => {
                        if (el) el.indeterminate = on > 0 && on < ids.length
                      }}
                      onChange={() => setMany(ids, on !== ids.length)}
                    />
                    <span className="text-content min-w-0 flex-1 truncate">{s.name}</span>
                    <span className="text-subtle tabular-nums">
                      {on}/{ids.length}
                    </span>
                  </label>
                  {s.hosts.map((h) => (
                    <label key={h.id} className="hover:bg-hover flex cursor-pointer items-center gap-2 rounded py-1 pr-2 pl-6 text-xs">
                      <input type="checkbox" className="accent-accent" checked={picked.has(h.id)} onChange={() => setMany([h.id], !picked.has(h.id))} />
                      <span className="text-content min-w-0 flex-1 truncate">{h.label}</span>
                    </label>
                  ))}
                </div>
              )
            })}
          </div>
          <div className="border-edge flex items-center justify-between gap-2 border-t px-2 py-1.5 text-[11px]">
            <span className="text-subtle">{t('mhp.count', { n: count, total: hosts.length })}</span>
            <span className="flex gap-3">
              <button type="button" className="text-accent hover:text-content" disabled={visible.length === 0} onClick={() => setMany(visible, true)}>
                {q.trim() ? t('mhp.selectShown') : t('clientImport.selectAll')}
              </button>
              <button type="button" className="text-subtle hover:text-content" disabled={count === 0} onClick={() => onChange(new Set())}>
                {t('clientImport.selectNone')}
              </button>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
