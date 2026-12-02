import { describe, expect, it } from 'vitest'
import type { TransferQueueSnapshotDto } from '@infra/shared'
import {
  SESSION_CLOSED_CODE,
  SpeedMeter,
  TransferQueue,
  classifyTransferError,
  etaMs,
  failJob,
  findDuplicate,
  nextWakeAt,
  pickRunnable,
  retryDelayMs,
  summarize,
  visibleJobs,
  type QueueJob,
  type QueueJobInput
} from './transferQueue'

let seq = 0
function job(partial: Partial<QueueJob> = {}): QueueJob {
  const n = seq++
  return {
    id: `job-${n}`,
    seq: n,
    sessionId: 's1',
    kind: 'upload',
    source: `/local/file-${n}`,
    target: `/remote/file-${n}`,
    label: `file-${n}`,
    total: 100,
    transferred: 0,
    status: 'queued',
    attempts: 0,
    ...partial
  }
}

function input(partial: Partial<QueueJobInput> = {}): QueueJobInput {
  return { sessionId: 's1', kind: 'upload', source: '/local/a', target: '/remote/a', label: 'a', total: 100, ...partial }
}

function withCode(message: string, code: string | number): Error {
  return Object.assign(new Error(message), { code })
}

describe('findDuplicate', () => {
  it('coi là trùng khi cùng phiên, cùng chiều, cùng nguồn và đích mà chưa xong', () => {
    const existing = job({ source: '/local/a', target: '/remote/a' })
    expect(findDuplicate([existing], input())).toBe(existing)
  })

  it('mục đã xong hoặc đã lỗi không chặn việc truyền lại', () => {
    const done = job({ source: '/local/a', target: '/remote/a', status: 'done' })
    const failed = job({ source: '/local/a', target: '/remote/a', status: 'error' })
    expect(findDuplicate([done, failed], input())).toBeUndefined()
  })

  it('khác phiên, khác đích hoặc khác chiều thì không trùng', () => {
    const existing = job({ source: '/local/a', target: '/remote/a' })
    expect(findDuplicate([existing], input({ sessionId: 's2' }))).toBeUndefined()
    expect(findDuplicate([existing], input({ target: '/remote/b' }))).toBeUndefined()
    expect(findDuplicate([existing], input({ kind: 'download' }))).toBeUndefined()
  })

  it('upload thường và upload do sửa file tới cùng một đích là trùng nhau', () => {
    const existing = job({ kind: 'edit-upload', source: '/local/a', target: '/remote/a' })
    expect(findDuplicate([existing], input({ kind: 'upload' }))).toBe(existing)
  })
})

describe('pickRunnable', () => {
  it('chạy theo thứ tự vào hàng và dừng ở giới hạn mỗi phiên', () => {
    const jobs = [job(), job(), job()]
    expect(pickRunnable(jobs, 0, 2).map((j) => j.id)).toEqual([jobs[0]?.id, jobs[1]?.id])
  })

  it('tính cả mục đang chạy vào giới hạn', () => {
    const jobs = [job({ status: 'running' }), job(), job()]
    expect(pickRunnable(jobs, 0, 2).map((j) => j.id)).toEqual([jobs[1]?.id])
  })

  it('giới hạn tính riêng từng phiên — phiên này kín không chặn phiên kia', () => {
    const jobs = [job({ status: 'running' }), job({ status: 'running' }), job(), job({ sessionId: 's2' })]
    expect(pickRunnable(jobs, 0, 2).map((j) => j.id)).toEqual([jobs[3]?.id])
  })

  it('mục chờ thử lại chỉ chạy khi đã tới giờ', () => {
    const waiting = job({ status: 'waiting', retryAt: 1_000 })
    expect(pickRunnable([waiting], 999)).toEqual([])
    expect(pickRunnable([waiting], 1_000)).toEqual([waiting])
  })

  it('không chọn mục đã xong hoặc đã lỗi', () => {
    expect(pickRunnable([job({ status: 'done' }), job({ status: 'error' })], 0)).toEqual([])
  })
})

describe('nextWakeAt', () => {
  it('trả mốc sớm nhất còn ở tương lai', () => {
    const jobs = [job({ status: 'waiting', retryAt: 5_000 }), job({ status: 'waiting', retryAt: 3_000 }), job()]
    expect(nextWakeAt(jobs, 1_000)).toBe(3_000)
  })

  it('bỏ qua mục đã quá giờ — nếu không đồng hồ sẽ hẹn 0ms liên tục khi phiên kín chỗ', () => {
    const jobs = [job({ status: 'waiting', retryAt: 500 }), job({ status: 'running' })]
    expect(nextWakeAt(jobs, 1_000)).toBeNull()
  })

  it('không có mục chờ thì null', () => {
    expect(nextWakeAt([job(), job({ status: 'done' })], 0)).toBeNull()
  })
})

describe('classifyTransferError', () => {
  it('lỗi không rõ loại thì đáng thử lại', () => {
    expect(classifyTransferError(new Error('Timed out'))).toEqual({ message: 'Timed out', retryable: true })
    expect(classifyTransferError('đứt kết nối')).toEqual({ message: 'đứt kết nối', retryable: true })
  })

  it('mã SFTP không có file / không có quyền / không hỗ trợ thì không thử lại', () => {
    for (const code of [2, 3, 8]) {
      expect(classifyTransferError(withCode('x', code)).retryable).toBe(false)
    }
  })

  it('mã SFTP 4 (lỗi chung) vẫn thử lại', () => {
    expect(classifyTransferError(withCode('Failure', 4)).retryable).toBe(true)
  })

  it('lỗi hệ file local và phiên đã đóng thì không thử lại', () => {
    for (const code of ['ENOENT', 'EACCES', 'ENOSPC', SESSION_CLOSED_CODE]) {
      expect(classifyTransferError(withCode('x', code)).retryable).toBe(false)
    }
  })
})

describe('retryDelayMs', () => {
  it('lấy theo số lượt đã chạy, quá danh sách thì dùng giá trị cuối', () => {
    expect(retryDelayMs(1, [2_000, 8_000])).toBe(2_000)
    expect(retryDelayMs(2, [2_000, 8_000])).toBe(8_000)
    expect(retryDelayMs(9, [2_000, 8_000])).toBe(8_000)
    expect(retryDelayMs(1, [])).toBe(0)
  })
})

describe('failJob', () => {
  it('còn lượt thì chuyển sang chờ, hẹn giờ và đưa tiến độ về 0', () => {
    const next = failJob(job({ status: 'running', attempts: 1, transferred: 60 }), new Error('reset'), 10_000, 3, [2_000])
    expect(next).toMatchObject({ status: 'waiting', error: 'reset', transferred: 0, retryAt: 12_000 })
  })

  it('hết lượt thì dừng ở lỗi', () => {
    const next = failJob(job({ status: 'running', attempts: 3 }), new Error('reset'), 10_000, 3, [2_000])
    expect(next).toMatchObject({ status: 'error', error: 'reset', finishedAt: 10_000 })
    expect(next.retryAt).toBeUndefined()
  })

  it('lỗi vĩnh viễn dừng ngay ở lượt đầu', () => {
    const next = failJob(job({ status: 'running', attempts: 1 }), withCode('Permission denied', 3), 0)
    expect(next.status).toBe('error')
  })
})

describe('SpeedMeter', () => {
  it('chưa có mẫu thì 0', () => {
    expect(new SpeedMeter().bytesPerSec(1_000)).toBe(0)
  })

  it('giây đầu không bị thổi phồng: chia cho tối thiểu 1 giây', () => {
    const meter = new SpeedMeter(5_000)
    meter.add(0, 1_000)
    expect(meter.bytesPerSec(10)).toBe(1_000)
  })

  it('chia cho quãng đã đo chứ không phải cả cửa sổ', () => {
    const meter = new SpeedMeter(5_000)
    meter.add(0, 1_000)
    meter.add(1_000, 1_000)
    meter.add(2_000, 1_000)
    expect(meter.bytesPerSec(2_000)).toBe(1_500)
  })

  it('mẫu ra khỏi cửa sổ thì không còn được tính', () => {
    const meter = new SpeedMeter(5_000)
    meter.add(0, 50_000)
    meter.add(6_000, 5_000)
    expect(meter.bytesPerSec(6_000)).toBe(1_000)
    expect(meter.bytesPerSec(20_000)).toBe(0)
  })

  it('reset rồi đo lại không tính quãng nghỉ', () => {
    const meter = new SpeedMeter(5_000)
    meter.add(0, 1_000)
    meter.reset()
    meter.add(60_000, 2_000)
    expect(meter.bytesPerSec(60_500)).toBe(2_000)
  })

  it('bỏ qua mẫu không dương', () => {
    const meter = new SpeedMeter()
    meter.add(0, 0)
    meter.add(0, -5)
    expect(meter.bytesPerSec(100)).toBe(0)
  })
})

describe('etaMs', () => {
  it('còn lại chia tốc độ', () => {
    expect(etaMs(10_000, 2_000)).toBe(5_000)
  })

  it('null khi không đo được tốc độ hoặc không còn gì', () => {
    expect(etaMs(10_000, 0)).toBeNull()
    expect(etaMs(0, 2_000)).toBeNull()
  })
})

describe('summarize', () => {
  it('đếm theo trạng thái và tính thời gian còn lại từ phần chưa truyền', () => {
    const jobs = [
      job({ status: 'done', total: 100, transferred: 100 }),
      job({ status: 'running', total: 100, transferred: 40 }),
      job({ status: 'queued', total: 200 }),
      job({ status: 'waiting', total: 50 })
    ]
    const summary = summarize(jobs, 100, { downloads: 2, uploads: 5 })
    expect(summary).toMatchObject({
      queued: 1,
      running: 1,
      waiting: 1,
      done: 1,
      failed: 0,
      bytesTotal: 450,
      bytesDone: 140,
      bytesPerSec: 100,
      etaMs: 3_100,
      completedDownloads: 2,
      completedUploads: 5
    })
  })

  it('mục đã lỗi hẳn không tính vào tổng byte', () => {
    const summary = summarize([job({ status: 'error', total: 999 }), job({ status: 'done', total: 10, transferred: 10 })], 0)
    expect(summary).toMatchObject({ failed: 1, bytesTotal: 10, bytesDone: 10 })
  })

  it('không còn mục đang chạy thì tốc độ là 0 dù đồng hồ còn mẫu cũ', () => {
    const summary = summarize([job({ status: 'queued' })], 5_000)
    expect(summary.bytesPerSec).toBe(0)
    expect(summary.etaMs).toBeNull()
  })
})

describe('visibleJobs', () => {
  it('xếp đang chạy → chờ thử lại → đang chờ → lỗi → xong', () => {
    const jobs = [
      job({ status: 'done', finishedAt: 1 }),
      job({ status: 'queued' }),
      job({ status: 'error', finishedAt: 2 }),
      job({ status: 'waiting', retryAt: 9 }),
      job({ status: 'running' })
    ]
    expect(visibleJobs(jobs).jobs.map((j) => j.status)).toEqual(['running', 'waiting', 'queued', 'error', 'done'])
  })

  it('cắt bớt và báo số mục bị ẩn', () => {
    const jobs = [...Array.from({ length: 5 }, () => job()), ...Array.from({ length: 4 }, () => job({ status: 'done' }))]
    const result = visibleJobs(jobs, 3, 2)
    expect(result.jobs).toHaveLength(5)
    expect(result.hidden).toBe(4)
  })

  it('trong các mục đã xong, mục mới xong đứng trước', () => {
    const older = job({ status: 'done', finishedAt: 10 })
    const newer = job({ status: 'done', finishedAt: 20 })
    expect(visibleJobs([older, newer]).jobs.map((j) => j.id)).toEqual([newer.id, older.id])
  })
})

// ── Bộ chạy ──────────────────────────────────────────────────────────────────

interface Deferred {
  job: Readonly<QueueJob>
  progress: (n: number) => void
  resolve: () => void
  reject: (error: unknown) => void
}

/** Hàng đợi với `run` giả: mỗi lượt chạy treo lại cho tới khi test tự cho xong/hỏng. */
function harness(options: { retryDelaysMs?: number[]; perSession?: number; maxAttempts?: number } = {}) {
  const runs: Deferred[] = []
  const queue = new TransferQueue({
    run: (running, progress) =>
      new Promise<void>((resolve, reject) => {
        runs.push({ job: running, progress, resolve, reject })
      }),
    retryDelaysMs: options.retryDelaysMs ?? [0],
    perSession: options.perSession ?? 2,
    maxAttempts: options.maxAttempts ?? 3,
    emitIntervalMs: 1
  })
  return { queue, runs }
}

/** Nhường lượt cho microtask + timer để các promise và đồng hồ hẹn kịp chạy. */
const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const session = (snapshot: TransferQueueSnapshotDto, id = 's1') => {
  const found = snapshot.sessions[id]
  if (!found) throw new Error(`không có phiên ${id} trong snapshot`)
  return found
}

describe('TransferQueue', () => {
  it('chạy tối đa perSession mục, mục xong thì mục kế tiếp vào', async () => {
    const { queue, runs } = harness({ perSession: 2 })
    for (const name of ['a', 'b', 'c']) queue.add(input({ source: `/l/${name}`, target: `/r/${name}` }))
    await tick()
    expect(runs.map((run) => run.job.source)).toEqual(['/l/a', '/l/b'])
    expect(session(queue.snapshot()).summary).toMatchObject({ running: 2, queued: 1 })

    runs[0]?.resolve()
    await tick()
    expect(runs.map((run) => run.job.source)).toEqual(['/l/a', '/l/b', '/l/c'])
    expect(session(queue.snapshot()).summary).toMatchObject({ running: 2, queued: 0, done: 1, completedUploads: 1 })
    queue.dispose()
  })

  it('thêm trùng mục chưa xong thì không tạo mục mới', async () => {
    const { queue, runs } = harness()
    const first = queue.add(input())
    const second = queue.add(input())
    await tick()
    expect(second).toEqual({ id: first.id, duplicate: true })
    expect(runs).toHaveLength(1)
    queue.dispose()
  })

  it('lỗi tạm thì tự chạy lại, tới lượt thành công là xong', async () => {
    const { queue, runs } = harness({ retryDelaysMs: [0] })
    queue.add(input())
    await tick()
    runs[0]?.reject(new Error('reset'))
    await tick(20)
    expect(runs).toHaveLength(2)
    expect(runs[1]?.job.attempts).toBe(2)
    runs[1]?.resolve()
    await tick()
    const [only] = session(queue.snapshot()).jobs
    expect(only).toMatchObject({ status: 'done', attempt: 2, transferred: 100 })
    expect(only?.error).toBeUndefined()
    queue.dispose()
  })

  it('hết lượt thử thì dừng ở lỗi và không chạy thêm', async () => {
    const { queue, runs } = harness({ retryDelaysMs: [0], maxAttempts: 2 })
    queue.add(input())
    await tick()
    runs[0]?.reject(new Error('reset'))
    await tick(20)
    runs[1]?.reject(new Error('reset lần hai'))
    await tick(20)
    expect(runs).toHaveLength(2)
    expect(session(queue.snapshot()).jobs[0]).toMatchObject({ status: 'error', error: 'reset lần hai', attempt: 2 })
    queue.dispose()
  })

  it('lỗi vĩnh viễn không thử lại; bấm thử lại thì chạy từ lượt 1', async () => {
    const { queue, runs } = harness()
    const { id } = queue.add(input())
    await tick()
    runs[0]?.reject(withCode('Permission denied', 3))
    await tick(20)
    expect(runs).toHaveLength(1)
    expect(session(queue.snapshot()).summary.failed).toBe(1)

    queue.retry(id)
    await tick()
    expect(runs).toHaveLength(2)
    expect(runs[1]?.job.attempts).toBe(1)
    queue.dispose()
  })

  it('retryFailed chỉ đụng tới mục lỗi của đúng phiên', async () => {
    const { queue, runs } = harness()
    queue.add(input({ sessionId: 's1' }))
    queue.add(input({ sessionId: 's2' }))
    await tick()
    runs[0]?.reject(withCode('x', 3))
    runs[1]?.reject(withCode('x', 3))
    await tick(20)
    queue.retryFailed('s1')
    await tick()
    expect(runs).toHaveLength(3)
    expect(runs[2]?.job.sessionId).toBe('s1')
    expect(session(queue.snapshot(), 's2').summary.failed).toBe(1)
    queue.dispose()
  })

  it('run ném đồng bộ cũng được xử lý như một lỗi', async () => {
    const queue = new TransferQueue({
      run: () => {
        throw withCode('Phiên SFTP đã đóng', SESSION_CLOSED_CODE)
      },
      emitIntervalMs: 1
    })
    queue.add(input())
    await tick(20)
    expect(session(queue.snapshot()).jobs[0]).toMatchObject({ status: 'error', error: 'Phiên SFTP đã đóng', attempt: 1 })
    queue.dispose()
  })

  it('bỏ được mục đang chờ, không bỏ được mục đang truyền', async () => {
    const { queue, runs } = harness({ perSession: 1 })
    const running = queue.add(input({ source: '/l/a', target: '/r/a' }))
    const queued = queue.add(input({ source: '/l/b', target: '/r/b' }))
    await tick()
    expect(queue.remove(running.id)).toBe(false)
    expect(queue.remove(queued.id)).toBe(true)
    runs[0]?.resolve()
    await tick()
    expect(runs).toHaveLength(1)
    expect(session(queue.snapshot()).summary).toMatchObject({ done: 1, queued: 0 })
    queue.dispose()
  })

  it('dọn mục đã xong vẫn giữ bộ đếm cộng dồn', async () => {
    const { queue, runs } = harness()
    queue.add(input({ kind: 'download' }))
    await tick()
    runs[0]?.resolve()
    await tick()
    queue.clearFinished('s1')
    const snap = session(queue.snapshot())
    expect(snap.jobs).toEqual([])
    expect(snap.summary.completedDownloads).toBe(1)
    queue.dispose()
  })

  it('đóng phiên: báo lỗi một lần cho màn hình còn mở, rồi gỡ sạch; kết quả tới trễ bị bỏ qua', async () => {
    const { queue, runs } = harness({ perSession: 1 })
    queue.add(input({ source: '/l/a', target: '/r/a' }))
    queue.add(input({ source: '/l/b', target: '/r/b' }))
    queue.add(input({ sessionId: 's2' }))
    await tick()

    const seen: TransferQueueSnapshotDto[] = []
    queue.on('change', (snapshot) => seen.push(snapshot))
    queue.closeSession('s1', 'Phiên SFTP đã đóng')

    const atClose = seen[0]?.sessions.s1
    expect(atClose?.summary.failed).toBe(2)
    expect(atClose?.jobs.every((j) => j.error === 'Phiên SFTP đã đóng')).toBe(true)
    expect(queue.snapshot().sessions.s1).toBeUndefined()

    // lượt fastPut cũ giờ mới trả về — không được dựng lại mục hay đếm là xong
    runs[0]?.resolve()
    await tick(20)
    expect(queue.snapshot().sessions.s1).toBeUndefined()
    expect(queue.snapshot().sessions.s2?.summary.running).toBe(1)
    expect(runs).toHaveLength(2)
    queue.dispose()
  })

  it('tiến độ đi vào snapshot, và tiến độ của lượt cũ không ghi đè lượt mới', async () => {
    const { queue, runs } = harness({ retryDelaysMs: [0] })
    queue.add(input())
    await tick()
    runs[0]?.progress(40)
    expect(session(queue.snapshot()).jobs[0]?.transferred).toBe(40)
    expect(session(queue.snapshot()).summary.bytesPerSec).toBeGreaterThan(0)

    runs[0]?.reject(new Error('reset'))
    await tick(20)
    runs[0]?.progress(90)
    expect(session(queue.snapshot()).jobs[0]?.transferred).toBe(0)
    queue.dispose()
  })

  it('phát change khi có thay đổi', async () => {
    const { queue } = harness()
    const seen: TransferQueueSnapshotDto[] = []
    queue.on('change', (snapshot) => seen.push(snapshot))
    queue.add(input())
    await tick(20)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.at(-1)?.sessions.s1?.summary.running).toBe(1)
    queue.dispose()
  })
})
