import { describe, expect, test, vi } from 'vitest'
import { dbConnectionDto, mergeDbConnection, parseDbConnection } from './dbConnections'
import { parseSqlScript, parseSqlVersion, readOnlySqlProblem, runSqlScript, sqlErrorCode, type SqlSession } from './sqlScript'

function parsed(source: string) {
  const r = parseSqlScript(source)
  if (!r.ok) throw new Error(r.error)
  return r.statements
}

/** Phiên giả: trả theo câu SQL, ghi lại thứ tự. */
function fake(answers: Record<string, unknown>, version = '8.0.36') {
  const asked: string[] = []
  const session: SqlSession & { closed: boolean } = {
    closed: false,
    queryRows: async (sql) => {
      asked.push(sql)
      if (sql.startsWith('SELECT VERSION()')) return [{ v: version }]
      const a = answers[sql]
      if (a instanceof Error) throw a
      if (a instanceof Promise) return a as Promise<Record<string, unknown>[]>
      return (a as Record<string, unknown>[] | undefined) ?? []
    },
    close() {
      this.closed = true
    }
  }
  return { session, asked }
}
const dbError = (errno: number, code: string) => Object.assign(new Error('Access denied for user deploy@10.20.30.40'), { errno, code })

describe('script SQL của plugin', () => {
  test('tách câu, đọc điều kiện, bỏ chú thích dòng và dấu ; cuối', () => {
    const st = parsed('-- ghi chú đầu file\n-- @query vars\nSHOW GLOBAL VARIABLES;\n\n-- @query waits mysql >=8.0 wait=10\n-- vì sao\nSELECT 1 AS a -- cuối dòng\nFROM t\n-- @query old <8.0\nSELECT 2')
    expect(st.map((s) => [s.name, s.flavor, s.min, s.below, s.waitSec])).toEqual([
      ['vars', null, null, null, 0],
      ['waits', 'mysql', 800, null, 10],
      ['old', null, null, 800, 0]
    ])
    expect(st[0]!.sql).toBe('SHOW GLOBAL VARIABLES')
    expect(st[1]!.sql).not.toContain('--')
  })

  test.each([
    'DELETE FROM t',
    'SET GLOBAL x = 1',
    'SELECT 1; DROP TABLE t',
    "SELECT * FROM t INTO OUTFILE '/tmp/x'",
    'SELECT * FROM t FOR UPDATE',
    'SELECT * FROM t LOCK IN SHARE MODE',
    'SELECT SLEEP(10)',
    "SELECT `load_file`('/etc/passwd')",
    "SELECT `load_file` ('/etc/passwd')",
    "SELECT `load_file` -- x\n('/etc/passwd')",
    'SELECT "load_file"(\'/etc/passwd\')',
    "SELECT LOAD_FILE('/etc/passwd')",
    'SELECT @a := 1',
    'SELECT 1 /*! INTO OUTFILE "x" */',
    "SELECT 'mở",
    'WITH x AS (SELECT 1) DELETE FROM t'
  ])('từ chối câu không thuần đọc: %s', (sql) => {
    expect(readOnlySqlProblem(sql)).not.toBeNull()
    expect(parseSqlScript(`-- @query q\n${sql}`).ok).toBe(false)
  })

  test('từ khoá nằm trong chuỗi thì không tính', () => {
    expect(readOnlySqlProblem("SELECT 'into; for update -- x', `sleep` FROM t WHERE a = 'it''s'")).toBeNull()
  })

  test.each(['', 'SELECT 1', '-- @query Bad\nSELECT 1', '-- @query a\nSELECT 1\n-- @query a\nSELECT 2', '-- @query a wait=99\nSELECT 1', '-- @query a'])('file sai: %j', (src) => {
    expect(parseSqlScript(src).ok).toBe(false)
  })

  test('phiên bản MariaDB tự xưng 5.5.5- vẫn đọc đúng', () => {
    expect(parseSqlVersion('5.5.5-10.4.24-MariaDB')).toEqual({ flavor: 'mariadb', number: 1004 })
    expect(parseSqlVersion('5.7.44-log')).toEqual({ flavor: 'mysql', number: 507 })
  })

  test('đặt phiên chỉ đọc trước, chạy từng câu, câu hỏng không chặn câu sau, giá trị thành chuỗi', async () => {
    const { session, asked } = fake({ 'SELECT a': [{ n: 5, big: '9007199254740993', b: Buffer.from('é'), z: null }], 'SELECT b': dbError(1142, 'ER_TABLEACCESS_DENIED_ERROR') })
    const run = await runSqlScript(session, parsed('-- @query a\nSELECT a\n-- @query b\nSELECT b\n-- @query c mariadb\nSELECT c\n-- @query d <8.0\nSELECT d\n-- @query e >=8.0\nSELECT e'))
    expect(run).toMatchObject({ connected: true, flavor: 'mysql', readOnly: true, stopped: null })
    if (!run.connected) return
    expect(run.results).toEqual([
      { name: 'a', status: 'ok', rows: [{ n: '5', big: '9007199254740993', b: 'é', z: null }], truncated: false },
      { name: 'b', status: 'error', code: '1142' },
      { name: 'c', status: 'skipped' },
      { name: 'd', status: 'skipped' },
      { name: 'e', status: 'ok', rows: [], truncated: false }
    ])
    expect(asked.indexOf('SET SESSION TRANSACTION READ ONLY')).toBeLessThan(asked.indexOf('SELECT a'))
    expect(asked.some((s) => s.includes('max_execution_time'))).toBe(true)
    expect(session.closed).toBe(true)
    expect(JSON.stringify(run)).not.toContain('10.20.30.40')
  })

  test('mất kết nối: các câu sau báo connection-lost, không thử tiếp', async () => {
    const { session, asked } = fake({ 'SELECT a': dbError(-1, 'PROTOCOL_CONNECTION_LOST') })
    const run = await runSqlScript(session, parsed('-- @query a\nSELECT a\n-- @query b\nSELECT b'))
    expect(run.connected && run.results.map((r) => (r.status === 'error' ? r.code : r.status))).toEqual(['connection-lost', 'connection-lost'])
    expect(asked).not.toContain('SELECT b')
  })

  test('huỷ hoặc quá giờ giữa một câu đang treo: trả phần đã đọc và đóng phiên', async () => {
    const st = parsed('-- @query a\nSELECT a\n-- @query b\nSELECT b')
    const hang = new Promise<never>(() => {})
    const one = fake({ 'SELECT b': hang })
    const ctrl = new AbortController()
    const p = runSqlScript(one.session, st, { signal: ctrl.signal })
    await vi.waitFor(() => expect(one.asked).toContain('SELECT b'))
    ctrl.abort()
    expect(await p).toMatchObject({ stopped: 'cancelled', results: [{ name: 'a' }] })
    expect(one.session.closed).toBe(true)
    const two = fake({ 'SELECT b': hang })
    expect(await runSqlScript(two.session, st, { timeoutMs: 30 })).toMatchObject({ stopped: 'timeout' })
  })

  test('mã lỗi: số của MySQL hoặc mã mạng, lạ thì null', () => {
    expect(sqlErrorCode(dbError(1045, 'ER_ACCESS_DENIED_ERROR'))).toBe('1045')
    expect(sqlErrorCode(dbError(-4078, 'ECONNREFUSED'))).toBe('refused')
    expect(sqlErrorCode(new Error('x'))).toBeNull()
  })

  test('không đặt lại được sql_mode thì không chạy câu nào', async () => {
    const { session, asked } = fake({ "SET SESSION sql_mode = ''": dbError(1227, 'ER_X') })
    const run = await runSqlScript(session, parsed('-- @query a\nSELECT a'))
    expect(run).toEqual({ connected: false, code: 'failed' })
    expect(asked).not.toContain('SELECT a')
    expect(session.closed).toBe(true)
  })
})

describe('kết nối DB của plugin', () => {
  const input = { label: 'db-01', sourceKind: 'tunnel', sourceId: 't1', port: 3306, user: 'monitor' }
  const make = () => {
    const password = `pw-${Math.random()}`
    const r = mergeDbConnection({ ...input, password }, null, 'c1', 1)
    if (!r.ok) throw new Error(r.field)
    return { password, value: r.value }
  }

  test('sửa mà không gõ mật khẩu thì giữ, gõ rỗng thì xoá; DTO không có mật khẩu', () => {
    const { password, value } = make()
    const keep = mergeDbConnection({ ...input, label: 'db-02' }, value, 'c1', 2)
    expect(keep.ok && keep.value.password).toBe(password)
    const clear = mergeDbConnection({ ...input, password: '' }, value, 'c1', 2)
    expect(clear.ok && clear.value.password).toBe('')
    expect(dbConnectionDto(value)).toMatchObject({ hasPassword: true, user: 'monitor' })
    expect(JSON.stringify(dbConnectionDto(value))).not.toContain(password)
    expect(parseDbConnection(JSON.stringify(value))).toEqual(value)
  })

  test.each([
    [{ label: ' ' }, 'label'],
    [{ sourceKind: 'url' }, 'source'],
    [{ port: 0 }, 'port'],
    [{ user: 'a\nb' }, 'user'],
    [{ password: 'a\nb' }, 'password']
  ])('từ chối %j', (over, field) => {
    expect(mergeDbConnection({ ...input, ...over }, null, 'c1', 1)).toEqual({ ok: false, field })
  })

  test('bản ghi hỏng → null, không ném', () => {
    for (const raw of [null, '', '{', '[]', '{"id":"x"}']) expect(parseDbConnection(raw)).toBeNull()
  })
})
