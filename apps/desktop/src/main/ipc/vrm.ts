import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, readdir, readFile, rm, rename, stat, mkdir, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { app, BrowserWindow, dialog, ipcMain, screen } from 'electron'
import { VRM_PROBE_BYTES, probeVrm } from '@infra/core'
import {
  cleanFolderMotions,
  cleanMiniSize,
  cursorToClient,
  cleanPos,
  DEFAULT_VRM_FOLDER_MOTIONS,
  DEFAULT_VRM_SETTINGS,
  IPC,
  isRetiredSamplePath,
  orderSamplesForStart,
  pickVrmaNames,
  replacementSampleFor,
  sampleDownloadCap,
  VRM_MAX_BYTES,
  VRM_MAX_MODELS,
  VRM_MOTIONS,
  VRM_POS_X_MIN,
  VRM_SAMPLE_MODELS,
  VRM_ZOOM_DEFAULT_VERSION,
  readVrmZoom,
  VRMA_DIR_MAX_FILES,
  VRMA_MAX_BYTES,
  type VrmAnimationDirResult,
  type VrmAnimationFile,
  type VrmAnimationPickResult,
  type VrmFolderMotionsDto,
  type VrmModelDto,
  type VrmPickResult,
  type VrmReadResult,
  type VrmSampleProgress,
  type VrmSampleResult,
  type VrmSavePngResult,
  type VrmSettingsDto,
  isPngBytes,
  snapshotFileName,
  SNAPSHOT_MAX_BYTES
} from '@infra/shared'

/**
 * F70 — nhân vật VRM, mức 1: user chọn file `.vrm` trong máy, app nạp lên hiển thị.
 *
 * **Lưu đường dẫn, KHÔNG copy file** — cố ý khác cách làm của font tự thêm (`fonts.ts` copy
 * vào `userData/fonts/`). Lý do: một model VRM thật là 40–60 MB, nhân đôi nó vào thư mục app
 * chẳng đổi lấy gì, còn làm `userData` phình ra mà user không biết. Đổi lại phải chịu việc
 * file có thể biến mất — xử lý bằng cờ `missing` trong danh sách, để UI nói trước thay vì
 * để việc nạp thất bại lúc user bấm.
 *
 * **Kiểm định dạng ngay lúc chọn, đọc 2 MB đầu.** `three-vrm` chỉ báo lỗi sau khi đã nạp cả
 * file vào renderer và dựng scene, mà một glTF thường (không có phần mở rộng VRM) thì nó nạp
 * ra một cục hình học không xương — **hỏng mà không throw**, đúng loại lỗi im lặng ở mục 8
 * CLAUDE.md. Kiểm ở đây thì user nhận câu nói rõ nguyên nhân và 44 MB không phải đi qua IPC
 * để rồi bị bỏ.
 *
 * Danh bạ ở `userData/vrm-models.json`, cấu hình ở `userData/vrm-settings.json` — **ngoài
 * vault** (khuôn `localdev.ts`): không có bí mật nào ở đây, và nhân vật phải hiện được cả khi
 * vault đang khoá.
 */

interface VrmIndexEntry {
  id: string
  path: string
  label: string
  spec: VrmModelDto['spec']
  meta: VrmModelDto['meta']
  sizeBytes: number
  addedAt: number
}

function modelsPath(): string {
  return join(app.getPath('userData'), 'vrm-models.json')
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'vrm-settings.json')
}

/**
 * Gợi ý cho màn hình cài đặt lần đầu: model mẫu nên mời tải, khi model đang dùng vừa bị thu hồi và
 * có bản thay thế (`replaces`). Ghi ra đĩa chứ không giữ trong bộ nhớ: user có thể mở bảng nhân
 * vật ở một lượt mở app sau đó. Tải xong một model mẫu bất kỳ là xoá.
 */
function startSamplePath(): string {
  return join(app.getPath('userData'), 'vrm-start-sample.json')
}

async function readStartSample(): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(startSamplePath(), 'utf8')) as { id?: unknown }
    return typeof raw.id === 'string' ? raw.id : null
  } catch {
    return null
  }
}

/**
 * Ghi `vrm-settings.json`. MỌI chỗ ghi phải đi qua đây để file luôn có dấu
 * `zoomDefaultVersion` (xem `readVrmZoom`): ghi thiếu dấu thì lần đọc sau tưởng file còn từ thời
 * mặc định 100%, và người vừa chủ động chọn 100% sẽ bị kéo về 50%.
 */
async function writeSettingsFile(settings: VrmSettingsDto): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(settingsPath(), JSON.stringify({ ...settings, zoomDefaultVersion: VRM_ZOOM_DEFAULT_VERSION }, null, 2), 'utf8')
}

async function readIndexRaw(): Promise<VrmIndexEntry[]> {
  try {
    const raw = JSON.parse(await readFile(modelsPath(), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (x): x is VrmIndexEntry =>
        !!x &&
        typeof x === 'object' &&
        typeof (x as VrmIndexEntry).id === 'string' &&
        typeof (x as VrmIndexEntry).path === 'string' &&
        typeof (x as VrmIndexEntry).label === 'string'
    )
  } catch {
    return [] // chưa có file hoặc JSON hỏng → coi như chưa thêm model nào
  }
}

async function writeIndex(entries: VrmIndexEntry[]): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(modelsPath(), JSON.stringify(entries, null, 2), 'utf8')
}

/** Export cho `main/overlay.ts`: quyết định có hiện nhân vật ngoài desktop hay không cần đọc cấu hình này. */
export async function readSettings(): Promise<VrmSettingsDto> {
  // Thu hồi model mẫu cũ TRƯỚC khi ai đó đọc được `activeId` trỏ vào nó — xem `retireOldSamples`
  await retireOldSamples()
  return readSettingsRaw()
}

/** Danh bạ model, sau khi đã thu hồi model mẫu cũ. Mọi nơi ngoài `retireOldSamples` dùng hàm này. */
async function readIndex(): Promise<VrmIndexEntry[]> {
  await retireOldSamples()
  return readIndexRaw()
}

async function readSettingsRaw(): Promise<VrmSettingsDto> {
  try {
    const raw = JSON.parse(await readFile(settingsPath(), 'utf8')) as Partial<VrmSettingsDto> & { zoomDefaultVersion?: unknown }
    return {
      activeId: typeof raw.activeId === 'string' ? raw.activeId : null,
      autoShow: raw.autoShow === true,
      fpsCap: raw.fpsCap === 60 ? 60 : 30,
      zoom: readVrmZoom(raw.zoom, raw.zoomDefaultVersion),
      reactToEvents: raw.reactToEvents !== false,
      rotationY: Number.isFinite(raw.rotationY) ? Number(raw.rotationY) : 0,
      posX: cleanPos(raw.posX, VRM_POS_X_MIN),
      posY: cleanPos(raw.posY),
      desktopOverlay: raw.desktopOverlay !== false,
      clickThrough: raw.clickThrough === true,
      groundRing: raw.groundRing !== false,
      peek: raw.peek !== false,
      focus: raw.focus === true,
      mini: raw.mini === true,
      miniCollapsed: raw.miniCollapsed === true,
      miniSize: cleanMiniSize(raw.miniSize),
      miniPosX: cleanPos(raw.miniPosX),
      miniPosY: cleanPos(raw.miniPosY)
    }
  } catch {
    return { ...DEFAULT_VRM_SETTINGS }
  }
}

/** File còn ở chỗ cũ không. Lỗi nào cũng coi là mất — UI chỉ cần biết "nạp được / không". */
async function exists(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile()
  } catch {
    return false
  }
}

async function toDto(e: VrmIndexEntry): Promise<VrmModelDto> {
  return { ...e, missing: !(await exists(e.path)) }
}

/**
 * Đọc `n` byte ĐẦU của file. Không dùng `readFile` rồi cắt: việc đó nạp trọn 44 MB vào RAM
 * chỉ để xem 150 KB phần mô tả.
 */
async function readHead(path: string, n: number): Promise<Uint8Array> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.allocUnsafe(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    // `subarray` giữ nguyên buffer gốc nên đây là một CỬA SỔ có byteOffset ≠ 0 —
    // `probeVrm` đã tính tới điều đó (có test riêng), đừng "sửa" thành copy cho chắc.
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

/**
 * ==== Tải model mẫu ====
 *
 * Tải ở MAIN chứ không ở renderer: CSP của trang chỉ cho `connect-src 'self'`, nên renderer không
 * gọi ra mạng được — và đó là chủ ý, không nới ra chỉ vì một tính năng.
 *
 * File vào `userData/vrm-samples/`. Đây là ngoại lệ của quy tắc "không copy model vào userData":
 * model mẫu **không phải file của user**, họ không có bản nào khác, nên app phải giữ.
 */
function samplesDir(): string {
  return join(app.getPath('userData'), 'vrm-samples')
}

/**
 * ==== Thu hồi model mẫu cũ (v0.5.0) ====
 *
 * Model mẫu CC0 cũ không còn trong app: tác giả muốn mọi người dùng nhân vật riêng của dự án. Máy
 * nào còn giữ bản cũ thì gỡ nó khỏi danh bạ, xoá file, và bỏ `activeId` nếu đang trỏ vào nó — không
 * còn model đang dùng thì renderer hiện popup tải nhân vật mới (`StartScreen`).
 *
 * Chạy MỘT lần mỗi lượt mở app, trước lần đọc danh bạ / cấu hình đầu tiên (`readIndex`,
 * `readSettings` đều chờ nó). Bên trong chỉ được gọi bản `…Raw`: gọi bản thường là tự chờ chính mình.
 *
 * Chỉ đụng tới `userData/vrm-samples/` và `userData/vrm-motions/` — hai thư mục app tự tạo và tự
 * tải file vào. File `.vrm` user chọn từ chỗ khác không bao giờ bị xoá (`isRetiredSamplePath`).
 *
 * Lỗi ở đây KHÔNG được chặn tính năng: log rồi đi tiếp, model cũ ở lại thêm một lượt mở app.
 */
let retireJob: Promise<void> | null = null

function retireOldSamples(): Promise<void> {
  return (retireJob ??= (async () => {
    try {
      const dir = samplesDir()
      const current = VRM_SAMPLE_MODELS.map((m) => m.fileName)
      const entries = await readIndexRaw()
      const retired = entries.filter((e) => isRetiredSamplePath(e.path, dir, current))

      if (retired.length > 0) {
        const gone = new Set(retired.map((e) => e.id))
        await writeIndex(entries.filter((e) => !gone.has(e.id)))
        const settings = await readSettingsRaw()
        if (settings.activeId && gone.has(settings.activeId)) {
          await writeSettingsFile({ ...settings, activeId: null })
          // Đang dùng đúng model bị thay → mời tải lại chính nhân vật đó, không đẩy sang model mặc định
          const was = retired.find((e) => e.id === settings.activeId)
          const next = was ? replacementSampleFor(basename(was.path)) : null
          if (next) await writeFile(startSamplePath(), JSON.stringify({ id: next.id }), 'utf8').catch(() => {})
        }
      }

      // Xoá file: cả file của mục vừa gỡ lẫn file mồ côi (mục đã bị bỏ tay từ trước, file còn lại)
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (isRetiredSamplePath(join(dir, name), dir, current)) await rm(join(dir, name), { force: true }).catch(() => {})
      }
      // Clip đã rời danh mục (ba clip CC0 nhường vai cho clip riêng) cũng không còn ai đọc tới
      const keep = new Set(VRM_MOTIONS.map((c) => c.fileName.toLowerCase()))
      for (const name of await readdir(motionsDir()).catch(() => [] as string[])) {
        if (/\.vrma$/i.test(name) && !keep.has(name.toLowerCase())) {
          await rm(join(motionsDir(), name), { force: true }).catch(() => {})
        }
      }
    } catch (e) {
      console.error('[vrm] retiring old sample models failed:', (e as Error).message)
    }
  })())
}

/** Đang tải — cho phép huỷ, và chặn bấm tải hai lần cùng lúc. */
let sampleAbort: AbortController | null = null

function emitSampleProgress(p: VrmSampleProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IPC.VRM_SAMPLE_PROGRESS, p)
  }
}

/**
 * Tải một model mẫu, kiểm sha256, thêm vào danh bạ.
 *
 * Ghi ra file `.part` rồi mới đổi tên: đứt mạng giữa chừng thì không để lại một file `.vrm` cụt
 * mà lần sau app tưởng là model hợp lệ.
 */
async function downloadSample(id: string): Promise<VrmSampleResult> {
  const spec = VRM_SAMPLE_MODELS.find((m) => m.id === id)
  if (!spec) return { ok: false, reason: 'unknown', detail: `không có model mẫu id=${id}` }
  if (sampleAbort) return { ok: false, reason: 'unknown', detail: 'đang tải một model khác' }

  const entries = await readIndex()
  if (entries.length >= VRM_MAX_MODELS) return { ok: false, reason: 'io', detail: 'danh sách model đã đầy' }

  const dir = samplesDir()
  const finalPath = join(dir, spec.fileName)
  const partPath = `${finalPath}.part`
  const ac = new AbortController()
  sampleAbort = ac

  try {
    await mkdir(dir, { recursive: true })
    const urls = [spec.url, ...(spec.mirrors ?? [])]
    let lastErr: Error | null = null
    let received = 0

    for (const url of urls) {
      received = 0
      try {
        const res = await fetch(url, { signal: ac.signal, redirect: 'follow' })
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
        const total = Number(res.headers.get('content-length')) || spec.sizeBytes
        const cap = sampleDownloadCap(spec.sizeBytes)
        const hash = createHash('sha256')
        let lastEmit = 0

        /**
         * Băm cộng dồn theo từng khối và **chặn khi vượt trần**: link bị chuyển hướng sang trang
         * đăng nhập hay trang lỗi sẽ tải mãi cho tới khi đầy đĩa nếu không có bước này.
         */
        const tap = async function* (src: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
          for await (const chunk of src) {
            received += chunk.byteLength
            if (received > cap) throw new Error('nội dung lớn hơn dự kiến — nguồn tải có thể đã đổi')
            hash.update(chunk)
            const now = Date.now()
            if (now - lastEmit >= 200) {
              lastEmit = now
              emitSampleProgress({
                id,
                phase: 'download',
                receivedBytes: received,
                totalBytes: total,
                percent: total > 0 ? Math.min(95, Math.round((received / total) * 95)) : 0
              })
            }
            yield chunk
          }
        }

        await pipeline(Readable.fromWeb(res.body as never), tap, createWriteStream(partPath), { signal: ac.signal })

        emitSampleProgress({ id, phase: 'verify', receivedBytes: received, totalBytes: total, percent: 97 })
        const got = hash.digest('hex')
        if (got !== spec.sha256) {
          await rm(partPath, { force: true })
          emitSampleProgress({ id, phase: 'error', receivedBytes: received, totalBytes: total, percent: 0 })
          return { ok: false, reason: 'checksum', detail: `mong ${spec.sha256.slice(0, 12)}…, nhận ${got.slice(0, 12)}…` }
        }
        lastErr = null
        break
      } catch (e) {
        lastErr = e as Error
        await rm(partPath, { force: true }).catch(() => {})
        if (ac.signal.aborted) break
        // Link hỏng thì thử mirror kế — link bên ngoài chắc chắn sẽ chết theo thời gian
      }
    }

    if (ac.signal.aborted) {
      emitSampleProgress({ id, phase: 'error', receivedBytes: received, totalBytes: null, percent: 0 })
      return { ok: false, reason: 'canceled' }
    }
    if (lastErr) {
      emitSampleProgress({ id, phase: 'error', receivedBytes: received, totalBytes: null, percent: 0 })
      return { ok: false, reason: 'network', detail: lastErr.message }
    }

    await rm(finalPath, { force: true }).catch(() => {})
    await rename(partPath, finalPath)

    // Kiểm đúng như file user tự chọn: đã tải xong không có nghĩa là file dùng được
    const probe = probeVrm(await readHead(finalPath, VRM_PROBE_BYTES))
    if (!probe.ok) {
      await rm(finalPath, { force: true }).catch(() => {})
      emitSampleProgress({ id, phase: 'error', receivedBytes: received, totalBytes: null, percent: 0 })
      return { ok: false, reason: 'checksum', detail: `file không phải VRM hợp lệ (${probe.reason})` }
    }

    const fresh = await readIndex()
    const existing = fresh.find((e) => e.path === finalPath)
    const entry: VrmIndexEntry = {
      id: existing?.id ?? randomUUID(),
      path: finalPath,
      label: spec.label,
      spec: probe.info.spec,
      meta: probe.info.meta,
      sizeBytes: (await stat(finalPath)).size,
      addedAt: existing?.addedAt ?? Date.now()
    }
    await writeIndex(existing ? fresh.map((e) => (e.id === entry.id ? entry : e)) : [...fresh, entry])

    // Tải xong là dùng luôn — user bấm tải để xem nhân vật, không phải để có thêm một dòng danh sách
    const settings = await readSettings()
    await writeSettingsFile({ ...settings, activeId: entry.id })
    await rm(startSamplePath(), { force: true }).catch(() => {})

    emitSampleProgress({ id, phase: 'done', receivedBytes: received, totalBytes: received, percent: 100 })
    return { ok: true, modelId: entry.id }
  } catch (e) {
    await rm(partPath, { force: true }).catch(() => {})
    emitSampleProgress({ id, phase: 'error', receivedBytes: 0, totalBytes: null, percent: 0 })
    return { ok: false, reason: 'io', detail: (e as Error).message }
  } finally {
    sampleAbort = null
  }
}

/**
 * ==== Thư viện chuyển động `.vrma` ====
 *
 * Cùng khuôn với model mẫu: tải theo yêu cầu vào `userData/vrm-motions/`, kiểm sha256, ghi `.part`
 * rồi mới đổi tên. Khác ở chỗ tải **cả bộ một lượt** — 13 clip ~4 MB, bắt user bấm từng cái là
 * phiền hơn giá trị nhận lại.
 */
/**
 * ==== Clip `.vrma` do user tự nạp từ thư mục của họ ====
 *
 * Khác hẳn thư viện CC0 ở trên: **không tải, không chép**. App chỉ nhớ đường dẫn thư mục và vai
 * trò user gán cho từng tên file; nội dung đọc thẳng từ chỗ user để. Lý do là giấy phép — bộ
 * chính thức của pixiv cấm phân phối lại ở dạng trích xuất được, mà chép vào `userData` là tạo
 * thêm đúng một bản như thế.
 */
function folderMotionsPath(): string {
  return join(app.getPath('userData'), 'vrm-folder-motions.json')
}

async function readFolderMotions(): Promise<VrmFolderMotionsDto> {
  try {
    return cleanFolderMotions(JSON.parse(await readFile(folderMotionsPath(), 'utf8')))
  } catch {
    // Chưa có file (lần đầu) hoặc JSON hỏng — cả hai đều là "chưa nhớ gì", không phải lỗi
    return { ...DEFAULT_VRM_FOLDER_MOTIONS }
  }
}

async function writeFolderMotions(v: VrmFolderMotionsDto): Promise<void> {
  await writeFile(folderMotionsPath(), JSON.stringify(cleanFolderMotions(v), null, 2), 'utf8')
}

/**
 * Đọc mọi `.vrma` trong một thư mục. Dùng chung cho cả lượt user chọn tay lẫn lượt tự đọc lại
 * lúc khởi động — hai đường phải cho ra cùng kết quả, tách bản sao là chờ chúng lệch nhau.
 *
 * KHÔNG đệ quy: quét một cấp thôi. Trỏ nhầm vào ổ đĩa mà đi đệ quy là app treo hàng chục giây
 * không dấu hiệu gì — mà bộ `.vrma` thật luôn phẳng trong một thư mục.
 */
async function readAnimationDir(dir: string): Promise<VrmAnimationDirResult> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    const names = pickVrmaNames(entries.filter((e) => e.isFile()).map((e) => e.name))
    if (names.length === 0) return { ok: false, reason: 'empty' }

    // Cắt bớt TRƯỚC khi đọc: trần là để khỏi nuốt hàng nghìn file vào RAM, đọc xong mới cắt
    // thì đã muộn
    const truncated = names.length > VRMA_DIR_MAX_FILES
    const take = truncated ? names.slice(0, VRMA_DIR_MAX_FILES) : names

    const files: VrmAnimationFile[] = []
    const skipped: string[] = []
    for (const name of take) {
      const full = join(dir, name)
      try {
        if ((await stat(full)).size > VRMA_MAX_BYTES) {
          skipped.push(name)
          continue
        }
        files.push({ name, bytes: new Uint8Array(await readFile(full)) })
      } catch {
        // Một file hỏng không được làm hỏng cả lượt nạp — ghi tên lại rồi đi tiếp
        skipped.push(name)
      }
    }
    // Mọi file đều hỏng thì đây không còn là "nạp được một phần" nữa
    if (files.length === 0) return { ok: false, reason: 'empty' }
    return { ok: true, dir, files, skipped, truncated }
  } catch (e) {
    return { ok: false, reason: 'io', detail: (e as Error).message }
  }
}

function motionsDir(): string {
  return join(app.getPath('userData'), 'vrm-motions')
}

/** Clip nào đã có trên đĩa (và đúng dung lượng — file cụt coi như chưa có). */
async function installedMotions(): Promise<string[]> {
  const dir = motionsDir()
  const out: string[] = []
  for (const c of VRM_MOTIONS) {
    try {
      const st = await stat(join(dir, c.fileName))
      if (st.size === c.sizeBytes) out.push(c.id)
    } catch {
      /* chưa có — bình thường */
    }
  }
  return out
}

/**
 * Tải một clip; trả `true` nếu sau lượt này file đã nằm đúng chỗ với sha256 khớp.
 *
 * **Thử lần lượt `url` rồi tới từng `mirrors`** — cùng khuôn với model mẫu. Link bên ngoài chắc
 * chắn sẽ chết theo thời gian, nên một nguồn duy nhất là một điểm hỏng duy nhất. `sha256` ghim
 * nghĩa là mirror **không** nới lỏng bảo đảm nội dung: nguồn nào đưa file khác đều bị vứt.
 */
async function downloadOneMotion(c: (typeof VRM_MOTIONS)[number], signal: AbortSignal): Promise<boolean> {
  const finalPath = join(motionsDir(), c.fileName)
  const partPath = `${finalPath}.part`
  for (const url of [c.url, ...(c.mirrors ?? [])]) {
    try {
      const res = await fetch(url, { signal, redirect: 'follow' })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const hash = createHash('sha256')
      const cap = sampleDownloadCap(c.sizeBytes)
      let received = 0
      const tap = async function* (src: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
        for await (const chunk of src) {
          received += chunk.byteLength
          if (received > cap) throw new Error('nội dung lớn hơn dự kiến')
          hash.update(chunk)
          yield chunk
        }
      }
      await pipeline(Readable.fromWeb(res.body as never), tap, createWriteStream(partPath), { signal })
      if (hash.digest('hex') !== c.sha256) {
        // Mã băm lệch = nội dung khác cái đã kiểm. Thử nguồn kế: nguồn này hỏng hoặc đã bị thay.
        await rm(partPath, { force: true })
        continue
      }
      await rm(finalPath, { force: true }).catch(() => {})
      await rename(partPath, finalPath)
      return true
    } catch {
      await rm(partPath, { force: true }).catch(() => {})
      // User bấm huỷ thì dừng hẳn, đừng chạy tiếp sang mirror
      if (signal.aborted) return false
    }
  }
  return false
}

export function registerVrmIpc(): () => void {
  ipcMain.handle(IPC.VRM_MOTION_LIST, async () => ({
    clips: VRM_MOTIONS,
    installed: await installedMotions()
  }))

  ipcMain.handle(IPC.VRM_MOTION_DOWNLOAD, async () => {
    await mkdir(motionsDir(), { recursive: true })
    const have = new Set(await installedMotions())
    const ac = new AbortController()
    const failed: string[] = []
    // Tuần tự, không song song: 13 request cùng lúc tới cùng một host là cách nhanh nhất bị chặn
    for (const c of VRM_MOTIONS) {
      if (have.has(c.id)) continue
      if (!(await downloadOneMotion(c, ac.signal))) failed.push(c.id)
    }
    const installed = await installedMotions()
    return { ok: failed.length === 0, installed, failed }
  })

  ipcMain.handle(IPC.VRM_MOTION_READ, async (_e, id: string) => {
    const c = VRM_MOTIONS.find((x) => x.id === id)
    if (!c) return { ok: false as const, reason: 'không có clip này' }
    try {
      return { ok: true as const, bytes: new Uint8Array(await readFile(join(motionsDir(), c.fileName))) }
    } catch (e) {
      return { ok: false as const, reason: (e as Error).message }
    }
  })

  ipcMain.handle(IPC.VRM_SAMPLE_LIST, async () => {
    // Chờ thu hồi trước: gợi ý được ghi trong lúc đó
    await retireOldSamples()
    return orderSamplesForStart(VRM_SAMPLE_MODELS, await readStartSample())
  })

  ipcMain.handle(IPC.VRM_SAMPLE_DOWNLOAD, (_e, id: string): Promise<VrmSampleResult> => downloadSample(id))

  ipcMain.on(IPC.VRM_SAMPLE_CANCEL, () => sampleAbort?.abort())

  ipcMain.handle(IPC.VRM_LIST, async (): Promise<VrmModelDto[]> => {
    const entries = await readIndex()
    return Promise.all(entries.map(toDto))
  })

  /**
   * Thêm một file vào danh bạ — chung cho nút chọn file và kéo-thả.
   *
   * Đường kéo-thả nhận đường dẫn TỪ RENDERER, nên mọi bước kiểm ở đây (cỡ file, đọc đầu file,
   * `probeVrm` xác nhận đúng là glTF có phần mở rộng VRM) là thứ ngăn renderer đăng ký một file
   * bất kỳ rồi đọc bytes của nó qua `VRM_READ`. Đừng tách một đường thêm nào khác đi vòng qua hàm này.
   */
  async function addModelAt(path: string): Promise<VrmPickResult> {
    const entries = await readIndex()
    if (entries.length >= VRM_MAX_MODELS) return { ok: false, reason: 'full' }

    let sizeBytes: number
    try {
      sizeBytes = (await stat(path)).size
    } catch (e) {
      return { ok: false, reason: 'io', detail: (e as Error).message }
    }
    if (sizeBytes > VRM_MAX_BYTES) {
      return { ok: false, reason: 'tooLarge', detail: `${Math.round(sizeBytes / 1024 / 1024)} MB` }
    }

    let head: Uint8Array
    try {
      head = await readHead(path, VRM_PROBE_BYTES)
    } catch (e) {
      return { ok: false, reason: 'io', detail: (e as Error).message }
    }

    const probe = probeVrm(head)
    if (!probe.ok) {
      // Phân biệt "không phải VRM" (file glTF/ảnh/zip hợp lệ nhưng sai loại) với "file hỏng":
      // hai câu này dẫn user đi hai hướng khác nhau
      return probe.reason === 'notVrm'
        ? { ok: false, reason: 'notVrm' }
        : { ok: false, reason: 'badFile', detail: probe.reason }
    }

    // Cùng một file chọn hai lần thì cập nhật tại chỗ, không tạo dòng thứ hai
    const existing = entries.find((e) => e.path === path)
    const entry: VrmIndexEntry = {
      id: existing?.id ?? randomUUID(),
      path,
      label: probe.info.meta.title ?? basename(path).replace(/\.vrm$/i, ''),
      spec: probe.info.spec,
      meta: probe.info.meta,
      sizeBytes,
      addedAt: existing?.addedAt ?? Date.now()
    }
    await writeIndex(existing ? entries.map((e) => (e.id === entry.id ? entry : e)) : [...entries, entry])

    // Model vừa thêm thành model đang dùng — user chọn file là để xem nó ngay
    const settings = await readSettings()
    await writeSettingsFile({ ...settings, activeId: entry.id })

    return { ok: true, model: { ...entry, missing: false } }
  }

  ipcMain.handle(IPC.VRM_PICK, async (): Promise<VrmPickResult> => {
    const res = await dialog.showOpenDialog({
      title: 'Chọn model VRM',
      properties: ['openFile'],
      filters: [
        { name: 'Model VRM', extensions: ['vrm'] },
        { name: 'Mọi file', extensions: ['*'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return { ok: false, reason: 'canceled' }
    return addModelAt(res.filePaths[0]!)
  })

  /**
   * Kéo-thả file vào ô "Thêm nhân vật" trong bảng cài đặt. Chỉ nhận đường dẫn tuyệt đối có đuôi
   * `.vrm`; nội dung vẫn phải qua đủ bước kiểm của `addModelAt`.
   */
  ipcMain.handle(IPC.VRM_ADD_PATH, async (_e, path: unknown): Promise<VrmPickResult> => {
    if (typeof path !== 'string' || !isAbsolute(path) || !/\.vrm$/i.test(path)) return { ok: false, reason: 'notVrm' }
    return addModelAt(path)
  })

  ipcMain.handle(IPC.VRM_REMOVE, async (_e, id: string): Promise<boolean> => {
    const entries = await readIndex()
    if (!entries.some((x) => x.id === id)) return false
    // Chỉ bỏ khỏi danh bạ — file là của user, app không bao giờ xoá file gốc của họ
    await writeIndex(entries.filter((x) => x.id !== id))
    const settings = await readSettings()
    if (settings.activeId === id) {
      await writeSettingsFile({ ...settings, activeId: null })
    }
    return true
  })

  /**
   * Nạp trọn bytes cho renderer dựng scene. Trả `Uint8Array` — `invoke` chuyển nó bằng
   * structured clone (nhị phân), **không** qua JSON, nên 44 MB đi thẳng. Cố ý KHÔNG dùng
   * data URL như font: base64 làm 44 MB phồng thành ~60 MB chuỗi JS.
   */
  ipcMain.handle(IPC.VRM_READ, async (_e, id: string): Promise<VrmReadResult> => {
    const entry = (await readIndex()).find((x) => x.id === id)
    if (!entry) return { ok: false, reason: 'missing' }
    try {
      const st = await stat(entry.path)
      if (!st.isFile()) return { ok: false, reason: 'missing' }
      if (st.size > VRM_MAX_BYTES) return { ok: false, reason: 'tooLarge' }
      const bytes = await readFile(entry.path)
      return { ok: true, bytes }
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      if (err.code === 'ENOENT') return { ok: false, reason: 'missing' }
      return { ok: false, reason: 'io', detail: err.message }
    }
  })

  /**
   * Chọn file `.vrma` và trả luôn bytes.
   *
   * Khác `VRM_PICK`/`VRM_READ` (tách 2 lượt vì model 40–60 MB và có danh bạ lưu lại): animation
   * chỉ là dữ liệu xương vài trăm KB và **không lưu vào danh bạ** — user nạp lúc nào dùng lúc
   * đó — nên gộp một lượt là đủ.
   */
  ipcMain.handle(IPC.VRM_PICK_ANIMATION, async (): Promise<VrmAnimationPickResult> => {
    const res = await dialog.showOpenDialog({
      title: 'Chọn file chuyển động VRM',
      properties: ['openFile'],
      filters: [
        { name: 'Chuyển động VRM', extensions: ['vrma'] },
        { name: 'Mọi file', extensions: ['*'] }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return { ok: false, reason: 'canceled' }
    const path = res.filePaths[0]!
    try {
      const size = (await stat(path)).size
      if (size > VRMA_MAX_BYTES) {
        return { ok: false, reason: 'tooLarge', detail: `${Math.round(size / 1024 / 1024)} MB` }
      }
      return { ok: true, name: basename(path), bytes: new Uint8Array(await readFile(path)) }
    } catch (e) {
      return { ok: false, reason: 'io', detail: (e as Error).message }
    }
  })

  /**
   * Nạp CẢ THƯ MỤC `.vrma` — bộ chuyển động tải về thường là một thư mục nhiều file.
   *
   * **Chỉ đọc từ máy user, không tải từ đâu cả.** Bộ chính thức của pixiv cấm phân phối lại ở
   * dạng trích xuất được, nên đường hợp lệ duy nhất là user tự tải rồi app nạp — xem chú thích
   * đầu `packages/shared/src/vrmMotion.ts`.
   *
   * KHÔNG đệ quy: quét một cấp thôi. Trỏ nhầm vào ổ đĩa hay thư mục Downloads mà đi đệ quy là
   * app treo hàng chục giây không dấu hiệu gì — mà bộ `.vrma` thật luôn phẳng trong một thư mục.
   */
  ipcMain.handle(IPC.VRM_PICK_ANIMATION_DIR, async (): Promise<VrmAnimationDirResult> => {
    const res = await dialog.showOpenDialog({
      title: 'Chọn thư mục chứa file .vrma',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return { ok: false, reason: 'canceled' }
    const dir = res.filePaths[0]!
    const out = await readAnimationDir(dir)
    // Nhớ thư mục để phiên sau tự đọc lại. Giữ nguyên `roles`: user chọn lại đúng thư mục cũ thì
    // vai trò đã gán phải còn nguyên, mà khoá là tên file nên thư mục khác cũng không lẫn.
    if (out.ok) await writeFolderMotions({ ...(await readFolderMotions()), dir })
    return out
  })

  /**
   * Đọc lại thư mục đã nhớ, KHÔNG mở hộp thoại — renderer gọi lúc panel dựng xong.
   *
   * Chưa nạp lần nào thì trả `canceled`: không có gì để đọc, mà đó không phải lỗi nên renderer
   * chỉ việc im lặng bỏ qua. Thư mục bị xoá/dời thì rơi vào `io` và user thấy câu nói được lý do.
   */
  ipcMain.handle(IPC.VRM_RELOAD_ANIMATION_DIR, async (): Promise<VrmAnimationDirResult> => {
    const { dir } = await readFolderMotions()
    if (!dir) return { ok: false, reason: 'canceled' }
    return readAnimationDir(dir)
  })

  ipcMain.handle(IPC.VRM_GET_FOLDER_MOTIONS, (): Promise<VrmFolderMotionsDto> => readFolderMotions())

  ipcMain.handle(
    IPC.VRM_SET_FOLDER_MOTIONS,
    async (_e, patch: Partial<VrmFolderMotionsDto>): Promise<VrmFolderMotionsDto> => {
      const next = cleanFolderMotions({ ...(await readFolderMotions()), ...patch })
      await writeFolderMotions(next)
      return next
    }
  )

  ipcMain.handle(IPC.VRM_GET_SETTINGS, (): Promise<VrmSettingsDto> => readSettings())
  ipcMain.handle(IPC.VRM_CURSOR, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null
    return cursorToClient(screen.getCursorScreenPoint(), win.getContentBounds(), event.sender.getZoomFactor())
  })

  ipcMain.handle(IPC.VRM_SET_SETTINGS, async (_e, patch: Partial<VrmSettingsDto>): Promise<VrmSettingsDto> => {
    const next: VrmSettingsDto = { ...(await readSettings()), ...patch }
    // Chuẩn hoá lại sau khi merge: renderer gửi gì cũng không được ghi giá trị lạ vào file
    // ⚠️ Thêm trường mới vào `VrmSettingsDto` thì phải thêm vào ĐÂY và `readSettings()` nữa —
    // thiếu một chỗ là giá trị bị nuốt lúc ghi mà không lỗi nào báo.
    const clean: VrmSettingsDto = {
      activeId: typeof next.activeId === 'string' ? next.activeId : null,
      autoShow: next.autoShow === true,
      fpsCap: next.fpsCap === 60 ? 60 : 30,
      // Giá trị vừa merge đã qua `readSettings()` (nếu cần thì đã đổi mặc định) → chỉ còn kẹp
      zoom: readVrmZoom(next.zoom, VRM_ZOOM_DEFAULT_VERSION),
      reactToEvents: next.reactToEvents !== false,
      // Gói về [-π, π]: kéo xoay nhiều vòng thì số cứ lớn mãi, lưu ra file rồi đọc lại là
      // một con số vô nghĩa
      rotationY: Number.isFinite(next.rotationY) ? Math.atan2(Math.sin(next.rotationY), Math.cos(next.rotationY)) : 0,
      posX: cleanPos(next.posX, VRM_POS_X_MIN),
      posY: cleanPos(next.posY),
      desktopOverlay: next.desktopOverlay !== false,
      clickThrough: next.clickThrough === true,
      groundRing: next.groundRing !== false,
      peek: next.peek !== false,
      focus: next.focus === true,
      mini: next.mini === true,
      miniCollapsed: next.miniCollapsed === true,
      miniSize: cleanMiniSize(next.miniSize),
      miniPosX: cleanPos(next.miniPosX),
      miniPosY: cleanPos(next.miniPosY)
    }
    await writeSettingsFile(clean)
    return clean
  })

  /**
   * Lưu ảnh chụp nhân vật. Renderer chỉ GỢI Ý tên; thư mục và tên cuối cùng do user chọn trong hộp
   * Lưu của hệ điều hành, nên renderer không ghi được ra chỗ nào user không chọn.
   *
   * Kiểm chữ ký PNG + trần kích thước TRƯỚC khi mở hộp: bytes hỏng mà vẫn mở hộp Lưu thì user
   * chọn chỗ xong mới biết hỏng, hoặc tệ hơn — ghi ra một file `.png` không mở được.
   */
  ipcMain.handle(IPC.VRM_SAVE_PNG, async (event, bytes: unknown, name: unknown): Promise<VrmSavePngResult> => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > SNAPSHOT_MAX_BYTES || !isPngBytes(bytes)) {
      return { ok: false, reason: 'invalid' }
    }
    const suggested = typeof name === 'string' && name.endsWith('.png') ? name : snapshotFileName(null, new Date())
    const parent = BrowserWindow.fromWebContents(event.sender)
    const options = {
      defaultPath: join(app.getPath('pictures'), basename(suggested)),
      filters: [{ name: 'PNG', extensions: ['png'] }]
    }
    const pick = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (pick.canceled || !pick.filePath) return { ok: false, reason: 'canceled' }
    try {
      await writeFile(pick.filePath, bytes)
      return { ok: true, path: pick.filePath }
    } catch (error) {
      return { ok: false, reason: 'io', message: error instanceof Error ? error.message : String(error) }
    }
  })

  return () => {
    ipcMain.removeHandler(IPC.VRM_LIST)
    ipcMain.removeHandler(IPC.VRM_PICK)
    ipcMain.removeHandler(IPC.VRM_ADD_PATH)
    ipcMain.removeHandler(IPC.VRM_REMOVE)
    ipcMain.removeHandler(IPC.VRM_READ)
    ipcMain.removeHandler(IPC.VRM_GET_SETTINGS)
    ipcMain.removeHandler(IPC.VRM_SET_SETTINGS)
    ipcMain.removeHandler(IPC.VRM_SAVE_PNG)
    ipcMain.removeHandler(IPC.VRM_PICK_ANIMATION)
    ipcMain.removeHandler(IPC.VRM_MOTION_LIST)
    ipcMain.removeHandler(IPC.VRM_MOTION_DOWNLOAD)
    ipcMain.removeHandler(IPC.VRM_MOTION_READ)
    ipcMain.removeHandler(IPC.VRM_SAMPLE_LIST)
    ipcMain.removeHandler(IPC.VRM_SAMPLE_DOWNLOAD)
    ipcMain.removeAllListeners(IPC.VRM_SAMPLE_CANCEL)
    // Đang tải dở mà thoát app → huỷ, không để pipeline ghi tiếp vào file sau khi mọi thứ đã dọn
    sampleAbort?.abort()
  }
}
