import { PIN_LOCK_INITIAL, type PinLockState, type RemoteDeviceDto } from '@infra/shared'
import type { RemoteDeviceRecord, RemoteDeviceStore } from './gateway'

/**
 * Danh sách thiết bị đã ghép, lưu thành MỘT chuỗi JSON trong meta của vault, mã hoá DEK (nó chứa
 * bản băm PIN — PIN 6 số dò offline được, nên bản băm không được nằm ở chỗ đọc thẳng từ file).
 */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown, max = 512): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

function parsePinLock(raw: unknown): PinLockState {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const fails = num(o.fails)
  return {
    fails: fails !== null && fails >= 0 ? Math.trunc(fails) : 0,
    lockedUntil: num(o.lockedUntil)
  }
}

/** Đọc phòng thủ: bản ghi thiếu trường bắt buộc thì bỏ, không làm hỏng cả danh sách. */
export function parseRemoteDevices(raw: string | null): RemoteDeviceRecord[] {
  if (!raw) return []
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(value)) return []
  const out: RemoteDeviceRecord[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const id = str(o.id, 64)
    const name = str(o.name, 200)
    const publicKey = str(o.publicKey, 200)
    const fingerprint = str(o.fingerprint, 64)
    const pairedAt = num(o.pairedAt)
    if (!id || !name || !publicKey || !fingerprint || pairedAt === null) continue
    out.push({
      id,
      name,
      publicKey,
      fingerprint,
      origin: typeof o.origin === 'string' ? o.origin.slice(0, 512) : '',
      pairedAt,
      lastSeenAt: num(o.lastSeenAt),
      pinHash: str(o.pinHash, 512),
      pinLock: o.pinLock ? parsePinLock(o.pinLock) : { ...PIN_LOCK_INITIAL }
    })
  }
  return out
}

/** DTO cho renderer: không khoá, không bản băm PIN. */
export function toRemoteDeviceDto(record: RemoteDeviceRecord, online: boolean, now: number): RemoteDeviceDto {
  const lockedUntil = record.pinLock.lockedUntil
  return {
    id: record.id,
    name: record.name,
    fingerprint: record.fingerprint,
    origin: record.origin,
    pairedAt: record.pairedAt,
    lastSeenAt: record.lastSeenAt,
    pinSet: record.pinHash !== null,
    lockedUntil: lockedUntil !== null && lockedUntil > now ? lockedUntil : null,
    online
  }
}

/**
 * `RemoteDeviceStore` đọc/ghi thẳng qua hai hàm của vault — không giữ bản sao trong bộ nhớ, để
 * hai kết nối cùng lúc (hoặc giao diện desktop vừa thu hồi) không bao giờ thấy hai phiên bản khác nhau.
 */
export class JsonDeviceStore implements RemoteDeviceStore {
  constructor(
    private readonly load: () => string | null,
    private readonly save: (json: string) => void,
    private readonly onChange?: () => void
  ) {}

  list(): RemoteDeviceRecord[] {
    return parseRemoteDevices(this.load())
  }

  get(id: string): RemoteDeviceRecord | null {
    return this.list().find((d) => d.id === id) ?? null
  }

  put(record: RemoteDeviceRecord): void {
    const list = this.list()
    const index = list.findIndex((d) => d.id === record.id)
    if (index >= 0) list[index] = record
    else list.push(record)
    this.save(JSON.stringify(list))
    this.onChange?.()
  }

  remove(id: string): void {
    const list = this.list()
    const next = list.filter((d) => d.id !== id)
    if (next.length === list.length) return
    this.save(JSON.stringify(next))
    this.onChange?.()
  }
}
