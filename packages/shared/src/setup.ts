/**
 * MCP Installer (F-setup) — cho agent (Claude Code, Codex…) cài đặt một server MỚI qua MCP, bằng
 * quyền root, dưới mắt người dùng.
 *
 * Những điều không đổi, mọi chỗ khác dựa vào:
 *  · phiên cài đặt chỉ sống trong bộ nhớ của main: thoát app / khoá vault / hết hạn là quyền root
 *    mất ngay; mức `setup` KHÔNG bao giờ được ghi vào cấu hình MCP trên đĩa;
 *  · không lệnh nào tự chạy khi người dùng chưa đồng ý — từng lệnh, hoặc cả danh sách lệnh agent
 *    gửi trước (lệnh có nhãn nguy hiểm vẫn hỏi riêng);
 *  · trang giám sát phải đang mở: đóng trang thì lệnh mới đứng chờ, không chạy;
 *  · agent vẫn không thấy địa chỉ, user hay mật khẩu của máy.
 */

/** Cách duyệt: từng lệnh một, hoặc duyệt một lần cả danh sách agent gửi (`setup_submit_plan`). */
export type SetupApprovalMode = 'each' | 'plan'

export const SETUP_APPROVAL_MODES: readonly SetupApprovalMode[] = ['each', 'plan']

/**
 * Nhãn cảnh báo gắn vào lệnh ở hộp duyệt, để người dùng không duyệt theo quán tính:
 *  · `lockout`       — có thể làm mất kết nối SSH (tường lửa, sshd, mạng, reboot, mật khẩu…);
 *  · `remote-script` — chạy script tải thẳng từ mạng (`curl … | bash`);
 *  · `destructive`   — xoá / ghi đè dữ liệu khó lấy lại (`rm -rf` thư mục hệ thống, `dd`, `mkfs`…);
 *  · `hidden-chars`  — có ký tự vô hình / điều khiển / xuống dòng: thứ hiện ra có thể khác thứ chạy;
 *  · `secret`        — lệnh chứa thứ trông như mật khẩu; nhật ký và biên bản sẽ che nó đi.
 */
export type SetupHazard = 'lockout' | 'remote-script' | 'destructive' | 'hidden-chars' | 'secret'

/** Nhãn mà ngay cả khi cả danh sách đã được duyệt, lệnh mang nó vẫn phải hỏi riêng. */
export const SETUP_ALWAYS_ASK: readonly SetupHazard[] = ['lockout', 'remote-script', 'destructive', 'hidden-chars']

/**
 * Trạng thái một lệnh:
 *  · `awaiting` chờ người dùng duyệt · `queued` đã duyệt, chờ tới lượt / chờ trang giám sát mở
 *  · `running` · `done` mã thoát 0 · `failed` mã thoát khác 0 hoặc lỗi kết nối
 *  · `denied` bị từ chối · `stopped` bị dừng tay · `timeout` quá thời gian · `blocked` bị chặn cứng.
 */
export type SetupJobStatus = 'awaiting' | 'queued' | 'running' | 'done' | 'failed' | 'denied' | 'stopped' | 'timeout' | 'blocked'

export const SETUP_JOB_FINAL: readonly SetupJobStatus[] = ['done', 'failed', 'denied', 'stopped', 'timeout', 'blocked']

export interface SetupJobDto {
  id: string
  /** Thứ tự trong phiên, đếm từ 1 — dùng để hiện "#12". */
  seq: number
  /** Bước của kế hoạch (đếm từ 0) mà lệnh thuộc về; null = không có kế hoạch / không xếp được. */
  step: number | null
  /** Lệnh khớp với lệnh thứ mấy trong bước đó của kế hoạch (để tính tiến độ); null = lệnh ngoài kế hoạch. */
  planIndex: number | null
  /** Lệnh agent gửi — ĐÃ che bí mật. */
  command: string
  /** Lệnh người dùng sửa trước khi duyệt (đã che) — có thì đây mới là lệnh đã chạy. */
  editedCommand?: string
  /**
   * Lệnh NGUYÊN VĂN, chỉ có khi đang chờ duyệt: người duyệt phải thấy đúng thứ sẽ chạy, không
   * phải bản đã che. Duyệt / từ chối xong là trường này biến mất.
   */
  pendingCommand?: string
  /** Đang chờ người dùng duyệt cả danh sách (lệnh nằm trong kế hoạch chưa được duyệt). */
  waitingPlan?: boolean
  hazards: SetupHazard[]
  status: SetupJobStatus
  /** Ai cho chạy: người dùng bấm duyệt, hay nằm trong danh sách đã duyệt. */
  approvedBy: 'user' | 'plan' | null
  requestedAt: number
  startedAt?: number
  endedAt?: number
  exitCode?: number | null
  /** Số dòng output đã nhận. */
  lines: number
  /** Thời hạn chạy (phút). */
  timeoutMinutes: number
  /** Vì sao bị chặn / lỗi — câu ngắn, không chứa địa chỉ. */
  detail?: string
}

export interface SetupPlanStepDto {
  title: string
  /** Lệnh của bước — ĐÃ che bí mật. */
  commands: string[]
}

/**
 * Kế hoạch agent gửi:
 *  · `none` chưa có · `recorded` đã nhận (chế độ duyệt từng lệnh — chỉ để hiện tiến độ)
 *  · `awaiting` chờ duyệt cả danh sách · `approved` · `rejected`.
 */
export type SetupPlanStatus = 'none' | 'recorded' | 'awaiting' | 'approved' | 'rejected'

/** Cách lên root đã dò được lúc bật phiên. */
export type SetupRootMode = 'root' | 'sudo-nopasswd' | 'sudo-password'

/**
 * Trạng thái phiên:
 *  · `checking` đang kiểm quyền root + chụp hiện trạng · `ready` chờ agent
 *  · `running` có lệnh đang chạy / chờ · `paused` người dùng tạm dừng
 *  · `finishing` đang chụp hiện trạng sau + ghi biên bản · `finished` · `stopped` người dùng dừng
 *  · `failed` không bật được (không lên được root…) — `error` nói vì sao.
 */
export type SetupSessionStatus = 'checking' | 'ready' | 'running' | 'paused' | 'finishing' | 'finished' | 'stopped' | 'failed'

export const SETUP_SESSION_ENDED: readonly SetupSessionStatus[] = ['finished', 'stopped', 'failed']

export interface SetupOsDto {
  id: string
  name: string
  version: string
}

export interface SetupSessionDto {
  id: string
  hostId: string
  hostLabel: string
  status: SetupSessionStatus
  approvalMode: SetupApprovalMode
  /** Yêu cầu người dùng viết cho agent. */
  request: string
  startedAt: number
  expiresAt: number
  endedAt?: number
  rootMode?: SetupRootMode
  os?: SetupOsDto
  plan: {
    status: SetupPlanStatus
    steps: SetupPlanStepDto[]
    /** Kế hoạch NGUYÊN VĂN, chỉ có khi đang chờ duyệt cả danh sách (như `pendingCommand`). */
    pending?: SetupPlanStepDto[]
  }
  /** Thời hạn mặc định cho mỗi lệnh (phút). */
  jobTimeoutMinutes: number
  jobs: SetupJobDto[]
  /** File cấu hình bị sửa từ lúc bắt đầu (đo bằng `find -newer`). */
  changedFiles: string[]
  /** Trang giám sát đang mở và cửa sổ đang hiện. */
  watching: boolean
  /**
   * Mã phiên: agent phải gửi kèm MỌI lời gọi `setup_*`, nên chỉ agent nhận lời nhắn giao việc mới
   * điều khiển được phiên — agent khác cùng token MCP thì không. Chỉ có khi phiên còn sống.
   */
  agentKey?: string
  /** Tên client MCP gọi gần nhất KÈM ĐÚNG mã phiên (tự khai — chỉ để hiển thị). */
  agentClient?: string
  /** Client đã gọi vào phiên mà thiếu / sai mã phiên — đã bị từ chối (tên tự khai). */
  rejectedClients: string[]
  lastAgentCallAt?: number
  /** Agent đã nộp phần tóm tắt qua `setup_finish`. */
  agentSummary?: string
  error?: string
  /** Biên bản đã ghi. */
  reportPath?: string
}

/** Một dòng output (hoặc dòng hệ thống: "bắt đầu", "đã duyệt"…) của phiên. */
export interface SetupLogLineDto {
  jobId: string | null
  ts: number
  text: string
  source: 'stdout' | 'stderr' | 'system'
  /**
   * Dòng hệ thống: loại sự kiện, giao diện ghép câu theo ngôn ngữ đang dùng. `text` là lệnh (đã
   * che) hoặc chi tiết ngắn; `code` là mã thoát với `exit`.
   */
  event?: SetupLogEvent
  code?: number | null
}

export type SetupLogEvent =
  | 'ready'
  | 'command'
  | 'exit'
  | 'approved'
  | 'approved-plan'
  | 'denied'
  | 'stopped'
  | 'timeout'
  | 'blocked'
  | 'error'
  | 'plan'
  | 'paused'
  | 'resumed'
  | 'finished'
  | 'rejected'
  | 'rekeyed'

export interface SetupStartInput {
  hostId: string
  request: string
  approvalMode: SetupApprovalMode
  /** Bật quyền root bao lâu (phút). */
  durationMinutes: number
  /** Thời hạn mặc định cho mỗi lệnh (phút). */
  jobTimeoutMinutes: number
  /** Bật quyền root cho agent là việc lớn → bắt nhập lại master password (như đường xem lại bí mật). */
  masterPassword: string
  /** Ngôn ngữ của biên bản — theo ngôn ngữ giao diện lúc bắt đầu. */
  lang: 'vi' | 'en' | 'ja'
}

/** Trạng thái màn hình giám sát: phiên hiện tại (hoặc phiên vừa xong) + nhật ký của nó. */
export interface SetupStateDto {
  session: SetupSessionDto | null
  log: SetupLogLineDto[]
}

export type SetupStartResult = { ok: true; session: SetupSessionDto } | { ok: false; code: 'bad-password' | 'locked-out' | 'vault-locked' | 'busy' | 'not-ssh' | 'no-host' | 'invalid'; retryAfterMs?: number; remaining?: number }

export interface SetupDecision {
  jobId: string
  approve: boolean
  /** Người dùng sửa lệnh trước khi duyệt. */
  command?: string
}

export interface SetupReportEntryDto {
  path: string
  name: string
  hostLabel: string
  createdAt: number
  sizeBytes: number
}

export const SETUP_REQUEST_MAX = 2_000
export const SETUP_MAX_COMMAND_LENGTH = 8_000
export const SETUP_DURATION_OPTIONS = [60, 120, 240] as const
export const SETUP_DEFAULT_DURATION_MIN = 120
export const SETUP_JOB_TIMEOUT_OPTIONS = [10, 30, 60] as const
export const SETUP_DEFAULT_JOB_TIMEOUT_MIN = 30
export const SETUP_MAX_JOB_TIMEOUT_MIN = 60
export const SETUP_MAX_PLAN_STEPS = 50
export const SETUP_MAX_PLAN_COMMANDS = 300

/** Gộp khoảng trắng — so lệnh agent gửi với lệnh trong kế hoạch đã duyệt. */
export function normalizeSetupCommand(command: string): string {
  return command.trim().replace(/\s+/g, ' ')
}

export function isSetupJobFinal(status: SetupJobStatus): boolean {
  return SETUP_JOB_FINAL.includes(status)
}

export function isSetupSessionEnded(status: SetupSessionStatus): boolean {
  return SETUP_SESSION_ENDED.includes(status)
}

export function clampSetupMinutes(value: unknown, options: readonly number[], fallback: number): number {
  return typeof value === 'number' && options.includes(value) ? value : fallback
}
