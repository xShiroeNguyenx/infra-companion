import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  officeIslandBlocks,
  officeRoomLayout,
  OFFICE_ROOM_SEATS,
  type OfficeActor,
  type OfficeActorKind,
  type OfficeDesk,
  type OfficeRoom
} from '@infra/shared'
import { useT } from '../../i18n'
// `?inline` ép thành data URI: bản đóng gói nạp renderer qua `file://` mà CSP là `img-src 'self' data:`
import aiUrl from '../../assets/office/room/ai.webp?inline'
import bushUrl from '../../assets/office/room/bush.webp?inline'
import chairUrl from '../../assets/office/room/chair.webp?inline'
import coffeeUrl from '../../assets/office/room/coffee.webp?inline'
import deskLeftUrl from '../../assets/office/room/desk-left.webp?inline'
import deskMidUrl from '../../assets/office/room/desk-mid.webp?inline'
import deskRightUrl from '../../assets/office/room/desk-right.webp?inline'
import lampUrl from '../../assets/office/room/lamp.webp?inline'
import monitorUrl from '../../assets/office/room/monitor.webp?inline'
import monsteraUrl from '../../assets/office/room/monstera.webp?inline'
import planterUrl from '../../assets/office/room/planter.webp?inline'
import shelfRightUrl from '../../assets/office/room/shelf-right.webp?inline'
import shelfUrl from '../../assets/office/room/shelf.webp?inline'
import sofaUrl from '../../assets/office/room/sofa.webp?inline'
import succulentUrl from '../../assets/office/room/succulent.webp?inline'
import windowUrl from '../../assets/office/room/window.webp?inline'
import youUrl from '../../assets/office/room/you.webp?inline'

/**
 * Ảnh khai MỘT lần trong stylesheet rồi mọi bàn dùng chung lớp CSS: 60 cái ghế là một ảnh giải nén
 * một lần. Đặt data URI thẳng vào từng phần tử thì mỗi phần tử giữ (và giải nén) một bản riêng.
 */
const SPRITES = {
  ai: aiUrl,
  bush: bushUrl,
  chair: chairUrl,
  coffee: coffeeUrl,
  deskl: deskLeftUrl,
  deskm: deskMidUrl,
  deskr: deskRightUrl,
  lamp: lampUrl,
  monitor: monitorUrl,
  monstera: monsteraUrl,
  planter: planterUrl,
  shelf: shelfUrl,
  shelfr: shelfRightUrl,
  sofa: sofaUrl,
  succulent: succulentUrl,
  window: windowUrl,
  you: youUrl
}
type SpriteName = keyof typeof SPRITES
const SPRITE_CSS = Object.entries(SPRITES)
  .map(([name, url]) => `.ofr-${name}{background-image:url(${url})}`)
  .join('')

const TAG_COLOR: Record<OfficeActorKind, string> = { you: '#22d3ee', ai: '#e879f9', job: '#2dd4bf' }
const CRITICAL = '#f43f5e'
const WARNING = '#f59e0b'

/** Bỏ mặt cửa sổ quá lâu thì ngừng cử động (cùng lý do với nhân vật 3D: không ai nhìn mà vẫn tốn GPU). */
const AWAY_MS = 10_000
const ZOOMS = [1, 1.25, 1.5, 2] as const

function useWindowAway(): boolean {
  const [away, setAway] = useState(false)
  useEffect(() => {
    let timer: number | undefined
    const leave = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setAway(true), AWAY_MS)
    }
    const back = (): void => {
      window.clearTimeout(timer)
      setAway(false)
    }
    // Rê chuột qua khi cửa sổ không có focus: có người nhìn, nhưng rồi vẫn phải ngừng lại
    const move = (): void => {
      if (document.hasFocus()) return
      back()
      leave()
    }
    if (!document.hasFocus()) leave()
    window.addEventListener('blur', leave)
    window.addEventListener('focus', back)
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', back)
      window.removeEventListener('pointermove', move)
    }
  }, [])
  return away
}

function Sprite({ name, x, y, w, h, className = '', style }: { name: SpriteName; x: number; y: number; w: number; h: number; className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={`ofr ofr-${name} ${className}`} style={{ left: x, top: y, width: w, height: h, ...style }} />
}

/** Màu mặt màn hình của một máy; null = máy rảnh, màn hình tắt. Cảnh báo luôn thắng "đang có người". */
function screenColor(desk: OfficeDesk, offline: boolean): string | null {
  if (desk.alert === 'critical') return CRITICAL
  if (desk.alert === 'warning') return WARNING
  if (offline) return null
  if (desk.actors.some((a) => a.state === 'error')) return CRITICAL
  const kind = sitting(desk) ?? desk.actors[0]?.kind
  return kind ? TAG_COLOR[kind] : null
}

/** Ai ngồi ghế. AI chỉ ghé khoảng 20 giây nên được ngồi trước; phiên của bạn vẫn còn nhãn. Job thì không có hình người. */
function sitting(desk: OfficeDesk): 'you' | 'ai' | null {
  if (desk.actors.some((a) => a.kind === 'ai')) return 'ai'
  return desk.actors.some((a) => a.kind === 'you') ? 'you' : null
}

interface SceneProps {
  rooms: OfficeRoom[]
  lobby: OfficeActor[]
  selected: string | null
  groupFilter: string | null
  animate: boolean
  /** false = kiểm tra kết nối báo máy không trả lời; undefined = không biết. */
  onlineOf: (hostId: string) => boolean | undefined
  onPickGroup: (key: string) => void
  onPickHost: (hostId: string) => void
  describe: (actor: OfficeActor) => string
  /** Đang ẩn hai cột bên để phòng chiếm hết bề ngang. */
  wide: boolean
  onWide: () => void
}

/**
 * Văn phòng nhìn từ phía sau: mỗi nhóm host là một dãy bàn, mỗi máy là một màn hình, ai đang làm việc
 * ở máy nào thì ngồi vào ghế máy đó. Toạ độ tính sẵn bằng hàm thuần `officeRoomLayout`, cả phòng vẽ ở
 * cỡ thiết kế rồi co theo bề ngang khung.
 *
 * Phòng luôn là ban đêm ở mọi theme: ảnh được vẽ với ánh sáng đó, đổi nền sáng là lệch hết.
 * Chuyển động chỉ là transform / opacity và chỉ có ở máy ĐANG CÓ VIỆC hoặc đang báo động.
 */
export function OfficeRoomScene({ rooms, lobby, selected, groupFilter, animate, onlineOf, onPickGroup, onPickHost, describe, wide, onWide }: SceneProps) {
  const t = useT()
  const away = useWindowAway()
  const boxRef = useRef<HTMLDivElement>(null)
  const [boxW, setBoxW] = useState(0)
  const [zoom, setZoom] = useState(0)
  const seatKey = rooms.map((r) => Math.min(OFFICE_ROOM_SEATS, r.desks.length)).join(',')
  const layout = useMemo(() => officeRoomLayout(seatKey === '' ? [] : seatKey.split(',').map(Number)), [seatKey])

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setBoxW(el.clientWidth))
    observer.observe(el)
    setBoxW(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const fit = Math.min(1.25, boxW / layout.width)
  const scale = fit * ZOOMS[zoom]!
  // Phòng nhiều nhóm bị co nhỏ thì chữ phóng ngược lại, để tên nhóm không xuống dưới ~11px
  const text = Math.min(1.6, Math.max(1, 0.92 / Math.max(scale, 0.1)))
  const wallH = layout.wallHeight

  return (
    <div className="ofr-room relative overflow-hidden rounded-md">
      <style>{SPRITE_CSS}</style>
      <div ref={boxRef} className="overflow-auto" style={{ height: boxW > 0 ? layout.height * fit : 420 }}>
        {boxW > 0 && (
          <div className="relative mx-auto" style={{ width: layout.width * scale, height: layout.height * scale }}>
            <div
              className="ofr-stage absolute top-0 left-0"
              data-still={!animate || away ? '' : undefined}
              style={{ width: layout.width, height: layout.height, transform: `scale(${scale})`, transformOrigin: '0 0', ['--ofr-text' as string]: text }}
            >
              {/* ── tường, cửa sổ, góc nghỉ ── */}
              <Sprite name="window" x={120} y={0} w={layout.width - 240} h={wallH} style={{ backgroundSize: 'cover', backgroundPosition: '50% 12%' }} />
              <Sprite name="shelf" x={0} y={0} w={124} h={wallH} style={{ backgroundSize: '100% auto', backgroundPosition: '0 0' }} />
              <Sprite name="shelfr" x={layout.width - 124} y={0} w={124} h={wallH} style={{ backgroundSize: '100% auto', backgroundPosition: '0 0' }} />
              <span aria-hidden className="ofr-base" style={{ top: wallH - 8, width: layout.width }} />
              <Sprite name="monstera" x={150} y={wallH - 126} w={92} h={143} />
              <Sprite name="sofa" x={layout.width / 2 - 206} y={wallH - 122} w={172} h={143} />
              <Sprite name="coffee" x={layout.width / 2 + 58} y={wallH - 124} w={138} h={143} />
              <Sprite name="bush" x={layout.width - 236} y={wallH - 76} w={74} h={91} />
              {/* AI gọi tool cấp fleet (không gắn máy nào): ngồi ở góc nghỉ */}
              {lobby.length > 0 && (
                <div className="ofr-lobby" style={{ left: layout.width / 2 - 206, top: wallH - 154 }}>
                  {lobby.slice(0, 3).map((actor) => (
                    <span key={actor.id} className="ofr-tag" style={{ background: actor.state === 'error' ? CRITICAL : TAG_COLOR[actor.kind] }} title={describe(actor)}>
                      {actor.name}
                      {actor.tool ? ` · ${actor.tool}` : ''}
                    </span>
                  ))}
                </div>
              )}

              {/* ── cuối phòng ── */}
              <Sprite name="planter" x={18} y={layout.height - 84} w={134} h={72} />
              <Sprite name="planter" x={layout.width - 152} y={layout.height - 84} w={134} h={72} />

              {layout.desks.map((spot, i) => {
                const room = rooms[i]
                if (!room) return null
                const key = room.groupId ?? ''
                const drawn = officeIslandBlocks(room.desks, OFFICE_ROOM_SEATS)
                const picked = groupFilter === key
                const alert = room.desks.some((d) => d.alert === 'critical') ? CRITICAL : room.desks.some((d) => d.alert === 'warning') ? WARNING : null
                const name = room.name || t('office.ungrouped')
                const { x, y, width: w } = spot
                return (
                  <div key={key} className="absolute" style={{ left: x, top: y, width: w, height: 98 }}>
                    <button
                      type="button"
                      className="ofr-area"
                      data-picked={picked ? '' : undefined}
                      aria-pressed={picked}
                      aria-label={`${name} · ${t('office.islandHosts', { n: room.desks.length })}`}
                      onClick={() => onPickGroup(key)}
                    />
                    <span aria-hidden className="ofr-shadow" />
                    <Sprite name="deskl" x={0} y={0} w={44.9} h={66.2} />
                    <Sprite name="deskm" x={44.4} y={0} w={w - 82} h={66.2} />
                    <Sprite name="deskr" x={w - 38.1} y={0} w={38.1} h={66.2} />
                    <Sprite name="lamp" x={2} y={-9} w={17} h={27} />
                    <Sprite name="succulent" x={w - 17} y={-4} w={13} h={23} />

                    {drawn.map((desk, k) => {
                      const cx = w / 2 + (k - (drawn.length - 1) / 2) * layout.slot
                      const offline = onlineOf(desk.host.id) === false
                      const color = screenColor(desk, offline)
                      const who = sitting(desk)
                      const busy = desk.actors.length > 0
                      const waiting = busy && desk.actors.every((a) => a.state === 'waiting')
                      const kinds = (['you', 'ai', 'job'] as const).filter((kind) => desk.actors.some((a) => a.kind === kind))
                      const tip = [
                        desk.host.label,
                        desk.alert ? t(desk.alert === 'critical' ? 'office.hostCritical' : 'office.hostWarning') : offline ? t('office.hostOffline') : '',
                        ...desk.actors.map(describe)
                      ].filter(Boolean)
                      return (
                        <button
                          key={desk.host.id}
                          type="button"
                          className="ofr-seat"
                          data-office-seat={desk.host.id}
                          data-picked={selected === desk.host.id ? '' : undefined}
                          aria-pressed={selected === desk.host.id}
                          aria-label={tip.join(' · ')}
                          title={tip.join('\n')}
                          style={{ left: cx - layout.slot / 2, width: layout.slot, zIndex: busy ? 2 : 1 }}
                          onClick={() => onPickHost(desk.host.id)}
                        >
                          <Sprite name="monitor" x={layout.slot / 2 - 29} y={19} w={58} h={44.8} style={offline ? { filter: 'grayscale(1) brightness(0.7)' } : undefined} />
                          {color ? (
                            <span
                              aria-hidden
                              className={`ofr-screen ${desk.alert || busy ? 'ofr-pulse' : ''}`}
                              style={{ left: layout.slot / 2 - 27.6, background: color, boxShadow: `0 0 10px ${color}` }}
                            />
                          ) : (
                            offline && (
                              <span aria-hidden className="ofr-screen ofr-off" style={{ left: layout.slot / 2 - 27.6 }}>
                                ✕
                              </span>
                            )
                          )}
                          <Sprite
                            name={who ?? 'chair'}
                            className={who && !waiting ? 'ofr-bob' : ''}
                            x={layout.slot / 2 - 27.3}
                            y={who === 'ai' ? 34.6 : 39.8}
                            w={54.7}
                            h={who === 'ai' ? 96.3 : 91.1}
                            style={waiting ? { opacity: 0.6 } : undefined}
                          />
                          {kinds.length > 0 && (
                            <span className="ofr-tags">
                              {kinds.map((kind) => {
                                const n = desk.actors.filter((a) => a.kind === kind).length
                                return (
                                  <span key={kind} className="ofr-tag" style={{ background: TAG_COLOR[kind] }}>
                                    {t(kind === 'you' ? 'office.tagYou' : kind === 'ai' ? 'office.tagAi' : 'office.tagJob')}
                                    {n > 1 ? ` ×${n}` : ''}
                                  </span>
                                )
                              })}
                            </span>
                          )}
                        </button>
                      )
                    })}

                    <button type="button" tabIndex={-1} className="ofr-name" style={alert ? { borderColor: alert } : undefined} onClick={() => onPickGroup(key)} title={name}>
                      {room.production && <span aria-hidden className="ofr-prod" title="PRODUCTION" />}
                      <span className="truncate">{name}</span>
                      <span className="ofr-count">{room.desks.length > drawn.length ? `${drawn.length}/${room.desks.length}` : room.desks.length}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* ── chú thích + phóng to ── */}
      <div className="ofr-bar">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {(
            [
              [TAG_COLOR.you, 'office.tagYou'],
              [TAG_COLOR.ai, 'office.legendAi'],
              [TAG_COLOR.job, 'office.tagJob'],
              [WARNING, 'office.legendWarning'],
              [CRITICAL, 'office.legendCritical'],
              ['#4b4670', 'office.legendIdle']
            ] as const
          ).map(([color, key]) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm" style={{ background: color }} />
              {t(key)}
            </span>
          ))}
        </span>
        <span className="ml-auto inline-flex items-center gap-1">
          <button type="button" className="ofr-btn" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))} aria-label={t('office.zoomOut')} title={t('office.zoomOut')}>
            −
          </button>
          <span className="w-10 text-center tabular-nums">{Math.round(ZOOMS[zoom]! * 100)}%</span>
          <button type="button" className="ofr-btn" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} aria-label={t('office.zoomIn')} title={t('office.zoomIn')}>
            +
          </button>
          <button type="button" className="ofr-btn" aria-pressed={wide} onClick={onWide} aria-label={t(wide ? 'office.wideOff' : 'office.wideOn')} title={t(wide ? 'office.wideOff' : 'office.wideOn')}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
              {wide ? <path d="M4.5 1v3.5H1M7.5 1v3.5H11M4.5 11V7.5H1M7.5 11V7.5H11" /> : <path d="M1 4V1h3M11 4V1H8M1 8v3h3M11 8v3H8" />}
            </svg>
          </button>
        </span>
      </div>
    </div>
  )
}
