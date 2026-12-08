/**
 * Thứ điện thoại nhớ giữa các lần mở trang — chỉ trong IndexedDB của trình duyệt.
 *
 * Khoá riêng của thiết bị là `CryptoKey` **non-extractable**: IndexedDB cất được đối tượng khoá
 * (structured clone) mà không bao giờ có byte của nó, nên mã JS trên trang (kể cả một bản bị thay)
 * dùng được khoá để ký nhưng không chép nó đi nơi khác được. PIN KHÔNG nằm ở đây.
 */

export interface StoredDevice {
  deviceId: string
  privateKey: CryptoKey
  /** Khoá desktop đã ghim lúc ghép — lời chào ký bằng khoá khác là từ chối. */
  desktopPub: string
  fingerprint: string
  name: string
  pairedAt: number
}

const DB_NAME = 'infra-remote'
const STORE = 'kv'
const KEY = 'device'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'))
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB failed'))
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB aborted'))
    })
  } finally {
    db.close()
  }
}

function isDevice(value: unknown): value is StoredDevice {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v.deviceId === 'string' &&
    typeof v.desktopPub === 'string' &&
    typeof v.fingerprint === 'string' &&
    typeof v.name === 'string' &&
    typeof CryptoKey !== 'undefined' &&
    v.privateKey instanceof CryptoKey
  )
}

export async function loadDevice(): Promise<StoredDevice | null> {
  try {
    const value = await run<unknown>('readonly', (s) => s.get(KEY))
    return isDevice(value) ? value : null
  } catch {
    return null
  }
}

export async function saveDevice(device: StoredDevice): Promise<void> {
  await run('readwrite', (s) => s.put(device, KEY))
  // Ghi xong phải đọc lại được — trình duyệt ở chế độ riêng tư có thể nhận ghi rồi bỏ im lặng
  const back = await loadDevice()
  if (!back || back.deviceId !== device.deviceId) throw new Error('storage-unavailable')
}

export async function clearDevice(): Promise<void> {
  try {
    await run('readwrite', (s) => s.delete(KEY))
  } catch {
    // không xoá được thì lần sau desktop cũng từ chối thiết bị đã thu hồi
  }
}
