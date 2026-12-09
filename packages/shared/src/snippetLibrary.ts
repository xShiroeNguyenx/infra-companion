import type { SnippetDto, SnippetInput, UiLanguage } from './types'
import { snippetCategory, type SnippetCategory } from './snippetList'

/**
 * Thư viện lệnh mẫu cho trang Snippets: những lệnh vận hành hay gõ nhất, user tick chọn rồi thêm
 * vào danh sách của mình. KHÔNG tự chèn vào vault lúc cài: vault đồng bộ giữa các máy, và lệnh
 * user đã xoá không được tự quay lại.
 *
 * Quy tắc cho từng mục:
 *  - chỉ lệnh xem / kiểm tra, hoặc khởi động lại dịch vụ do user tự chọn tên; không lệnh xoá dữ
 *    liệu (`rm`, `prune`, `DROP`…) và không tắt máy;
 *  - chỗ nào phụ thuộc máy thì là biến `{{ten}}` (được hỏi lúc chạy), không ghi tên host / IP mẫu;
 *  - không `$(...)` / `$?` / heredoc: host có login script bọc thêm một lớp quote và bóc mất chúng.
 */
export interface LibrarySnippet {
  /** Khoá ổn định (không đổi giữa các bản) — để test và để UI nhớ dòng đã chọn. */
  id: string
  category: SnippetCategory
  label: Record<UiLanguage, string>
  script: string
}

const L = (vi: string, en: string, ja: string): Record<UiLanguage, string> => ({ vi, en, ja })

export const SNIPPET_LIBRARY: readonly LibrarySnippet[] = [
  // ── Hệ thống ──────────────────────────────────────────────────────────────────────────
  { id: 'sys-disk', category: 'system', label: L('Dung lượng ổ đĩa', 'Disk usage', 'ディスク使用量'), script: 'df -h' },
  { id: 'sys-inode', category: 'system', label: L('Inode còn trống', 'Free inodes', '空き inode'), script: 'df -i' },
  {
    id: 'sys-du',
    category: 'system',
    label: L('Thư mục chiếm nhiều chỗ', 'Largest folders', '容量の大きいフォルダ'),
    script: 'sudo du -xh --max-depth=1 {{path}} 2>/dev/null | sort -rh | head -n 20'
  },
  { id: 'sys-mem', category: 'system', label: L('RAM và swap', 'Memory and swap', 'メモリとスワップ'), script: 'free -h' },
  { id: 'sys-uptime', category: 'system', label: L('Thời gian chạy và tải', 'Uptime and load', '稼働時間と負荷'), script: 'uptime' },
  {
    id: 'sys-top-cpu',
    category: 'system',
    label: L('Tiến trình tốn CPU nhất', 'Top CPU processes', 'CPU 使用率の高いプロセス'),
    script: 'ps aux --sort=-%cpu | head -n 15'
  },
  {
    id: 'sys-top-mem',
    category: 'system',
    label: L('Tiến trình tốn RAM nhất', 'Top memory processes', 'メモリ使用量の多いプロセス'),
    script: 'ps aux --sort=-%mem | head -n 15'
  },
  { id: 'sys-os', category: 'system', label: L('Phiên bản hệ điều hành', 'OS version', 'OS のバージョン'), script: 'cat /etc/os-release; uname -r' },
  { id: 'sys-who', category: 'system', label: L('Ai đang đăng nhập', 'Who is logged in', 'ログイン中のユーザー'), script: 'w' },
  { id: 'sys-cron', category: 'system', label: L('Lịch cron của user', "User's cron jobs", 'ユーザーの cron'), script: 'crontab -l' },

  // ── Dịch vụ ───────────────────────────────────────────────────────────────────────────
  {
    id: 'svc-status',
    category: 'service',
    label: L('Trạng thái dịch vụ', 'Service status', 'サービスの状態'),
    script: 'systemctl status {{service}} --no-pager'
  },
  {
    id: 'svc-restart',
    category: 'service',
    label: L('Khởi động lại dịch vụ', 'Restart a service', 'サービスを再起動'),
    script: 'sudo systemctl restart {{service}} && systemctl status {{service}} --no-pager'
  },
  { id: 'svc-failed', category: 'service', label: L('Dịch vụ đang lỗi', 'Failed services', '失敗したサービス'), script: 'systemctl --failed --no-pager' },
  {
    id: 'svc-running',
    category: 'service',
    label: L('Dịch vụ đang chạy', 'Running services', '実行中のサービス'),
    script: 'systemctl list-units --type=service --state=running --no-pager'
  },
  {
    id: 'svc-nginx-reload',
    category: 'service',
    label: L('Kiểm tra rồi nạp lại nginx', 'Test and reload nginx', 'nginx を検査して再読み込み'),
    script: 'sudo nginx -t && sudo systemctl reload nginx'
  },

  // ── Log ───────────────────────────────────────────────────────────────────────────────
  {
    id: 'log-unit',
    category: 'logs',
    label: L('Log dịch vụ (100 dòng cuối)', 'Service log (last 100 lines)', 'サービスのログ（末尾 100 行）'),
    script: 'journalctl -u {{service}} -n 100 --no-pager'
  },
  {
    id: 'log-unit-follow',
    category: 'logs',
    label: L('Theo dõi log dịch vụ', 'Follow a service log', 'サービスのログを追跡'),
    script: 'journalctl -u {{service}} -f'
  },
  {
    id: 'log-errors-boot',
    category: 'logs',
    label: L('Lỗi hệ thống từ lần khởi động này', 'System errors since boot', '起動以降のシステムエラー'),
    script: 'journalctl -p err -b --no-pager | tail -n 50'
  },
  { id: 'log-tail-file', category: 'logs', label: L('Theo dõi một file log', 'Follow a log file', 'ログファイルを追跡'), script: 'tail -f {{file}}' },
  {
    id: 'log-grep',
    category: 'logs',
    label: L('Tìm chữ trong file log', 'Search a log file', 'ログファイルを検索'),
    script: 'grep -n "{{text}}" {{file}} | tail -n 50'
  },
  { id: 'log-dmesg', category: 'logs', label: L('Thông báo của kernel', 'Kernel messages', 'カーネルメッセージ'), script: 'sudo dmesg -T | tail -n 50' },

  // ── Mạng ──────────────────────────────────────────────────────────────────────────────
  { id: 'net-listen', category: 'network', label: L('Cổng đang lắng nghe', 'Listening ports', '待ち受け中のポート'), script: 'sudo ss -tulpn' },
  { id: 'net-summary', category: 'network', label: L('Tổng hợp kết nối', 'Connection summary', '接続の概要'), script: 'ss -s' },
  { id: 'net-ip', category: 'network', label: L('Địa chỉ IP của máy', 'IP addresses', 'IP アドレス'), script: 'ip -br addr' },
  { id: 'net-ping', category: 'network', label: L('Ping một máy', 'Ping a host', 'ホストに ping'), script: 'ping -c 4 {{host}}' },
  { id: 'net-port', category: 'network', label: L('Kiểm tra cổng có mở', 'Check if a port is open', 'ポートが開いているか確認'), script: 'nc -zv -w 5 {{host}} {{port}}' },
  { id: 'net-dns', category: 'network', label: L('Phân giải tên miền', 'Resolve a domain', 'ドメインを名前解決'), script: 'dig +short {{domain}}' },
  {
    id: 'net-http',
    category: 'network',
    label: L('Kiểm tra URL (mã trả về, thời gian)', 'Check a URL (status, time)', 'URL を確認（ステータス・時間）'),
    script: 'curl -sS -o /dev/null -w "%{http_code} %{time_total}s\\n" {{url}}'
  },

  // ── Container ─────────────────────────────────────────────────────────────────────────
  {
    id: 'ctr-ps',
    category: 'container',
    label: L('Container đang chạy', 'Running containers', '実行中のコンテナ'),
    script: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"'
  },
  { id: 'ctr-logs', category: 'container', label: L('Log container', 'Container logs', 'コンテナのログ'), script: 'docker logs --tail 100 {{container}}' },
  { id: 'ctr-stats', category: 'container', label: L('Tài nguyên container', 'Container resources', 'コンテナのリソース'), script: 'docker stats --no-stream' },
  { id: 'ctr-df', category: 'container', label: L('Dung lượng Docker', 'Docker disk usage', 'Docker のディスク使用量'), script: 'docker system df' },

  // ── Gói phần mềm ──────────────────────────────────────────────────────────────────────
  {
    id: 'pkg-apt',
    category: 'package',
    label: L('Gói cần cập nhật (Debian / Ubuntu)', 'Pending updates (Debian / Ubuntu)', '更新可能なパッケージ（Debian / Ubuntu）'),
    script: 'apt list --upgradable 2>/dev/null'
  },
  {
    id: 'pkg-dnf',
    category: 'package',
    label: L('Gói cần cập nhật (RHEL / Rocky / Alma)', 'Pending updates (RHEL / Rocky / Alma)', '更新可能なパッケージ（RHEL / Rocky / Alma）'),
    script: 'dnf check-update'
  },

  // ── Khác ──────────────────────────────────────────────────────────────────────────────
  {
    id: 'oth-git',
    category: 'other',
    label: L('Git: trạng thái và commit gần nhất', 'Git: status and latest commits', 'Git: 状態と最近のコミット'),
    script: 'cd {{path}} && git status -sb && git log --oneline -5'
  }
]

/** So lệnh không tính khoảng trắng thừa — `df  -h` và `df -h ` là cùng một lệnh. */
const sameScript = (script: string): string => script.trim().replace(/\s+/g, ' ')

/**
 * Mục nào của thư viện ĐÃ có trong danh sách của user (cùng lệnh, không xét tên): để UI đánh dấu
 * "đã có" thay vì thêm bản trùng. Trả về tập id của các mục đã có.
 */
export function librarySnippetsPresent(library: readonly LibrarySnippet[], existing: readonly SnippetDto[]): Set<string> {
  const have = new Set(existing.map((s) => sameScript(s.script)))
  return new Set(library.filter((item) => have.has(sameScript(item.script))).map((item) => item.id))
}

/**
 * Bản ghi để lưu một mục thư viện: tên theo ngôn ngữ đang dùng. Danh mục chỉ ghi tay khi app
 * KHÔNG tự suy ra đúng từ lệnh (vd `w` → Khác, mà mục này là Hệ thống); suy ra đúng thì để
 * "tự động", để sau này user sửa lệnh thì danh mục đổi theo như mọi snippet khác.
 */
export function librarySnippetInput(item: LibrarySnippet, lang: UiLanguage): SnippetInput {
  return {
    label: item.label[lang] ?? item.label.en,
    script: item.script,
    category: snippetCategory(item.script) === item.category ? null : item.category,
    tags: [],
    description: ''
  }
}
