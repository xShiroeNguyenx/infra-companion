import { describe, expect, it } from 'vitest'
import {
  DB_LOCKS_SQL,
  analyzeDbLocks,
  collectDbLocks,
  extractTables,
  hasProcessPrivilege,
  isMissingObjectError,
  normalizeTable,
  type DbLocksAnalyzeInput,
  type Row
} from './dbLocks'

/** Dòng processlist mẫu. TIME/ID để chuỗi giống output `\G` của CLI. */
function proc(id: number, command: string, time: number, state: string, info: string | null, extra: Row = {}): Row {
  return {
    ID: String(id),
    USER: 'deploy',
    HOST: `app-01:${50000 + id}`,
    DB: 'shop',
    COMMAND: command,
    TIME: String(time),
    STATE: state,
    INFO: info ?? 'NULL',
    ...extra
  }
}

function trx(threadId: number, state: string, ageSec: number, extra: Row = {}): Row {
  return {
    trx_id: String(1000 + threadId),
    trx_state: state,
    trx_mysql_thread_id: String(threadId),
    trx_rows_locked: '3',
    trx_rows_modified: '1',
    age_sec: String(ageSec),
    ...extra
  }
}

function input(partial: Partial<DbLocksAnalyzeInput>): DbLocksAnalyzeInput {
  return {
    takenAt: 1,
    version: '8.0.36',
    currentUser: 'root@localhost',
    processlist: [],
    trx: [],
    lockWaits: [],
    openTables: [],
    sourceErrors: [],
    longSec: 30,
    ...partial
  }
}

describe('extractTables / normalizeTable', () => {
  it('lấy bảng ở FROM/JOIN/INTO/UPDATE, gắn db mặc định, bỏ backtick', () => {
    expect(
      extractTables('INSERT INTO report_daily SELECT * FROM `orders` o JOIN shop.items i ON i.id = o.item_id', 'shop')
    ).toEqual(['shop.report_daily', 'shop.orders', 'shop.items'])
    expect(extractTables('UPDATE `crm`.`customers` SET x = 1', 'shop')).toEqual(['crm.customers'])
    expect(extractTables('LOCK TABLES orders WRITE', 'shop')).toEqual(['shop.orders'])
  })

  it('không nhận từ khoá làm tên bảng, không có db thì để nguyên tên', () => {
    expect(extractTables('SELECT 1 FROM dual', null)).toEqual([])
    expect(extractTables('DELETE FROM orders WHERE id = 1', null)).toEqual(['orders'])
    expect(extractTables(null, 'shop')).toEqual([])
  })

  it('normalizeTable thường hoá để so khớp', () => {
    expect(normalizeTable('`Shop`.`Orders`', null)).toBe('shop.orders')
    expect(normalizeTable('Orders', 'Shop')).toBe('shop.orders')
    expect(normalizeTable('``', null)).toBeNull()
  })
})

describe('analyzeDbLocks — MyISAM: một câu dài giữ khoá bảng, cả hàng chờ', () => {
  const report = analyzeDbLocks(
    input({
      processlist: [
        proc(1, 'Query', 300, 'Sending data', 'INSERT INTO report_daily SELECT * FROM orders o JOIN items i ON i.id = o.item_id'),
        ...[2, 3, 4, 5, 6].map((id) =>
          proc(id, 'Query', 100 + id, 'Waiting for table level lock', `UPDATE orders SET status = 2 WHERE id = ${id}`)
        ),
        proc(7, 'Query', 50, 'Waiting for table level lock', 'SELECT * FROM orders WHERE id = 7'),
        // Bắt đầu SAU lúc mọi người chờ → không thể là kẻ giữ khoá, dù cùng bảng
        proc(8, 'Query', 10, 'Sending data', 'SELECT COUNT(*) FROM orders')
      ],
      openTables: [{ Database: 'shop', Table: 'orders', In_use: '7', Name_locked: '0' }]
    })
  )

  it('một chuỗi, gốc là câu INSERT…SELECT, nhãn suy đoán', () => {
    expect(report.chains).toHaveLength(1)
    const chain = report.chains[0]!
    expect(chain.rootId).toBe(1)
    expect(chain.confidence).toBe('suspected')
    expect(chain.waiterCount).toBe(6)
    expect(chain.longestWaitSec).toBe(106)
    expect(chain.tables).toEqual(['shop.orders'])
    expect(report.edges.every((e) => e.blockerId === 1 && e.kind === 'table')).toBe(true)
  })

  it('không có transaction → gợi ý KILL QUERY (dừng câu là nhả khoá)', () => {
    expect(report.kills).toEqual([{ threadId: 1, sql: 'KILL QUERY 1', kind: 'query', reason: 'root-blocker' }])
  })

  it('finding đầu là chuỗi kẹt mức critical; đếm đúng', () => {
    expect(report.findings[0]).toMatchObject({ kind: 'blocking-chain', severity: 'critical' })
    expect(report.counts).toEqual({ total: 8, active: 8, waiting: 6, inTransaction: 0 })
    expect(report.openTablesInUse).toEqual([{ table: 'shop.orders', inUse: 7, nameLocked: 0 }])
  })
})

describe('analyzeDbLocks — InnoDB khoá dòng (server tự báo ai chờ ai)', () => {
  const report = analyzeDbLocks(
    input({
      processlist: [
        proc(20, 'Sleep', 400, '', null),
        proc(21, 'Query', 40, 'updating', 'UPDATE orders SET paid = 1 WHERE id = 9'),
        proc(22, 'Query', 20, 'updating', 'UPDATE orders SET paid = 1 WHERE id = 9')
      ],
      trx: [trx(20, 'RUNNING', 410), trx(21, 'LOCK WAIT', 40), trx(22, 'LOCK WAIT', 20)],
      lockWaits: [
        { waiting_thread: '21', blocking_thread: '20' },
        { waiting_thread: '22', blocking_thread: '21' },
        { waiting_thread: '22', blocking_thread: '21' }
      ]
    })
  )

  it('chuỗi 20 → 21 → 22, chắc chắn, gộp dòng trùng', () => {
    expect(report.edges).toHaveLength(2)
    expect(report.chains).toHaveLength(1)
    expect(report.chains[0]).toMatchObject({ rootId: 20, confidence: 'confirmed', waiterCount: 2 })
    expect(report.edges[0]!.table).toBe('shop.orders')
  })

  it('gốc ôm transaction → KILL cả kết nối, không lặp gợi ý idle-in-transaction', () => {
    expect(report.kills).toEqual([{ threadId: 20, sql: 'KILL 20', kind: 'connection', reason: 'root-blocker' }])
    expect(report.findings.some((f) => f.kind === 'idle-in-transaction')).toBe(false)
  })

  it('đọc lock_table của MariaDB/5.7 có backtick', () => {
    const r = analyzeDbLocks(
      input({
        processlist: [proc(1, 'Query', 9, 'updating', 'UPDATE x SET a = 1'), proc(2, 'Query', 5, 'updating', 'UPDATE x SET a = 2')],
        trx: [trx(1, 'RUNNING', 9), trx(2, 'LOCK WAIT', 5)],
        lockWaits: [{ waiting_thread: 2, blocking_thread: 1, lock_table: '`shop`.`orders`', lock_mode: 'X' }]
      })
    )
    expect(r.edges[0]).toMatchObject({ table: 'shop.orders', lockMode: 'X', confidence: 'confirmed' })
    expect(r.kills[0]!.sql).toBe('KILL 1')
  })
})

describe('analyzeDbLocks — metadata lock do kết nối ngủ còn ôm transaction', () => {
  const report = analyzeDbLocks(
    input({
      processlist: [
        proc(30, 'Sleep', 590, '', null),
        proc(31, 'Query', 40, 'Waiting for table metadata lock', 'ALTER TABLE items ADD COLUMN note TEXT'),
        proc(32, 'Query', 35, 'Waiting for table metadata lock', 'SELECT * FROM items WHERE id = 1'),
        // Ngủ ôm trx nhưng MỚI mở sau lúc ALTER chờ → không thể là thủ phạm
        proc(33, 'Sleep', 5, '', null)
      ],
      trx: [trx(30, 'RUNNING', 600), trx(33, 'RUNNING', 6)]
    })
  )

  it('nghi kết nối ngủ có transaction cũ hơn thời gian chờ', () => {
    expect(report.chains).toHaveLength(1)
    expect(report.chains[0]).toMatchObject({ rootId: 30, confidence: 'suspected', waiterCount: 2 })
    expect(report.edges.every((e) => e.kind === 'metadata' && e.blockerId === 30)).toBe(true)
    expect(report.kills[0]).toMatchObject({ threadId: 30, sql: 'KILL 30', kind: 'connection' })
  })
})

describe('analyzeDbLocks — các phát hiện khác', () => {
  it('idle-in-transaction không chặn ai vẫn được báo + gợi ý KILL', () => {
    const r = analyzeDbLocks(input({ processlist: [proc(40, 'Sleep', 100, '', null)], trx: [trx(40, 'RUNNING', 120)] }))
    expect(r.findings.map((f) => f.kind)).toEqual(['idle-in-transaction'])
    expect(r.kills).toEqual([{ threadId: 40, sql: 'KILL 40', kind: 'connection', reason: 'idle-in-transaction' }])
    expect(r.counts.inTransaction).toBe(1)
  })

  it('query lâu được báo, nhưng thread hệ thống thì không', () => {
    const r = analyzeDbLocks(
      input({
        processlist: [
          proc(50, 'Query', 200, 'Sending data', 'SELECT * FROM orders'),
          proc(51, 'Binlog Dump', 90000, 'Master has sent all binlog to slave', null),
          proc(52, 'Daemon', 90000, 'Waiting on empty queue', null, { USER: 'event_scheduler' })
        ]
      })
    )
    expect(r.findings.filter((f) => f.kind === 'long-query').map((f) => f.threadIds[0])).toEqual([50])
    expect(r.findings.find((f) => f.kind === 'long-query')!.severity).toBe('info')
  })

  it('đang chờ mà không tìm ra ai chặn → báo riêng, không bịa kẻ chặn', () => {
    const r = analyzeDbLocks(
      input({ processlist: [proc(60, 'Query', 20, 'Waiting for table level lock', 'UPDATE orders SET a = 1')] })
    )
    expect(r.chains).toEqual([])
    expect(r.findings[0]).toMatchObject({ kind: 'waiting-no-blocker', threadIds: [60] })
    expect(r.kills).toEqual([])
  })

  it('chỉ thấy kết nối của chính mình → nhắc có thể thiếu quyền PROCESS', () => {
    const r = analyzeDbLocks(
      input({ currentUser: 'deploy@%', processlist: [proc(70, 'Query', 1, 'executing', 'SELECT 1')] })
    )
    expect(r.findings.some((f) => f.kind === 'limited-privilege')).toBe(true)
    const asRoot = analyzeDbLocks(input({ currentUser: 'root@localhost', processlist: [proc(70, 'Query', 1, 'executing', 'SELECT 1')] }))
    expect(asRoot.findings.some((f) => f.kind === 'limited-privilege')).toBe(false)
  })

  it('đã biết có quyền PROCESS → không nhắc, dù app chỉ dùng một user', () => {
    const onlyApp = [proc(70, 'Query', 1, 'executing', 'SELECT 1')]
    const ok = analyzeDbLocks(input({ currentUser: 'deploy@%', processPrivilege: true, processlist: onlyApp }))
    expect(ok.findings.some((f) => f.kind === 'limited-privilege')).toBe(false)
    const missing = analyzeDbLocks(input({ currentUser: 'deploy@%', processPrivilege: false, processlist: onlyApp }))
    expect(missing.findings.find((f) => f.kind === 'limited-privilege')).toMatchObject({
      severity: 'warning',
      params: { user: 'deploy', certain: 1 }
    })
  })

  it('đọc quyền PROCESS theo đúng user đang đăng nhập', () => {
    const rows = [
      { GRANTEE: "'deploy'@'%'", PRIVILEGE_TYPE: 'USAGE' },
      { GRANTEE: "'admin'@'%'", PRIVILEGE_TYPE: 'PROCESS' }
    ]
    // Thấy cả dòng của user khác (admin) mà không được tính nhầm cho mình
    expect(hasProcessPrivilege(rows, 'deploy@%')).toBe(false)
    expect(hasProcessPrivilege(rows, 'admin@%')).toBe(true)
    expect(hasProcessPrivilege([{ GRANTEE: "'deploy'@'%'", PRIVILEGE_TYPE: 'SUPER' }], 'deploy@%')).toBe(true)
    expect(hasProcessPrivilege(rows, 'other@%')).toBeNull()
    expect(hasProcessPrivilege(rows, null)).toBeNull()
  })

  it('vòng chờ không có gốc vẫn dựng được chuỗi, không treo', () => {
    const r = analyzeDbLocks(
      input({
        processlist: [proc(80, 'Query', 9, 'updating', 'UPDATE a SET x = 1'), proc(81, 'Query', 8, 'updating', 'UPDATE a SET x = 2')],
        trx: [trx(80, 'LOCK WAIT', 9), trx(81, 'LOCK WAIT', 8)],
        lockWaits: [
          { waiting_thread: 80, blocking_thread: 81 },
          { waiting_thread: 81, blocking_thread: 80 }
        ]
      })
    )
    expect(r.chains).toHaveLength(1)
    expect(r.chains[0]!.rootId).toBe(80)
  })

  it('INFO nhiều dòng / rất dài được gộp một dòng và cắt', () => {
    const long = `SELECT\n  *\r\nFROM orders WHERE note = ${'x'.repeat(2000)}`
    const r = analyzeDbLocks(input({ processlist: [proc(90, 'Query', 1, 'executing', long)] }))
    const info = r.threads[0]!.info!
    expect(info.startsWith('SELECT * FROM orders')).toBe(true)
    expect(info.length).toBe(1001)
    expect(r.threads[0]!.db).toBe('shop')
  })
})

describe('DB_LOCKS_SQL', () => {
  it('không có ký tự bị login-script bóc (nháy đơn, $, backslash)', () => {
    const all = Object.values(DB_LOCKS_SQL).flat()
    for (const sql of all) expect(sql).not.toMatch(/['$\\]/)
  })

  it('isMissingObjectError phân biệt "không có bảng" với lỗi quyền', () => {
    expect(isMissingObjectError("ERROR 1146 (42S02) at line 1: Table 'performance_schema.data_lock_waits' doesn't exist")).toBe(true)
    expect(isMissingObjectError('Unknown table INNODB_LOCK_WAITS in information_schema')).toBe(true)
    expect(isMissingObjectError('ERROR 1045 (28000): Access denied for user')).toBe(false)
  })
})

describe('collectDbLocks', () => {
  function fakeProbe(handlers: [RegExp, Row[] | Error][]) {
    const calls: string[] = []
    return {
      calls,
      async queryRows(sql: string): Promise<Row[]> {
        calls.push(sql)
        for (const [re, out] of handlers) {
          if (re.test(sql)) {
            if (out instanceof Error) throw out
            return out
          }
        }
        return []
      }
    }
  }

  it('không vào được server → ném đúng lỗi đó, không trả báo cáo rỗng', async () => {
    const probe = fakeProbe([[/VERSION\(\)/, new Error('ERROR 1045 (28000): Access denied for user')]])
    await expect(collectDbLocks(probe)).rejects.toThrow(/Access denied/)
    expect(probe.calls).toHaveLength(1)
  })

  it('MySQL 8 thiếu bảng cũ / MariaDB thiếu bảng mới → tự rơi sang câu thay thế', async () => {
    const probe = fakeProbe([
      [/VERSION\(\)/, [{ version: '10.6.16-MariaDB', current_user_name: 'root@localhost' }]],
      [/data_lock_waits/, new Error("Table 'performance_schema.data_lock_waits' doesn't exist")],
      [/INNODB_LOCK_WAITS/, [{ waiting_thread: '2', blocking_thread: '1' }]],
      [/FROM information_schema.INNODB_TRX$/, [trx(1, 'RUNNING', 50), trx(2, 'LOCK WAIT', 10)]],
      [/PROCESSLIST/, [proc(1, 'Sleep', 50, '', null), proc(2, 'Query', 10, 'updating', 'UPDATE orders SET a = 1')]]
    ])
    const r = await collectDbLocks(probe, { now: () => 42 })
    expect(r.version).toBe('10.6.16-MariaDB')
    expect(r.takenAt).toBe(42)
    expect(r.sourceErrors).toEqual([])
    expect(r.chains[0]).toMatchObject({ rootId: 1, confidence: 'confirmed' })
  })

  it('một nguồn bị từ chối quyền → ghi lỗi nguồn đó, các nguồn khác vẫn chạy', async () => {
    const denied = new Error('ERROR 1227 (42000): Access denied; you need the PROCESS privilege')
    const probe = fakeProbe([
      [/VERSION\(\)/, [{ version: '8.0.36', current_user_name: 'deploy@%' }]],
      [/FROM information_schema.INNODB_TRX$/, denied],
      // Câu processlist đầu có subquery vào INNODB_TRX → bị từ chối; câu dự phòng thì được
      [/PROCESSLIST.*INNODB_TRX/, denied],
      [/PROCESSLIST/, [proc(5, 'Query', 3, 'executing', 'SELECT 1')]],
      [/data_lock_waits|INNODB_LOCK_WAITS/, denied],
      [/SHOW OPEN TABLES/, []]
    ])
    const r = await collectDbLocks(probe)
    expect(r.threads.map((t) => t.id)).toEqual([5])
    expect(r.sourceErrors.map((e) => e.source).sort()).toEqual(['lockWaits', 'trx'])
  })

  it('hỏi bảng quyền: có PROCESS thì không nhắc; bảng quyền hỏng thì không thành lỗi nguồn', async () => {
    const base: [RegExp, Row[] | Error][] = [
      [/VERSION\(\)/, [{ version: '5.5.61-log', current_user_name: 'deploy@%' }]],
      [/PROCESSLIST/, [proc(5, 'Query', 0, 'query end', 'INSERT INTO t VALUES (1)')]]
    ]
    const withProcess = await collectDbLocks(
      fakeProbe([[/USER_PRIVILEGES/, [{ GRANTEE: "'deploy'@'%'", PRIVILEGE_TYPE: 'PROCESS' }]], ...base])
    )
    expect(withProcess.findings.some((f) => f.kind === 'limited-privilege')).toBe(false)

    const broken = await collectDbLocks(fakeProbe([[/USER_PRIVILEGES/, new Error('ERROR 1142')], ...base]))
    expect(broken.sourceErrors).toEqual([])
    // Không biết quyền → quay về cách đoán, và chỉ nói "có thể"
    expect(broken.findings.find((f) => f.kind === 'limited-privilege')?.params.certain).toBe(0)
  })
})
