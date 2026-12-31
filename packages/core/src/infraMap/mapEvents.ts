import { MAP_CLOSE_WAIT_WARN, serviceName, type AppEventInput, type MapScanEvent } from '@infra/shared'

/**
 * Sự kiện của sơ đồ hạ tầng (kết nối mất / nối lại / không trả lời / CLOSE-WAIT dồn) → bản ghi cho
 * trung tâm thông báo + câu cho thông báo khay. Hàm thuần để main chỉ việc ghi.
 *
 * Câu viết theo đúng giọng các cảnh báo Monitoring (`formatAlertText`): `[host]` đứng đầu, rồi cái
 * gì hỏng, rồi tên service — người đọc cần biết PHẢI đi sửa cái gì mà không phải mở app.
 */

export interface MapEventNames {
  /** Nhãn host báo cáo (host vừa quét). */
  host: string
  /** Nhãn đầu kia nếu nhận ra (host trong vault), null = chỉ có IP. */
  peer: string | null
}

/** Số sự kiện báo động trong một lượt quét mà vượt mức này thì gộp thành MỘT thông báo khay. */
export const MAP_NOTIFY_GROUP_OVER = 3

function target(e: MapScanEvent, peer: string | null): string {
  const who = peer ?? e.peerIp
  // Chiều ra: tiến trình là BÊN GỌI (php-fpm gọi MySQL) → tên service đầu kia chỉ đoán được theo cổng
  const svc = serviceName(e.port, e.dir === 'in' ? e.process : null)
  // Tên đoán từ cổng ("MySQL") thì ghi kèm; không đoán được thì cổng đã đủ nói
  return svc.name.startsWith(':') ? `${who}:${e.port}` : `${who}:${e.port} (${svc.name})`
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Khoảng thời gian cho người đọc, hai đơn vị lớn nhất: "3 phút", "14 giờ 44 phút", "2 ngày 5 giờ". */
function durationText(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'chưa tới 1 phút'
  const parts: Array<[number, string]> =
    min < 24 * 60
      ? [
          [Math.floor(min / 60), 'giờ'],
          [min % 60, 'phút']
        ]
      : [
          [Math.floor(min / 1440), 'ngày'],
          [Math.floor((min % 1440) / 60), 'giờ']
        ]
  return parts
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(' ')
}

/**
 * "Mất từ lúc nào, bao lâu" cho sự kiện nối lại. Cảnh báo gốc có thể nằm ở ngày khác trong trung tâm
 * thông báo, thiếu câu này thì trông như khôi phục mà chưa từng mất. Câu được lưu lại và đọc về sau nên
 * ghi ngày cụ thể, không ghi "hôm qua". Giờ theo múi giờ của máy, như mọi giờ khác trong app.
 */
export function outageText(lostAt: number, at: number): string {
  const from = new Date(lostAt)
  const day = from.toDateString() === new Date(at).toDateString() ? '' : ` ngày ${pad(from.getDate())}-${pad(from.getMonth() + 1)}`
  return `Mất từ ${pad(from.getHours())}:${pad(from.getMinutes())}${day}, kéo dài ${durationText(at - lostAt)}.`
}

export function mapEventToAppEvent(e: MapScanEvent, names: MapEventNames): AppEventInput {
  const h = `[${names.host}]`
  const base = { source: 'map' as const, hostId: e.hostId, ts: e.at }
  switch (e.kind) {
    case 'lost':
      return {
        ...base,
        kind: 'alert',
        severity: 'warning',
        title: `🔴 ${h} mất kết nối tới ${target(e, names.peer)}`,
        detail: `Kết nối này vẫn có ở các lần quét trước (${e.count} kết nối lần cuối thấy), hai lần quét gần nhất không còn. Có thể service đầu kia đã dừng, hoặc chính tiến trình bên này đã ngừng dùng nó.`
      }
    case 'recovered':
      return {
        ...base,
        kind: 'recover',
        severity: 'info',
        title: `✅ ${h} đã kết nối lại tới ${target(e, names.peer)}`,
        detail: e.lostAt === undefined ? null : outageText(e.lostAt, e.at)
      }
    case 'syn':
      return {
        ...base,
        kind: 'alert',
        severity: 'critical',
        title: `🔴 ${h} không kết nối được tới ${target(e, names.peer)}`,
        detail: `${e.count} kết nối đang chờ trả lời (SYN-SENT) ở hai lần quét liền: đầu kia không nhận kết nối, hoặc firewall đang chặn.`
      }
    case 'closewait': {
      // Bên giữ CLOSE-WAIT luôn là tiến trình của máy này: client (chiều ra) hoặc service (chiều vào)
      const svc = serviceName(e.port, e.dir === 'in' ? e.process : null).name
      const proc = e.process ?? (e.dir === 'in' && !svc.startsWith(':') ? svc : 'tiến trình bên này')
      const title =
        e.dir === 'in'
          ? `⚠ ${h} ${e.count} kết nối CLOSE-WAIT trên cổng ${e.port} từ ${names.peer ?? e.peerIp}`
          : `⚠ ${h} ${e.count} kết nối CLOSE-WAIT tới ${target(e, names.peer)}`
      return {
        ...base,
        kind: 'alert',
        severity: 'warning',
        title,
        detail: `Đầu kia đã đóng kết nối nhưng ${proc} chưa đóng socket (≥ ${MAP_CLOSE_WAIT_WARN} kết nối, hai lần quét liền). Thường là ứng dụng rò kết nối; để lâu sẽ cạn file descriptor hoặc cạn pool.`
      }
    }
  }
}

/**
 * Câu cho thông báo khay của một lượt quét. Chỉ báo sự kiện xấu (nối lại không bật thông báo); nhiều
 * sự kiện cùng lúc (một DB chết kéo theo cả chục host mất kết nối) thì gộp thành một câu thay vì bắn
 * cả chục thông báo. null = không có gì cần báo.
 */
export function mapNotificationText(events: ReadonlyArray<{ kind: AppEventInput['kind']; title: string }>): string | null {
  const bad = events.filter((e) => e.kind === 'alert')
  if (bad.length === 0) return null
  if (bad.length <= MAP_NOTIFY_GROUP_OVER) return bad.map((e) => e.title).join('\n')
  return `${bad.length} kết nối có vấn đề — mở Sơ đồ hạ tầng để xem service nào bị ảnh hưởng.\n${bad
    .slice(0, 2)
    .map((e) => e.title)
    .join('\n')}\n…`
}
