import type { PluginV2DbConnectionDto, PluginV2DbConnectionInput } from '@infra/shared'

/**
 * Kết nối MySQL người dùng khai cho MỘT plugin (`db.pick`). Bản ghi đầy đủ, kể cả mật khẩu, nằm mã hoá
 * trong vault (`plugin_secrets`, scope `db`, khoá `<plugin>/<id>`); gỡ plugin là xoá. Renderer chỉ nhận
 * cờ `hasPassword`, plugin chỉ nhận id + nhãn.
 */
export interface PluginDbConnection {
  id: string
  label: string
  sourceKind: 'host' | 'tunnel'
  /** id host SSH (MySQL nằm trên chính host đó) hoặc id tunnel loại L đã lưu. */
  sourceId: string
  /** Chỉ dùng với host; tunnel đã có cổng đích riêng. */
  port: number
  user: string
  password: string
  updatedAt: number
}

export const DB_CONNECTIONS_MAX = 50
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

export const dbSecretKey = (pluginId: string, id: string): string => `${pluginId}/${id}`
export const dbSecretPrefix = (pluginId: string): string => `${pluginId}/`

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const oneLine = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v : null)
const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535

export function parseDbConnection(json: string | null): PluginDbConnection | null {
  if (json === null) return null
  let v: unknown
  try {
    v = JSON.parse(json)
  } catch {
    return null
  }
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.label !== 'string' || (v.sourceKind !== 'host' && v.sourceKind !== 'tunnel')) return null
  if (typeof v.sourceId !== 'string' || !isPort(v.port) || typeof v.user !== 'string' || typeof v.password !== 'string') return null
  return { id: v.id, label: v.label, sourceKind: v.sourceKind, sourceId: v.sourceId, port: v.port, user: v.user, password: v.password, updatedAt: typeof v.updatedAt === 'number' ? v.updatedAt : 0 }
}

export type DbConnectionMerge = { ok: true; value: PluginDbConnection } | { ok: false; field: 'label' | 'source' | 'port' | 'user' | 'password' }

/** Form → bản ghi. `password` vắng mặt = giữ mật khẩu cũ, chuỗi (kể cả rỗng) = đặt mới. */
export function mergeDbConnection(input: unknown, previous: PluginDbConnection | null, id: string, now: number): DbConnectionMerge {
  const v = isObj(input) ? input : {}
  const sourceKind = v.sourceKind
  if ((sourceKind !== 'host' && sourceKind !== 'tunnel') || typeof v.sourceId !== 'string' || !ID_RE.test(v.sourceId)) return { ok: false, field: 'source' }
  const label = oneLine(v.label, 80)?.trim()
  if (!label) return { ok: false, field: 'label' }
  if (!isPort(v.port)) return { ok: false, field: 'port' }
  const user = oneLine(v.user, 128)?.trim()
  if (!user) return { ok: false, field: 'user' }
  const password = v.password === undefined ? (previous?.password ?? '') : oneLine(v.password, 1024)
  if (password === null) return { ok: false, field: 'password' }
  return { ok: true, value: { id, label, sourceKind, sourceId: v.sourceId, port: v.port, user, password, updatedAt: now } }
}

export function dbConnectionDto(c: PluginDbConnection): PluginV2DbConnectionDto {
  return { id: c.id, label: c.label, sourceKind: c.sourceKind, sourceId: c.sourceId, port: c.port, user: c.user, hasPassword: c.password !== '' }
}

export type { PluginV2DbConnectionInput }
