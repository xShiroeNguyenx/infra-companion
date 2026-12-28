import { DatabaseSync } from 'node:sqlite'

/**
 * Migration chạy tuần tự theo index; PRAGMA user_version lưu version hiện tại.
 * Chỉ THÊM migration mới vào cuối mảng, không sửa migration cũ.
 */
const MIGRATIONS: string[] = [
  // v1 — schema Phase 1.
  // Lưu ý: username/auth nằm thẳng trên hosts; tách bảng identities dùng chung ở Phase 2.
  `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE groups (
    id         TEXT PRIMARY KEY,
    parent_id  TEXT REFERENCES groups(id) ON DELETE SET NULL,
    name       TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE keys (
    id              TEXT PRIMARY KEY,
    label           TEXT NOT NULL,
    key_type        TEXT NOT NULL,
    public_key      TEXT NOT NULL,
    private_key_enc TEXT NOT NULL,
    passphrase_enc  TEXT,
    source          TEXT NOT NULL DEFAULT 'imported',
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );
  CREATE TABLE hosts (
    id                TEXT PRIMARY KEY,
    group_id          TEXT REFERENCES groups(id) ON DELETE SET NULL,
    label             TEXT NOT NULL,
    hostname          TEXT NOT NULL,
    port              INTEGER NOT NULL DEFAULT 22,
    username          TEXT NOT NULL DEFAULT '',
    auth_type         TEXT NOT NULL DEFAULT 'password',
    password_enc      TEXT,
    key_id            TEXT REFERENCES keys(id) ON DELETE SET NULL,
    favorite          INTEGER NOT NULL DEFAULT 0,
    last_connected_at INTEGER,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
  );
  CREATE TABLE known_hosts (
    id                 TEXT PRIMARY KEY,
    host_pattern       TEXT NOT NULL,
    key_type           TEXT NOT NULL,
    fingerprint_sha256 TEXT NOT NULL,
    first_seen         INTEGER NOT NULL,
    last_seen          INTEGER NOT NULL,
    UNIQUE (host_pattern, key_type)
  );
  CREATE TABLE history (
    id           TEXT PRIMARY KEY,
    target       TEXT NOT NULL,
    host_id      TEXT,
    connected_at INTEGER NOT NULL
  );
  CREATE INDEX idx_hosts_group ON hosts(group_id);
  CREATE INDEX idx_history_time ON history(connected_at DESC);
  `,
  // v2 — Phase 2: jump chain, env, startup snippet, agent forward, group inheritance,
  // snippets, tunnel rules. username/auth_type chuyển sang nullable-semantics (NULL/'' = kế thừa).
  `
  ALTER TABLE hosts ADD COLUMN jump_chain TEXT;
  ALTER TABLE hosts ADD COLUMN env_enc TEXT;
  ALTER TABLE hosts ADD COLUMN startup_snippet_id TEXT;
  ALTER TABLE hosts ADD COLUMN agent_forward INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE groups ADD COLUMN username TEXT;
  ALTER TABLE groups ADD COLUMN auth_type TEXT;
  ALTER TABLE groups ADD COLUMN key_id TEXT REFERENCES keys(id) ON DELETE SET NULL;
  ALTER TABLE groups ADD COLUMN env_enc TEXT;
  ALTER TABLE groups ADD COLUMN startup_snippet_id TEXT;
  ALTER TABLE groups ADD COLUMN jump_chain TEXT;
  CREATE TABLE snippets (
    id         TEXT PRIMARY KEY,
    label      TEXT NOT NULL,
    script     TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE tunnels (
    id         TEXT PRIMARY KEY,
    host_id    TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    type       TEXT NOT NULL CHECK (type IN ('L','R','D')),
    label      TEXT NOT NULL DEFAULT '',
    bind_host  TEXT NOT NULL DEFAULT '127.0.0.1',
    bind_port  INTEGER NOT NULL,
    dest_host  TEXT,
    dest_port  INTEGER,
    auto_start INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // v3 — login script (expect/send, vd su → ssh lồng nhau), mã hoá vì chứa mật khẩu su
  `
  ALTER TABLE hosts ADD COLUMN login_script_enc TEXT;
  `,
  // v4 — protocol: ssh (mặc định) / telnet / serial. serial: hostname=COM port, port=baud.
  `
  ALTER TABLE hosts ADD COLUMN protocol TEXT NOT NULL DEFAULT 'ssh';
  `,
  // v5 — tombstones cho sync E2EE: ghi lại bản ghi đã xoá để merge LWW không "hồi sinh".
  `
  CREATE TABLE tombstones (
    record_id  TEXT PRIMARY KEY,
    table_name TEXT NOT NULL,
    deleted_at INTEGER NOT NULL
  );
  `,
  // v6 — secret_ref: tham chiếu tới secret manager (op://, bw://, vault://) thay vì lưu password.
  `
  ALTER TABLE hosts ADD COLUMN secret_ref TEXT;
  `,
  // v7 — (ĐÃ BỎ tính năng VPN) Bảng/cột giữ lại để bảo toàn tính tuần tự của migration:
  // DB đã chạy v7 không được phép "tái dùng" index này cho migration khác. Không code nào dùng.
  `
  CREATE TABLE vpn_profiles (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    connect_cmd    TEXT NOT NULL,
    disconnect_cmd TEXT,
    check_host     TEXT NOT NULL,
    check_port     INTEGER NOT NULL DEFAULT 22,
    timeout_sec    INTEGER NOT NULL DEFAULT 45,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  ALTER TABLE hosts ADD COLUMN vpn_profile_id TEXT REFERENCES vpn_profiles(id) ON DELETE SET NULL;
  `,
  // v8 — ghi chú per-host (Markdown), mã hoá vì có thể chứa thông tin nhạy cảm (mật khẩu app…).
  `
  ALTER TABLE hosts ADD COLUMN notes_enc TEXT;
  `,
  // v9 — tmux: bật thì sau login tự "tmux new-session -A" để phiên sống sót khi rớt mạng (resume).
  `
  ALTER TABLE hosts ADD COLUMN tmux INTEGER NOT NULL DEFAULT 0;
  `,
  // v10 — F48: lịch sử AI chẩn đoán sự cố. data_enc = JSON {steps, conclusion, error} mã hoá bằng DEK
  // (output server có thể chứa thông tin nhạy cảm). KHÔNG đưa vào sync — đây là log cục bộ.
  // host_id để tham chiếu (không FK: host có thể bị xoá mà vẫn muốn giữ lịch sử).
  `
  CREATE TABLE diagnoses (
    id         TEXT PRIMARY KEY,
    host_id    TEXT,
    host_label TEXT NOT NULL,
    symptom    TEXT NOT NULL,
    status     TEXT NOT NULL,
    data_enc   TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_diagnoses_time ON diagnoses(created_at DESC);
  `,
  // v11 — F41 TOTP seed per-host (mã hoá — là secret 2FA) + màu group (tab/pane màu theo group:
  // production đỏ, staging vàng… chống gõ nhầm server).
  `
  ALTER TABLE hosts ADD COLUMN totp_enc TEXT;
  ALTER TABLE groups ADD COLUMN color TEXT;
  `,
  // v12 — F55: cặp master↔slave cần theo dõi bất đồng bộ. master_host_id có thể NULL
  // (chỉ có quyền/đường mạng tới slave — vẫn đọc được lag và trạng thái thread).
  // db_password_enc mã hoá bằng DEK. ON DELETE CASCADE theo replica: xoá host thì cặp vô nghĩa;
  // master thì SET NULL để cặp vẫn dùng được ở chế độ chỉ-slave.
  `
  CREATE TABLE repl_pairs (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    replica_host_id  TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    master_host_id   TEXT REFERENCES hosts(id) ON DELETE SET NULL,
    db_port          INTEGER NOT NULL DEFAULT 3306,
    db_user          TEXT,
    db_password_enc  TEXT,
    cli_binary       TEXT,
    probe_mode       TEXT NOT NULL DEFAULT 'auto',
    poll_interval_sec INTEGER NOT NULL DEFAULT 15,
    watch_enabled    INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );
  CREATE INDEX idx_repl_pairs_replica ON repl_pairs(replica_host_id);
  `,
  // v13 — F55: đọc MySQL qua TUNNEL đã lưu thay vì bắc cầu tới host SSH. Cần khi MySQL nằm ở máy
  // khác trong mạng trong (vd 10.20.30.40:3306): tunnel đã có logic đi `nc` trên máy sâu trước
  // (chooseLocalForwardRoute), còn bắc cầu thẳng chỉ là direct-tcpip phát từ gate → đi sai mạng.
  // CỐ Ý KHÔNG đặt FK tới tunnels(id): ON DELETE SET NULL sẽ âm thầm biến cặp về chế độ host và
  // đo sai đường: thà giữ id treo để lúc đo báo thẳng "tunnel đã bị xoá, chọn lại".
  `
  ALTER TABLE repl_pairs ADD COLUMN replica_tunnel_id TEXT;
  ALTER TABLE repl_pairs ADD COLUMN master_tunnel_id TEXT;
  `,
  // v14 — F55: một cụm = 1 master + N SLAVE (trước đây 1 cặp chỉ 1 slave). Thực tế gần như luôn
  // là một master nhiều slave; gom lại thì master chỉ khai một lần, mỗi chu kỳ đọc master MỘT lần
  // rồi so cho mọi slave (nhẹ cho master + các slave được so trên CÙNG mốc vị trí binlog).
  //
  // Danh sách slave lưu JSON (tiền lệ: hosts.jump_chain) thay vì bảng con, vì phải BỎ cột
  // replica_host_id — nó là FK ON DELETE CASCADE, nghĩa là xoá host của slave ĐẦU sẽ xoá luôn cả
  // cụm gồm các slave khác. Với JSON thì host/tunnel biến mất chỉ làm slave đó báo lỗi lúc đo,
  // đúng cách đã chọn cho tunnel_id ở v13.
  //
  // SQLite không DROP COLUMN được khi cột nằm trong FK → phải dựng lại bảng. Thứ tự dưới đây
  // KHÔNG cần tắt `foreign_keys` (không tắt được trong transaction): lúc DROP thì chưa có bảng
  // nào tham chiếu repl_pairs. Nội suy JSON bằng nối chuỗi an toàn vì id là UUID/hex.
  `
  CREATE TABLE repl_pairs_v14 (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    master_host_id    TEXT REFERENCES hosts(id) ON DELETE SET NULL,
    master_tunnel_id  TEXT,
    replicas_json     TEXT NOT NULL DEFAULT '[]',
    db_port           INTEGER NOT NULL DEFAULT 3306,
    db_user           TEXT,
    db_password_enc   TEXT,
    cli_binary        TEXT,
    probe_mode        TEXT NOT NULL DEFAULT 'auto',
    poll_interval_sec INTEGER NOT NULL DEFAULT 15,
    watch_enabled     INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
  );
  INSERT INTO repl_pairs_v14 (id, name, master_host_id, master_tunnel_id, replicas_json, db_port,
    db_user, db_password_enc, cli_binary, probe_mode, poll_interval_sec, watch_enabled, created_at, updated_at)
  SELECT id, name, master_host_id, master_tunnel_id,
    '[{"id":"' || id || '","label":"","hostId":"' || replica_host_id || '","tunnelId":' ||
      CASE WHEN replica_tunnel_id IS NULL THEN 'null' ELSE '"' || replica_tunnel_id || '"' END ||
      ',"dbPort":' || db_port || '}]',
    db_port, db_user, db_password_enc, cli_binary, probe_mode, poll_interval_sec, watch_enabled,
    created_at, updated_at
  FROM repl_pairs;
  DROP INDEX IF EXISTS idx_repl_pairs_replica;
  DROP TABLE repl_pairs;
  ALTER TABLE repl_pairs_v14 RENAME TO repl_pairs;
  `,
  // v15 — F55: credential RIÊNG cho từng đầu. Thực tế không phải lúc nào cũng có một tài khoản
  // giám sát dùng chung: master một tài khoản, mỗi slave một tài khoản khác là chuyện thường.
  // db_user/db_password_enc của cụm giữ vai trò MẶC ĐỊNH; đầu nào khai riêng thì thắng.
  // Credential riêng của từng SLAVE nằm trong `replicas_json` (mật khẩu vẫn mã hoá bằng DEK, chỉ
  // là chỗ lưu đổi từ cột sang field JSON) — không cần thêm cột cho slave.
  `
  ALTER TABLE repl_pairs ADD COLUMN master_db_user TEXT;
  ALTER TABLE repl_pairs ADD COLUMN master_db_password_enc TEXT;
  `,
  // v16 — F59: LỊCH SỬ các lần so lệch master ↔ slave. Vá dữ liệu lệch kéo dài nhiều ngày, mà
  // lần quét sau ghi đè kết quả lần trước → không ai đối chiếu được "đã bớt lệch chưa".
  //
  // Con số tóm tắt để ở CỘT THƯỜNG (danh sách hiện được mà không phải giải mã gì); chi tiết
  // (tên database/bảng/cột của production — thông tin nhạy cảm) nằm trong data_enc mã hoá bằng
  // DEK, giống hệt cách `diagnoses` lưu output server ở v10.
  //
  // KHÔNG FK tới repl_pairs: xoá cụm mà xoá luôn lịch sử thì mất đúng thứ cần để kiểm lại việc
  // vá dữ liệu. Nhãn cụm/slave/master lưu SAO CHÉP tại thời điểm chạy vì thế.
  `
  CREATE TABLE repl_runs (
    id            TEXT PRIMARY KEY,
    pair_id       TEXT NOT NULL,
    pair_name     TEXT NOT NULL,
    replica_id    TEXT NOT NULL DEFAULT '',
    replica_label TEXT NOT NULL DEFAULT '',
    master_label  TEXT NOT NULL DEFAULT '',
    kind          TEXT NOT NULL,
    table_diffs   INTEGER NOT NULL DEFAULT 0,
    column_diffs  INTEGER NOT NULL DEFAULT 0,
    index_diffs   INTEGER NOT NULL DEFAULT 0,
    var_diffs     INTEGER NOT NULL DEFAULT 0,
    checked       INTEGER NOT NULL DEFAULT 0,
    mismatches    INTEGER NOT NULL DEFAULT 0,
    data_enc      TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_repl_runs_time ON repl_runs(created_at DESC);
  CREATE INDEX idx_repl_runs_pair ON repl_runs(pair_id, created_at DESC);
  `,

  // v17 — F27: đánh dấu nhóm là PRODUCTION.
  //
  // Guard lệnh nguy hiểm trước đây chỉ khớp mẫu chuỗi: hộp thoại xác nhận `rm -rf …` trông y
  // hệt nhau dù lệnh sắp đi tới một máy nháp hay năm con DB production. Mà đường dùng nhiều
  // nhất lại là "mở cả nhóm thành N pane rồi broadcast" — gõ một lần, chạy trên N máy.
  //
  // Cờ đặt ở GROUP chứ không phải host: người ta phân production/staging theo nhóm, và đánh
  // dấu từng host thì thêm host mới vào nhóm là quên. Host kế thừa qua chuỗi group như
  // username/keyId (xem `resolveConnection`) — nhóm cha production thì nhóm con cũng vậy.
  //
  // Nằm ở cột THƯỜNG, không mã hoá: đây không phải bí mật, và guard phải đọc được nó nhanh
  // ngay lúc bấm Enter.
  `
  ALTER TABLE groups ADD COLUMN production INTEGER NOT NULL DEFAULT 0;
  `,

  // v18 — dọn tàn dư của tính năng VPN đã bỏ (bảng `vpn_profiles` + cột `hosts.vpn_profile_id`).
  //
  // Ghi chú ở v7 nói "giữ lại để bảo toàn tính tuần tự của migration" — điều đó vẫn đúng và
  // KHÔNG bị vi phạm ở đây: v7 giữ nguyên không sửa, việc dọn nằm ở một migration MỚI cuối
  // danh sách. Cái không được phép là đi sửa v7, chứ không phải là không bao giờ được xoá.
  //
  // Thứ tự bắt buộc: bỏ CỘT trước rồi mới bỏ BẢNG — cột đang là đầu con của khoá ngoại, xoá
  // bảng trước sẽ để lại một tham chiếu treo. Cột này không nằm trong danh sách cột của
  // `importSnapshot` nên sync không bị ảnh hưởng.
  `
  ALTER TABLE hosts DROP COLUMN vpn_profile_id;
  DROP TABLE vpn_profiles;
  `,
  // v19 — F24: lịch sử LỆNH theo host. `command_enc` mã hoá bằng DEK vì một dòng lệnh mang
  // nhiều thứ hơn cái nó viết: tên DB, đường dẫn nội bộ, đôi khi cả mật khẩu gõ inline (đã
  // che ở `prepareForStore`, nhưng mã hoá là lớp thứ hai — che dựa trên mẫu thì luôn có mẫu
  // chưa nghĩ tới).
  //
  // KHÔNG đưa vào sync (không có trong SYNC_TABLES): merge của snapshot so `updated_at` từng
  // record để chọn bản mới hơn, còn đây là log CHỈ THÊM — mỗi lệnh là một record không bao giờ
  // sửa, nên snapshot sẽ phình vô hạn theo số lệnh đã gõ mà chẳng merge được gì. Muốn mang
  // sang máy khác thì dùng đường xuất/nhập FILE riêng.
  //
  // `host_id` không FK (như `diagnoses`): xoá host rồi vẫn muốn đọc lại lệnh đã chạy trên nó,
  // nên `host_label` giữ tên lúc chạy.
  //
  // `redacted` là CỜ chứ không phải suy ra từ nội dung: nhận biết bằng cách tìm chuỗi thay chỗ
  // trong lệnh thì mọi lần đổi chuỗi đó (hoặc dịch nó ra ngôn ngữ khác) sẽ làm cảnh báo "lệnh
  // này không chạy lại được nguyên văn" lặng lẽ ngừng hoạt động với mọi bản ghi cũ.
  `
  CREATE TABLE command_history (
    id          TEXT PRIMARY KEY,
    host_id     TEXT,
    host_label  TEXT NOT NULL,
    command_enc TEXT NOT NULL,
    exit_code   INTEGER,
    duration_ms INTEGER NOT NULL,
    started_at  INTEGER NOT NULL,
    redacted    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_cmdhist_time ON command_history(started_at DESC);
  CREATE INDEX idx_cmdhist_host ON command_history(host_id, started_at DESC);
  `,
  // v20 — Trợ lý AI gộp (thay ✨ Trợ lý + 🩺 Chẩn đoán): lịch sử cuộc trò chuyện.
  //
  // Mã hoá bằng DEK cả TIÊU ĐỀ lẫn nội dung: tiêu đề là câu hỏi đầu tiên, user hay dán thẳng
  // dòng lỗi (có khi kèm chuỗi kết nối) vào đó; nội dung có output server. Tiêu đề tách cột riêng
  // để danh sách không phải giải mã cả cuộc trò chuyện chỉ để lấy một dòng.
  //
  // `host_labels` (JSON) để trần: tên host đã nằm trần ở bảng `hosts`. Không FK, không sync —
  // cùng lý do với `diagnoses` (log cục bộ, host bị xoá vẫn muốn đọc lại).
  `
  CREATE TABLE ai_chats (
    id            TEXT PRIMARY KEY,
    title_enc     TEXT NOT NULL,
    host_labels   TEXT NOT NULL,
    message_count INTEGER NOT NULL,
    data_enc      TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_ai_chats_time ON ai_chats(updated_at DESC);
  `,
  // v21 — Trang Snippets toàn màn hình: danh mục chọn tay, thẻ, mô tả.
  //
  // `category` NULL = như cũ, suy ra từ lệnh (`snippetCategory`); có giá trị = user đã chọn tay,
  // sửa lệnh không làm nó đổi theo. `tags` là mảng JSON. Cả ba để trần như `label`/`script`:
  // cùng một loại dữ liệu, bảng snippets vốn không mã hoá.
  `
  ALTER TABLE snippets ADD COLUMN category TEXT;
  ALTER TABLE snippets ADD COLUMN tags TEXT;
  ALTER TABLE snippets ADD COLUMN description TEXT;
  `,
  // v22 — Hộp "Fingerprint đã tin": nhớ lần ĐỔI key gần nhất (lúc nào, từ fingerprint nào).
  //
  // Trước đây chấp nhận key mới là ghi đè im lặng — không còn dấu vết server nào vừa đổi host key,
  // mà đó chính là thứ cần rà lại (dựng lại server thì đúng, còn không thì có thể là MITM).
  // Fingerprint không phải bí mật (ai nối tới cũng thấy) nên để trần như `fingerprint_sha256`.
  `
  ALTER TABLE known_hosts ADD COLUMN prev_fingerprint TEXT;
  ALTER TABLE known_hosts ADD COLUMN changed_at INTEGER;
  `,
  // v23 — Phân tích log: các lần chạy được lưu lại (mở lại trang / app vẫn thấy kết quả lần trước).
  //
  // data_enc = JSON {dto, ai} mã hoá bằng DEK: báo cáo có IP khách truy cập, đường dẫn, nội dung dòng
  // lỗi (đôi khi kèm tham số request) — cùng loại với `diagnoses`. `summary` để trần nhưng CHỈ là
  // số đếm. `schema` = LOG_REPORT_SCHEMA lúc lưu: đổi hình báo cáo thì bản cũ bị bỏ qua thay vì làm
  // sập trang. Không FK, không sync (log cục bộ, host bị xoá vẫn đọc lại được).
  `
  CREATE TABLE log_reports (
    id          TEXT PRIMARY KEY,
    host_id     TEXT NOT NULL,
    range_key   TEXT NOT NULL,
    schema      INTEGER NOT NULL,
    summary     TEXT NOT NULL,
    data_enc    TEXT NOT NULL,
    has_ai      INTEGER NOT NULL DEFAULT 0,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER NOT NULL
  );
  CREATE INDEX idx_log_reports_host ON log_reports(host_id, finished_at DESC);
  `,
  // v24 — Nhãn của host (production, staging, local, nhãn tự đặt).
  //
  // Mảng JSON, để trần như `label` / `hostname` của cùng bảng. NULL = chưa gắn nhãn nào.
  `
  ALTER TABLE hosts ADD COLUMN tags TEXT;
  `,
  // v25 — Kho dữ liệu riêng của plugin v2 (storage.get/set của plugin).
  //
  // Giá trị mã hoá bằng DEK như mọi dữ liệu người dùng: plugin có thể lưu output lấy từ server (IP
  // khách trong log, đường dẫn…), để trần ở đây là làm lớp mã hoá của vault thành vô nghĩa. KHOÁ
  // để trần (cần tìm theo tiền tố) — tài liệu plugin nói rõ đừng đặt dữ liệu vào tên khoá; tên khoá
  // bị giới hạn ở [A-Za-z0-9._:-]. `size` = số byte JSON trước mã hoá, để tính trần mỗi plugin.
  // Không FK, không sync: dữ liệu cục bộ của plugin cài trên máy này.
  `
  CREATE TABLE plugin_data (
    plugin_id  TEXT NOT NULL,
    key        TEXT NOT NULL,
    value_enc  TEXT NOT NULL,
    size       INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (plugin_id, key)
  );
  `,
  // v26 — Bí mật của phân phối plugin v2 (docs/PLUGIN-V2.md, mục "Phân phối"): mã kích hoạt
  // (scope 'license', khoá = mã giấy phép), token GitHub (scope 'github', khoá = id nguồn), khoá nội
  // dung của plugin hạn chế đã cài (scope 'ck', khoá = id plugin). Giá trị mã hoá bằng DEK.
  // KHÔNG sync: mã gắn với máy này, khoá nội dung chép sang máy khác là mở được plugin ở đó.
  `
  CREATE TABLE plugin_secrets (
    scope      TEXT NOT NULL,
    key        TEXT NOT NULL,
    value_enc  TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (scope, key)
  );
  `,
  // v27 — Lịch sử quét bản vá ("Cần vá gì"). Các con số tóm tắt ở cột thường (danh sách hiện được
  // mà không giải mã gì); kết quả đầy đủ — gói, bản đang cài, CVE của TỪNG máy, tức bản đồ lỗ hổng
  // của cả fleet — nằm trong data_enc mã hoá bằng DEK. Nhãn máy sao chép tại lúc quét, KHÔNG FK:
  // xoá máy khỏi danh sách không được làm mất bằng chứng "lúc đó máy này còn lỗ hổng gì".
  // Không sync: dữ liệu cục bộ của máy này.
  `
  CREATE TABLE patch_scans (
    id                TEXT PRIMARY KEY,
    hosts             INTEGER NOT NULL DEFAULT 0,
    failed            INTEGER NOT NULL DEFAULT 0,
    need_patch        INTEGER NOT NULL DEFAULT 0,
    packages          INTEGER NOT NULL DEFAULT 0,
    security_packages INTEGER NOT NULL DEFAULT 0,
    critical          INTEGER NOT NULL DEFAULT 0,
    important         INTEGER NOT NULL DEFAULT 0,
    moderate          INTEGER NOT NULL DEFAULT 0,
    low               INTEGER NOT NULL DEFAULT 0,
    labels_json       TEXT NOT NULL DEFAULT '[]',
    data_enc          TEXT NOT NULL,
    created_at        INTEGER NOT NULL
  );
  CREATE INDEX idx_patch_scans_time ON patch_scans(created_at DESC);
  `,
  // v28 — Kỹ năng AI (docs/ai-skills.md): quy trình điều tra trợ lý học được, lịch sử phiên bản,
  // và đề xuất của AI chờ user duyệt.
  //
  // Tên, mô tả, thân skill mã hoá chung trong data_enc: skill chứa tên host, đường dẫn log, lệnh
  // thật của hạ tầng — bản đồ cách vận hành cả fleet. Cột thường chỉ có số và cờ. Tên phải duy nhất
  // nhưng nằm trong phần mã hoá nên VaultService tự kiểm (≤ 200 skill, giải mã hết vẫn rẻ).
  //
  // Phiên bản ON DELETE CASCADE theo skill: user xoá skill là xoá cả lịch sử của nó (lịch sử không
  // có nghĩa gì khi không còn skill). Đề xuất KHÔNG có FK: skill bị xoá trong lúc đề xuất còn chờ thì
  // chấp nhận báo "không còn skill" thay vì đề xuất lặng lẽ biến mất. Không sync: dữ liệu của máy này.
  `
  CREATE TABLE agent_skills (
    id           TEXT PRIMARY KEY,
    data_enc     TEXT NOT NULL,
    version      INTEGER NOT NULL,
    status       TEXT NOT NULL DEFAULT 'active',
    pinned       INTEGER NOT NULL DEFAULT 0,
    locked       INTEGER NOT NULL DEFAULT 0,
    origin       TEXT NOT NULL,
    use_count    INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );
  CREATE TABLE agent_skill_versions (
    skill_id   TEXT NOT NULL REFERENCES agent_skills(id) ON DELETE CASCADE,
    version    INTEGER NOT NULL,
    data_enc   TEXT NOT NULL,
    origin     TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (skill_id, version)
  );
  CREATE TABLE agent_skill_proposals (
    id           TEXT PRIMARY KEY,
    skill_id     TEXT,
    base_version INTEGER,
    data_enc     TEXT NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX idx_agent_skill_proposals_time ON agent_skill_proposals(created_at DESC);
  `,
  // v29 — Báo cáo hằng ngày: nhật ký việc đã làm trên tool + báo cáo đã tạo mỗi ngày.
  //
  // Nhật ký chỉ ghi việc user chủ động làm ở những công cụ chưa có lịch sử riêng (mở SFTP, xem
  // tiến trình, chạy lệnh hàng loạt…). Tên host và chi tiết mã hoá trong data_enc vì chúng vẽ ra
  // ai đang làm gì trên máy nào; cột thường chỉ có thời điểm và loại việc. Giữ 90 ngày.
  //
  // Báo cáo giữ mãi (mỗi ngày một dòng, nhỏ). date_key duy nhất: tạo lại là cập nhật dòng cũ.
  // Không sync: dữ liệu của máy này.
  `
  CREATE TABLE activity_log (
    id       TEXT PRIMARY KEY,
    ts       INTEGER NOT NULL,
    kind     TEXT NOT NULL,
    data_enc TEXT NOT NULL
  );
  CREATE INDEX idx_activity_log_time ON activity_log(ts);
  CREATE TABLE daily_reports (
    id             TEXT PRIMARY KEY,
    date_key       TEXT NOT NULL UNIQUE,
    window_start   INTEGER NOT NULL,
    window_end     INTEGER NOT NULL,
    activity_count INTEGER NOT NULL DEFAULT 0,
    auto           INTEGER NOT NULL DEFAULT 0,
    edited         INTEGER NOT NULL DEFAULT 0,
    data_enc       TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  `,
  // v30 — Nguồn gốc host thêm từ đề xuất (token API / plugin). Plugin chỉ được đề xuất GỠ host có
  // nguồn là chính nó, nên phải nhớ ai đã thêm. Host bị xoá thì dòng nguồn mất theo (CASCADE): không
  // còn host thì nguồn không còn ý nghĩa. Bảng riêng thay vì cột mới của `hosts`: không đụng tới
  // đường lưu / đồng bộ host, và người dùng tự thêm host thì không có dòng nào.
  `
  CREATE TABLE host_origins (
    host_id    TEXT PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('api','plugin')),
    ref        TEXT NOT NULL,
    ref_name   TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_host_origins_ref ON host_origins(kind, ref);
  `,
  // v31 — Kiểm tra định kỳ của plugin: lịch người dùng đã bật + từng lượt chạy. Chỉ id và số đếm để trần,
  // vì bộ hẹn giờ phải đọc được lịch và ghi lượt bỏ cả lúc vault khoá; tiêu đề / chi tiết vấn đề (tên bảng,
  // tên ổ đĩa…) mã hoá bằng DEK. `host_id` chỉ có ở lịch kiểm host, để xoá host là lịch và kết quả đi theo;
  // kết nối DB của plugin không có bảng riêng nên main tự xoá. `signals_enc` chỉ ghi khi tập vấn đề đổi so
  // với lượt trước: ghi mọi lượt thì lịch 5 phút giữ 90 ngày sẽ phình vault.
  `
  CREATE TABLE plugin_checks (
    id              TEXT PRIMARY KEY,
    plugin_id       TEXT NOT NULL,
    check_id        TEXT NOT NULL,
    target_kind     TEXT NOT NULL CHECK (target_kind IN ('host','db')),
    target_id       TEXT NOT NULL,
    host_id         TEXT REFERENCES hosts(id) ON DELETE CASCADE,
    every_minutes   INTEGER NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 1,
    created_at      INTEGER NOT NULL,
    enabled_at      INTEGER NOT NULL,
    last_attempt_at INTEGER,
    state_enc       TEXT,
    UNIQUE (plugin_id, check_id, target_kind, target_id)
  );
  CREATE TABLE plugin_check_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_id TEXT NOT NULL REFERENCES plugin_checks(id) ON DELETE CASCADE,
    started_at  INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    outcome     TEXT NOT NULL CHECK (outcome IN ('ok','failed','skipped')),
    reason      TEXT,
    danger      INTEGER NOT NULL DEFAULT 0,
    warn        INTEGER NOT NULL DEFAULT 0,
    info        INTEGER NOT NULL DEFAULT 0,
    signals_enc TEXT
  );
  CREATE INDEX idx_plugin_check_runs ON plugin_check_runs(schedule_id, started_at);
  `
]

export function openDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  return db
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  let version = row.user_version
  while (version < MIGRATIONS.length) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[version]!)
      version += 1
      db.exec(`PRAGMA user_version = ${version}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
