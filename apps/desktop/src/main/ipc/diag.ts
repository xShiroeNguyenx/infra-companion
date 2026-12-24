import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  applyInstalledVersions,
  describeExecFailure,
  applySecurityInfo,
  cveInfoCommand,
  detectManagerCommand,
  BIG_FILE_MIN_KB,
  bigFilesCommand,
  clampDiskBudget,
  diskScanCommand,
  execOnce,
  parseBigFiles,
  parseDiskScan,
  parseCveDescriptions,
  parseInstalledVersions,
  parseOsName,
  parseSecurityInfo,
  parseVulns,
  securityListCommand,
  parseManager,
  parseUpdates,
  readCrontabCommand,
  sudoDenied,
  updatesCommand,
  writeCrontabCommand,
  writeSucceeded,
  type CronScope,
  type VulnRow
} from '@infra/core'
import {
  IPC,
  type CronReadResult,
  type CveInfoDto,
  type CronWriteResult,
  type DiskFilesResultDto,
  type DiskUsageResultDto,
  type HostUpdatesDto,
  type PackageManagerDto,
  type PatchScanDetailDto,
  type PatchScanDto,
  scanCounts
} from '@infra/shared'
import { makeHostKeyVerifier, prepareConnection } from './connection'
import { getVault, touchActivity } from './vault'
import { recordDailyActivity } from './dailyReport'

/**
 * App chờ thêm bao lâu sau ngân sách của `du`/`find` (lệnh tự dừng ở server). Khoảng này dành
 * cho đăng nhập qua gate + login script và `df`; nếu app cắt trước server thì mất hết output.
 */
const DISK_GRACE_MS = 60_000
/** Dò package manager + đọc/ghi crontab: đều là lệnh nhanh, không cần nới. */
const PKG_TIMEOUT_MS = 60_000
/**
 * Liệt kê gói: nới hẳn. Ngay cả với `-C` (chỉ đọc cache), `dnf` trên máy nhiều repo vẫn phải
 * dựng lại sqlite cache trong bộ nhớ và mất hàng chục giây — 60s là quá sát, đã timeout thật.
 */
const PKG_LIST_TIMEOUT_MS = 180_000
/** Trần output của lần đọc updateinfo + `rpm -qa` (máy vài nghìn gói ≈ 100–200 KB). */
const SEC_MAX_BYTES = 8 * 1024 * 1024
/** Trần output `updateinfo info`: vài KB mỗi advisory, vài trăm advisory vẫn dưới mức này. */
const CVE_INFO_MAX_BYTES = 16 * 1024 * 1024

/**
 * F36/F37 — chẩn đoán CHỈ ĐỌC trên host: đĩa đầy ở đâu, máy nào cần vá gì.
 *
 * Không có đường nào ở đây sửa gì trên máy remote: `du`/`df` chỉ đọc, và lệnh liệt kê gói cố ý
 * KHÔNG chạy `apt update` (cần root, ghi vào máy) — xem `packageUpdates.ts`.
 */
export function registerDiagIpc(): void {
  const run = async (
    event: IpcMainInvokeEvent,
    hostId: string,
    command: string,
    timeoutMs: number,
    maxOutputBytes?: number
  ): Promise<{ ok: boolean; stdout: string; error?: string; truncated?: boolean }> => {
    const prepared = await prepareConnection(event.sender, hostId)
    const res = await execOnce(prepared.chain, command, makeHostKeyVerifier(event.sender), {
      loginSteps: prepared.loginSteps,
      timeoutMs,
      maxOutputBytes
    })
    return {
      // `du`/`df` trả code khác 0 khi có thư mục không đọc được, nhưng phần đọc được vẫn dùng
      // được — nên chỉ coi là hỏng khi KHÔNG có stdout nào.
      ok: res.status === 'done' && res.stdout.trim() !== '',
      stdout: res.stdout,
      error: res.stderr.trim() || res.error,
      truncated: res.truncated
    }
  }

  ipcMain.handle(
    IPC.DIAG_DISK,
    async (event, hostId: string, path: string, budget?: number): Promise<DiskUsageResultDto> => {
      touchActivity()
      recordDailyActivity('disk', { hostIds: [hostId] })
      const budgetSec = clampDiskBudget(budget)
      try {
        const started = Date.now()
        // MỘT kênh exec cho cả df và du; du tự dừng ở server sau `budgetSec`, app chờ thêm một
        // khoảng cho đăng nhập (gate + login script) để không cắt trước server.
        const res = await run(event, hostId, diskScanCommand(path, budgetSec), budgetSec * 1000 + DISK_GRACE_MS)
        if (!res.stdout.trim()) {
          return { ok: false, usage: null, filesystems: [], budgetSec, error: res.error ?? `Không đọc được ${path}` }
        }
        const scan = parseDiskScan(res.stdout, path)
        // Thiếu dòng tổng mà đã chạy hết ngân sách = bị cắt; chưa hết giờ mà vẫn thiếu = du không
        // đọc được thư mục (không tồn tại, không đủ quyền)
        const timedOut = !scan.complete && Date.now() - started >= budgetSec * 1000
        if (scan.usage === null && !timedOut) {
          return { ok: false, usage: null, filesystems: scan.filesystems, budgetSec, error: res.error || `Không đọc được ${path}` }
        }
        return {
          ok: true,
          usage: scan.usage ?? { path: path.replace(/\/+$/, '') || '/', totalKb: 0, entries: [] },
          filesystems: scan.filesystems,
          partial: !scan.complete,
          budgetSec
        }
      } catch (error) {
        return { ok: false, usage: null, filesystems: [], budgetSec, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle(IPC.DIAG_DISK_FILES, async (event, hostId: string, path: string, budget?: number): Promise<DiskFilesResultDto> => {
    touchActivity()
    const budgetSec = clampDiskBudget(budget)
    try {
      const started = Date.now()
      const res = await run(event, hostId, bigFilesCommand(path, 20, budgetSec), budgetSec * 1000 + DISK_GRACE_MS)
      // stdout rỗng là HỢP LỆ (không có file nào vượt ngưỡng) — chỉ hỏng khi kênh exec hỏng.
      // `run` coi rỗng là !ok nên phải tự phân biệt ở đây.
      if (!res.ok && res.error) {
        return { ok: false, files: [], minKb: BIG_FILE_MIN_KB, error: res.error }
      }
      return {
        ok: true,
        files: parseBigFiles(res.stdout, path),
        minKb: BIG_FILE_MIN_KB,
        partial: Date.now() - started >= budgetSec * 1000
      }
    } catch (error) {
      return {
        ok: false,
        files: [],
        minKb: BIG_FILE_MIN_KB,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  ipcMain.handle(IPC.CRON_READ, async (event, hostId: string, scope: CronScope = 'user'): Promise<CronReadResult> => {
    touchActivity()
    recordDailyActivity('cron', { hostIds: [hostId] })
    try {
      const res = await run(event, hostId, readCrontabCommand(scope), PKG_TIMEOUT_MS)
      // `sudo -n` bị từ chối thì output là câu giải thích của sudo, KHÔNG phải nội dung crontab.
      // Không bắt ca này thì UI hiện "máy này chưa có crontab nào" — sai hẳn.
      if (sudoDenied(res.stdout)) return { ok: false, content: '', error: res.stdout.trim() }
      // stdout rỗng là HỢP LỆ ở đây: phạm vi đó chưa có crontab nào. `; true` đã nuốt mã lỗi
      // của `crontab -l`, nên chỉ coi là hỏng khi execOnce báo lỗi tầng dưới.
      return { ok: true, content: res.stdout }
    } catch (error) {
      return { ok: false, content: '', error: error instanceof Error ? error.message : String(error) }
    }
  })

  /**
   * ⚠️ Đây là đường GHI VÀO PRODUCTION duy nhất trong file này. Renderer phải xác nhận trước
   * khi gọi; ở đây chỉ lo chạy đúng và **kiểm chứng bằng marker** chứ không tin exit code —
   * `rm -f` ở cuối chuỗi lệnh che mất mã lỗi của `crontab`.
   */
  ipcMain.handle(
    IPC.CRON_WRITE,
    async (event, hostId: string, content: string, scope: CronScope = 'user'): Promise<CronWriteResult> => {
    touchActivity()
    try {
      const res = await run(event, hostId, writeCrontabCommand(content, scope), PKG_TIMEOUT_MS)
      if (writeSucceeded(res.stdout)) return { ok: true }
      if (sudoDenied(`${res.stdout}\n${res.error ?? ''}`)) return { ok: false, error: res.stdout.trim() || res.error }
      return { ok: false, error: res.error ?? 'crontab từ chối nội dung (kiểm lại cú pháp dòng lịch)' }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle(IPC.DIAG_UPDATES, async (event, hostId: string): Promise<HostUpdatesDto> => {
    touchActivity()
    recordDailyActivity('updates', { hostIds: [hostId] })
    try {
      const detected = await run(event, hostId, detectManagerCommand(), PKG_TIMEOUT_MS)
      // Lệnh dò KHÔNG chạy được (stdout rỗng: shell đăng nhập lạ, login-script nuốt output, mất
      // kết nối…) khác hẳn với "chạy được nhưng máy không có apt/dnf/yum/apk". Gộp hai ca thành
      // một câu "không nhận ra" thì người dùng không biết phải sửa cái gì.
      if (!detected.ok) {
        const hint = describeExecFailure(detected.error)
        const why = detected.error ? `: ${detected.error.slice(0, 300)}` : ' (máy không trả output nào — shell đăng nhập khác sh/bash, hay login-script nuốt kết quả?)'
        return { hostId, manager: 'unknown', os: null, updates: [], error: hint ?? `Không chạy được lệnh dò package manager${why}` }
      }
      const manager = parseManager(detected.stdout)
      const os = parseOsName(detected.stdout)
      const command = updatesCommand(manager)
      if (!command) {
        return {
          hostId,
          manager: 'unknown',
          os,
          updates: [],
          error: `Máy này không có apt, dnf, yum hay apk${os ? ` (${os})` : ''} — app chưa hỗ trợ package manager khác (zypper, pacman, pkg…) hoặc đây không phải máy Linux thường.`
        }
      }
      const listed = await run(event, hostId, command, PKG_LIST_TIMEOUT_MS)
      // stdout rỗng ở đây là HỢP LỆ: máy đã vá đủ. Chỉ báo lỗi khi lệnh thật sự hỏng.
      if (!listed.ok && listed.error) return { hostId, manager, os, updates: [], error: listed.error }
      let updates = parseUpdates(manager, listed.stdout)
      let vulns: VulnRow[] | undefined

      /**
       * Họ RHEL cần hỏi RIÊNG `updateinfo`: tên repo (`baseos`/`appstream`) không nói được gói
       * nào là bản vá bảo mật, nên nếu bỏ bước này thì kết quả ra "435 gói, 0 bảo mật" — sai
       * theo hướng làm người ta yên tâm, đúng loại sai tệ nhất. Thất bại thì bỏ qua, giữ kết
       * quả đã có: thiếu nhãn bảo mật vẫn tốt hơn mất cả danh sách.
       */
      const secCommand = securityListCommand(manager)
      if (secCommand && updates.length > 0) {
        const sec = await run(event, hostId, secCommand, PKG_LIST_TIMEOUT_MS, SEC_MAX_BYTES)
        // Kèm mức độ + mã advisory + mã CVE (cùng một lệnh), xếp lại theo mức độ; cùng lượt đó
        // đọc luôn bản đang cài (`rpm -qa`) vì `check-update` của họ RHEL chỉ in bản mới
        if (sec.stdout.trim() !== '') {
          updates = applyInstalledVersions(applySecurityInfo(updates, parseSecurityInfo(sec.stdout)), parseInstalledVersions(sec.stdout))
          vulns = parseVulns(sec.stdout)
        }
      }
      return { hostId, manager, os, updates, vulns, scannedAt: Date.now() }
    } catch (error) {
      return {
        hostId,
        manager: 'unknown',
        updates: [],
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  /**
   * Lịch sử quét. Lưu = một lần ghi từ renderer sau khi quét xong; con số tóm tắt do MAIN tự đếm
   * (renderer chỉ đưa kết quả thô) nên danh sách không thể lệch với chi tiết.
   *
   * Vault khoá thì trả null thay vì ném: kết quả vừa quét vẫn hiện bình thường, mất bản lưu là
   * chuyện phụ — nhưng renderer có được tín hiệu để nói rõ "chưa lưu được".
   */
  ipcMain.handle(
    IPC.PATCH_SCAN_SAVE,
    (_event, results: HostUpdatesDto[], labelOf: Record<string, string>): string | null => {
      const vault = getVault()
      if (vault.state() !== 'unlocked' || !Array.isArray(results) || results.length === 0) return null
      try {
        const { hosts, failed, needPatch, packages, securityPackages, critical, important, moderate, low } = scanCounts(results)
        const labels = results.map((r) => labelOf?.[r.hostId] ?? r.hostId)
        return vault.savePatchScan({
          counts: { hosts, failed, needPatch, packages, securityPackages, critical, important, moderate, low },
          labels,
          results,
          labelOf: labelOf ?? {}
        })
      } catch (error) {
        console.error('[diag] cannot save patch scan history:', error)
        return null
      }
    }
  )

  ipcMain.handle(IPC.PATCH_SCAN_LIST, (): PatchScanDto[] => {
    touchActivity()
    return getVault().listPatchScans()
  })

  ipcMain.handle(IPC.PATCH_SCAN_GET, (_event, id: string): PatchScanDetailDto | null => {
    touchActivity()
    return getVault().getPatchScan(id)
  })

  // Hai đường xoá chặn khi vault khoá: `ensureDb()` mở được DB không cần khoá, nên thiếu guard này
  // `DELETE` chạy được sau lưng màn hình khoá (cùng lý do với lịch sử lệnh).
  ipcMain.handle(IPC.PATCH_SCAN_DELETE, (_event, id: string): void => {
    if (getVault().state() !== 'unlocked') return
    touchActivity()
    getVault().deletePatchScan(id)
  })

  ipcMain.handle(IPC.PATCH_SCAN_CLEAR, (): number => {
    if (getVault().state() !== 'unlocked') return 0
    touchActivity()
    return getVault().clearPatchScans()
  })

  /**
   * Mô tả CVE của một máy, chỉ chạy khi người dùng mở bảng lỗ hổng. Tách khỏi lần quét vì
   * `updateinfo info` dài vài KB mỗi advisory — quét cả fleet mà kéo theo thì chậm và nặng.
   * Có trần byte: vượt thì dùng phần đã đọc được và báo là đã cắt.
   */
  ipcMain.handle(IPC.DIAG_CVE_INFO, async (event, hostId: string, manager: PackageManagerDto): Promise<CveInfoDto> => {
    touchActivity()
    const command = cveInfoCommand(manager)
    if (!command) return { descriptions: {} }
    try {
      const res = await run(event, hostId, command, PKG_LIST_TIMEOUT_MS, CVE_INFO_MAX_BYTES)
      const descriptions = Object.fromEntries(parseCveDescriptions(res.stdout))
      if (!res.ok && Object.keys(descriptions).length === 0) return { descriptions, error: res.error ?? 'updateinfo không trả gì' }
      return { descriptions, truncated: res.truncated }
    } catch (error) {
      return { descriptions: {}, error: error instanceof Error ? error.message : String(error) }
    }
  })
}
