# Kế hoạch: điều khiển Infra Companion từ điện thoại (F-remote)

> Tài liệu nội bộ, repo public: chỉ dùng tên/địa chỉ mẫu (`app-01`, `example.com`, `203.0.113.10`…).

## 1. Mục tiêu

Bật tính năng trên máy đang chạy app (máy "treo") → app hiện **mã QR** → quét bằng điện thoại →
điện thoại mở một **trang web** điều khiển app đó **qua internet**. Chỉ điện thoại đã quét và được
duyệt mới vào được. Bản đầu **có điều khiển** (mở terminal, gõ lệnh, chạy snippet, bật/tắt
tunnel, xem/xác nhận báo động), không chỉ xem.

Ngoài phạm vi bản đầu: app native, push notification, truyền file, nhiều desktop trên một điện thoại.

## 2. Đường đi mạng: Cloudflare Tunnel

```
điện thoại ──https/wss──▶ Cloudflare ──tunnel (cloudflared)──▶ 127.0.0.1:<port> (main process)
```

- Server của app **chỉ bind `127.0.0.1`**. Không mở cổng nào ra LAN/internet. `cloudflared` là
  tiến trình con do app chạy, nối RA ngoài tới Cloudflare (không cần mở cổng router, đi qua NAT).
- **Hai chế độ:**
  - **Nhanh (mặc định)**: `cloudflared tunnel --url http://127.0.0.1:<port>`. Không cần tài khoản.
    Địa chỉ `https://<ngẫu-nhiên>.trycloudflare.com` **đổi mỗi lần tunnel khởi động lại**. Theo docs
    Cloudflare, chế độ này chỉ dành cho thử nghiệm, không cam kết uptime, giới hạn 200 request đang
    chạy, **không hỗ trợ SSE** (nên dùng WebSocket). Không chạy được nếu `~/.cloudflared/config.yaml`
    tồn tại → app truyền `--config` trỏ tới một file rỗng của riêng nó.
  - **Cố định (tuỳ chọn)**: user tự tạo tunnel trong Cloudflare Zero Trust (cần tài khoản + domain),
    trỏ public hostname tới `http://127.0.0.1:<cổng cố định>`, dán **tunnel token** vào app.
    Token là bí mật: lưu trong vault (mã hoá DEK), truyền cho `cloudflared` qua **biến môi trường
    `TUNNEL_TOKEN`**, KHÔNG qua đối số (`ps` đọc được đối số — CLAUDE.md §4).
- **Hệ quả của địa chỉ đổi** (chế độ nhanh): trình duyệt cất key theo *origin*, nên origin mới =
  điện thoại mất key thiết bị → **phải ghép lại** (quét QR + duyệt) sau mỗi lần tunnel khởi động
  lại. Chấp nhận được cho máy treo (ít khi khởi động lại). Muốn ghép một lần dùng mãi → chế độ cố định.
- **Nhị phân `cloudflared`** (Apache-2.0): KHÔNG đóng vào installer (≈ 35–60 MB). Lần đầu bật thì tải
  **đúng một version ghim sẵn** từ GitHub Releases của cloudflare/cloudflared, **đối chiếu sha256 ghim
  trong code** cho từng nền tảng, lưu `userData/bin/`, và kiểm lại hash mỗi lần chạy. Cho phép trỏ
  tới `cloudflared` có sẵn trên máy (user tự chịu version). `--no-autoupdate` luôn bật.
- Đọc URL của chế độ nhanh từ stderr của `cloudflared` (dòng chứa `https://…trycloudflare.com`).
  **API im lặng (§8)**: tiến trình có thể sống mà chưa nối được → chỉ báo "sẵn sàng" sau khi tự gọi
  `GET <url>/healthz` qua chính tunnel và nhận đúng nonce mình vừa đặt; quá 30 giây thì báo lỗi kèm
  dòng log cuối.

## 3. Ghép điện thoại (một lần cho mỗi origin)

Khoá:
- **Desktop**: cặp ECDSA P-256 tĩnh, sinh lần đầu bật, private key mã hoá DEK trong vault.
- **Điện thoại**: cặp ECDSA P-256 sinh bằng WebCrypto, **non-extractable**, cất trong IndexedDB.
  Điện thoại **không bao giờ** nhận mật khẩu/private key SSH: mọi kết nối SSH chạy ở desktop.

Bước:
1. Desktop tạo **lời mời**: `pairSecret` 32 byte ngẫu nhiên, **hết hạn 120 giây, dùng một lần**.
   QR = `<url>/#pair=<pairSecret>&fp=<vân tay key desktop>`. Phần sau `#` **không được trình duyệt
   gửi lên server** → không nằm trong log của Cloudflare. Trang web xoá fragment ngay khi đọc.
2. Điện thoại nhận lời chào `{desktopPub, nonceS}`, kiểm `vân tay(desktopPub) == fp` trong QR, sinh
   key thiết bị, gửi `{devicePub, tên máy, nonceP, mac = HMAC-SHA256(pairSecret, transcript)}`.
3. Desktop kiểm mac (so sánh hằng thời gian), hạn, chưa dùng; sai 5 lần → huỷ lời mời.
4. Hai bên cùng tính **mã 6 số** từ `SHA-256("sas-v1" ‖ transcript ‖ pairSecret)`. Desktop hiện hộp
   **"Điện thoại X muốn ghép — mã trên điện thoại có phải 123 456?"** → user bấm Duyệt. Lý do cần
   bước này dù đã có mac: người chụp trộm QR có thể ghép trước; mã khớp + người ngồi ở máy duyệt
   mới chặn được.
5. Điện thoại đặt **PIN** (≥ 6 số). Desktop lưu `scrypt(PIN)` của thiết bị đó (PIN do **desktop**
   kiểm, không phải JS trên điện thoại → mất điện thoại vẫn cần PIN, và desktop đếm số lần sai).

Danh sách thiết bị: tên, vân tay, ngày ghép, lần cuối dùng, origin. Thu hồi bất kỳ lúc nào; thu hồi
là ngắt ngay mọi phiên đang mở của thiết bị đó.

## 4. Mỗi lần kết nối: xác thực + mã hoá đầu-cuối

1. Server: `{nonceS, ephS (ECDH P-256 tạm), sigS = ký(desktop, transcript)}`.
2. Điện thoại kiểm `sigS` bằng key desktop đã ghim lúc ghép → gửi `{deviceId, nonceP, ephP,
   sigP = ký(thiết bị, transcript đầy đủ)}`.
3. Server kiểm thiết bị đã ghép + chưa thu hồi + `sigP`. Hai bên: `ECDH(ephS, ephP)` →
   `HKDF-SHA256(salt = nonceS ‖ nonceP)` ra **hai khoá AES-256-GCM theo hai chiều**. IV = bộ đếm
   theo chiều; tin nhắn có `seq` tăng dần, **lùi hoặc lặp là đóng kết nối** (chống phát lại).
4. Tin nhắn đầu tiên sau bắt tay phải là **PIN** (đã mã hoá). Sai 5 lần → khoá thiết bị 15 phút;
   sai tổng 10 lần → **tự thu hồi**.

Phiên: **hết hạn khi không thao tác 15 phút**, tối đa **12 giờ**; hết hạn là nhập lại PIN.

⚠️ **Giới hạn phải nói thẳng với user**: trang web do chính desktop phục vụ *qua* Cloudflare. Mã hoá
ở tầng ứng dụng che nội dung khỏi việc **đọc thụ động** ở Cloudflare (log, kiểm tra lưu lượng),
nhưng một bên kiểm soát đường truyền vẫn có thể **thay mã JS** gửi xuống điện thoại. Đó là giới hạn
chung của mọi web app; muốn bịt hẳn phải phục vụ trang từ một origin cố định độc lập (xem §9).

## 5. Quyền và xác nhận

- Mỗi host có mức truy cập từ điện thoại, **dùng lại mô hình của MCP** (`McpHostAccess`):
  `hidden` (không thấy) · `data` (xem trạng thái/giám sát) · `ask` (điều khiển, lệnh phải xác nhận)
  · `auto` (điều khiển, lệnh chỉ-đọc chạy luôn). Mặc định: **`hidden` với mọi host**, user tự mở.
- Lệnh gửi từ ô lệnh trên điện thoại đi qua `classifyMcpCommand`: `auto` mới chạy thẳng (và chỉ khi
  host ở mức `auto`); còn lại điện thoại hiện lệnh + lý do và **bắt bấm xác nhận**; host thuộc nhóm
  production (`resolveProduction`) thì **gõ lại tên host** (`guardScope`/`typePhraseMatches`).
- Chế độ **phím thô** (gõ thẳng vào terminal cho vim/top…) không phân loại được từng phím → chỉ có ở
  host mức `ask`/`auto`, phải bật riêng mỗi phiên, và hiện nhãn đỏ "đang gõ trực tiếp".
- **Minh bạch ở desktop**: phiên do điện thoại mở hiện thành tab có dấu 📱; khi có điện thoại đang
  kết nối, thanh trạng thái hiện "📱 <tên> đang điều khiển" + nút **Ngắt ngay**. Mọi hành động của
  điện thoại ghi vào Trung tâm thông báo (nguồn mới `remote`), dùng `redactOutput` trước khi ghi.
- Không có đường nào trả mật khẩu/key/token về điện thoại; DTO gửi đi chỉ có cờ (`hasPassword`).

## 6. Khi đang bật

- `powerSaveBlocker.start('prevent-app-suspension')`; tắt tính năng là `stop`.
- Vault khoá → điện thoại thấy "Máy đang khoá vault", không làm gì được (không mở khoá từ xa).
- Tắt tính năng = dừng `cloudflared` + đóng server + ngắt mọi phiên.

## 7. Cấu trúc code

| Phần | Chỗ | Ghi chú |
|---|---|---|
| Giao thức, mật mã bắt tay, mã 6 số, seq, hạn phiên, khoá PIN, cổng lệnh | `packages/shared/src/remote*.ts` | Chỉ dùng WebCrypto (`crypto.subtle`) nên **cùng một mã** chạy ở main (Node) và trên điện thoại. Test ở `packages/core/src/guard/remote*.test.ts` |
| Tải + kiểm hash + chạy `cloudflared`, đọc URL | `packages/core/src/remote/cloudflared.ts` | Hàm thuần: parse dòng log, chọn asset theo nền tảng |
| Server HTTP + WebSocket, phiên, cầu nối terminal | `apps/desktop/src/main/remote/` | Dùng `ws` (đã có trong `apps/desktop/package.json`) |
| Lưu thiết bị, key desktop, token tunnel | vault meta (JSON + blob mã hoá DEK) | Không cần migration schema |
| Trang Cài đặt 📱 Điều khiển từ xa, hộp duyệt ghép, banner | renderer | QR vẽ SVG bằng thư viện nhỏ (cần thêm dependency) |
| Trang web điện thoại | `apps/desktop/src/remote-web/` | Entry Vite riêng, mobile-first, xterm.js, CSP chặt, giao diện Neon |

## 8. Các giai đoạn

1. ✅ **Giao thức + mật mã thuần + test** (shared/core).
2. ✅ **Main: server + `cloudflared` + thiết bị trong vault + IPC + chống ngủ.** Chi tiết ở §8a.
3. ✅ **Desktop UI**: trang 📱, QR, hộp duyệt mã 6 số, danh sách thiết bị, chỉ báo "đang điều khiển"
   ở thanh trạng thái, quyền theo host. Chi tiết ở §8b. (Dấu 📱 trên tab của phiên do điện thoại mở
   chuyển sang giai đoạn 4, vì cầu nối terminal làm ở đó.)
4. ✅ **Trang web điện thoại**: ghép, PIN, danh sách host, terminal, ô lệnh + xác nhận, tunnel, báo động,
   tab 📱 ở desktop cho phiên do điện thoại mở. Chi tiết ở §8c.
5. 🟡 USER-GUIDE (§14F) + CHANGELOG (mục 0.8.0) đã viết. **Còn**: thử thật trên điện thoại + trong app
   thật. (i18n ×3 và harness chụp ảnh đã làm cùng giai đoạn 3–4.)

### 8a. Giai đoạn 2 — đã làm gì, ở đâu

| Phần | File |
|---|---|
| Định dạng tin nhắn, kiểm đầu vào, link QR, hàm phía điện thoại (`buildPairMessage`, `buildAuthMessage`, `verifyHello`) | `packages/shared/src/remoteWire.ts` |
| Cấu hình (`normalizeRemoteSettings`), DTO cho IPC, `remoteVisibleHosts` | `packages/shared/src/remote.ts` |
| Bộ máy trạng thái phía desktop: chào → ghép / đăng nhập → PIN → phiên, hạn phiên, thu hồi | `packages/core/src/remote/gateway.ts` |
| Băm PIN (scrypt), danh sách thiết bị (JSON mã hoá DEK), bản `cloudflared` ghim + hash, tải có kiểm hash | `packages/core/src/remote/{pin,devices,cloudflared,download}.ts` |
| Lưu trong vault: `remote_identity_pub` (thường), `remote_identity_key` / `remote_devices` / `remote_tunnel_token` (mã hoá DEK) | `VaultService.getRemote*` / `setRemote*` |
| HTTP + WebSocket loopback (Host/Origin, trần kết nối, ping 25 s) | `apps/desktop/src/main/remote/server.ts` |
| Tải/kiểm hash/chạy `cloudflared`, tự kiểm `/healthz` qua tunnel | `apps/desktop/src/main/remote/cloudflaredRunner.ts` |
| Điều phối + IPC (`remote:*`), hỏi duyệt ở cửa sổ chính, `powerSaveBlocker`, sự kiện nguồn `remote` | `apps/desktop/src/main/ipc/remote.ts` |

Thao tác điện thoại gọi được ở giai đoạn này: `ping`, `status`, `hosts.list` (chỉ host không `hidden`).
Terminal, ô lệnh, tunnel, báo động thêm ở giai đoạn 4 cùng trang web.

Đã kiểm:
- Test: `gateway.test.ts` (điện thoại giả dùng đúng mã của `remoteWire.ts`: ghép, QR dùng một lần, 5 lần
  sai mac huỷ lời mời, duyệt/từ chối/hết giờ/điện thoại bỏ đi, chữ ký giả, PIN khoá 15 phút rồi thu hồi,
  phát lại khung, hết hạn phiên, thu hồi ngắt phiên), `remoteParts.test.ts`, `guard/remoteWire.test.ts`.
- Chạy thật end-to-end bằng script trong `apps/desktop/_harness/remote/` (gitignore): tải `cloudflared`
  đúng hash → quick tunnel → `/healthz` qua tunnel → Origin lạ bị 403 → ghép → đăng nhập → đặt PIN →
  `hosts.list` → `bye` → dừng thì không còn tiến trình `cloudflared`.
- CHƯA chạy qua `ipc/remote.ts` trong app thật (chưa có UI — giai đoạn 3).

Bài học khi chạy thật:
- **macOS**: bảng "SHA256 Checksums" trong release notes là hash của file `cloudflared` BÊN TRONG `.tgz`;
  digest của GitHub là hash của chính `.tgz`. Ghim cả hai (`archiveSha256` lúc tải, `sha256` mỗi lần chạy).
- **Quick tunnel bị giới hạn tần suất**: bật lại sau vài phút thì có thể nhận
  `quick tunnel provisioning failed with status 429` → mã lỗi riêng `rate-limited` để giao diện bảo "đợi vài phút".
- Từ lúc có địa chỉ tới lúc `/healthz` qua tunnel trả lời mất ~6–7 giây (DNS của tên mới) → hạn kiểm 90 giây.
- Server chấp nhận `Host` là loopback HOẶC đúng host công khai. Chưa ghi lại cloudflared gửi vào `Host` nào
  (chạy thật thì cả `/healthz` lẫn WebSocket đều qua) — đo nếu sau này siết lại chỉ còn một loại.

### 8b. Giai đoạn 3 — đã làm gì, ở đâu

| Phần | File |
|---|---|
| Trang 📱 (tab công cụ `remote`): bật/tắt, trạng thái từng pha + tiến độ tải, lỗi theo từng `RemoteErrorCode`, địa chỉ, vân tay, phiên đang mở + Ngắt ngay, QR + đếm ngược, thiết bị + thu hồi, đường hầm nhanh/cố định + token + cổng + đường dẫn `cloudflared`, quyền theo host | `apps/desktop/src/renderer/src/components/RemotePanel.tsx` |
| Hộp duyệt ghép (mã 6 số, vân tay điện thoại, tự từ chối khi hết hạn; nút mặc định là Từ chối) | `components/RemotePairPrompt.tsx`, nối vào hàng đợi `PromptsHost.tsx` |
| "📱 <tên> đang điều khiển" + Ngắt ngay | `components/StatusBar.tsx` (có ở cả ba theme) |
| Câu trạng thái/lỗi dùng chung | `renderer/src/lib/remoteView.ts` |
| Ma trận QR → một `path` SVG | `renderer/src/lib/qrShape.ts` (thư viện `uqr`, MIT, không phụ thuộc) |
| Định dạng vân tay (nhóm 4 ký tự) và mã 6 số (`482 913`) — **trang điện thoại phải dùng đúng hai hàm này** | `packages/shared/src/remote.ts` (`formatRemoteFingerprint`, `formatRemoteSas`) |

Đăng ký công cụ: `stores/tabs.ts`, `ToolTabView.tsx`, `TabsBar.tsx`, `lib/toolCatalog.ts`, `lib/toolArt.ts`,
lệnh palette `open-remote`. Khoá i18n `remote.*`, `menu.remote`, `features.dRemote` cho cả 3 ngôn ngữ.

Đã kiểm:
- QR giải được bằng một bộ giải mã thật (jsQR): 43/43 liên kết từ chính `path` SVG; ca đối chứng (bỏ bớt
  ô) ra 0/43. Giải được cả trên **ảnh chụp Chromium** ở theme Dark/Neon/Light và bề ngang hẹp, với liên
  kết dài như thật (~130 ký tự → 53×53 ô kể cả viền 4 ô, vẽ ở 208 px).
- Ảnh chụp harness (`apps/desktop/_harness/remote/panel.*`, gitignore) với component thật + CSS đã build:
  sẵn sàng / lỗi `rate-limited` ở chế độ cố định / đang tải; vi/en/ja; hộp duyệt ở 3 theme.
- CHƯA chạy trong app thật: chưa bấm Bật qua IPC thật, chưa thấy hộp duyệt bật lên từ một lần ghép thật
  (cần trang điện thoại của giai đoạn 4 mới ghép được qua giao diện).

### 8c. Giai đoạn 4 — đã làm gì, ở đâu

| Phần | File |
|---|---|
| Hằng số, DTO, parser đối số (trả `null` khi sai), phím cho phép, kiểm lệnh một dòng, phím gửi lệnh | `packages/shared/src/remoteOps.ts` |
| Hub terminal: cách ly theo thiết bị (id của thiết bị khác lỗi y như không tồn tại), backlog 200k cắt ở đầu dòng, gom output 30 ms / tối đa 64k mỗi lần, tối đa 6 phiên mỗi thiết bị, huỷ lệnh mở đang chờ khi thu hồi; `decideRemoteCommand` | `packages/core/src/remote/terminalHub.ts` |
| Các thao tác `hosts.*`, `term.*`, `tunnels.*`, `alarms.list`; mỗi lần gọi đọc lại quyền của host; ghi Trung tâm thông báo | `apps/desktop/src/main/remote/ops.ts` |
| Mở SSH không người trực: thiếu mật khẩu/bí mật login → lỗi `needs-*` thay vì hỏi; chỉ nhận host key đã biết và khớp | `ipc/connection.ts` (`NeedsDesktopError`, `makeKnownHostVerifier`), `ipc/terminal.ts` (`openRemoteSsh`…), `ipc/tunnels.ts` (`startTunnelUnattended`) |
| Tab 📱 ở desktop: thêm ở nền, giữ đúng cỡ điện thoại (desktop không đổi cỡ PTY), badge thiết bị + cỡ | `stores/tabs.ts` (`applyRemoteTerminal`), `TerminalPane.tsx`, `TabsBar.tsx`, khoá `remote.tab.*` |
| Trang điện thoại (React + Tailwind + xterm, build riêng ra `out/remote-web`, server nạp vào bộ nhớ, CSP chặt) | `apps/desktop/src/remote-web/`, `vite.remote.config.ts`, `tsconfig.remote.json`, `main/remote/server.ts` |

Vòng đời terminal: kết nối đóng/bị ngắt → chỉ tách, phiên vẫn chạy thành tab desktop để điện thoại nối
lại; thu hồi thiết bị → đóng mọi phiên của nó; tắt tính năng → đóng tất cả; host bị ẩn khi lưu cài đặt
→ đóng phiên tới host đó. `term.status`/`term.exit` tới mọi kết nối của thiết bị chủ (danh sách phiên
đúng cả với phiên không xem); `term.data` chỉ tới kết nối đang xem.

Đã kiểm:
- Test core (`remoteOps.test.ts`, `terminalHub.test.ts`) + full suite xanh; `pnpm typecheck`, `pnpm build` xanh.
- Harness e2e (`apps/desktop/_harness/remote/e2e.*`, gitignore): trang **đã build** chạy trong cửa sổ
  Electron 390×844, nói chuyện với gateway + server HTTP/WS **thật** + hub terminal thật; chỉ host /
  shell / tunnel / báo động là giả. Đi hết: ghép (mã 6 số khớp hai phía, fragment bị xoá khỏi URL) →
  đặt PIN → host → mở terminal → lệnh chỉ-đọc chạy thẳng → lệnh đổi trạng thái trên host production
  bắt gõ lại tên (sai hoa/thường vẫn khoá nút) → phiên thứ hai ở mức "Hỏi lại" → tunnel bật → báo động
  mới có badge → nạp lại trang: hỏi PIN, PIN sai báo còn 9 lần, PIN đúng nối lại phiên cũ kèm backlog →
  phiên thoát phía máy → bị ngắt. vi/en/ja, **0 lỗi console/CSP**. Cỡ PTY đúng ngay từ lần mở (không
  phải đổi cỡ ngay sau đó).
- CHƯA chạy trong app thật (SSH thật, tab 📱 thật, Trung tâm thông báo thật), CHƯA thử trên điện thoại
  thật (Safari/Chrome di động, bàn phím ảo, qua Cloudflare).
- Lý do xác nhận lệnh: lệnh chỉ-đọc chưa tự chạy được (lệnh lạ, đụng file nhạy cảm…) mang lý do dạng
  mã (`McpApprovalReason`, `packages/shared/src/mcpReason.ts`), điện thoại dịch theo ngôn ngữ của nó
  (e2e có bước `curl` kiểm câu vi/en/ja). Lệnh GHI (`systemctl restart`…) vẫn mang câu của
  `isReadOnlyCommand` — chỉ có tiếng Việt (xem §9).

## 9. Để sau

- Trang điện thoại phục vụ từ origin cố định độc lập (vd. GitHub Pages của repo) → ghép một lần dùng
  mãi cả ở chế độ nhanh, và Cloudflare không còn thay được mã trang.
- WebAuthn (vân tay/Face ID) thay PIN.
- Push notification khi có báo động.
- **Thử thật chế độ Cố định** (code + UI đã có, CHƯA chạy với tài khoản Cloudflare nào; chờ mua domain riêng):
  - Domain phải nằm **toàn bộ** trên Cloudflare (gói Free = chỉ full setup). Không CNAME thẳng từ nhà
    DNS khác về `<UUID>.cfargotunnel.com` được: địa chỉ đó chỉ chuyển traffic cho bản ghi trong cùng
    tài khoản Cloudflare; giữ DNS cũ mà chỉ đưa một subdomain qua (partial/CNAME setup) cần gói
    Business/Enterprise. Cách gọn nhất: một domain rẻ dùng riêng cho việc này (mua ở Cloudflare
    Registrar thì khỏi đổi nameserver), domain chính không bị đụng.
  - Các bước: Zero Trust → Networks → Tunnels → Create (Cloudflared) → chỉ chép token (không chạy lệnh
    cài service — app tự chạy `cloudflared`) → Public Hostname `remote.example.com`, HTTP
    `127.0.0.1:<cổng trong app>` → trong app: Cố định + địa chỉ `https://remote.example.com` + token → Lưu → Bật
    → ghép lại điện thoại.
  - Cần đo khi thử: `Host` cloudflared gửi vào (server chỉ nhận loopback hoặc đúng host công khai),
    `/healthz` qua đường hầm cố định, ghép một lần còn dùng được sau khi khởi động lại app.
  - Nếu thêm Cloudflare Access trước trang: phải Bypass `/healthz` (app tự gọi thử lúc bật); chưa thử
    WebSocket qua Access.
- Snippet trên điện thoại (chọn snippet → đi qua cùng cổng xác nhận như ô lệnh).
- Dịch lý do của bộ lọc lệnh ghi `isReadOnlyCommand` (`ai/readonlyGuard.ts`, ~6 loại câu): hiện trên ô
  xác nhận của điện thoại khi gõ lệnh ghi, và ở bước "bị chặn" của AI chẩn đoán (F48). Lý do của
  `classifyMcpCommand` (hộp duyệt MCP + lệnh chỉ-đọc trên điện thoại) đã dịch đủ 3 ngôn ngữ.
