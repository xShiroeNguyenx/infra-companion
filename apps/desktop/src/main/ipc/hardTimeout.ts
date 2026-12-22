/**
 * Trần CỨNG cho một việc theo từng máy, tính từ lúc bắt đầu dựng kết nối.
 *
 * `execOnce({ timeoutMs })` chỉ đếm giờ SAU khi `prepareConnection` xong, mà bước đó có thể chờ vô
 * hạn: hộp hỏi mật khẩu / bí mật của login-script không bao giờ hiện, hay user không trả lời. Một
 * máy treo như vậy làm cả vòng quét đứng (nút "đang quét" xám mãi) và, với quét nền, giữ host ở
 * trạng thái "đang quét" cho tới khi tắt app. Quá trần thì coi máy đó là lỗi và đi tiếp.
 */
export const HOST_HARD_TIMEOUT_MS = 120_000

export function withHardTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(onTimeout()), ms)
    work.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e))
    )
  })
}

export const HARD_TIMEOUT_MESSAGE = 'quá thời gian chờ (kết nối không hoàn tất — đang chờ hộp xác nhận hoặc máy không phản hồi?)'
