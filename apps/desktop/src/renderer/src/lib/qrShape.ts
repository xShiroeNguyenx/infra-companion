import { encode } from 'uqr'

/**
 * Ma trận QR → một `path` SVG duy nhất (gộp các ô đen liền nhau trên cùng hàng thành một hình chữ
 * nhật), toạ độ tính theo ô. Tách khỏi component để kiểm được bằng một bộ giải mã thật: thư viện vẽ
 * QR thất bại IM LẶNG theo kiểu "ra hình nhưng camera không đọc được" (CLAUDE.md §8).
 *
 * - `ecc: 'M'`: liên kết ghép dài ~130 ký tự, mức M vẫn ra phiên bản nhỏ (≈ 49×49 ô kể cả viền)
 *   mà chịu được chói/mờ khi chụp màn hình.
 * - `border: 4`: vùng trắng 4 ô quanh mã là mức chuẩn yêu cầu; ít hơn thì nhiều camera không bắt
 *   được mã khi nền xung quanh tối (theme Dark/Neon).
 */
export interface QrShape {
  /** Số ô mỗi cạnh, đã gồm viền. */
  size: number
  path: string
}

export function qrShape(text: string): QrShape {
  const qr = encode(text, { ecc: 'M', border: 4 })
  let path = ''
  qr.data.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x++
        continue
      }
      let end = x
      while (end < row.length && row[end]) end++
      path += `M${x} ${y}h${end - x}v1h${x - end}z`
      x = end
    }
  })
  return { size: qr.size, path }
}
