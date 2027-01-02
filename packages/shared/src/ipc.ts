/** Tên các kênh IPC giữa main ↔ renderer. Mọi nơi phải dùng hằng số này, không hardcode chuỗi. */
export const IPC = {
  SHELLS_LIST: 'shells:list',

  VAULT_STATUS: 'vault:status',
  VAULT_SETUP: 'vault:setup',
  VAULT_UNLOCK: 'vault:unlock',
  VAULT_LOCK: 'vault:lock',
  VAULT_LOCKED_EVENT: 'vault:locked',

  GROUPS_LIST: 'groups:list',
  GROUPS_SAVE: 'groups:save',
  GROUPS_DELETE: 'groups:delete',

  HOSTS_LIST: 'hosts:list',
  HOSTS_SAVE: 'hosts:save',
  HOSTS_DELETE: 'hosts:delete',
  HOSTS_TEST: 'hosts:test',
  HOSTS_TAG: 'hosts:tag',

  KEYS_LIST: 'keys:list',
  KEYS_GENERATE: 'keys:generate',
  KEYS_IMPORT: 'keys:import',
  KEYS_DELETE: 'keys:delete',
  KEYS_RENAME: 'keys:rename',

  HISTORY_LIST: 'history:list',

  SNIPPETS_LIST: 'snippets:list',
  SNIPPETS_SAVE: 'snippets:save',
  SNIPPETS_DELETE: 'snippets:delete',
  SNIPPETS_EXPORT: 'snippets:export',
  SNIPPETS_IMPORT: 'snippets:import',

  TUNNELS_LIST: 'tunnels:list',
  TUNNELS_SAVE: 'tunnels:save',
  TUNNELS_DELETE: 'tunnels:delete',
  TUNNELS_START: 'tunnels:start',
  TUNNELS_STOP: 'tunnels:stop',
  TUNNELS_STATES: 'tunnels:states',
  TUNNELS_EVENT: 'tunnels:event',
  /** Bật mọi tunnel có cờ `autoStart` — renderer gọi MỘT lần sau khi vault mở (main tự chặn lần 2). */
  TUNNELS_AUTOSTART: 'tunnels:autostart',
  /** Tách bảng tunnel ra CỬA SỔ RIÊNG always-on-top (như monitor) để theo dõi khi app bị che. */
  TUNNELS_OPEN_DETACHED: 'tunnels:open-detached',
  TUNNELS_CLOSE_DETACHED: 'tunnels:close-detached',
  /** Event → cửa sổ chính: cửa sổ tách rời đang mở hay đã đóng (để đổi nhãn nút). */
  TUNNELS_DETACHED_STATE: 'tunnels:detached-state',

  TERM_CREATE: 'terminal:create',
  TERM_WRITE: 'terminal:write',
  TERM_RESIZE: 'terminal:resize',
  TERM_KILL: 'terminal:kill',
  TERM_DATA: 'terminal:data',
  TERM_EXIT: 'terminal:exit',
  TERM_STATUS: 'terminal:status',
  TERM_LOG_TOGGLE: 'terminal:log-toggle',
  TERM_LOG_OPEN_FOLDER: 'terminal:log-open-folder',
  TERM_RECORD_TOGGLE: 'terminal:record-toggle',
  TERM_SET_ACTIVE: 'terminal:set-active',

  REC_LIST: 'rec:list',
  REC_READ: 'rec:read',
  REC_OPEN_FOLDER: 'rec:open-folder',
  REC_DELETE: 'rec:delete',

  SERIAL_LIST: 'serial:list',

  SFTP_OPEN: 'sftp:open',
  SFTP_CLOSE: 'sftp:close',
  SFTP_LIST: 'sftp:list',
  SFTP_HOME: 'sftp:home',
  SFTP_MKDIR: 'sftp:mkdir',
  SFTP_RENAME: 'sftp:rename',
  SFTP_DELETE: 'sftp:delete',
  SFTP_CHMOD: 'sftp:chmod',
  SFTP_DOWNLOAD: 'sftp:download',
  SFTP_UPLOAD: 'sftp:upload',
  SFTP_EDIT: 'sftp:edit',
  SFTP_COMPRESS: 'sftp:compress',
  SFTP_EXTRACT: 'sftp:extract',
  SFTP_QUEUE_GET: 'sftp:queue-get',
  SFTP_QUEUE_RETRY: 'sftp:queue-retry',
  SFTP_QUEUE_RETRY_FAILED: 'sftp:queue-retry-failed',
  SFTP_QUEUE_REMOVE: 'sftp:queue-remove',
  SFTP_QUEUE_CLEAR_FINISHED: 'sftp:queue-clear-finished',
  SFTP_QUEUE_EVENT: 'sftp:queue-event',

  VNC_OPEN: 'vnc:open',
  VNC_CLOSE: 'vnc:close',

  RDP_OPEN: 'rdp:open',
  RDP_CLOSE: 'rdp:close',
  RDP_LIST: 'rdp:list',
  RDP_EVENT: 'rdp:event',

  FS_ROOTS: 'fs:roots',
  FS_HOME: 'fs:home',
  FS_LIST: 'fs:list',
  FS_MKDIR: 'fs:mkdir',
  FS_RENAME: 'fs:rename',
  FS_DELETE: 'fs:delete',

  IMPORT_SSH_CONFIG: 'import:ssh-config',
  /** Nhập từ client SSH khác: chọn file → xem trước; đọc PuTTY Registry (Windows); ghi vault. */
  IMPORT_CLIENT_PICK: 'import:client-pick',
  IMPORT_CLIENT_PUTTY_REGISTRY: 'import:client-putty-registry',
  IMPORT_CLIENT_COMMIT: 'import:client-commit',
  IMPORT_DO_CONFIG: 'import:do-config',
  IMPORT_DO_SAVE_ACCOUNT: 'import:do-save-account',
  IMPORT_DO_DELETE_ACCOUNT: 'import:do-delete-account',
  IMPORT_DO_LIST: 'import:do-list',
  IMPORT_DO_RUN: 'import:do-run',

  BULK_RUN: 'bulk:run',
  BULK_CANCEL: 'bulk:cancel',
  BULK_EVENT: 'bulk:event',

  NET_PING: 'net:ping',
  NET_DNS: 'net:dns',
  NET_PORT: 'net:port',
  NET_SCAN: 'net:scan',
  NET_TRACE: 'net:trace',
  NET_HTTP: 'net:http',
  NET_FETCH_IMAGE: 'net:fetchImage',

  MONITOR_START: 'monitor:start',
  MONITOR_STOP: 'monitor:stop',
  MONITOR_STOP_ALL: 'monitor:stop-all',
  MONITOR_SAMPLE: 'monitor:sample',
  MONITOR_ALERT: 'monitor:alert',
  // Cửa sổ chỉ-nhận-sample (không tự start SSH) — dùng cho cửa sổ monitor tách rời
  MONITOR_SUBSCRIBE: 'monitor:subscribe',
  MONITOR_STOPPED: 'monitor:stopped',
  MONITOR_OPEN_DETACHED: 'monitor:open-detached',
  MONITOR_CLOSE_DETACHED: 'monitor:close-detached',
  MONITOR_DETACHED_INIT: 'monitor:detached-init',
  MONITOR_DETACHED_STATE: 'monitor:detached-state',
  MONITOR_GET_SETTINGS: 'monitor:get-settings',
  MONITOR_SET_SETTINGS: 'monitor:set-settings',
  MONITOR_TEST_WEBHOOK: 'monitor:test-webhook',
  METRICS_QUERY: 'metrics:query',
  METRICS_HOSTS: 'metrics:hosts',
  METRICS_EXPORT_CSV: 'metrics:export-csv',

  // F39 — uptime/port watcher nền: check TCP cả fleet định kỳ, không mở session
  WATCHER_START: 'watcher:start',
  WATCHER_STOP: 'watcher:stop',
  WATCHER_STATUS: 'watcher:status',

  // F33/F34 — công cụ host qua kênh exec riêng (process viewer + systemd manager)
  HTOOLS_PROCS: 'htools:procs',
  DBLOCKS_SCAN: 'dblocks:scan',
  // Sơ đồ hạ tầng
  INFRAMAP_LIST: 'infra-map:list',
  INFRAMAP_SCAN: 'infra-map:scan',
  INFRAMAP_PROGRESS: 'infra-map:progress',
  INFRAMAP_CANCEL: 'infra-map:cancel',
  INFRAMAP_SAVE_CONFIG: 'infra-map:save-config',
  INFRAMAP_EXPORT_SVG: 'infra-map:export-svg',
  HTOOLS_KILL: 'htools:kill',
  HTOOLS_PROC_DETAIL: 'htools:proc-detail',
  HTOOLS_SERVICES: 'htools:services',
  HTOOLS_SERVICE_ACTION: 'htools:service-action',
  HTOOLS_SERVICE_LOGS: 'htools:service-logs',
  // F49 — đọc nội dung 1 file trên host qua kênh exec riêng (cho tính năng so sánh config)
  HTOOLS_READ_FILE: 'htools:read-file',

  // F06 — trình duyệt Docker: container trên host qua kênh exec riêng
  DOCKER_LIST: 'docker:list',
  DOCKER_ACTION: 'docker:action',
  DOCKER_LOGS: 'docker:logs',
  DOCKER_FOLLOW: 'docker:follow',
  DOCKER_DISK: 'docker:disk',

  // F55 — theo dõi bất đồng bộ master ↔ slave (MySQL/MariaDB)
  REPL_LIST_PAIRS: 'repl:list-pairs',
  REPL_SAVE_PAIR: 'repl:save-pair',
  REPL_DELETE_PAIR: 'repl:delete-pair',
  REPL_TEST_PAIR: 'repl:test-pair',
  REPL_WATCH: 'repl:watch',
  REPL_UNWATCH: 'repl:unwatch',
  REPL_POLL_NOW: 'repl:poll-now',
  REPL_SAMPLE: 'repl:sample',
  REPL_ALERT: 'repl:alert',
  // Cửa sổ chỉ-nhận-sample (không tự mở kết nối) — cùng cơ chế MONITOR_SUBSCRIBE
  REPL_SUBSCRIBE: 'repl:subscribe',
  REPL_GET_SETTINGS: 'repl:get-settings',
  REPL_SET_SETTINGS: 'repl:set-settings',
  REPL_COMPARE: 'repl:compare',
  REPL_CHECKSUM: 'repl:checksum',
  // F59 — lịch sử các lần so lệch (để đối chiếu khi vá dữ liệu qua nhiều ngày)
  REPL_HISTORY_LIST: 'repl:history-list',
  REPL_HISTORY_GET: 'repl:history-get',
  REPL_HISTORY_DELETE: 'repl:history-delete',
  REPL_HISTORY_CLEAR: 'repl:history-clear',

  AI_GET_CONFIG: 'ai:get-config',
  AI_SET_CONFIG: 'ai:set-config',
  AI_ASK: 'ai:ask',
  AI_LIST_MODELS: 'ai:list-models',
  // Trợ lý AI gộp: một lượt trả lời gọi công cụ (main) + lịch sử cuộc trò chuyện (vault v20)
  AI_CHAT_SEND: 'ai:chat:send',
  AI_CHAT_CANCEL: 'ai:chat:cancel',
  AI_CHAT_EVENT: 'ai:chat:event',
  AI_CHAT_SAVE: 'ai:chat:save',
  AI_CHAT_LIST: 'ai:chat:list',
  AI_CHAT_GET: 'ai:chat:get',
  AI_CHAT_DELETE: 'ai:chat:delete',
  // Kỹ năng AI (vault v28): skill + phiên bản + đề xuất của AI chờ duyệt
  AI_SKILLS_LIST: 'ai:skills:list',
  AI_SKILLS_GET: 'ai:skills:get',
  AI_SKILLS_SAVE: 'ai:skills:save',
  AI_SKILLS_SET_FLAGS: 'ai:skills:set-flags',
  AI_SKILLS_DELETE: 'ai:skills:delete',
  AI_SKILLS_VERSIONS: 'ai:skills:versions',
  AI_SKILLS_RESTORE: 'ai:skills:restore',
  AI_SKILLS_CHECK: 'ai:skills:check',
  AI_SKILLS_PROPOSALS: 'ai:skills:proposals',
  AI_SKILLS_ACCEPT: 'ai:skills:accept',
  AI_SKILLS_REJECT: 'ai:skills:reject',
  AI_SKILLS_LEARN: 'ai:skills:learn',
  /** main → renderer: danh sách skill / đề xuất vừa đổi (để tab Kỹ năng và huy hiệu tự tải lại). */
  AI_SKILLS_CHANGED: 'ai:skills:changed',
  // 🩺 Chẩn đoán cũ — chỉ còn đọc / xoá các phiên đã lưu trước khi gộp
  AI_DIAGNOSE_LIST: 'ai:diagnose:list',
  AI_DIAGNOSE_GET: 'ai:diagnose:get',
  AI_DIAGNOSE_DELETE: 'ai:diagnose:delete',

  // Codex agent — nhúng `codex app-server` (JSON-RPC/JSONL qua stdio).
  // Xác thực kế thừa từ `codex login` của user; app KHÔNG đọc ~/.codex/auth.json và không có
  // API key nào ở đây.
  CODEX_STATUS: 'codex:status',
  // Probe ĐẦY ĐỦ (có chạy một turn thật) — TỐN TOKEN của gói user, chỉ gọi khi user chủ động bấm.
  CODEX_PROBE: 'codex:probe',
  CODEX_PICK_BINARY: 'codex:pick-binary',
  /**
   * Tải/cập nhật Codex CLI vào thư mục app (qua npm).
   *
   * Cần vì `codex update` của chính CLI **không dùng được** với bản do Codex desktop app quản
   * ("Could not detect the Codex installation method"), mà bản cũ thì làm mọi model lỗi.
   */
  CODEX_INSTALL_CLI: 'codex:install-cli',
  /** main → renderer: từng dòng output của npm, để UI hiện tiến độ. */
  CODEX_INSTALL_EVENT: 'codex:install-event',
  CODEX_PICK_CWD: 'codex:pick-cwd',
  /**
   * Thư mục làm việc mặc định — thư mục vừa dùng, hoặc một thư mục code hay gặp mà TỒN TẠI THẬT.
   * Kênh riêng chứ không nhồi vào settings: settings là thứ user ghi, còn cái này app suy ra.
   */
  CODEX_DEFAULT_CWD: 'codex:default-cwd',
  /** Model dùng được + mức suy luận của từng cái (từ model/list). */
  CODEX_MODELS: 'codex:models',
  /** Đổi model/mức suy luận cho phiên đang mở. */
  CODEX_SET_MODEL: 'codex:set-model',
  /** Liệt kê phiên cũ (Codex tự lưu ở ~/.codex/sessions). */
  CODEX_THREADS: 'codex:threads',
  /** Mở lại một phiên cũ và chat tiếp. */
  CODEX_RESUME: 'codex:resume',
  CODEX_GET_SETTINGS: 'codex:get-settings',
  CODEX_SET_SETTINGS: 'codex:set-settings',
  CODEX_SESSION_START: 'codex:session:start',
  CODEX_SESSION_STOP: 'codex:session:stop',
  /** Snapshot để renderer dựng lại UI sau reload (phiên vẫn sống ở main). */
  CODEX_SNAPSHOT: 'codex:snapshot',
  // Ba kênh dưới là `ipcMain.on` (fire-and-forget) — không có gì để trả, kết quả về qua
  // CODEX_EVENT. Khuôn TERM_WRITE / LOCALDEV_RUNTIME_CANCEL.
  CODEX_TURN_SEND: 'codex:turn:send',
  CODEX_TURN_CANCEL: 'codex:turn:cancel',
  /** main → renderer, gộp 100ms (trừ `closed` phải đi ngay). */
  CODEX_EVENT: 'codex:event',
  // Tài khoản: đăng nhập / đổi tài khoản / đăng xuất NGAY TRONG APP.
  // App-server có sẵn `account/*` qua JSON-RPC nên không phải bắt user mở terminal chạy
  // `codex login` — và `account/read` KHÔNG tốn token (không gọi model).
  CODEX_LOGIN_START: 'codex:login:start',
  CODEX_LOGIN_CANCEL: 'codex:login:cancel',
  CODEX_LOGOUT: 'codex:logout',
  /** main → renderer: login xong (thành công/thất bại) hoặc tài khoản vừa đổi. */
  CODEX_LOGIN_EVENT: 'codex:login-event',
  // Profile = một CODEX_HOME riêng, để giữ NHIỀU tài khoản song song.
  CODEX_PROFILES: 'codex:profiles',
  CODEX_PROFILE_ADD: 'codex:profile:add',
  CODEX_PROFILE_REMOVE: 'codex:profile:remove',
  CODEX_PROFILE_USE: 'codex:profile:use',

  SYNC_STATUS: 'sync:status',
  SYNC_PICK_FOLDER: 'sync:pick-folder',
  SYNC_CONFIGURE: 'sync:configure',
  SYNC_NOW: 'sync:now',
  SYNC_DISABLE: 'sync:disable',
  // Google Drive backend — đăng nhập OAuth (loopback+PKCE) + bật sync qua Drive
  SYNC_GDRIVE_STATUS: 'sync:gdrive-status',
  /** Kiểm lại ảnh đại diện tài khoản Google (bỏ qua nếu vừa kiểm trong 3 ngày; link ảnh không đổi thì không tải lại). */
  SYNC_GDRIVE_PROFILE: 'sync:gdrive-profile',
  SYNC_GDRIVE_LOGIN: 'sync:gdrive-login',
  SYNC_GDRIVE_LOGOUT: 'sync:gdrive-logout',
  SYNC_CONFIGURE_GDRIVE: 'sync:configure-gdrive',
  SYNC_CONFIGURE_WEBDAV: 'sync:configure-webdav',
  SYNC_CONFIGURE_S3: 'sync:configure-s3',

  // F05 — cloud import AWS/GCP/Azure (DigitalOcean có bộ kênh IMPORT_DO_* riêng từ trước)
  CLOUD_ACCOUNTS: 'cloud:accounts',
  CLOUD_SAVE_ACCOUNT: 'cloud:save-account',
  CLOUD_DELETE_ACCOUNT: 'cloud:delete-account',
  CLOUD_LIST_INSTANCES: 'cloud:list-instances',
  /** P30 — xuất hosts ra ssh_config/CSV/JSON (bản xuất KHÔNG chứa bí mật). */
  EXPORT_HOSTS: 'export:hosts',
  /**
   * Xem lại bí mật đã lưu — đường DUY NHẤT mật khẩu được phép qua IPC sang renderer,
   * và chỉ cho MỘT bản ghi mỗi lần, sau khi nhập lại master password.
   */
  /** F43 — đẩy public key lên host rồi đăng nhập thử bằng chính key đó. */
  KEY_COPY_ID: 'key:copy-id',
  /** F42 — xoay vòng key trên MỘT host (đẩy mới → xác minh → mới gỡ cũ). */
  KEY_ROTATE: 'key:rotate',
  KEY_ROTATE_PROGRESS: 'key:rotate-progress',
  /**
   * Luồng dòng của một lệnh chạy dài trên host (`docker logs -f`): dòng về qua EVENT, dừng bằng
   * STOP. Phiên được mở bởi IPC của tính năng dùng nó (vd `DOCKER_FOLLOW`).
   */
  LOG_TAIL_STOP: 'log-tail:stop',
  LOG_TAIL_EVENT: 'log-tail:event',
  /** F36/F37 — chẩn đoán chỉ-đọc trên host: đĩa đầy ở đâu, máy nào cần vá gì. */
  DIAG_DISK: 'diag:disk',
  DIAG_DISK_FILES: 'diag:diskFiles',
  DIAG_UPDATES: 'diag:updates',
  DIAG_CVE_INFO: 'diag:cve-info',
  /** Lịch sử các lần quét bản vá (bảng `patch_scans` của vault, chi tiết mã hoá). */
  PATCH_SCAN_SAVE: 'diag:patch-scan-save',
  PATCH_SCAN_LIST: 'diag:patch-scan-list',
  PATCH_SCAN_GET: 'diag:patch-scan-get',
  PATCH_SCAN_DELETE: 'diag:patch-scan-delete',
  PATCH_SCAN_CLEAR: 'diag:patch-scan-clear',
  /** F35 — đọc/ghi crontab. GHI là ghi vào production: renderer phải xác nhận trước. */
  CRON_READ: 'cron:read',
  CRON_WRITE: 'cron:write',
  /** F44 — xem / quên fingerprint đã TOFU. */
  KNOWN_HOSTS_LIST: 'known-hosts:list',
  KNOWN_HOSTS_DELETE: 'known-hosts:delete',
  KNOWN_HOSTS_DELETE_MANY: 'known-hosts:delete-many',
  KNOWN_HOSTS_ADD: 'known-hosts:add',
  SECRET_REVEAL: 'secret:reveal',
  /** Chép bí mật thẳng vào clipboard TỪ MAIN — giá trị không hề đi qua renderer. */
  SECRET_COPY: 'secret:copy',
  SYNC_SET_AUTO: 'sync:set-auto',
  /** Auto-sync vừa kéo về dữ liệu mới → renderer phải nạp lại, nếu không UI đứng ở bản cũ. */
  SYNC_PULLED_EVENT: 'sync:pulled',
  SYNC_EXPORT_FILE: 'sync:export-file',
  SYNC_IMPORT_FILE: 'sync:import-file',

  PROMPT_HOSTKEY: 'prompt:hostkey',
  PROMPT_PASSWORD: 'prompt:password',
  PROMPT_ANSWER: 'prompt:answer',
  /** Main → renderer: AI bên ngoài (MCP) xin chạy một lệnh cần người duyệt. Trả lời true = cho chạy. */
  PROMPT_MCP_APPROVAL: 'prompt:mcp-approval',

  UPDATE_CHECK: 'update:check',
  UPDATE_DOWNLOAD: 'update:download',
  UPDATE_INSTALL: 'update:install',
  UPDATE_AVAILABLE: 'update:available',
  UPDATE_PROGRESS: 'update:progress',
  UPDATE_DOWNLOADED: 'update:downloaded',

  /** Trợ giúp → Gỡ rối: mở thư mục dữ liệu app. Main tự tính path, renderer KHÔNG truyền vào. */
  HELP_OPEN_USER_DATA: 'help:open-user-data',

  PLUGINS_LIST: 'plugins:list',
  PLUGINS_SET_ENABLED: 'plugins:set-enabled',
  PLUGINS_RELOAD: 'plugins:reload',
  PLUGINS_RESCAN: 'plugins:rescan',
  PLUGINS_OPEN_FOLDER: 'plugins:open-folder',
  PLUGINS_INVOKE_COMMAND: 'plugins:invoke-command',
  PLUGINS_CONTRIBUTIONS: 'plugins:contributions',
  PLUGINS_CONTRIBUTIONS_CHANGED: 'plugins:contributions-changed',
  PLUGINS_PANEL_SHOW: 'plugins:panel-show',
  PLUGINS_NOTIFY: 'plugins:notify',
  PLUGINS_PROMPT: 'plugins:prompt',

  // Plugin v2 (gói web trong iframe sandbox) — docs/PLUGIN-V2.md
  PLUGINS_V2_OVERVIEW: 'plugins-v2:overview',
  PLUGINS_V2_RESCAN: 'plugins-v2:rescan',
  PLUGINS_V2_SET_ENABLED: 'plugins-v2:set-enabled',
  PLUGINS_V2_SET_FAVORITE: 'plugins-v2:set-favorite',
  PLUGINS_V2_CONSENT_REQUEST: 'plugins-v2:consent-request',
  PLUGINS_V2_GRANT_CONSENT: 'plugins-v2:grant-consent',
  PLUGINS_V2_REMOVE: 'plugins-v2:remove',
  PLUGINS_V2_OPEN_FOLDER: 'plugins-v2:open-folder',
  /** renderer → main: lời gọi của iframe plugin (renderer gắn pluginId theo event.source). */
  PLUGINS_V2_CALL: 'plugins-v2:call',
  /** renderer → main: iframe đã nạp xong — main kiểm nó chạy ở tiến trình riêng. */
  PLUGINS_V2_VERIFY_FRAME: 'plugins-v2:verify-frame',
  /** renderer → main: iframe bị gỡ (đóng tab) — dừng lệnh đang chạy của plugin. */
  PLUGINS_V2_FRAME_GONE: 'plugins-v2:frame-gone',
  PLUGINS_V2_EVENT: 'plugins-v2:event',
  PLUGINS_V2_CHANGED: 'plugins-v2:changed',
  PLUGINS_V2_PICK_HOST: 'plugins-v2:pick-host',
  PLUGINS_V2_PICK_DB: 'plugins-v2:pick-db',
  PLUGINS_V2_DB_LIST: 'plugins-v2:db-list',
  PLUGINS_V2_DB_SAVE: 'plugins-v2:db-save',
  PLUGINS_V2_DB_DELETE: 'plugins-v2:db-delete',
  PLUGINS_V2_DB_TEST: 'plugins-v2:db-test',
  PLUGINS_V2_NOTIFY: 'plugins-v2:notify',
  // Kiểm tra định kỳ của plugin (docs/plugin-checks.md)
  PLUGIN_CHECKS_OVERVIEW: 'plugin-checks:overview',
  PLUGIN_CHECKS_SAVE: 'plugin-checks:save',
  PLUGIN_CHECKS_DELETE: 'plugin-checks:delete',
  PLUGIN_CHECKS_RUN_NOW: 'plugin-checks:run-now',
  PLUGIN_CHECKS_RUNS: 'plugin-checks:runs',
  /** Kết nối DB người dùng đã khai cho plugin; `pick` mở hộp khai / chọn kết nối. */
  PLUGIN_CHECKS_PICK_DB: 'plugin-checks:pick-db',
  PLUGIN_CHECKS_SETUP: 'plugin-checks:setup',
  PLUGIN_CHECKS_CHANGED: 'plugin-checks:changed',
  /** Main → renderer: dựng / gỡ iframe ẩn của một lượt. */
  PLUGIN_CHECKS_FRAME_OPEN: 'plugin-checks:frame-open',
  PLUGIN_CHECKS_FRAME_CLOSE: 'plugin-checks:frame-close',
  /** Lớp iframe vừa gắn vào trang hỏi: những iframe nào đang phải có (tin `frame-open` có thể đã tới trước lúc nó nghe). */
  PLUGIN_CHECKS_FRAMES: 'plugin-checks:frames',
  /** Renderer → main: iframe của lượt nạp lỗi hoặc không qua kiểm cách ly. */
  PLUGIN_CHECKS_FRAME_LOST: 'plugin-checks:frame-lost',
  PLUGINS_V2_OPEN_CHAT: 'plugins-v2:open-chat',
  /** renderer → main: theme plugin đang dùng (hoặc null) — main chỉ phục vụ file của theme này cho trang app. */
  PLUGINS_V2_SET_THEME: 'plugins-v2:set-theme',
  // Nguồn plugin + Marketplace v2
  PLUGINS_V2_MARKETPLACE: 'plugins-v2:marketplace',
  PLUGINS_V2_REFRESH_SOURCES: 'plugins-v2:refresh-sources',
  PLUGINS_V2_ADD_CODE: 'plugins-v2:add-code',
  PLUGINS_V2_REMOVE_SOURCE: 'plugins-v2:remove-source',
  PLUGINS_V2_REMOVE_LICENSE: 'plugins-v2:remove-license',
  PLUGINS_V2_INSTALL: 'plugins-v2:install',
  PLUGINS_V2_GITHUB_START: 'plugins-v2:github-start',
  PLUGINS_V2_GITHUB_WAIT: 'plugins-v2:github-wait',
  PLUGINS_V2_GITHUB_CANCEL: 'plugins-v2:github-cancel',
  PLUGINS_V2_GITHUB_SIGNOUT: 'plugins-v2:github-signout',
  PLUGINS_V2_GITHUB_OPEN: 'plugins-v2:github-open',
  // Nút "Mua" / "Xin mã": chỉ nhận id nguồn + id plugin, main tự dựng URL từ danh mục đã kiểm
  PLUGINS_V2_CONTACT_PREVIEW: 'plugins-v2:contact-preview',
  PLUGINS_V2_OPEN_CONTACT: 'plugins-v2:open-contact',

  MARKETPLACE_LIST: 'marketplace:list',
  MARKETPLACE_INSTALL: 'marketplace:install',

  // Local dev stack (Laragon/LocalWP-style): runtime tự tải, service tự supervise, site local.
  // Toàn bộ chạy trên MÁY LOCAL — không liên quan SSH. Xem plan localdev.
  LOCALDEV_ENABLED: 'localdev:enabled',
  LOCALDEV_HEALTH: 'localdev:health',
  LOCALDEV_OPEN_FOLDER: 'localdev:open-folder',

  LOCALDEV_RUNTIME_CATALOG: 'localdev:runtime-catalog',
  LOCALDEV_RUNTIME_INSTALL: 'localdev:runtime-install',
  LOCALDEV_RUNTIME_CANCEL: 'localdev:runtime-cancel',
  LOCALDEV_RUNTIME_REMOVE: 'localdev:runtime-remove',
  /** Event: tiến độ tải/giải nén runtime. */
  LOCALDEV_RUNTIME_PROGRESS: 'localdev:runtime-progress',

  LOCALDEV_SERVICES: 'localdev:services',
  LOCALDEV_SERVICE_ACTION: 'localdev:service-action',
  LOCALDEV_STOP_ALL: 'localdev:stop-all',
  /** Event: trạng thái 1 service đổi (start/stop/crash/unhealthy). */
  LOCALDEV_SERVICE_EVENT: 'localdev:service-event',

  LOCALDEV_SITES: 'localdev:sites',
  LOCALDEV_SITE_SAVE: 'localdev:site-save',
  LOCALDEV_SITE_DELETE: 'localdev:site-delete',
  LOCALDEV_SITE_OPEN: 'localdev:site-open',
  /** Mở site bằng browser Chromium có DNS override → URL không có :port, không cần hosts. */
  LOCALDEV_SITE_OPEN_NOPORT: 'localdev:site-open-noport',
  /** Dò lại loại site (static/php/wordpress) + lý do, cho form sửa site. */
  LOCALDEV_SITE_DETECT: 'localdev:site-detect',
  LOCALDEV_SITE_PICK_FOLDER: 'localdev:site-pick-folder',
  LOCALDEV_SITE_SHELL_ENV: 'localdev:site-shell-env',
  /** Event: tiến độ 1 thao tác dài trên site (tạo/xoá/clone). */
  LOCALDEV_SITE_EVENT: 'localdev:site-event',

  // Database (MariaDB do app quản) — mỗi site 1 DB + 1 user riêng
  LOCALDEV_DB_STATUS: 'localdev:db-status',
  LOCALDEV_DB_PROVISION: 'localdev:db-provision',
  LOCALDEV_DB_DUMP: 'localdev:db-dump',
  LOCALDEV_DB_IMPORT: 'localdev:db-import',
  LOCALDEV_DB_LIST: 'localdev:db-list',
  /** Mở Adminer (công cụ DB nhẹ, 1 file) để xem/sửa database bằng browser. */
  LOCALDEV_DB_ADMINER: 'localdev:db-adminer',
  /** Mở phpMyAdmin — cùng vai trò với Adminer, cho ai đã quen giao diện của XAMPP. */
  LOCALDEV_DB_PMA: 'localdev:db-pma',
  /** Ghi credential DB vào wp-config.php của site (có backup file cũ). */
  LOCALDEV_SITE_WP_CONFIG: 'localdev:site-wp-config',
  /** Đọc wp-config.php của site đang trỏ vào DB nào. */
  LOCALDEV_SITE_WP_CONFIG_READ: 'localdev:site-wp-config-read',

  LOCALDEV_LOG_TAIL: 'localdev:log-tail',
  LOCALDEV_SETTINGS_GET: 'localdev:settings-get',
  LOCALDEV_SETTINGS_SET: 'localdev:settings-set',

  /**
   * HostMap — trỏ domain sang IP chỉ định KHÔNG sửa file hosts, KHÔNG cần admin (mở browser
   * Chromium với --host-resolver-rules). Tên kênh cố ý KHÔNG phải `hosts:*` — nhóm đó là
   * server SSH trong vault, khác hoàn toàn.
   */
  HOSTMAP_STATE: 'hostmap:state',
  HOSTMAP_SAVE_GROUP: 'hostmap:save-group',
  HOSTMAP_DELETE_GROUP: 'hostmap:delete-group',
  HOSTMAP_SET_ACTIVE: 'hostmap:set-active',
  /** Mở 1 cửa sổ browser đã map domain → IP của target. */
  HOSTMAP_OPEN: 'hostmap:open',
  /** Mở song song mỗi target 1 cửa sổ (so sánh 5 con LB cùng lúc). */
  HOSTMAP_OPEN_ALL: 'hostmap:open-all',
  /** Lệnh curl --resolve tương đương để dán vào terminal. */
  HOSTMAP_CURL: 'hostmap:curl',
  /** Xoá profile browser đã sinh (đăng nhập lại từ đầu / giải phóng đĩa). */
  HOSTMAP_CLEAR_PROFILES: 'hostmap:clear-profiles',
  /** Thử kết nối TCP tới cổng của URL trên từng server đích (Online + độ trễ). */
  HOSTMAP_PROBE: 'hostmap:probe',

  // ── F57: chọn font terminal ──────────────────────────────────────────────
  /** Danh sách font trên máy (đã nhớ đệm) + font user tự thêm kèm data URL. */
  FONTS_LIST: 'fonts:list',
  /** Quét lại thư mục font của hệ điều hành (sau khi user vừa cài font mới). */
  FONTS_RESCAN: 'fonts:rescan',
  /** Thêm font từ file user chọn (renderer gửi bytes, main tự đặt tên file). */
  FONTS_ADD: 'fonts:add',
  /** Đổi tên họ font đã thêm (tên này là thứ đi vào CSS font-family). */
  FONTS_RENAME: 'fonts:rename',
  FONTS_REMOVE: 'fonts:remove',

  // ── F53: khay hệ thống + chạy nền ────────────────────────────────────────
  /** Renderer báo main tuỳ chọn khay (đóng cửa sổ có thu vào khay không, ngôn ngữ menu khay). */
  APP_TRAY_PREFS: 'app:tray-prefs',
  /** Đọc / đặt "khởi động cùng hệ thống" (trạng thái thật lấy từ hệ điều hành). */
  APP_LOGIN_ITEM_GET: 'app:login-item-get',
  APP_LOGIN_ITEM_SET: 'app:login-item-set',
  /** Main báo renderer: user bấm "mở khoá" trên menu khay → hiện màn nhập master password. */
  APP_UNLOCK_REQUESTED: 'app:unlock-requested',
  /** Main báo renderer: user bấm "Dùng theme mặc định" trên menu khay → bỏ theme plugin. */
  APP_THEME_RESET_REQUESTED: 'app:theme-reset-requested',
  /** Main báo renderer: user bấm ⭐ một tunnel trên menu khay → đổi ghim (payload: ruleId). */
  APP_TRAY_PIN_TOGGLE: 'app:tray-pin-toggle',

  // ── Trung tâm thông báo + đánh dấu sự kiện ───────────────────────────────
  EVENTS_LIST: 'events:list',
  EVENTS_UNREAD: 'events:unread',
  EVENTS_ACK: 'events:ack',
  EVENTS_ACK_ALL: 'events:ack-all',
  EVENTS_DELETE: 'events:delete',
  EVENTS_ADD_MARKER: 'events:add-marker',
  EVENTS_ADD_TRIGGER: 'events:add-trigger',
  EVENTS_TIMELINE: 'events:timeline',
  /** main → renderer: một sự kiện vừa ghi. */
  EVENTS_NEW: 'events:new',
  /** main → renderer: số chưa đọc đổi (sau ack/xoá). */
  EVENTS_CHANGED: 'events:changed',

  // ── Theo dõi URL (synthetic HTTP monitoring) ─────────────────────────────
  HTTP_CHECKS_LIST: 'http-checks:list',
  HTTP_CHECKS_SAVE: 'http-checks:save',
  HTTP_CHECKS_DELETE: 'http-checks:delete',
  HTTP_CHECKS_RUN_NOW: 'http-checks:run-now',
  HTTP_CHECKS_RESULTS: 'http-checks:results',
  HTTP_CHECKS_SUMMARIES: 'http-checks:summaries',
  HTTP_CHECKS_RANGE: 'http-checks:range',
  HTTP_CHECKS_DETAIL: 'http-checks:detail',
  /** main → renderer: một kết quả đo vừa có. */
  HTTP_CHECKS_RESULT_EVENT: 'http-checks:result',
  /** main → renderer: tóm tắt của check vừa đo (uptime, fail liên tiếp, đang cảnh báo). */
  HTTP_CHECKS_SUMMARY_EVENT: 'http-checks:summary',

  // ── Kiểm kê fleet ────────────────────────────────────────────────────────
  INVENTORY_LIST: 'inventory:list',
  INVENTORY_COLLECT: 'inventory:collect',
  INVENTORY_EXPORT_CSV: 'inventory:export-csv',
  INVENTORY_DELETE: 'inventory:delete',
  /** main → renderer: xong thêm một host trong đợt thu. */
  INVENTORY_PROGRESS: 'inventory:progress',

  // ── Sổ tay vận hành (sổ tay riêng của user lưu trong vault meta) ─────────
  RUNBOOKS_LIST_CUSTOM: 'runbooks:list-custom',
  RUNBOOKS_SAVE_CUSTOM: 'runbooks:save-custom',
  RUNBOOKS_DELETE_CUSTOM: 'runbooks:delete-custom',

  // ── Lịch chạy tự động (F40) ──────────────────────────────────────────────
  JOBS_LIST: 'jobs:list',
  JOBS_SAVE: 'jobs:save',
  JOBS_DELETE: 'jobs:delete',
  /** Chạy ngay một job (không đợi lịch) — để thử trước khi để nó tự chạy. */
  JOBS_RUN_NOW: 'jobs:run-now',
  JOBS_RUNS: 'jobs:runs',
  /** main → renderer: một job vừa bắt đầu / vừa xong. */
  JOBS_RUN_EVENT: 'jobs:run-event',

  // ── F38: kiểm an ninh nhanh cả fleet ─────────────────────────────────────
  SECURITY_SCAN: 'security:scan',
  SECURITY_PROGRESS: 'security:progress',
  /** Dừng một lượt quét đang chạy (theo scanId). */
  SECURITY_CANCEL: 'security:cancel',

  // ── F28/F29: so lệch thư mục local ↔ remote, theo dõi và tự đẩy ──────────
  FOLDERSYNC_LIST: 'folder-sync:list',
  FOLDERSYNC_SAVE: 'folder-sync:save',
  FOLDERSYNC_DELETE: 'folder-sync:delete',
  FOLDERSYNC_PICK_LOCAL: 'folder-sync:pick-local',
  FOLDERSYNC_SCAN: 'folder-sync:scan',
  FOLDERSYNC_PUSH: 'folder-sync:push',
  /** Bật/tắt theo dõi thư mục local của một cặp. */
  FOLDERSYNC_WATCH: 'folder-sync:watch',
  /** main → renderer: trạng thái watch / file vừa đẩy / lỗi. */
  FOLDERSYNC_EVENT: 'folder-sync:event',

  // ── F24: lịch sử lệnh theo host (ô tìm Ctrl+Shift+R) ─────────────────────
  CMDHIST_ADD: 'cmd-history:add',
  CMDHIST_LIST: 'cmd-history:list',
  CMDHIST_DELETE: 'cmd-history:delete',
  CMDHIST_CLEAR: 'cmd-history:clear',
  /** Xuất ra file JSON — lịch sử KHÔNG đi qua sync, đây là đường mang sang máy khác. */
  CMDHIST_EXPORT: 'cmd-history:export',
  CMDHIST_IMPORT: 'cmd-history:import',

  // ── F70: nhân vật VRM (model 3D trong máy user) ──────────────────────────
  /** Mở hộp chọn file `.vrm`, kiểm định dạng, trả metadata — CHƯA nạp bytes. */
  VRM_PICK: 'vrm:pick',
  /** Danh sách model đã thêm (đường dẫn + metadata), kèm cờ file còn tồn tại hay không. */
  VRM_LIST: 'vrm:list',
  VRM_REMOVE: 'vrm:remove',
  /** Đọc trọn bytes của một model để renderer dựng scene. Tách khỏi LIST vì đây là hàng chục MB. */
  VRM_READ: 'vrm:read',
  VRM_GET_SETTINGS: 'vrm:get-settings',
  /** Vị trí con trỏ trong toạ độ client của cửa sổ gọi (null = ngoài cửa sổ) — cho nhân vật mờ khi con trỏ ở trên iframe plugin. */
  VRM_CURSOR: 'vrm:cursor',
  VRM_SET_SETTINGS: 'vrm:set-settings',
  /** Chọn file animation `.vrma` và đọc luôn bytes — file nhỏ (vài trăm KB), không cần 2 lượt. */
  VRM_PICK_ANIMATION: 'vrm:pick-animation',
  /**
   * Chọn cả THƯ MỤC `.vrma` và đọc mọi clip trong đó.
   *
   * Bộ chuyển động người ta tải về thường là một thư mục nhiều file (bộ chính thức của pixiv là
   * 7 file) — bắt chọn từng cái là bấm 7 lần cho một việc. Chỉ đọc từ máy user, **không tải
   * về từ đâu cả**: bộ của pixiv cấm phân phối lại ở dạng trích xuất được, nên đường hợp lệ
   * duy nhất là user tự tải rồi app nạp.
   */
  VRM_PICK_ANIMATION_DIR: 'vrm:pick-animation-dir',
  /**
   * Đọc lại thư mục `.vrma` đã nhớ từ phiên trước (không mở hộp thoại).
   *
   * Chỉ nhớ **đường dẫn**, không chép file — xem `VrmFolderMotionsDto`.
   */
  VRM_RELOAD_ANIMATION_DIR: 'vrm:reload-animation-dir',
  /** Thư mục clip đã nhớ + vai trò gán cho từng file. */
  VRM_GET_FOLDER_MOTIONS: 'vrm:get-folder-motions',
  /** Thêm model từ đường dẫn file user KÉO-THẢ vào bảng cài đặt — main vẫn kiểm đủ như nút chọn. */
  VRM_ADD_PATH: 'vrm:add-path',
  VRM_SET_FOLDER_MOTIONS: 'vrm:set-folder-motions',
  /**
   * Cửa sổ nhân vật NGOÀI desktop khi app đang ở khay / thu nhỏ mà có thông báo (`main/overlay.ts`).
   * READY: renderer dựng xong model. EVENT: main → overlay, một thông báo cần nói. OPEN: user bấm
   * vào nhân vật → hiện lại cửa sổ chính. HOLD/RELEASE: chuột đang trên nhân vật → khoan ẩn.
   */
  /**
   * Model MẪU tải theo yêu cầu — app không nhúng sẵn model 14 MB vào bản cài của mọi người.
   * LIST: danh sách model mẫu · DOWNLOAD: tải + kiểm sha256 + thêm vào danh bạ ·
   * PROGRESS: main → renderer, tiến độ · CANCEL: huỷ lượt đang tải.
   */
  /**
   * Thư viện chuyển động `.vrma` (CC0) tải theo yêu cầu — cùng khuôn với model mẫu.
   * LIST trả danh mục + clip nào đã có trên đĩa; DOWNLOAD tải cả bộ; READ đọc bytes cho renderer.
   */
  VRM_MOTION_LIST: 'vrm:motion-list',
  VRM_MOTION_DOWNLOAD: 'vrm:motion-download',
  VRM_MOTION_READ: 'vrm:motion-read',
  VRM_SAMPLE_LIST: 'vrm:sample-list',
  VRM_SAMPLE_DOWNLOAD: 'vrm:sample-download',
  VRM_SAMPLE_PROGRESS: 'vrm:sample-progress',
  VRM_SAMPLE_CANCEL: 'vrm:sample-cancel',
  VRM_OVERLAY_READY: 'vrm:overlay-ready',
  VRM_OVERLAY_EVENT: 'vrm:overlay-event',
  VRM_OVERLAY_OPEN: 'vrm:overlay-open',
  VRM_OVERLAY_HOLD: 'vrm:overlay-hold',
  VRM_OVERLAY_RELEASE: 'vrm:overlay-release',
  /** Main → cửa sổ nhân vật ngoài desktop: vẽ tiếp / ngừng vẽ / gỡ hẳn cảnh 3D (`VrmOverlayStage`). */
  VRM_OVERLAY_STAGE: 'vrm:overlay-stage',
  /** Main → cửa sổ chính: `true` = ở khay đủ lâu, gỡ nhân vật 3D để trả GPU; `false` = dựng lại. */
  VRM_PARK: 'vrm:park',
  /**
   * Main → cửa sổ chính: cửa sổ vừa được / mất focus của hệ điều hành. Không dùng `blur` của trang:
   * bấm vào iframe plugin cũng làm trang `blur` dù user vẫn đang trong app (xem `vrmAway.ts`).
   */
  VRM_WINDOW_FOCUS: 'vrm:window-focus',
  /** Lưu ảnh chụp nhân vật (PNG nền trong suốt) — main mở hộp Lưu, kiểm chữ ký PNG rồi mới ghi. */
  VRM_SAVE_PNG: 'vrm:save-png',
  /**
   * MCP server của app (F50): cổng HTTP loopback cho AI bên ngoài gọi vào. GET trả cấu hình +
   * trạng thái thật của cổng; mọi lệnh đổi cấu hình trả lại đúng cặp đó. Token chỉ rời main đúng
   * một lần, trong kết quả của GENERATE_TOKEN.
   */
  MCP_GET: 'mcp:get',
  MCP_SET_ENABLED: 'mcp:set-enabled',
  MCP_SET_PORT: 'mcp:set-port',
  MCP_SET_HOST_ACCESS: 'mcp:set-host-access',
  MCP_SET_SKILLS: 'mcp:set-skills',
  MCP_GENERATE_TOKEN: 'mcp:generate-token',
  MCP_ACTIVITY: 'mcp:activity',
  MCP_CLEAR_ACTIVITY: 'mcp:clear-activity',
  MCP_STATE_EVENT: 'mcp:state-event',
  MCP_ACTIVITY_EVENT: 'mcp:activity-event',
  /**
   * API cho công cụ ngoài (Local REST API): cổng HTTP loopback, nhiều token có quyền riêng, đề xuất
   * host vào hàng chờ để người dùng duyệt. Token chỉ rời main đúng một lần, trong kết quả CREATE_TOKEN.
   */
  LOCAL_API_GET: 'local-api:get',
  LOCAL_API_SET_ENABLED: 'local-api:set-enabled',
  LOCAL_API_SET_PORT: 'local-api:set-port',
  LOCAL_API_CREATE_TOKEN: 'local-api:create-token',
  LOCAL_API_SET_TOKEN_SCOPES: 'local-api:set-token-scopes',
  LOCAL_API_REVOKE_TOKEN: 'local-api:revoke-token',
  LOCAL_API_PROPOSALS: 'local-api:proposals',
  LOCAL_API_PROPOSAL_DETAIL: 'local-api:proposal-detail',
  LOCAL_API_ACCEPT_PROPOSAL: 'local-api:accept-proposal',
  LOCAL_API_REJECT_PROPOSAL: 'local-api:reject-proposal',
  LOCAL_API_ACCEPT_REMOVAL: 'local-api:accept-removal',
  LOCAL_API_ACTIVITY: 'local-api:activity',
  LOCAL_API_CLEAR_ACTIVITY: 'local-api:clear-activity',
  LOCAL_API_STATE_EVENT: 'local-api:state-event',
  LOCAL_API_ACTIVITY_EVENT: 'local-api:activity-event',
  LOCAL_API_PROPOSALS_EVENT: 'local-api:proposals-event',
  /** Báo cáo hằng ngày: tự tổng hợp việc đã làm trên tool vào giờ user đặt, lưu lịch sử trong vault. */
  DAILY_REPORT_STATE: 'daily-report:state',
  DAILY_REPORT_SET_SETTINGS: 'daily-report:set-settings',
  DAILY_REPORT_LIST: 'daily-report:list',
  DAILY_REPORT_GET: 'daily-report:get',
  DAILY_REPORT_GENERATE: 'daily-report:generate',
  DAILY_REPORT_UPDATE_SUMMARY: 'daily-report:update-summary',
  DAILY_REPORT_DELETE: 'daily-report:delete',
  DAILY_REPORT_EXPORT: 'daily-report:export',
  DAILY_REPORT_RECORD_COMMAND: 'daily-report:record-command',
  DAILY_REPORT_SHORTEN: 'daily-report:shorten',
  DAILY_REPORT_UPDATE_SHORT: 'daily-report:update-short',
  DAILY_REPORT_SAVE_WORK: 'daily-report:save-work',
  DAILY_REPORT_STATE_EVENT: 'daily-report:state-event',
  DAILY_REPORT_CHANGED_EVENT: 'daily-report:changed-event',
  /**
   * MCP Installer: agent cài server bằng root qua MCP, người dùng duyệt từng lệnh / cả danh sách và
   * giám sát trên một màn hình riêng. Phiên chỉ sống trong bộ nhớ main (ipc/setup.ts).
   */
  SETUP_GET: 'setup:get',
  SETUP_START: 'setup:start',
  SETUP_DECIDE: 'setup:decide',
  SETUP_DECIDE_PLAN: 'setup:decide-plan',
  SETUP_STOP_JOB: 'setup:stop-job',
  SETUP_PAUSE: 'setup:pause',
  SETUP_RESUME: 'setup:resume',
  SETUP_EXTEND: 'setup:extend',
  SETUP_STOP: 'setup:stop',
  SETUP_FINISH: 'setup:finish',
  SETUP_CLEAR: 'setup:clear',
  SETUP_ROTATE_KEY: 'setup:rotate-key',
  SETUP_SET_SECRET: 'setup:set-secret',
  SETUP_COPY_SECRET: 'setup:copy-secret',
  /** Renderer báo màn hình giám sát đang mở (true) / đã rời (false). Đóng thì lệnh mới đứng chờ. */
  SETUP_WATCH: 'setup:watch',
  SETUP_REPORTS: 'setup:reports',
  SETUP_OPEN_REPORT: 'setup:open-report',
  SETUP_REVEAL_REPORT: 'setup:reveal-report',
  SETUP_STATE_EVENT: 'setup:state-event',
  SETUP_LOG_EVENT: 'setup:log-event',
  // Điều khiển từ điện thoại (docs/PLAN-PHONE-REMOTE.md)
  REMOTE_STATUS: 'remote:status',
  REMOTE_SETTINGS_GET: 'remote:settings-get',
  REMOTE_SETTINGS_SAVE: 'remote:settings-save',
  REMOTE_ENABLE: 'remote:enable',
  REMOTE_DISABLE: 'remote:disable',
  REMOTE_OFFER_CREATE: 'remote:offer-create',
  REMOTE_OFFER_CANCEL: 'remote:offer-cancel',
  REMOTE_PAIR_DECIDE: 'remote:pair-decide',
  REMOTE_DEVICES: 'remote:devices',
  REMOTE_DEVICE_REVOKE: 'remote:device-revoke',
  REMOTE_KICK: 'remote:kick',
  /** Main → renderer: trạng thái đổi (pha, địa chỉ, phiên). */
  REMOTE_STATUS_EVENT: 'remote:status-event',
  /** Main → renderer: điện thoại xin ghép, cần người ở máy so mã 6 số. */
  REMOTE_PAIR_REQUEST_EVENT: 'remote:pair-request',
  /** Main → renderer: yêu cầu ghép đã xong (duyệt / từ chối / điện thoại bỏ đi / hết giờ) — đóng hộp. */
  REMOTE_PAIR_RESOLVED_EVENT: 'remote:pair-resolved',
  /** Main → renderer: danh sách thiết bị đổi (ghép mới, thu hồi, lần dùng cuối). */
  REMOTE_DEVICES_EVENT: 'remote:devices-event',
  /** Main → renderer: điện thoại vừa mở một terminal / đổi cỡ — desktop hiện tab 📱 cho nó. */
  REMOTE_TERMINAL_EVENT: 'remote:terminal-event',
  /** Main → renderer: user vừa bấm Ctrl+R / F5. Renderer hỏi lại rồi mới cho nạp lại. */
  RELOAD_REQUESTED: 'app:reload-requested',
  /** Renderer → main: user đã đồng ý, nạp lại thật. Không đi qua phím nên guard không bắt lại. */
  RELOAD_CONFIRMED: 'app:reload-confirmed',
  /**
   * Renderer → main: con trỏ có đang ở trong terminal không.
   *
   * Để guard Ctrl+R nhường phím cho `reverse-i-search` của shell. Main không hỏi focus đồng bộ
   * được, mà `before-input-event` phải quyết ngay, nên phải giữ sẵn trạng thái.
   */
  TERMINAL_FOCUS: 'app:terminal-focus'
} as const

/**
 * Hộp hỏi main gửi sang renderer (duyệt lệnh AI, host key, mật khẩu, plugin): không ai trả lời sau
 * bấy lâu thì main coi là TỪ CHỐI. Renderer dùng cùng số này để gỡ hộp đã hết hạn — bấm vào một hộp
 * mà main đã bỏ thì câu trả lời rơi vào khoảng không, người dùng tưởng đã cho phép.
 */
export const PROMPT_ANSWER_TIMEOUT_MS = 120_000

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
