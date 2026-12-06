/**
 * F33 — Tiến trình: dựng lệnh, parse, sắp xếp và dựng CÂY cha–con. Toàn hàm thuần, test ở
 * `packages/core/src/processes/processes.test.ts`. Main chỉ chạy lệnh rồi đưa output vào đây.
 */
import type { ProcessInfoDto } from './types'

export type ProcessSort = 'cpu' | 'mem'

/**
 * Trần số tiến trình đưa về renderer. Máy bình thường có vài trăm; con số này chỉ để một máy đang
 * gặp sự cố (fork bomb) không đẩy hàng chục MB qua IPC mỗi 5 giây.
 */
export const PROCESS_MAX = 5000

/**
 * Lấy MỌI tiến trình kèm PID cha. Cố ý không `--sort` và không `| head`: sắp xếp và cắt làm ở đây
 * (có test), còn cây cha–con và tổng theo user chỉ đúng khi có đủ cả máy.
 */
export function processListCommand(): string {
  return 'ps -eo pid=,ppid=,user=,pcpu=,pmem=,rss=,etime=,comm='
}

/** Parse output của `processListCommand` — comm là cột cuối, có thể chứa khoảng trắng. */
export function parseProcesses(stdout: string): ProcessInfoDto[] {
  const out: ProcessInfoDto[] = []
  for (const line of stdout.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.+)$/)
    if (!m) continue
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      user: m[3]!,
      cpuPct: Number(m[4]),
      memPct: Number(m[5]),
      rssKb: Number(m[6]),
      elapsed: m[7]!,
      command: m[8]!.trim()
    })
  }
  return out
}

function metric(p: Pick<ProcessInfoDto, 'cpuPct' | 'memPct'>, by: ProcessSort): number {
  const value = by === 'cpu' ? p.cpuPct : p.memPct
  return Number.isFinite(value) ? value : 0
}

/** Nặng nhất trước theo cột đang chọn; hoà thì theo cột còn lại, rồi PID — để thứ tự không nhảy giữa hai lần làm mới. */
export function sortProcesses(processes: readonly ProcessInfoDto[], by: ProcessSort): ProcessInfoDto[] {
  const other: ProcessSort = by === 'cpu' ? 'mem' : 'cpu'
  return [...processes].sort((a, b) => metric(b, by) - metric(a, by) || metric(b, other) - metric(a, other) || a.pid - b.pid)
}

export interface ProcessTreeRow {
  proc: ProcessInfoDto
  /** 0 = gốc (thường là PID 1 và kthreadd). */
  depth: number
  /** Số con cháu (mọi cấp), không tính chính nó. */
  descendants: number
  /** Chính nó + mọi con cháu. RAM cộng dồn có tính trùng phần bộ nhớ dùng chung giữa các tiến trình fork. */
  cpuTotal: number
  memTotal: number
  /** Có con và đang bị thu gọn — các con không có mặt trong danh sách trả về. */
  collapsed: boolean
}

export interface ProcessTreeOptions {
  sortBy: ProcessSort
  /** PID đang thu gọn. Bị BỎ QUA khi có `match`: đang tìm thì phải thấy được thứ tìm ra. */
  collapsed?: ReadonlySet<number>
  /** Lọc: giữ tiến trình khớp và mọi tổ tiên của nó (để còn thấy nó thuộc nhánh nào). */
  match?: (p: ProcessInfoDto) => boolean
}

const round1 = (n: number): number => Math.round(n * 10) / 10

/**
 * Dựng cây cha–con rồi TRẢI PHẲNG theo thứ tự hiển thị (cha trước, con ngay sau, thụt theo `depth`).
 *
 * - Gốc = tiến trình có PPID 0, hoặc cha không có trong ảnh chụp (cha vừa thoát giữa lúc `ps` chạy).
 * - Anh em xếp theo TỔNG CẢ NHÁNH giảm dần: một master nhẹ với 30 worker nặng phải nổi lên trên.
 * - Vòng lặp PPID (không xảy ra trên máy thật, nhưng dữ liệu là của máy khác gửi về): node nào chưa
 *   được thăm sau khi duyệt từ các gốc thì thành gốc — không tiến trình nào được biến mất khỏi bảng.
 */
export function buildProcessTree(processes: readonly ProcessInfoDto[], opts: ProcessTreeOptions): ProcessTreeRow[] {
  const byPid = new Map<number, ProcessInfoDto>()
  for (const p of processes) if (!byPid.has(p.pid)) byPid.set(p.pid, p)
  const all = [...byPid.values()]

  const children = new Map<number, ProcessInfoDto[]>()
  const roots: ProcessInfoDto[] = []
  for (const p of all) {
    if (p.ppid === 0 || p.ppid === p.pid || !byPid.has(p.ppid)) {
      roots.push(p)
      continue
    }
    const list = children.get(p.ppid)
    if (list) list.push(p)
    else children.set(p.ppid, [p])
  }

  // Thứ tự duyệt (cha trước con) — dùng lại theo chiều ngược để cộng dồn từ lá lên
  const order: ProcessInfoDto[] = []
  const seen = new Set<number>()
  const walk = (start: ProcessInfoDto): void => {
    const stack = [start]
    while (stack.length > 0) {
      const p = stack.pop()!
      if (seen.has(p.pid)) continue
      seen.add(p.pid)
      order.push(p)
      for (const child of children.get(p.pid) ?? []) if (!seen.has(child.pid)) stack.push(child)
    }
  }
  for (const root of roots) walk(root)
  for (const p of all) {
    if (seen.has(p.pid)) continue
    // Thuộc một vòng PPID: nâng lên làm gốc và gỡ khỏi danh sách con của "cha" nó
    const siblings = children.get(p.ppid)
    if (siblings) children.set(p.ppid, siblings.filter((s) => s.pid !== p.pid))
    roots.push(p)
    walk(p)
  }

  const totals = new Map<number, { cpu: number; mem: number; descendants: number; keep: boolean }>()
  for (let i = order.length - 1; i >= 0; i--) {
    const p = order[i]!
    let cpu = metric(p, 'cpu')
    let mem = metric(p, 'mem')
    let descendants = 0
    let keep = opts.match ? opts.match(p) : true
    for (const child of children.get(p.pid) ?? []) {
      const t = totals.get(child.pid)
      if (!t) continue
      cpu += t.cpu
      mem += t.mem
      descendants += t.descendants + 1
      if (opts.match && t.keep) keep = true
    }
    totals.set(p.pid, { cpu, mem, descendants, keep })
  }

  const weight = (p: ProcessInfoDto): number => {
    const t = totals.get(p.pid)
    return t ? (opts.sortBy === 'cpu' ? t.cpu : t.mem) : 0
  }
  const bySubtree = (a: ProcessInfoDto, b: ProcessInfoDto): number => weight(b) - weight(a) || a.pid - b.pid

  const rows: ProcessTreeRow[] = []
  const stack: Array<{ proc: ProcessInfoDto; depth: number }> = [...roots].sort(bySubtree).reverse().map((proc) => ({ proc, depth: 0 }))
  const emitted = new Set<number>()
  while (stack.length > 0) {
    const { proc, depth } = stack.pop()!
    if (emitted.has(proc.pid)) continue
    emitted.add(proc.pid)
    const t = totals.get(proc.pid)
    if (!t || !t.keep) continue
    const kids = (children.get(proc.pid) ?? []).filter((c) => totals.get(c.pid)?.keep)
    const collapsed = !opts.match && kids.length > 0 && (opts.collapsed?.has(proc.pid) ?? false)
    rows.push({ proc, depth, descendants: t.descendants, cpuTotal: round1(t.cpu), memTotal: round1(t.mem), collapsed })
    if (collapsed) continue
    // Đẩy ngược để con nặng nhất được lấy ra trước
    for (const child of [...kids].sort(bySubtree).reverse()) stack.push({ proc: child, depth: depth + 1 })
  }
  return rows
}

/**
 * PID của `kthreadd` (cha của mọi luồng nhân) nếu có. Nhánh này thường có cả trăm dòng `kworker/…`
 * không ai cần đọc, nên giao diện thu gọn nó mặc định. Nhận diện bằng cả PID, PPID lẫn tên — trong
 * container PID 2 có thể là một tiến trình bình thường.
 */
export function kernelThreadRoot(processes: readonly ProcessInfoDto[]): number | null {
  const p = processes.find((x) => x.pid === 2)
  return p && p.ppid === 0 && p.command === 'kthreadd' ? p.pid : null
}
