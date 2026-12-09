import { execFile } from 'node:child_process'
import type { HttpQuickResultDto, TracerouteHopDto, TracerouteResultDto } from '@infra/shared'
import { certDaysLeft } from '../httpcheck/httpCheck'
import { probeUrl } from '../httpcheck/probe'

/** Số hop tối đa và thời gian chờ mỗi lần thử — 20 hop × 3 lần × ~1s là trần ~60s. */
const MAX_HOPS = 20
const TRACE_TIMEOUT_MS = 90_000
const HTTP_TIMEOUT_MS = 10_000

/**
 * Host đưa cho lệnh hệ thống: không rỗng, không khoảng trắng, không bắt đầu bằng `-` (lệnh sẽ hiểu
 * là cờ — argument injection). execFile không qua shell nên ký tự shell không phải là vấn đề.
 */
export function isSafeHostArg(host: string): boolean {
  const h = host.trim()
  return h !== '' && !h.startsWith('-') && !/\s/.test(h) && h.length <= 253
}

/** Lệnh traceroute theo OS. `-d`/`-n`: không tra ngược tên từng hop — nhanh hơn nhiều. */
export function tracerouteCommand(host: string, platform: NodeJS.Platform): { cmd: string; args: string[] }[] {
  if (platform === 'win32') return [{ cmd: 'tracert', args: ['-d', '-h', String(MAX_HOPS), '-w', '800', host] }]
  // Linux tối giản hay thiếu `traceroute` nhưng có `tracepath` (iputils) — thử lần lượt.
  return [
    { cmd: 'traceroute', args: ['-n', '-m', String(MAX_HOPS), '-w', '1', '-q', '3', host] },
    { cmd: 'tracepath', args: ['-n', '-m', String(MAX_HOPS), host] }
  ]
}

const IPV4 = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/
const IPV6 = /\b([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})\b/i
const TIME = /(<?)(\d+(?:\.\d+)?)\s*ms\b/gi

/**
 * Đọc output của `tracert` (Windows), `traceroute -n` hoặc `tracepath -n` thành danh sách hop.
 * Dòng hop bắt đầu bằng số thứ tự; mỗi `*` là một lần thử không có trả lời. `<1 ms` tính là 1.
 * `tracepath` in nhiều dòng cho cùng một hop — giữ dòng đầu có địa chỉ.
 */
export function parseTraceroute(output: string): TracerouteHopDto[] {
  const hops = new Map<number, TracerouteHopDto>()
  for (const raw of output.split(/\r?\n/)) {
    const m = /^\s*(\d{1,3}):?\s+(.*)$/.exec(raw)
    if (!m) continue
    const hop = Number(m[1])
    const rest = m[2]!
    // Bỏ phần thời gian trước khi tìm địa chỉ, để "0.512" không bị đọc nhầm thành một phần của IP.
    const ms: (number | null)[] = []
    for (const t of rest.matchAll(TIME)) ms.push(t[1] ? 1 : Number(t[2]))
    const stars = (rest.match(/(^|\s)\*(?=\s|$)/g) ?? []).length
    for (let i = 0; i < stars; i++) ms.push(null)
    const noTimes = rest.replace(TIME, ' ')
    const address = IPV4.exec(noTimes)?.[1] ?? (noTimes.includes('::') || /[0-9a-f]+:[0-9a-f]+:/i.test(noTimes) ? (IPV6.exec(noTimes)?.[1] ?? null) : null)
    if (ms.length === 0 && !address) continue // dòng thông tin kiểu "1:  send failed"
    const prev = hops.get(hop)
    if (prev && prev.address) continue
    hops.set(hop, { hop, address, ms })
  }
  return [...hops.values()].sort((a, b) => a.hop - b.hop)
}

function run(cmd: string, args: string[]): Promise<{ output: string; missing: boolean; timedOut: boolean }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: TRACE_TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { killed?: boolean }) | null
      resolve({ output: `${stdout || ''}${stderr || ''}`.trim(), missing: err?.code === 'ENOENT', timedOut: !!err?.killed })
    })
  })
}

/** Traceroute bằng lệnh hệ thống. Không có lệnh nào trên máy thì báo rõ thay vì trả danh sách rỗng câm. */
export async function traceroute(host: string, platform: NodeJS.Platform = process.platform): Promise<TracerouteResultDto> {
  if (!isSafeHostArg(host)) return { hops: [], output: '', error: 'invalid-host' }
  for (const { cmd, args } of tracerouteCommand(host.trim(), platform)) {
    const res = await run(cmd, args)
    if (res.missing) continue
    const hops = parseTraceroute(res.output)
    return { hops, output: res.output, error: res.timedOut ? 'timeout' : hops.length === 0 ? 'no-hops' : null }
  }
  return { hops: [], output: '', error: 'no-command' }
}

/** Ô nhập "host" thành URL để kiểm HTTP: thiếu scheme thì dùng https://. null nếu không thành URL được. */
export function toHttpUrl(input: string): string | null {
  const s = input.trim()
  if (!s || /\s/.test(s)) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`
  try {
    const u = new URL(withScheme)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString()
  } catch {
    return null
  }
}

/** Một lần GET (không theo redirect): mã trạng thái, thời gian, ngày cert còn lại. Không lưu gì. */
export async function httpQuickCheck(input: string, now: () => number = () => Date.now()): Promise<HttpQuickResultDto> {
  const url = toHttpUrl(input)
  if (!url) return { url: input.trim(), status: null, latencyMs: null, certDaysLeft: null, error: 'invalid-url' }
  const res = await probeUrl({ url, method: 'GET', timeoutMs: HTTP_TIMEOUT_MS, resolveIp: '' }, now)
  return { url, status: res.status, latencyMs: res.latencyMs, certDaysLeft: certDaysLeft(res.certValidTo, now()), error: res.error }
}
