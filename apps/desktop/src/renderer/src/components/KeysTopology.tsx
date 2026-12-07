import type { ReactNode } from 'react'
import type { HostDto, SshKeyDto } from '@infra/shared'
import { DiagramCaption, DiagramLinks, ServerIcon, type DiagramLink } from './diagram'
import { useT } from '../i18n'

/**
 * Sơ đồ "key nào đang mở cửa host nào": mỗi SSH key bên trái, các host đăng nhập bằng key đó bên
 * phải. Hai câu hỏi mà danh sách key không trả lời được:
 *  · Xoá key này thì những host nào mất đường vào?
 *  · Key nào không còn host nào dùng (xoá được)?
 *
 * Chỉ nói về key LƯU TRONG APP gắn với host qua `keyId`. Host đăng nhập bằng mật khẩu, agent hay
 * tham chiếu secret không có ở đây — con số đó ghi riêng ở dòng dưới sơ đồ để không ai hiểu nhầm
 * là "host không có trong hình = không vào được".
 */

const HOST_ROW = 30
/** Thẻ key cao 46px + khe hở: nhóm ít host vẫn phải đủ chỗ cho thẻ. */
const MIN_GROUP = 56
const PAD_TOP = 34
const PAD_BOTTOM = 10

function KeyGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" className="shrink-0" aria-hidden>
      <circle cx="6.5" cy="10" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.1 10H18M15 10v3M17.5 10v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function KeysTopology({
  keys,
  hosts,
  renderActions
}: {
  keys: readonly SshKeyDto[]
  /** Mọi host; sơ đồ tự lọc những host có `keyId`. */
  hosts: readonly HostDto[]
  renderActions: (key: SshKeyDto) => ReactNode
}) {
  const t = useT()
  let cursor = PAD_TOP
  const groups = keys.map((key) => {
    const users = hosts.filter((host) => host.keyId === key.id).sort((a, b) => a.label.localeCompare(b.label))
    const height = Math.max(MIN_GROUP, users.length * HOST_ROW)
    const top = cursor
    cursor += height
    // Các host xếp giữa khối của key, nên nhóm 1 host thì host nằm ngang hàng với thẻ key
    const firstY = top + (height - users.length * HOST_ROW) / 2 + HOST_ROW / 2
    return { key, users, center: top + height / 2, hostY: (index: number) => firstY + index * HOST_ROW }
  })
  const height = cursor + PAD_BOTTOM

  const links: DiagramLink[] = groups.flatMap((group) =>
    group.users.map((host, index) => ({
      key: `${group.key.id}:${host.id}`,
      y1: group.center,
      y2: group.hostY(index),
      className: 'text-accent link-idle',
      strokeWidth: 1.4
    }))
  )

  return (
    <div className="ui-panel border-edge bg-panel relative flex items-stretch rounded-lg border px-3" style={{ height }}>
      {/* ── key ── */}
      <div className="relative min-w-0 flex-[5]">
        <DiagramCaption>{t('keys.diagKeys')}</DiagramCaption>
        {groups.map((group) => {
          const unused = group.users.length === 0
          return (
            <div key={group.key.id} className="absolute inset-x-0 -translate-y-1/2" style={{ top: group.center }}>
              <div className={`bg-input flex h-[46px] min-w-0 items-center gap-2 rounded-md border px-3 ${unused ? 'border-edge border-dashed' : 'border-accent/60'}`}>
                <span className={unused ? 'text-subtle' : 'text-accent-fg'}>
                  <KeyGlyph />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="text-content truncate text-xs font-medium" title={group.key.label}>
                    {group.key.label}
                  </div>
                  <div className="text-subtle truncate font-mono text-[10px]">
                    {group.key.keyType}
                    {group.key.hasPassphrase ? ' · passphrase' : ''} · <span className={unused ? 'text-warning' : ''}>{unused ? t('keys.unused') : t('keys.usedBy', { n: group.users.length })}</span>
                  </div>
                </div>
                {renderActions(group.key)}
              </div>
            </div>
          )
        })}
      </div>

      {/* ── đường nối ── */}
      <div className="relative min-w-16 flex-1">
        <DiagramLinks height={height} links={links} />
      </div>

      {/* ── host ── */}
      <div className="relative w-60 shrink-0">
        <DiagramCaption>{t('keys.diagHosts')}</DiagramCaption>
        {groups.flatMap((group) =>
          group.users.map((host, index) => (
            <div key={`${group.key.id}:${host.id}`} className="absolute inset-x-0 -translate-y-1/2" style={{ top: group.hostY(index) }}>
              <div className="bg-elevated border-edge-strong text-muted flex h-[24px] items-center gap-1.5 rounded border px-2">
                <ServerIcon live={false} size={14} />
                <span className="text-content min-w-0 flex-1 truncate text-[11px]" title={host.label}>
                  {host.label}
                </span>
                {host.authType === 'key+password' && <span className="text-subtle shrink-0 text-[9px]">{t('keys.plusPassword')}</span>}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
