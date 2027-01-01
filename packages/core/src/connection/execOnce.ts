import { StringDecoder } from 'node:string_decoder'
import { establishChain, type ChainEndpoint } from './establish'
import { planExecFromLoginSteps, stripPasswordPrompts, type LoginPassword, type LoginStepLike } from './loginScript'
import { describeExecFailure } from './execHint'
import { feedLoginPasswords } from './passwordFeed'
import type { HostKeyVerifier } from './types'

export interface ExecOnceOptions {
  /** Host vào bằng login-script (ssh/su/sudo…) → bọc lệnh để chạy trên máy đích bên trong. */
  loginSteps?: LoginStepLike[]
  timeoutMs?: number
  signal?: AbortSignal
  /**
   * Trần tổng số byte stdout + stderr. Vượt trần thì DỪNG lệnh (đóng kết nối) và trả phần đã
   * thu với `truncated: true`. Không đặt = không giới hạn (hành vi cũ) — người gọi nào nhận
   * lệnh từ nguồn không kiểm soát (MCP) thì phải đặt: `cat /dev/urandom` chạy tới hết giờ sẽ
   * dồn hàng trăm MB vào bộ nhớ main process.
   */
  maxOutputBytes?: number
  /**
   * Lệnh đã bọc sẵn (không đưa `loginSteps`) cần nạp các mật khẩu này qua stdin — ví dụ lệnh lên
   * root bằng `sudo -S` của MCP Installer. Theo đúng thứ tự máy hỏi.
   */
  passwords?: readonly LoginPassword[]
}

export interface ExecOnceResult {
  status: 'done' | 'error'
  stdout: string
  stderr: string
  code: number | null
  error?: string
  /** Output bị cắt vì chạm `maxOutputBytes` (lệnh đã bị dừng giữa chừng). */
  truncated?: boolean
}

/**
 * Chạy MỘT lệnh qua kênh exec riêng: dựng chain (jump-aware) → `client.exec` → thu
 * stdout/stderr/exit code sạch, có timeout + AbortSignal. Đóng chain khi xong/timeout/cancel
 * (lệnh treo như `tail -f` không giữ kết nối sống sau khi caller đã bỏ). Dùng chung cho
 * Bulk (chạy nhiều host) và AI chẩn đoán F48 (chạy lệnh read-only từng bước).
 */
export function execOnce(
  chain: ChainEndpoint[],
  command: string,
  verifyHostKey: HostKeyVerifier,
  opts: ExecOnceOptions = {}
): Promise<ExecOnceResult> {
  const timeoutMs = opts.timeoutMs ?? 60_000
  // Host vào bằng login-script → bọc lệnh để chạy trên máy đích bên trong (exec trên gate).
  // Tính TRƯỚC `done`: `done` đọc `plan`, và `onAbort` có thể gọi nó ngay lập tức.
  const plan = opts.loginSteps?.length ? planExecFromLoginSteps(opts.loginSteps, command) : null
  return new Promise((resolve) => {
    let settled = false
    // Giữ ref đóng kết nối ngoài closure .then — timeout/cancel phải đóng được chain,
    // nếu không lệnh treo (tail -f…) giữ kết nối + tiếp tục chạy trên remote sau khi UI báo lỗi
    let close: (() => void) | null = null
    const done = (raw: ExecOnceResult): void => {
      if (settled) return
      settled = true
      // Một bước SSH của login script hỏng (sai mật khẩu…): nói rõ cho MỌI nơi gọi (quét, Bulk, Docker,
      // MCP…) thay vì để mỗi nơi tự hiện một dòng lỗi khó hiểu. Chỉ áp cho lệnh đi qua login-script.
      const hint = plan || opts.passwords?.length ? describeExecFailure(raw.stderr || raw.error) : null
      const r: ExecOnceResult = hint ? { ...raw, error: hint, stderr: `${hint}\n${raw.stderr}`.trim() } : raw
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      close?.()
      close = null
      resolve(r)
    }
    const timer = setTimeout(
      () => done({ status: 'error', stdout: '', stderr: '', code: null, error: `Timeout sau ${timeoutMs / 1000}s` }),
      timeoutMs
    )
    const onAbort = (): void => done({ status: 'error', stdout: '', stderr: '', code: null, error: 'Đã hủy' })
    if (opts.signal?.aborted) return onAbort()
    opts.signal?.addEventListener('abort', onAbort)

    // (`plan` đã tính ở đầu hàm)
    const effectiveCommand = plan?.command ?? command
    // Lệnh bọc qua login script: su/sudo in dấu nhắc mật khẩu ra stderr — đó không phải output của lệnh
    const passwords = plan?.passwords ?? opts.passwords ?? []
    const cleanStderr = (text: string): string => (plan === null && passwords.length === 0 ? text : stripPasswordPrompts(text))
    establishChain(chain, verifyHostKey)
      .then(({ client, closeAll }) => {
        if (settled) {
          // timeout/cancel nổ trong lúc establishChain — KHÔNG exec để lệnh không chạy ngoài tầm quan sát
          closeAll()
          return
        }
        close = closeAll
        client.exec(effectiveCommand, (error, stream) => {
          if (error) {
            return done({ status: 'error', stdout: '', stderr: '', code: null, error: error.message })
          }
          let stdout = ''
          let stderr = ''
          let code: number | null = null
          const stdoutDecoder = new StringDecoder('utf8')
          const stderrDecoder = new StringDecoder('utf8')
          let received = 0
          /** true = đã chạm trần và đã kết thúc; chunk này (và mọi chunk sau) bị bỏ. */
          const overLimit = (chunk: Buffer): boolean => {
            if (opts.maxOutputBytes === undefined) return false
            received += chunk.length
            if (received <= opts.maxOutputBytes) return false
            done({ status: 'done', stdout: stdout + stdoutDecoder.end(), stderr: cleanStderr(stderr + stderrDecoder.end()), code: null, truncated: true })
            return true
          }
          stream.on('data', (chunk: Buffer) => {
            if (settled || overLimit(chunk)) return
            stdout += stdoutDecoder.write(chunk)
          })
          stream.stderr.on('data', (chunk: Buffer) => {
            if (settled || overLimit(chunk)) return
            stderr += stderrDecoder.write(chunk)
          })
          stream.on('exit', (c: number | null) => {
            code = c
          })
          stream.on('close', () => {
            done({ status: 'done', stdout: stdout + stdoutDecoder.end(), stderr: cleanStderr(stderr + stderrDecoder.end()), code })
          })
          // Mật khẩu su/sudo nạp qua stdin khi thấy dấu nhắc — không nằm trong lệnh
          void feedLoginPasswords(stream, passwords, { endStdin: true })
        })
      })
      .catch((error: unknown) => {
        done({
          status: 'error',
          stdout: '',
          stderr: '',
          code: null,
          error: error instanceof Error ? error.message : String(error)
        })
      })
  })
}
