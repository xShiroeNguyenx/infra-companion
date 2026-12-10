/**
 * "DB đang kẹt ở đâu": chụp một lần trạng thái khoá của MySQL/MariaDB rồi chỉ ra ai đang chặn ai.
 * Kiểu dữ liệu dùng chung main ↔ renderer. Logic nằm ở `packages/core/src/dblocks/` (có test).
 */

/** Một kết nối trong processlist, đã chuẩn hoá. */
export interface DbThreadDto {
  id: number
  user: string
  /** `host:port` của client. Là địa chỉ máy app, cần cho việc lần ra ai gửi query. */
  host: string
  db: string | null
  /** `Query`, `Sleep`, `Connect`, `Binlog Dump`… */
  command: string
  /** Số giây ở trạng thái hiện tại (cột TIME). */
  timeSec: number
  state: string
  /** Câu đang chạy, đã gộp về một dòng và cắt ngắn. null = không chạy gì (Sleep). */
  info: string | null
  /** Transaction InnoDB đang mở của kết nối này (nếu có). */
  trx: DbTrxDto | null
}

export interface DbTrxDto {
  trxId: string
  /** `RUNNING`, `LOCK WAIT`, `ROLLING BACK`, `COMMITTING`. */
  state: string
  /** Transaction đã mở bao lâu (giây). Khác `timeSec` của thread: một trx có thể chạy nhiều câu. */
  ageSec: number
  rowsLocked: number
  rowsModified: number
}

/**
 * Độ chắc của một quan hệ "chặn":
 * - `confirmed`: InnoDB tự báo (bảng lock-wait), không có chỗ đoán.
 * - `suspected`: khoá cấp bảng (MyISAM, metadata lock) không có bảng nào ghi ai giữ; suy ra từ
 *   việc kết nối đang chờ và kết nối đang chạy cùng nhắc tới một bảng.
 */
export type DbLockConfidence = 'confirmed' | 'suspected'

/** Loại chờ, đọc từ STATE của thread đang chờ. */
export type DbWaitKind = 'row' | 'table' | 'metadata' | 'other'

export interface DbWaitEdgeDto {
  waiterId: number
  blockerId: number
  confidence: DbLockConfidence
  kind: DbWaitKind
  /** `db.table` nếu biết. */
  table: string | null
  /** Chế độ khoá InnoDB (`X`, `S,GAP`…) khi có. */
  lockMode: string | null
}

/** Một chuỗi kẹt: gốc là kẻ chặn KHÔNG chờ ai, kèm mọi kết nối chờ nó (trực tiếp lẫn gián tiếp). */
export interface DbBlockChainDto {
  rootId: number
  confidence: DbLockConfidence
  /** Số kết nối đang chờ (trực tiếp + gián tiếp) sau gốc. */
  waiterCount: number
  /** Kết nối chờ lâu nhất trong chuỗi (giây). */
  longestWaitSec: number
  tables: string[]
  edges: DbWaitEdgeDto[]
}

export type DbFindingKind =
  | 'blocking-chain'
  | 'idle-in-transaction'
  | 'long-transaction'
  | 'long-query'
  | 'waiting-no-blocker'
  | 'many-waiting'
  | 'limited-privilege'

export interface DbFindingDto {
  kind: DbFindingKind
  severity: 'critical' | 'warning' | 'info'
  /** Kết nối liên quan (để UI tô sáng / hiện lệnh KILL). */
  threadIds: number[]
  /** Dữ liệu cho câu chữ do renderer dịch. */
  params: Record<string, string | number>
}

/** Lệnh gợi ý — app KHÔNG tự chạy, chỉ hiện kèm nút chép (chép phải xác nhận). */
export interface DbKillSuggestionDto {
  threadId: number
  /** `KILL QUERY n` (dừng câu đang chạy, giữ kết nối) hoặc `KILL n` (cắt kết nối, rollback trx). */
  sql: string
  kind: 'query' | 'connection'
  /** Vì sao gợi ý: gốc chuỗi kẹt / transaction treo. */
  reason: 'root-blocker' | 'idle-in-transaction'
}

export type DbLockSource = 'processlist' | 'trx' | 'lockWaits' | 'openTables' | 'version'

export interface DbLockReportDto {
  /** Thời điểm chụp (ms epoch). */
  takenAt: number
  /** `8.0.36`, `10.6.16-MariaDB`… null nếu không đọc được. */
  version: string | null
  threads: DbThreadDto[]
  edges: DbWaitEdgeDto[]
  chains: DbBlockChainDto[]
  findings: DbFindingDto[]
  kills: DbKillSuggestionDto[]
  /** `db.table` → số lần đang được dùng (SHOW OPEN TABLES … In_use > 0). */
  openTablesInUse: { table: string; inUse: number; nameLocked: number }[]
  /** Nguồn nào đọc hỏng và vì sao. Một nguồn hỏng không làm hỏng cả báo cáo. */
  sourceErrors: { source: DbLockSource; message: string }[]
  counts: { total: number; active: number; waiting: number; inTransaction: number }
}

/** Chỗ lấy credential MySQL. Mật khẩu gõ tay chỉ đi một chiều renderer → main, không lưu. */
export type DbLocksCredential =
  | { kind: 'server' }
  | { kind: 'manual'; user: string; password: string }
  | { kind: 'repl'; pairId: string; /** null = master */ replicaId: string | null }

export interface DbLocksScanInput {
  /** Host SSH chạy `mysql` CLI. Bỏ trống khi đi qua tunnel hoặc cụm replication. */
  hostId: string
  /**
   * Tunnel đã lưu (loại L) trỏ tới MySQL. Có thì app nối mysql2 thẳng vào đầu local của tunnel,
   * không cần MySQL hay `mysql` CLI trên server SSH. Khi đó credential phải là `manual`
   * (không có `~/.my.cnf` nào để đọc); `port`/`binary` bị bỏ qua.
   */
  tunnelId?: string
  credential: DbLocksCredential
  /** Cổng MySQL trên server. Mặc định 3306. */
  port?: number
  /** `mysql` hoặc `mariadb`. */
  binary?: string
  /** Ngưỡng (giây) coi là "lâu". Mặc định 30. */
  longSec?: number
}
