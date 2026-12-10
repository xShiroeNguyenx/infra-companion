import type {
  DbBlockChainDto,
  DbFindingDto,
  DbKillSuggestionDto,
  DbLockConfidence,
  DbLockReportDto,
  DbLockSource,
  DbThreadDto,
  DbTrxDto,
  DbWaitEdgeDto,
  DbWaitKind
} from '@infra/shared'

/**
 * "DB đang kẹt ở đâu" — phần THUẦN: câu SQL, chuẩn hoá row, dựng đồ thị chặn/chờ và lời khuyên.
 *
 * Hai loại khoá cần xử khác nhau:
 *  - Khoá DÒNG của InnoDB: server tự ghi ai chờ ai (`data_lock_waits` ở MySQL 8,
 *    `INNODB_LOCK_WAITS` ở 5.7/MariaDB) → quan hệ `confirmed`.
 *  - Khoá BẢNG (MyISAM "Waiting for table level lock") và metadata lock: KHÔNG có bảng nào ghi
 *    kẻ giữ. Chỉ suy được: kết nối đang chạy cùng bảng, đã chạy từ trước lúc người kia bắt đầu
 *    chờ → quan hệ `suspected`. UI phải nói rõ đây là suy đoán.
 *
 * Câu SQL ở đây cố ý KHÔNG có dấu nháy đơn, `$`, backslash: chúng đi qua `mysql -e '…'` trên
 * host có login-script, mỗi hop bóc một lớp quote (xem `replication/probe.ts`).
 */

export type Row = Record<string, unknown>

export const DB_LOCKS_SQL = {
  version: 'SELECT VERSION() AS version, CURRENT_USER() AS current_user_name',
  /**
   * Bỏ kết nối Sleep KHÔNG giữ transaction (pool của app có thể có hàng nghìn) — chỉ giữ kết
   * nối đang chạy gì đó (INFO có giá trị) hoặc đang ôm transaction. Câu gộp về một dòng ngay
   * trong SQL để output `\G` không bị vỡ dòng.
   */
  processlist: [
    'SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, LEFT(REPLACE(REPLACE(INFO, CHAR(10), CHAR(32)), CHAR(13), CHAR(32)), 1000) AS INFO FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND (INFO IS NOT NULL OR ID IN (SELECT trx_mysql_thread_id FROM information_schema.INNODB_TRX)) ORDER BY TIME DESC LIMIT 2000',
    // Không đọc được INNODB_TRX (thiếu quyền / engine tắt) → vẫn lấy được các câu đang chạy
    'SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, LEFT(REPLACE(REPLACE(INFO, CHAR(10), CHAR(32)), CHAR(13), CHAR(32)), 1000) AS INFO FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND INFO IS NOT NULL ORDER BY TIME DESC LIMIT 2000'
  ],
  trx: 'SELECT trx_id, trx_state, trx_mysql_thread_id, trx_rows_locked, trx_rows_modified, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS age_sec FROM information_schema.INNODB_TRX',
  /**
   * MySQL 8 trước (5.7 đã có bảng cũ nhưng 8.0 xoá nó), rồi tới bảng cũ cho 5.7 / MariaDB.
   * Cố ý KHÔNG join `performance_schema.data_locks` để lấy tên bảng: trên server đang ôm hàng
   * triệu row lock, quét bảng đó chính là thêm tải vào lúc DB đang kẹt. Tên bảng suy từ câu
   * query của bên chờ.
   */
  lockWaits: [
    'SELECT r.trx_mysql_thread_id AS waiting_thread, b.trx_mysql_thread_id AS blocking_thread FROM performance_schema.data_lock_waits w JOIN information_schema.INNODB_TRX r ON r.trx_id = w.REQUESTING_ENGINE_TRANSACTION_ID JOIN information_schema.INNODB_TRX b ON b.trx_id = w.BLOCKING_ENGINE_TRANSACTION_ID',
    'SELECT r.trx_mysql_thread_id AS waiting_thread, b.trx_mysql_thread_id AS blocking_thread, l.lock_table AS lock_table, l.lock_mode AS lock_mode FROM information_schema.INNODB_LOCK_WAITS w JOIN information_schema.INNODB_TRX r ON r.trx_id = w.requesting_trx_id JOIN information_schema.INNODB_TRX b ON b.trx_id = w.blocking_trx_id LEFT JOIN information_schema.INNODB_LOCKS l ON l.lock_id = w.requested_lock_id'
  ],
  openTables: 'SHOW OPEN TABLES WHERE In_use > 0',
  /**
   * Quyền toàn cục của user đang đăng nhập. User thường chỉ thấy dòng của mình; user đọc được bảng
   * `mysql` thì thấy mọi user, nên lọc theo GRANTEE ở JS (câu SQL không được có dấu nháy).
   */
  privileges: 'SELECT GRANTEE, PRIVILEGE_TYPE FROM information_schema.USER_PRIVILEGES'
} as const

/**
 * User đang đăng nhập có quyền PROCESS không. Thiếu quyền đó thì processlist chỉ hiện kết nối của
 * chính user này. `null` = không biết chắc (không có dòng nào khớp user).
 */
export function hasProcessPrivilege(rows: Row[], currentUser: string | null): boolean | null {
  if (!currentUser) return null
  // GRANTEE dạng 'user'@'host' (có nháy), CURRENT_USER() dạng user@host
  const mine = rows.filter((row) => (str(row, 'GRANTEE') ?? '').replace(/'/g, '') === currentUser)
  if (mine.length === 0) return null
  return mine.some((row) => /^(PROCESS|SUPER)$/i.test(str(row, 'PRIVILEGE_TYPE') ?? ''))
}

/** Lỗi "bảng/cú pháp này bản server đó không có" → được thử câu thay thế. Lỗi quyền thì KHÔNG. */
export function isMissingObjectError(message: string): boolean {
  const text = String(message ?? '')
  if (/\b(1146|1109|1064)\b/.test(text)) return true
  return /doesn't exist|unknown table|you have an error in your sql syntax/i.test(text)
}

// ---------------------------------------------------------------------------
// Đọc giá trị row (driver trả kiểu thật, CLI `\G` trả chuỗi và chữ "NULL")
// ---------------------------------------------------------------------------

function field(row: Row, name: string): unknown {
  if (name in row) return row[name]
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(row)) if (key.toLowerCase() === lower) return value
  return undefined
}

function str(row: Row, name: string): string | null {
  const value = field(row, name)
  if (value === null || value === undefined) return null
  const text = String(value)
  return text.toUpperCase() === 'NULL' ? null : text
}

function num(row: Row, name: string): number | null {
  const value = field(row, name)
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return Number(value)
  const text = String(value).trim()
  if (text === '' || text.toUpperCase() === 'NULL') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

const INFO_MAX = 1000

function oneLine(text: string | null): string | null {
  if (text === null) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat === '') return null
  return flat.length > INFO_MAX ? `${flat.slice(0, INFO_MAX)}…` : flat
}

// ---------------------------------------------------------------------------
// Chuẩn hoá
// ---------------------------------------------------------------------------

export function parseTrxRows(rows: Row[]): Map<number, DbTrxDto> {
  const out = new Map<number, DbTrxDto>()
  for (const row of rows) {
    const threadId = num(row, 'trx_mysql_thread_id')
    if (threadId === null || threadId <= 0) continue
    out.set(threadId, {
      trxId: str(row, 'trx_id') ?? '',
      state: (str(row, 'trx_state') ?? '').toUpperCase(),
      ageSec: Math.max(0, num(row, 'age_sec') ?? 0),
      rowsLocked: num(row, 'trx_rows_locked') ?? 0,
      rowsModified: num(row, 'trx_rows_modified') ?? 0
    })
  }
  return out
}

export function parseProcessRows(rows: Row[], trx: Map<number, DbTrxDto>): DbThreadDto[] {
  const out: DbThreadDto[] = []
  const seen = new Set<number>()
  for (const row of rows) {
    const id = num(row, 'ID')
    if (id === null || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      user: str(row, 'USER') ?? '',
      host: str(row, 'HOST') ?? '',
      db: str(row, 'DB'),
      command: str(row, 'COMMAND') ?? '',
      timeSec: Math.max(0, num(row, 'TIME') ?? 0),
      state: str(row, 'STATE') ?? '',
      info: oneLine(str(row, 'INFO')),
      trx: trx.get(id) ?? null
    })
  }
  return out.sort((a, b) => b.timeSec - a.timeSec || a.id - b.id)
}

/** `` `shop`.`orders` `` / `shop . orders` → `shop.orders` (thường hoá để so khớp). */
export function normalizeTable(raw: string, defaultDb: string | null): string | null {
  const parts = raw
    .split('.')
    .map((p) => p.trim().replace(/^`|`$/g, '').trim().toLowerCase())
    .filter((p) => p !== '')
  if (parts.length === 0) return null
  if (parts.length === 1) return defaultDb ? `${defaultDb.toLowerCase()}.${parts[0]}` : parts[0]!
  return `${parts[parts.length - 2]}.${parts[parts.length - 1]}`
}

const IDENT = '(?:`[^`]+`|[A-Za-z0-9_$]+)'
const TABLE_RE = new RegExp(
  `\\b(?:from|join|into|update|table|tables)\\s+(${IDENT}(?:\\s*\\.\\s*${IDENT})?)`,
  'gi'
)
/** Từ khoá trùng chỗ đứng của tên bảng — không phải bảng. */
const NOT_TABLES = new Set(['select', 'set', 'where', 'values', 'value', 'dual', 'if', 'ignore', 'low_priority', 'only', 'lateral'])

/**
 * Các bảng một câu SQL nhắc tới — đủ để ghép "cùng bảng", KHÔNG phải parser SQL. Sai sót đã
 * biết: `FROM a, b` chỉ lấy `a`; `EXTRACT(x FROM col)` lấy nhầm `col`. Chấp nhận được vì mọi
 * quan hệ suy từ đây đều mang nhãn `suspected`.
 */
export function extractTables(sql: string | null, defaultDb: string | null): string[] {
  if (!sql) return []
  const found = new Set<string>()
  for (const m of sql.matchAll(TABLE_RE)) {
    const raw = m[1]!
    if (NOT_TABLES.has(raw.replace(/`/g, '').toLowerCase())) continue
    const table = normalizeTable(raw, defaultDb)
    if (table) found.add(table)
  }
  return [...found]
}

/** Đọc STATE (và trạng thái trx) → kết nối này có đang chờ khoá không, loại gì. */
export function waitKind(thread: DbThreadDto): DbWaitKind | null {
  const state = thread.state.toLowerCase()
  if (/waiting for table level lock|^locked$|waiting for table flush/.test(state)) return 'table'
  if (/metadata lock|waiting for global read lock|waiting for commit lock|waiting for schema/.test(state))
    return 'metadata'
  if (thread.trx?.state === 'LOCK WAIT') return 'row'
  if (/^waiting for .*lock/.test(state)) return 'other'
  return null
}

/** Thread hệ thống — không bao giờ là "query chạy lâu" cần xử. */
function isSystemThread(t: DbThreadDto): boolean {
  if (t.user === 'system user' || t.user === 'event_scheduler') return true
  return /^(binlog dump|daemon|connect|killed)/i.test(t.command)
}

// ---------------------------------------------------------------------------
// Dựng quan hệ chặn
// ---------------------------------------------------------------------------

export function buildEdges(threads: DbThreadDto[], lockWaitRows: Row[]): DbWaitEdgeDto[] {
  const byId = new Map(threads.map((t) => [t.id, t]))
  const edges: DbWaitEdgeDto[] = []
  const key = (w: number, b: number) => `${w}>${b}`
  const have = new Set<string>()
  const waitersWithConfirmed = new Set<number>()

  for (const row of lockWaitRows) {
    const waiterId = num(row, 'waiting_thread')
    const blockerId = num(row, 'blocking_thread')
    if (waiterId === null || blockerId === null || waiterId === blockerId) continue
    if (have.has(key(waiterId, blockerId))) continue
    have.add(key(waiterId, blockerId))
    waitersWithConfirmed.add(waiterId)
    const waiter = byId.get(waiterId)
    const lockTable = str(row, 'lock_table')
    edges.push({
      waiterId,
      blockerId,
      confidence: 'confirmed',
      kind: 'row',
      table: lockTable
        ? normalizeTable(lockTable, null)
        : (extractTables(waiter?.info ?? null, waiter?.db ?? null)[0] ?? null),
      lockMode: str(row, 'lock_mode')
    })
  }

  for (const waiter of threads) {
    const kind = waitKind(waiter)
    if (kind !== 'table' && kind !== 'metadata') continue
    if (waitersWithConfirmed.has(waiter.id)) continue
    const tables = new Set(extractTables(waiter.info, waiter.db))

    // Kẻ giữ phải đã giữ khoá TRƯỚC lúc bên này bắt đầu chờ → chạy lâu hơn thời gian chờ.
    const runners = threads.filter(
      (t) =>
        t.id !== waiter.id &&
        waitKind(t) === null &&
        t.timeSec >= waiter.timeSec &&
        extractTables(t.info, t.db).some((x) => tables.has(x))
    )
    let candidates: { thread: DbThreadDto; table: string | null }[] = runners.map((t) => ({
      thread: t,
      table: extractTables(t.info, t.db).find((x) => tables.has(x)) ?? null
    }))

    // Metadata lock mà không ai đang chạy trên bảng đó: thủ phạm kinh điển là kết nối ngủ nhưng
    // còn ôm transaction đã đụng bảng (không còn INFO nên không ghép được theo tên bảng).
    if (candidates.length === 0 && kind === 'metadata') {
      candidates = threads
        .filter((t) => t.id !== waiter.id && t.command === 'Sleep' && t.trx && t.trx.ageSec >= waiter.timeSec)
        .map((t) => ({ thread: t, table: null }))
    }

    for (const c of candidates) {
      if (have.has(key(waiter.id, c.thread.id))) continue
      have.add(key(waiter.id, c.thread.id))
      edges.push({
        waiterId: waiter.id,
        blockerId: c.thread.id,
        confidence: 'suspected',
        kind,
        table: c.table ?? [...tables][0] ?? null,
        lockMode: null
      })
    }
  }
  return edges
}

/**
 * Gom quan hệ thành chuỗi theo GỐC — kẻ chặn không tự chờ ai. Chuỗi xếp theo số người chờ rồi
 * thời gian chờ dài nhất. Vòng (deadlock chưa kịp được InnoDB cắt) không làm treo: mỗi thread
 * chỉ duyệt một lần trên mỗi chuỗi.
 */
export function buildChains(threads: DbThreadDto[], edges: DbWaitEdgeDto[]): DbBlockChainDto[] {
  const byId = new Map(threads.map((t) => [t.id, t]))
  const waitersOf = new Map<number, DbWaitEdgeDto[]>()
  const isWaiter = new Set<number>()
  for (const e of edges) {
    const list = waitersOf.get(e.blockerId) ?? []
    list.push(e)
    waitersOf.set(e.blockerId, list)
    isWaiter.add(e.waiterId)
  }

  let roots = [...waitersOf.keys()].filter((id) => !isWaiter.has(id))
  // Toàn vòng, không có gốc: lấy kẻ chặn chạy lâu nhất làm gốc để vẫn hiện được.
  if (roots.length === 0 && waitersOf.size > 0) {
    roots = [[...waitersOf.keys()].sort((a, b) => (byId.get(b)?.timeSec ?? 0) - (byId.get(a)?.timeSec ?? 0))[0]!]
  }

  const chains: DbBlockChainDto[] = []
  for (const rootId of roots) {
    const chainEdges: DbWaitEdgeDto[] = []
    const visited = new Set<number>([rootId])
    const queue = [rootId]
    while (queue.length > 0) {
      const blocker = queue.shift()!
      for (const e of waitersOf.get(blocker) ?? []) {
        chainEdges.push(e)
        if (!visited.has(e.waiterId)) {
          visited.add(e.waiterId)
          queue.push(e.waiterId)
        }
      }
    }
    const waiterIds = new Set(chainEdges.map((e) => e.waiterId))
    waiterIds.delete(rootId)
    const confidence: DbLockConfidence = chainEdges.every((e) => e.confidence === 'confirmed')
      ? 'confirmed'
      : 'suspected'
    chains.push({
      rootId,
      confidence,
      waiterCount: waiterIds.size,
      longestWaitSec: Math.max(0, ...[...waiterIds].map((id) => byId.get(id)?.timeSec ?? 0)),
      tables: [...new Set(chainEdges.map((e) => e.table).filter((t): t is string => !!t))],
      edges: chainEdges
    })
  }
  return chains.sort((a, b) => b.waiterCount - a.waiterCount || b.longestWaitSec - a.longestWaitSec)
}

// ---------------------------------------------------------------------------
// Báo cáo
// ---------------------------------------------------------------------------

export interface DbLocksAnalyzeInput {
  takenAt: number
  version: string | null
  /** `user@host` từ CURRENT_USER() — để nhận ra "chỉ thấy kết nối của chính mình". */
  currentUser: string | null
  processlist: Row[]
  trx: Row[]
  lockWaits: Row[]
  openTables: Row[]
  sourceErrors: { source: DbLockSource; message: string }[]
  /** Kết quả `hasProcessPrivilege`. Bỏ trống / null = không biết, rơi về cách đoán theo user nhìn thấy. */
  processPrivilege?: boolean | null
  /** Ngưỡng "lâu" (giây). */
  longSec: number
}

export function analyzeDbLocks(input: DbLocksAnalyzeInput): DbLockReportDto {
  const longSec = Math.max(1, Math.round(input.longSec))
  const trx = parseTrxRows(input.trx)
  const threads = parseProcessRows(input.processlist, trx)
  const byId = new Map(threads.map((t) => [t.id, t]))
  const edges = buildEdges(threads, input.lockWaits)
  const chains = buildChains(threads, edges)
  const findings: DbFindingDto[] = []
  const kills: DbKillSuggestionDto[] = []
  const killed = new Set<number>()

  const rootIds = new Set(chains.map((c) => c.rootId))
  const involved = new Set<number>()
  for (const e of edges) {
    involved.add(e.waiterId)
    involved.add(e.blockerId)
  }

  for (const chain of chains) {
    const root = byId.get(chain.rootId)
    findings.push({
      kind: 'blocking-chain',
      severity: chain.waiterCount >= 5 || chain.longestWaitSec >= longSec ? 'critical' : 'warning',
      threadIds: [chain.rootId, ...new Set(chain.edges.map((e) => e.waiterId))],
      params: {
        id: chain.rootId,
        waiters: chain.waiterCount,
        waitSec: chain.longestWaitSec,
        tables: chain.tables.join(', '),
        confidence: chain.confidence
      }
    })
    if (!killed.has(chain.rootId)) {
      killed.add(chain.rootId)
      // Còn transaction: KILL QUERY chỉ dừng câu hiện tại, khoá dòng vẫn bị giữ tới khi trx kết
      // thúc → phải cắt cả kết nối (rollback). Không có trx (MyISAM): dừng câu là nhả khoá.
      const wholeConnection = !!root?.trx || root?.command === 'Sleep'
      kills.push({
        threadId: chain.rootId,
        sql: wholeConnection ? `KILL ${chain.rootId}` : `KILL QUERY ${chain.rootId}`,
        kind: wholeConnection ? 'connection' : 'query',
        reason: 'root-blocker'
      })
    }
  }

  for (const t of threads) {
    if (!t.trx || rootIds.has(t.id)) continue
    if (t.command === 'Sleep' && t.trx.ageSec >= longSec) {
      findings.push({
        kind: 'idle-in-transaction',
        severity: 'warning',
        threadIds: [t.id],
        params: { id: t.id, ageSec: t.trx.ageSec, user: t.user, host: t.host, rowsLocked: t.trx.rowsLocked }
      })
      if (!killed.has(t.id)) {
        killed.add(t.id)
        kills.push({ threadId: t.id, sql: `KILL ${t.id}`, kind: 'connection', reason: 'idle-in-transaction' })
      }
    } else if (t.command !== 'Sleep' && t.trx.ageSec >= longSec * 4 && !involved.has(t.id)) {
      findings.push({
        kind: 'long-transaction',
        severity: 'info',
        threadIds: [t.id],
        params: { id: t.id, ageSec: t.trx.ageSec, rowsModified: t.trx.rowsModified }
      })
    }
  }

  for (const t of threads) {
    if (involved.has(t.id) || isSystemThread(t) || t.command === 'Sleep') continue
    if (waitKind(t) !== null) continue
    if (t.timeSec >= longSec) {
      findings.push({
        kind: 'long-query',
        severity: t.timeSec >= longSec * 10 ? 'warning' : 'info',
        threadIds: [t.id],
        params: { id: t.id, timeSec: t.timeSec, user: t.user }
      })
    }
  }

  const waiting = threads.filter((t) => waitKind(t) !== null)
  const orphans = waiting.filter((t) => !involved.has(t.id))
  if (orphans.length > 0) {
    findings.push({
      kind: 'waiting-no-blocker',
      severity: orphans.length >= 10 ? 'critical' : 'warning',
      threadIds: orphans.map((t) => t.id),
      params: { count: orphans.length }
    })
  }
  if (waiting.length >= 10 && chains.length === 0 && orphans.length === 0) {
    findings.push({ kind: 'many-waiting', severity: 'critical', threadIds: [], params: { count: waiting.length } })
  }

  // Thiếu quyền PROCESS → chỉ thấy kết nối của chính user này, "không thấy kẹt" lúc đó là sai.
  // Ưu tiên hỏi thẳng bảng quyền. Không hỏi được mới đoán theo user nhìn thấy, và chỉ nói "có thể":
  // app dùng đúng một user (rất hay gặp) cũng cho ra cảnh y hệt.
  const ownUser = input.currentUser ? input.currentUser.split('@')[0]! : null
  if (ownUser !== null && input.processPrivilege === false) {
    findings.push({ kind: 'limited-privilege', severity: 'warning', threadIds: [], params: { user: ownUser, certain: 1 } })
  } else if (ownUser !== null && input.processPrivilege == null) {
    // Kết nối hệ thống không tính (user nào cũng thấy chúng ở vài bản MariaDB)
    const visibleUsers = new Set(threads.filter((t) => !isSystemThread(t)).map((t) => t.user))
    if (visibleUsers.size === 1 && visibleUsers.has(ownUser) && ownUser !== 'root') {
      findings.push({ kind: 'limited-privilege', severity: 'info', threadIds: [], params: { user: ownUser, certain: 0 } })
    }
  }

  const severityRank = { critical: 0, warning: 1, info: 2 } as const
  findings.sort((a, b) => severityRank[a.severity] - severityRank[b.severity])

  const openTablesInUse = input.openTables
    .map((row) => {
      const db = str(row, 'Database') ?? ''
      const table = str(row, 'Table') ?? ''
      return {
        table: db ? `${db}.${table}` : table,
        inUse: num(row, 'In_use') ?? 0,
        nameLocked: num(row, 'Name_locked') ?? 0
      }
    })
    .filter((r) => r.table !== '' && r.inUse > 0)
    .sort((a, b) => b.inUse - a.inUse)

  return {
    takenAt: input.takenAt,
    version: input.version,
    threads,
    edges,
    chains,
    findings,
    kills,
    openTablesInUse,
    sourceErrors: input.sourceErrors,
    counts: {
      total: threads.length,
      active: threads.filter((t) => t.command !== 'Sleep').length,
      waiting: waiting.length,
      inTransaction: threads.filter((t) => !!t.trx).length
    }
  }
}

// ---------------------------------------------------------------------------
// Thu thập qua một probe (driver hoặc CLI) — mỗi nguồn hỏng riêng, không kéo sập cả báo cáo
// ---------------------------------------------------------------------------

export interface DbLocksProbe {
  queryRows(sql: string): Promise<Row[]>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function firstWorking(probe: DbLocksProbe, sqls: readonly string[]): Promise<Row[]> {
  let last: unknown = null
  for (let i = 0; i < sqls.length; i += 1) {
    try {
      return await probe.queryRows(sqls[i]!)
    } catch (error) {
      last = error
      if (i === sqls.length - 1) break
      // Thiếu quyền ở câu đầu (ví dụ không đọc được INNODB_TRX trong subquery) thì câu sau vẫn
      // có thể chạy — chỉ dừng hẳn khi là lỗi kết nối.
      if (!isMissingObjectError(messageOf(error)) && !/denied|1142|1227/i.test(messageOf(error))) break
    }
  }
  throw last instanceof Error ? last : new Error(messageOf(last))
}

export async function collectDbLocks(
  probe: DbLocksProbe,
  opts: { longSec?: number; now?: () => number } = {}
): Promise<DbLockReportDto> {
  const now = opts.now ?? Date.now
  // Câu đầu hỏng = không vào được server (sai mật khẩu, không có client) → báo thẳng một lỗi,
  // đừng trả báo cáo rỗng với 5 dòng lỗi giống nhau.
  const versionRows = await probe.queryRows(DB_LOCKS_SQL.version)
  const version = versionRows[0] ? str(versionRows[0], 'version') : null
  const currentUser = versionRows[0] ? str(versionRows[0], 'current_user_name') : null

  const sourceErrors: { source: DbLockSource; message: string }[] = []
  const read = async (source: DbLockSource, run: () => Promise<Row[]>): Promise<Row[]> => {
    try {
      return await run()
    } catch (error) {
      sourceErrors.push({ source, message: messageOf(error) })
      return []
    }
  }

  // Tuần tự, không song song: qua CLI mỗi câu là một phiên SSH, mở 4 phiên một lúc vào host có
  // login-script dễ đụng giới hạn MaxSessions/MaxStartups.
  const trx = await read('trx', () => probe.queryRows(DB_LOCKS_SQL.trx))
  const processlist = await read('processlist', () => firstWorking(probe, DB_LOCKS_SQL.processlist))
  const lockWaits = await read('lockWaits', () => firstWorking(probe, DB_LOCKS_SQL.lockWaits))
  const openTables = await read('openTables', () => probe.queryRows(DB_LOCKS_SQL.openTables))
  // Không đọc được bảng quyền thì thôi, không đáng hiện thành lỗi — chỉ mất phần kiểm quyền chắc chắn
  let processPrivilege: boolean | null = null
  try {
    processPrivilege = hasProcessPrivilege(await probe.queryRows(DB_LOCKS_SQL.privileges), currentUser)
  } catch {
    processPrivilege = null
  }

  return analyzeDbLocks({
    takenAt: now(),
    version,
    currentUser,
    processlist,
    trx,
    lockWaits,
    openTables,
    sourceErrors,
    processPrivilege,
    longSec: opts.longSec ?? 30
  })
}
