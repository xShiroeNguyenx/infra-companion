/**
 * Script SQL của plugin (`contributes.scripts[]` với interpreter `sql`), chạy qua `db.runScript`.
 * Người dùng đã đọc nội dung lúc cho phép plugin; ở đây còn chặn thêm một lớp: mỗi câu phải là
 * `SELECT` / `SHOW` thuần đọc. Phần đọc file và phần chạy đều thuần (câu lệnh đi qua `SqlSession`),
 * nên test được mà không cần MySQL.
 *
 *   -- @query <tên> [mysql|mariadb] [>=8.0] [<8.0] [wait=10]
 *   SELECT ...
 *
 * Điều kiện không khớp server đang nối → câu đó `skipped`. `wait` = nghỉ bấy nhiêu giây trước khi chạy
 * (để lấy mẫu lần hai của một chỉ số cộng dồn).
 */

export const SQL_MAX_STATEMENTS = 40
export const SQL_MAX_WAIT_SEC = 30
export const SQL_MAX_ROWS = 20_000
export const SQL_MAX_BYTES = 8 * 1024 * 1024
export const SQL_DEFAULT_TIMEOUT_MS = 120_000

export type SqlFlavor = 'mysql' | 'mariadb'

export interface SqlStatement {
  name: string
  sql: string
  flavor: SqlFlavor | null
  /** Phiên bản dạng `major * 100 + minor`. */
  min: number | null
  below: number | null
  waitSec: number
}

export type SqlScriptParse = { ok: true; statements: SqlStatement[] } | { ok: false; error: string }

/** Bỏ chú thích dòng, thay nội dung chuỗi / tên trong backtick bằng khoảng trống để xét từ khoá. */
export function maskSql(sql: string): { clean: string; masked: string; error: string | null } {
  let clean = ''
  let masked = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]!
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      let closed = false
      while (j < sql.length) {
        if (sql[j] === '\\' && c !== '`') {
          j += 2
          continue
        }
        if (sql[j] === c) {
          if (sql[j + 1] !== c) {
            closed = true
            break
          }
          j += 1
        }
        j += 1
      }
      if (!closed) return { clean, masked, error: 'chuỗi không đóng nháy' }
      clean += sql.slice(i, j + 1)
      masked += c + c
      i = j + 1
      continue
    }
    // Chú thích khối có dạng chạy được (`/*! … */`, `/*M! … */`): cấm hết cho gọn
    if (c === '/' && sql[i + 1] === '*') return { clean, masked, error: 'không được dùng chú thích /* */' }
    if (c === '#' || (c === '-' && sql[i + 1] === '-' && /^\s?$/.test(sql[i + 2] ?? ''))) {
      while (i < sql.length && sql[i] !== '\n') i += 1
      continue
    }
    clean += c
    masked += c
    i += 1
  }
  return { clean, masked, error: null }
}

const FORBIDDEN =
  /\b(INTO|LOAD_FILE|SLEEP|BENCHMARK|GET_LOCK|RELEASE_LOCK|RELEASE_ALL_LOCKS|MASTER_POS_WAIT|SOURCE_POS_WAIT|WAIT_FOR_EXECUTED_GTID_SET|MASTER_GTID_WAIT|NEXTVAL|SETVAL|PROCEDURE)\b|\bFOR\s+(UPDATE|SHARE)\b|\bLOCK\s+IN\b|\bNEXT\s+VALUE\b|:=/i

/** null = câu chỉ đọc, chạy được. */
export function readOnlySqlProblem(sql: string): string | null {
  const { masked, error } = maskSql(sql)
  if (error) return error
  if (masked.includes(';')) return 'mỗi @query chỉ một câu'
  if (!/^\s*(SELECT|SHOW)\b/i.test(masked)) return 'chỉ nhận SELECT hoặc SHOW'
  // `load_file`(…) vẫn gọi hàm có sẵn, mà tên trong nháy thì đã bị che nên FORBIDDEN không thấy
  if (/['"`]\s*\(/.test(masked)) return 'không được gọi hàm có tên đặt trong dấu nháy'
  const bad = FORBIDDEN.exec(masked)
  return bad ? `không được dùng "${bad[0]}"` : null
}

const versionNumber = (major: string, minor: string): number => Number(major) * 100 + Number(minor)

export function parseSqlScript(source: string): SqlScriptParse {
  const statements: SqlStatement[] = []
  const seen = new Set<string>()
  let current: { head: string; body: string[] } | null = null
  let error: string | null = null

  const flush = (): void => {
    if (!current || error) return
    const [name = '', ...words] = current.head.trim().split(/\s+/)
    const fail = (why: string): void => void (error = `@query ${name || '?'}: ${why}`)
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) return fail('tên phải là chữ thường, số, gạch dưới')
    if (seen.has(name)) return fail('trùng tên')
    const st: SqlStatement = { name, sql: '', flavor: null, min: null, below: null, waitSec: 0 }
    for (const w of words) {
      const ver = /^(>=|<)(\d{1,2})\.(\d{1,2})$/.exec(w)
      const wait = /^wait=(\d{1,2})$/.exec(w)
      if (w === 'mysql' || w === 'mariadb') st.flavor = w
      else if (ver) st[ver[1] === '<' ? 'below' : 'min'] = versionNumber(ver[2]!, ver[3]!)
      else if (wait && Number(wait[1]) <= SQL_MAX_WAIT_SEC) st.waitSec = Number(wait[1])
      else return fail(`không hiểu "${w}"`)
    }
    const masked = maskSql(current.body.join('\n'))
    if (masked.error) return fail(masked.error)
    st.sql = masked.clean.trim().replace(/;$/, '').trim()
    const problem = readOnlySqlProblem(st.sql)
    if (problem) return fail(problem)
    seen.add(name)
    statements.push(st)
  }

  for (const line of source.split(/\r?\n/)) {
    const head = /^--\s*@query\s*(.*)$/.exec(line)
    if (head) {
      flush()
      current = { head: head[1]!, body: [] }
    } else if (current) (current as { body: string[] }).body.push(line)
    else if (line.trim() !== '' && !/^\s*--(\s|$)/.test(line)) return { ok: false, error: 'có SQL nằm trước dòng @query đầu tiên' }
    if (error) return { ok: false, error }
  }
  flush()
  if (error) return { ok: false, error }
  if (statements.length === 0) return { ok: false, error: 'không có @query nào' }
  if (statements.length > SQL_MAX_STATEMENTS) return { ok: false, error: `tối đa ${SQL_MAX_STATEMENTS} câu` }
  return { ok: true, statements }
}

// ── chạy ────────────────────────────────────────────────────────────────────

/** `ReplProbe` của phần replication khớp sẵn hình này. */
export interface SqlSession {
  queryRows(sql: string): Promise<Record<string, unknown>[]>
  close(): void
}

export type SqlRow = Record<string, string | null>
export type SqlStatementResult =
  | { name: string; status: 'ok'; rows: SqlRow[]; truncated: boolean }
  /** `code`: số lỗi của MySQL ("1142") hoặc mã đã phân loại, không bao giờ là câu lỗi thô. */
  | { name: string; status: 'error'; code: string }
  | { name: string; status: 'skipped' }

export type SqlScriptRun =
  | { connected: true; version: string; flavor: SqlFlavor; readOnly: boolean; stopped: 'cancelled' | 'timeout' | null; results: SqlStatementResult[] }
  | { connected: false; code: string }

/** Mã lỗi cho plugin: lỗi của MySQL ra số, lỗi mạng ra mã; null = không nhận ra. */
export function sqlErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const { errno, code } = error as { errno?: unknown; code?: unknown }
  if (typeof errno === 'number' && errno >= 1000) return String(errno)
  if (code === 'PROTOCOL_CONNECTION_LOST' || code === 'ECONNRESET' || code === 'EPIPE') return 'connection-lost'
  if (code === 'ECONNREFUSED') return 'refused'
  if (code === 'ETIMEDOUT') return 'timeout'
  return null
}

export function parseSqlVersion(raw: string): { flavor: SqlFlavor; number: number } {
  const flavor: SqlFlavor = /mariadb/i.test(raw) ? 'mariadb' : 'mysql'
  // MariaDB 10+ tự xưng "5.5.5-10.4.24-MariaDB" với client cũ
  const m = /^(\d+)\.(\d+)/.exec(raw.replace(/^5\.5\.5-(?=\d)/, ''))
  return { flavor, number: m ? versionNumber(m[1]!, m[2]!) : 0 }
}

function cell(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export interface SqlRunOptions {
  timeoutMs?: number
  signal?: AbortSignal
  /** Đổi được để test. */
  sleep?: (ms: number) => Promise<void>
}

/** Chạy lần lượt trong một phiên chỉ đọc. Một câu hỏng không chặn câu sau. Luôn đóng phiên. */
export async function runSqlScript(session: SqlSession, statements: readonly SqlStatement[], opts: SqlRunOptions = {}): Promise<SqlScriptRun> {
  const timeoutMs = opts.timeoutMs ?? SQL_DEFAULT_TIMEOUT_MS
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const sleep =
    opts.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        timers.add(setTimeout(resolve, ms))
      }))
  let stopped: 'cancelled' | 'timeout' | null = null
  let wake: (() => void) | null = null
  const halted = new Promise<void>((resolve) => (wake = resolve))
  const halt = (why: 'cancelled' | 'timeout'): void => {
    stopped ??= why
    wake?.()
  }
  const isStopped = (): boolean => stopped !== null
  const onAbort = (): void => halt('cancelled')
  if (opts.signal?.aborted) onAbort()
  opts.signal?.addEventListener('abort', onAbort)
  timers.add(setTimeout(() => halt('timeout'), timeoutMs))

  /** undefined = bị dừng giữa chừng. */
  const race = async <T>(work: Promise<T>): Promise<T | undefined> => {
    // Câu đang chạy bị bỏ rơi khi dừng sẽ hỏng vì phiên đóng: đã có người nhận lỗi, không thành unhandled
    work.catch(() => undefined)
    return Promise.race([work, halted.then(() => undefined)])
  }

  const results: SqlStatementResult[] = []
  try {
    let version: string
    try {
      const rows = await race(session.queryRows('SELECT VERSION() AS v'))
      if (!rows) return { connected: false, code: stopped ?? 'failed' }
      version = cell(rows[0]?.v) ?? ''
    } catch (e) {
      return { connected: false, code: sqlErrorCode(e) ?? 'failed' }
    }
    const { flavor, number } = parseSqlVersion(version)
    const attempt = async (sql: string): Promise<boolean> => {
      try {
        return (await race(session.queryRows(sql))) !== undefined
      } catch {
        return false
      }
    }
    // Bộ kiểm câu lệnh đọc dấu nháy theo chế độ mặc định; ANSI_QUOTES hay NO_BACKSLASH_ESCAPES trên server
    // sẽ làm server hiểu khác đi, nên không đặt lại được thì không chạy
    if (!(await attempt("SET SESSION sql_mode = ''"))) return { connected: false, code: stopped ?? 'failed' }
    // Giới hạn cho từng câu ở phía server: đóng kết nối không dừng được câu đang chạy
    await attempt(flavor === 'mariadb' ? `SET SESSION max_statement_time = ${Math.ceil(timeoutMs / 1000)}` : `SET SESSION max_execution_time = ${timeoutMs}`)
    await attempt('SET SESSION lock_wait_timeout = 5')
    await attempt('SET SESSION group_concat_max_len = 65536')
    // MySQL / MariaDB 5.5 không có chế độ này; khi đó chỉ còn lớp kiểm câu lệnh
    const readOnly = await attempt('SET SESSION TRANSACTION READ ONLY')

    let bytes = 0
    let lost = false
    for (const st of statements) {
      if (isStopped()) break
      if ((st.flavor && st.flavor !== flavor) || (st.min !== null && number < st.min) || (st.below !== null && number >= st.below)) {
        results.push({ name: st.name, status: 'skipped' })
        continue
      }
      if (lost) {
        results.push({ name: st.name, status: 'error', code: 'connection-lost' })
        continue
      }
      if (st.waitSec > 0) await race(sleep(st.waitSec * 1000))
      if (isStopped()) break
      try {
        const raw = await race(session.queryRows(st.sql))
        if (!raw) break
        const rows: SqlRow[] = []
        let truncated = false
        for (const r of raw) {
          const row: SqlRow = {}
          for (const [k, v] of Object.entries(r)) {
            row[k] = cell(v)
            bytes += k.length + (row[k] === null ? 0 : Buffer.byteLength(row[k], 'utf8')) + 6
          }
          if (rows.length >= SQL_MAX_ROWS || bytes > SQL_MAX_BYTES) {
            truncated = true
            break
          }
          rows.push(row)
        }
        results.push({ name: st.name, status: 'ok', rows, truncated })
      } catch (e) {
        const code = sqlErrorCode(e) ?? 'failed'
        if (code === 'connection-lost') lost = true
        results.push({ name: st.name, status: 'error', code })
      }
    }
    return { connected: true, version, flavor, readOnly, stopped, results }
  } finally {
    for (const t of timers) clearTimeout(t)
    opts.signal?.removeEventListener('abort', onAbort)
    session.close()
  }
}
