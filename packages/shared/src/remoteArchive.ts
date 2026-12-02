/**
 * F31 — nén / giải nén ngay trên server, từ pane Remote của SFTP.
 *
 * Toàn bộ là hàm thuần: nhận thư mục + tên + danh sách tên đang có, trả về MỘT lệnh shell và
 * tên thứ sẽ được tạo ra. Nơi chạy (main) chỉ việc exec lệnh đó.
 *
 * Ba quy tắc an toàn, mỗi cái chặn một kiểu mất dữ liệu:
 *  1. **Không bao giờ ghi đè**: file nén và thư mục giải nén luôn mang tên CHƯA tồn tại
 *     (`site.tar.gz` → `site-2.tar.gz`). Giải nén luôn vào một thư mục MỚI tạo bằng `mkdir`
 *     không `-p` — nếu ai đó vừa tạo trùng tên thì lệnh dừng thay vì đổ đè lên.
 *  2. **Tên file không bao giờ là cú pháp shell**: mọi đường dẫn đi qua `shq` (nháy đơn), nên
 *     dấu cách, `$`, backtick, `;` trong tên chỉ là ký tự. Tên được nối `./` phía trước để tên
 *     bắt đầu bằng `-` không bị đọc thành tuỳ chọn của tar/unzip.
 *  3. **Lệnh không dùng `$`, `$(...)`, heredoc**: nó còn bị bọc thêm một lớp quote cho mỗi hop
 *     của login script, và các cấu trúc đó là thứ hay gãy khi đi qua nhiều lớp.
 */

export type ArchiveFormat = 'tar.gz' | 'tar.bz2' | 'tar.xz' | 'tar' | 'zip'

/** Đuôi file → định dạng. Đuôi dài đứng trước để `.tar.gz` không bị nhận thành thứ khác. */
const ARCHIVE_SUFFIXES: ReadonlyArray<readonly [suffix: string, format: ArchiveFormat]> = [
  ['.tar.gz', 'tar.gz'],
  ['.tgz', 'tar.gz'],
  ['.tar.bz2', 'tar.bz2'],
  ['.tbz2', 'tar.bz2'],
  ['.tar.xz', 'tar.xz'],
  ['.txz', 'tar.xz'],
  ['.tar', 'tar'],
  ['.zip', 'zip']
]

/** Cờ giải nén của tar theo định dạng (khai rõ thay vì trông vào tự dò của từng bản tar). */
const TAR_EXTRACT_FLAGS: Record<Exclude<ArchiveFormat, 'zip'>, string> = {
  'tar.gz': '-xzf',
  'tar.bz2': '-xjf',
  'tar.xz': '-xJf',
  tar: '-xf'
}

/** Giới hạn độ dài một tên file trên hầu hết hệ file Linux (byte; ở đây đếm ký tự cho đơn giản). */
const MAX_NAME_LENGTH = 255

function matchSuffix(name: string): readonly [string, ArchiveFormat] | null {
  const lower = name.toLowerCase()
  for (const entry of ARCHIVE_SUFFIXES) {
    // phải còn phần tên trước đuôi: file tên đúng ".zip" không phải file nén đáng giải
    if (lower.endsWith(entry[0]) && lower.length > entry[0].length) return entry
  }
  return null
}

/** Định dạng của một file nén mà app giải được; null nếu không phải. */
export function archiveFormatOf(name: string): ArchiveFormat | null {
  return matchSuffix(name)?.[1] ?? null
}

/** Tên bỏ đuôi nén: `site.tar.gz` → `site`. Không phải file nén thì trả nguyên. */
export function stripArchiveSuffix(name: string): string {
  const match = matchSuffix(name)
  return match ? name.slice(0, name.length - match[0].length) : name
}

/** Shell-quote bằng nháy đơn — an toàn với mọi ký tự trừ NUL (đã bị `assertEntryName` chặn). */
export function shq(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`
}

/**
 * Tên chưa có trong `existing`: thử `stem + suffix`, rồi `stem-2 + suffix`, `stem-3 + suffix`…
 * So sánh phân biệt hoa thường (hệ file Linux).
 */
export function uniqueName(existing: readonly string[], stem: string, suffix = ''): string {
  const taken = new Set(existing)
  const first = stem + suffix
  if (!taken.has(first)) return first
  for (let n = 2; ; n++) {
    const candidate = `${stem}-${n}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
}

/** Tên phải là MỘT mục trong thư mục — không phải đường dẫn, không có ký tự điều khiển. */
export function assertEntryName(name: string): void {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error(`Tên không hợp lệ: ${JSON.stringify(name)}`)
  }
}

function assertAbsoluteDir(dir: string): void {
  if (!dir.startsWith('/') || /[\u0000-\u001f\u007f]/.test(dir)) {
    throw new Error(`Thư mục remote phải là đường dẫn tuyệt đối: ${JSON.stringify(dir)}`)
  }
}

function assertFits(name: string): void {
  if (name.length > MAX_NAME_LENGTH) throw new Error('Tên sau khi nén/giải nén quá dài — đổi tên mục gốc ngắn lại.')
}

export interface ArchivePlan {
  /** Lệnh shell chạy trên server (một dòng, không `$`). */
  command: string
  /** Tên file/thư mục sẽ xuất hiện trong `dir` nếu lệnh thành công. */
  output: string
}

/**
 * Nén một mục (file hoặc thư mục) trong `dir` thành `<tên>.tar.gz` nằm cạnh nó.
 * `cd` vào thư mục trước để trong file nén chỉ có đường dẫn tương đối.
 */
export function planCompress(dir: string, name: string, existing: readonly string[]): ArchivePlan {
  assertAbsoluteDir(dir)
  assertEntryName(name)
  const output = uniqueName(existing, name, '.tar.gz')
  assertFits(output)
  return {
    command: `cd ${shq(dir)} && tar -czf ${shq(`./${output}`)} ${shq(`./${name}`)}`,
    output
  }
}

/**
 * Giải một file nén trong `dir` vào thư mục MỚI cạnh nó (`site.tar.gz` → `site/`).
 * Trả lỗi nếu tên không phải định dạng app hỗ trợ.
 */
export function planExtract(dir: string, name: string, existing: readonly string[]): ArchivePlan {
  assertAbsoluteDir(dir)
  assertEntryName(name)
  const format = archiveFormatOf(name)
  if (!format) throw new Error(`Không phải file nén được hỗ trợ: ${name}`)
  const output = uniqueName(existing, stripArchiveSuffix(name))
  assertFits(output)
  const archive = shq(`./${name}`)
  const target = shq(`./${output}`)
  const unpack =
    format === 'zip'
      ? // -o: thư mục đích vừa tạo nên không có gì để đè, nhưng file zip có mục trùng tên sẽ
        // làm unzip dừng lại HỎI — không có ai trả lời, lệnh treo tới hết giờ
        `unzip -q -o ${archive} -d ${target}`
      : `tar ${TAR_EXTRACT_FLAGS[format]} ${archive} -C ${target}`
  return { command: `cd ${shq(dir)} && mkdir ${target} && ${unpack}`, output }
}

/**
 * Câu báo lỗi cho người dùng từ kết quả exec. Ưu tiên dòng cuối của stderr (đó thường là
 * câu nói thật của tar/unzip); thiếu công cụ (mã 127) thì nói rõ là máy chưa cài.
 */
export function archiveFailureMessage(tool: 'tar' | 'unzip', code: number | null, stderr: string): string {
  if (code === 127) return `Server chưa cài \`${tool}\`.`
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  // tar kết thúc bằng một dòng chung chung ("Exiting with failure status due to previous
  // errors"); nguyên nhân thật nằm ở dòng TRƯỚC đó — lấy dòng đó nếu có
  const specific = lines.filter((line) => !/exiting with failure status|not recoverable: exiting now/i.test(line))
  const last = specific.at(-1) ?? lines.at(-1)
  if (last) return last.length > 300 ? `${last.slice(0, 300)}…` : last
  return code === null ? 'Lệnh bị ngắt trước khi xong.' : `Lệnh thoát với mã ${code}.`
}

/** Công cụ mà một lượt giải nén cần — để báo đúng tên khi server thiếu. */
export function extractToolOf(format: ArchiveFormat): 'tar' | 'unzip' {
  return format === 'zip' ? 'unzip' : 'tar'
}
