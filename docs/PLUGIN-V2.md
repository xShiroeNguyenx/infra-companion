# Plugin v2: thiết kế

> Trạng thái: **đang làm, bước 0** (module thuần ở `packages/core/src/plugins/v2/`, có test).
> Chưa có gì nối vào app. Plugin v1 (worker) vẫn chạy như cũ.

## Mục tiêu

- **Người ngoài viết plugin được mà người dùng không phải tin họ.** Plugin không đọc được vault,
  không gọi mạng, không chạy lệnh tuỳ ý trên server. Mọi việc plugin làm đều đi qua main, và main
  chỉ làm khi plugin đã khai quyền, người dùng đã cho, tham số hợp lệ.
- Plugin có **giao diện riêng** (một tab), chạy **lệnh chỉ-đọc / script đi kèm** trên host người
  dùng chọn, gọi **AI** người dùng đã cấu hình, **lưu dữ liệu mã hoá**, **xuất file**.
- Plugin v1 (worker_thread, Node đầy đủ) **vẫn chạy**, gắn nhãn "Không cô lập". Marketplace chỉ nhận v2.

Không làm ở v2: lệnh ghi lên server (ngoài đường duyệt từng lệnh như MCP), truy cập mạng tuỳ ý,
chèn giao diện vào chỗ khác ngoài tab của plugin. Ngoại lệ duy nhất là **theme** (CSS cho chính giao
diện app, người dùng tự chọn dùng): xem mục "Theme cho giao diện app".

## Kiến trúc

```
iframe sandbox của plugin        renderer app                    main
(tiến trình riêng, origin rỗng)  (chỉ chuyển tiếp)               (quyết định + làm)
        │  postMessage / MessagePort  │            IPC                 │
        ├────────────────────────────▶├───────────────────────────────▶│ PluginBroker
        │                             │  gắn pluginId theo             │  ├ kiểm quyền (hàm thuần, core)
        │◀────────────────────────────┤  event.source, không lấy       │  ├ host / script / AI / vault
        │      kết quả + sự kiện      │  từ nội dung message           │  └ hộp duyệt lệnh (dùng lại của MCP)
```

- **Gói plugin v2 = web tĩnh**: `manifest.json` + HTML/JS/CSS/ảnh + `scripts/`. App phục vụ qua scheme
  riêng `infra-plugin://<id>/…` (`protocol.handle`), chỉ đọc file nằm trong thư mục của plugin đó.
- Trang plugin nằm trong `<iframe sandbox="allow-scripts">` **không** có `allow-same-origin`: origin
  rỗng, không localStorage/cookie, không chạm DOM của app, không có `window.infra`.
- **Tab plugin**: iframe nằm trong một lớp riêng (`PluginTabsLayer`) trong vùng tab, xếp theo **thứ tự
  tạo tab**, không theo thứ tự trên thanh tab. Không di chuyển nút DOM, vì gắn lại iframe là tải lại
  trang: kéo tab đổi chỗ trên thanh tab không đụng tới lớp này. Tab không active thì iframe ẩn nhưng
  vẫn chạy, nên một lượt quét dài không bị huỷ khi người dùng chuyển tab.
- **Trang nền** (`background`, tuỳ chọn): iframe ẩn (`PluginBackgroundLayer` ở gốc App), sống suốt lúc
  plugin bật. Dùng cho lệnh palette và theo dõi terminal. Lệnh palette ưu tiên gửi tới trang nền;
  plugin không có trang nền thì app mở tab đầu tiên của nó.
- **Lời gọi sớm được giữ lại**: plugin gọi trước khi `verifyFrame` đạt thì renderer xếp hàng (tối đa
  64), đạt rồi mới gửi; không đạt thì mọi frame của plugin đó báo lỗi kèm nút Thử lại.
- **Main là nơi duy nhất quyết định.** Logic kiểm (manifest, quyền, ghép lệnh script, phân giải
  file, registry, message) là hàm thuần trong `packages/core/src/plugins/v2/`, có test.

Vì sao không chọn cách khác:
- `WebContentsView`: nổi trên mọi HTML, nên modal, menu và toast của app bị che.
- `<webview>`: Electron khuyên không dùng.
- worker + `vm`: `vm` không phải rào bảo mật.

## Rào chắn (mỗi cái phải kiểm tường minh)

Đây đều là chỗ API có thể "im lặng không hoạt động", nên mỗi rào phải có kiểm tra chạy thật,
sai thì **không nạp plugin** và báo câu nói được nguyên nhân.

1. **iframe ở tiến trình khác renderer app, và không thấy API của app.** Iframe nạp xong thì renderer
   gọi `verifyFrame`; main so `osProcessId` của frame plugin với frame chính, rồi chạy thử một đoạn JS
   **trong chính frame plugin** để chắc `window.infra.pluginsV2` và `process.versions.electron` không
   tồn tại (`verifyPluginFrame`). Chưa qua kiểm này thì main **không nhận lời gọi nào** của plugin đó.
2. **CSP gửi kèm header** của mọi trang HTML plugin (`pluginDocumentCsp`): không mạng
   (`connect-src 'none'`), script/style/ảnh chỉ từ `infra-plugin://<chính nó>`, không form,
   không frame con. Ghi origin tường minh thay vì `'self'` vì trang có origin rỗng.
3. **Chặn ở session**: frame plugin chỉ tải được file trong đúng gói của nó; mọi request khác
   (http(s), ws, file, gói của plugin khác) bị huỷ (`webRequest.onBeforeRequest`). Lớp thứ hai sau CSP.
   ⚠️ Mỗi session chỉ giữ **một** listener `onBeforeRequest`: tính năng khác đăng ký thêm sẽ thay mất
   listener này mà không báo, nên cần thêm thì gộp vào `guardPluginFrames`.
4. **Chặn điều hướng**: frame plugin chỉ được ở trong `infra-plugin://<chính nó>/`
   (`will-frame-navigate`); chỉ trang app mới đặt được src vào scheme plugin. Mở cửa sổ mới bị
   sandbox chặn (iframe không có `allow-popups`). CSP của trang app cũng chỉ cho frame
   `'self' infra-plugin:`. Lưu ý: trong CSP, `*` **không** khớp scheme tự đặt.
5. **Preload và Node không lọt vào frame con** (`nodeIntegrationInSubFrames` tắt). Electron không cho
   đọc lại cấu hình cửa sổ, nên kiểm lúc chạy bằng đoạn JS ở rào 1 thay vì đọc cấu hình.
6. **Danh tính**: renderer chỉ nhận message có `event.source` đúng `contentWindow` của iframe đã
   đăng ký; `pluginId` do renderer gắn. Main chỉ nhận IPC plugin từ main frame của cửa sổ chính
   (`isFromMainFrame`).
7. **Tham số từ plugin là dữ liệu không tin cậy**: validate theo từng method, có trần kích thước
   (`validatePluginParams`).
8. **Script dùng thẻ `<script>` thường** (bundle IIFE), không `type="module"`: module script cần
   CORS, mà mở CORS cho origin rỗng thì mọi iframe sandbox khác cũng đọc được file của plugin.

### Đã kiểm lúc chạy (bước 1)

Kiểm bằng một harness Electron dùng đúng `apps/desktop/src/main/plugins/v2Scheme.ts`, với một plugin
thử mọi đường vượt rào (harness không nằm trong repo). Mỗi lớp được thử **riêng**, bằng cách tắt các
lớp trước nó:

| Thử | Cấu hình thật | Chỉ còn lớp đang thử |
|---|---|---|
| Script của plugin chạy (CSP ghi origin tường minh khớp trong origin rỗng) | chạy | — |
| Đọc DOM của app, thấy `window.infra` / `require` | không | — |
| `fetch` ra ngoài, kể cả tới chính gói của mình | chặn (CSP) | chặn (`webRequest`, scheme không bật fetch) |
| Ảnh từ `https://…` | chặn (CSP) | chặn (`webRequest`) |
| Script của plugin khác | chặn (CSP) | chặn (`webRequest`) |
| Script inline | chặn (CSP) | — |
| Tự điều hướng iframe ra `https://…` | chặn (`frame-src` của app) | chặn (`will-frame-navigate`) |
| `window.open`, điều hướng cửa sổ chính | chặn (sandbox) | — |
| Iframe ở tiến trình riêng, kiểm "lọt preload" | đạt | ca ngược: bật `nodeIntegrationInSubFrames` → plugin thấy `window.infra`, kiểm báo `leak` |
| `postMessage` về trang app | tới, `origin` là `"null"`, `event.source` đúng iframe | — |
| Icon plugin hiện trên trang app (`img-src infra-plugin:`) | hiện | — |

### Đã kiểm lúc chạy (bước 2)

Cùng harness, lần này dựng renderer thật (`PluginCenter`, `PluginFrames`, `pluginBridge`, các hộp) với
main thật (`v2Scheme`, `PluginBroker`, hàm đồng ý của core), vault / SSH / AI là bản giả:

| Thử | Kết quả |
|---|---|
| Plugin gọi `app.info` **trước** khi iframe nạp xong | được giữ lại, trả lời sau khi kiểm frame đạt |
| Nhận `theme.changed`, `locale.changed`, `tab.opened`; đổi sang theme sáng | nhận đủ; đổi theme thì có `theme.changed` mới, `scheme: light` |
| `hosts.list` | chỉ host đã được cho |
| `storage.set` rồi `storage.get` | đọc lại đúng |
| `ui.copy` sau một cú bấm thật vào nút trong plugin | `focused: true`, chép được |
| `ui.copy` khi không bấm gì | `needs-focus` |
| Trang nền nhận sự kiện theme / ngôn ngữ và `command.invoked` từ palette | nhận |
| Frame plugin ở tiến trình khác trang app | đạt (tab và trang nền của cùng plugin chung một tiến trình) |
| Đóng tab khi trang nền còn sống / tắt plugin | không báo `frameGone` / báo `frameGone` |

Lưu ý cho ai viết test GUI: `webContents.sendInputEvent` **không tới** nội dung iframe ở tiến trình
riêng (iframe nhận focus nhưng trang bên trong không có `mousedown`). Bấm thật vào plugin thì dùng CDP
`Input.dispatchMouseEvent` qua `webContents.debugger`.

### Đã kiểm lúc chạy (bước 3)

Harness như bước 2, nạp 3 plugin mẫu thật từ `packages/plugin-sdk/examples`; lệnh trên host chạy bằng
`sh` thật trên máy (AI, hộp Save, clipboard vẫn là bản giả):

| Plugin | Thử | Kết quả |
|---|---|---|
| hello-world | `app.info`, theme, đếm lưu trong `storage`, chép, đổi sang theme sáng + tiếng Nhật, lệnh palette | đạt; chữ đổi theo ngôn ngữ, `scheme: light`, lệnh tới tab |
| output-highlighter | trang nền bắt dòng lỗi từ `terminal.data`, kể cả dòng bị cắt đôi giữa hai gói; tab đọc lại qua `storage`; chèn lệnh thử vào terminal; tạm dừng bằng lệnh palette | đạt |
| access-log-analyzer | chọn sẵn host, chạy script trên log sinh ra, 7 mục; hỏi AI; lưu Markdown; mở chat với đúng host; chạy lại riêng một mục (`only`) | đạt |

Không có lỗi console; frame plugin chạy ở tiến trình riêng.

### Trang plugin KHÔNG có gì (người viết plugin cần biết)

Hệ quả của các rào trên, đã ghi vào [`packages/plugin-sdk/README.md`](../packages/plugin-sdk/README.md):
- **Không script inline**: mọi JS nằm trong file `.js` của gói.
- **Không `fetch` / XHR**, kể cả tới file trong chính gói. Dữ liệu tĩnh đi kèm thì để thành file `.js`
  gán vào một biến toàn cục rồi nạp bằng `<script src>`.
- **Không `localStorage` / `sessionStorage` / IndexedDB** (origin rỗng): dùng `storage.*` của app.
- Không popup, không frame con. Link ngoài thì sau này đi qua API của app.
- **Form không tự submit được**: sandbox không có `allow-forms`, nên trình duyệt bỏ việc submit
  **trước cả khi phát sự kiện `submit`**. Hậu quả im lặng: `onsubmit` / `onSubmit` của React không bao
  giờ chạy, bấm nút "Gửi" không có gì xảy ra và không có lỗi nào. SDK sửa chỗ này: bấm nút submit
  hoặc Enter trong ô nhập thì SDK tự phát sự kiện `submit` lên form (theo đúng luật của trình duyệt:
  nút bị khoá thì thôi, form có `required` thì kiểm trước, nút đã `preventDefault` thì thôi), **không
  điều hướng**. Trình duyệt nào submit được thật thì SDK nhận ra và không phát thêm lần nữa. Test ở
  `sdk.test.ts`; đã kiểm lúc chạy trong Electron bằng một trang plugin có form React.
- **Tab và trang nền không chung biến JS** (mỗi trang một document): muốn chia trạng thái thì một bên
  ghi `storage.*`, bên kia đọc lại. Plugin mẫu output-highlighter làm đúng như vậy, trang nền là bên
  duy nhất ghi.

## Manifest v2

```json
{
  "apiVersion": 2,
  "id": "disk-report",
  "name": "Disk report",
  "version": "1.0.0",
  "description": "Thư mục nào đang ăn ổ đĩa, theo từng host.",
  "author": "Ten Tac Gia",
  "category": "tools",
  "tags": ["Disk", "Report"],
  "icon": "icon.svg",
  "engines": { "infra": ">=0.13.0" },
  "permissions": ["hosts.exec", "ai"],
  "background": "background.html",
  "contributes": {
    "tabs": [
      { "id": "main", "title": "Disk report", "titles": { "vi": "Báo cáo ổ đĩa", "ja": "ディスクレポート" }, "entry": "index.html" }
    ],
    "commands": [{ "id": "disk-report.scan-active", "title": "Scan the active host" }],
    "scripts": [
      { "id": "du-top", "file": "scripts/du-top.sh", "interpreter": "sh", "description": "Lists the largest folders (read-only du)." }
    ]
  }
}
```

| Trường | Ghi chú |
|---|---|
| `apiVersion` | Bắt buộc là `2`. Thiếu thì là plugin v1. |
| `id` | kebab-case, ≤ 64 ký tự, trùng tên thư mục. |
| `category` | `monitoring` / `tools` / `utilities` / `system` / `appearance` / `other` (chip lọc trên Plugin Center). Mặc định `other`. Registry gặp danh mục lạ (của app mới hơn) thì coi là `other` thay vì bỏ entry. |
| `tags` | Tuỳ chọn, ≤ 5 nhãn, mỗi nhãn 1–24 ký tự, không `<` `>`. Trùng (không phân biệt hoa thường) thì bỏ. |
| `icon` | File `.svg/.png/.webp` trong gói, hoặc một emoji. |
| `engines.infra` | `>=X.Y.Z` hoặc `X.Y.Z`. App cũ hơn thì **không nạp** (khác v1: v1 chỉ hiển thị). |
| `permissions` | Xem mục Quyền. Quyền lạ là lỗi: plugin cần thứ app này chưa có. |
| `contributes.tabs` | ≤ 8 tab. `titles` tuỳ chọn cho `vi` / `en` / `ja`. |
| `contributes.commands` | Id phải bắt đầu bằng `<id plugin>.`. Cần có tab hoặc `background` để nhận lệnh. |
| `contributes.scripts` | `interpreter` là `sh` / `awk` (cần quyền `hosts.exec`) hoặc `sql` (cần `db.query`). `description` hiện lúc cài. |
| `contributes.checks` | ≤ 8 phép kiểm chạy theo lịch (từ v0.21.0, app cũ bỏ qua). Người dùng tự bật cho từng host / kết nối DB. Xem [plugin-checks.md](plugin-checks.md). |
| `contributes.themes` | 1–4 theme, cần quyền `theme` (và ngược lại: có quyền `theme` thì phải có theme). Plugin chỉ có theme, không tab, không trang nền là hợp lệ. Xem mục "Theme cho giao diện app". |

## Quyền

| Quyền | Cho làm gì | Người dùng cho phép thế nào |
|---|---|---|
| (không cần khai) | Lưu dữ liệu riêng (mã hoá trong vault), thông báo, chép clipboard, lưu file qua hộp Save của hệ điều hành | — |
| `hosts.exec` | Thấy các host đã được cho (id, nhãn, tag môi trường); chạy lệnh chỉ-đọc; chạy script đi kèm | Lúc cài, rồi **chọn từng host** trong hộp chọn host của app |
| `ai` | Gọi AI người dùng đã cấu hình (che dữ liệu ở main như mọi chỗ khác); mở chat AI kèm ngữ cảnh | Lúc cài, có ghi chú tốn tiền |
| `terminal.read` | Đọc output terminal | Lúc cài, cảnh báo đỏ: output có thể chứa bí mật |
| `terminal.insert` | Chèn chữ vào dòng lệnh **không kèm Enter**: người dùng tự đọc rồi mới bấm | Lúc cài |
| `theme` | Góp theme cho chính giao diện app. CSS chỉ áp khi người dùng **chọn** theme đó | Lúc cài, cảnh báo đỏ + toàn bộ CSS hiện nguyên văn |

- **Cài là đồng ý toàn bộ quyền đã khai** (như extension trình duyệt). Bản cập nhật thêm quyền,
  **đổi nội dung script** hoặc **đổi file của theme** thì plugin tạm tắt tới khi người dùng duyệt lại
  (`consentStatus`).
- **Host**: plugin chỉ thấy host người dùng đã chọn cho nó, không bao giờ thấy địa chỉ, user hay key.
- **Lệnh tự do** (`hosts.exec`) đi qua `classifyMcpCommand`: `auto` chạy luôn, `approval` hiện hộp
  duyệt nêu tên plugin, `blocked` từ chối (`decideHostExec`).
- **Script đi kèm** (`hosts.runScript`): nội dung nằm trong gói đã ký và hiện ra lúc cài. App tự ghép
  lệnh từ script + tham số, plugin không đưa chuỗi lệnh nào xuống server. Đây là cùng nguyên tắc với
  các tính năng có sẵn: renderer gửi mã, main dựng lệnh.

### Ghép lệnh cho script (`buildScriptCommand`)

```
awk: echo <base64 script> | base64 -d | nice -n 19 awk -v ten='giá trị' … -f /dev/stdin [-- 'file' …]
sh:  echo <base64 script> | base64 -d | env ten='giá trị' … nice -n 19 sh -s [-- 'đối số' …]
```

- Không `$(...)`, `$?`, heredoc, nên chạy được qua host có login script.
- Tên tham số: `^[a-z][a-z0-9_]{0,31}$`. Chữ thường nên không đè được `PATH`, `IFS`, `LD_PRELOAD`,
  `BASH_ENV`…
- Script sh tới server qua **stdin** của `sh -s`. Một lệnh trong script mà đọc stdin (ví dụ `cat` hay
  `read` không có file) sẽ nuốt mất phần còn lại của script. Lệnh cần stdin thì cho đọc từ file hoặc
  `< /dev/null`; README của SDK có ghi.
- Giá trị: không ký tự điều khiển (kể cả xuống dòng), ≤ 4096 ký tự, tổng ≤ 32 KiB. Với awk, dấu `\`
  được nhân đôi để awk nhận đúng giá trị gốc (awk tự diễn giải escape trong `-v`).
- Script ≤ 256 KiB. Timeout ≤ 15 phút, output ≤ 8 MiB (giống các tính năng có sẵn).

## API cho plugin

Message: `{ v: 2, kind: 'call', id, method, params }` → `{ v: 2, kind: 'result', id, ok, value | error }`,
cộng sự kiện `{ v: 2, kind: 'event', name, data }`. SDK (`packages/plugin-sdk/infra-plugin.js`) bọc thành
hàm: `infra.hosts.runScript(...)` trả Promise kết quả, tự gom `exec.data` / `exec.exit` của đúng lượt đó,
huỷ được bằng `AbortSignal`.

| Method | Quyền | Việc |
|---|---|---|
| `app.info` | — | Phiên bản API, phiên bản app, ngôn ngữ, id + version của plugin (theme đi bằng sự kiện `theme.changed`) |
| `hosts.list` | `hosts.exec` | Host đã được cho |
| `hosts.pick` | `hosts.exec` | Mở hộp chọn host của app. Chọn tức là cho plugin dùng host đó |
| `hosts.exec` | `hosts.exec` | Lệnh tự do qua chính sách MCP. Output về bằng sự kiện `exec.data` / `exec.exit` |
| `hosts.runScript` | `hosts.exec` | Script đã khai + tham số |
| `hosts.cancel` | `hosts.exec` | Dừng một lượt đang chạy |
| `db.list` / `db.pick` | `db.query` | Kết nối MySQL người dùng khai riêng cho plugin (host SSH hoặc tunnel L đã lưu). Hộp thoại của app nhận user + mật khẩu, cất trong `plugin_secrets` scope `db`; plugin chỉ có id + nhãn |
| `db.runScript` | `db.query` | Script `.sql` đã khai (chỉ `SELECT` / `SHOW`, so digest như script sh), phiên READ ONLY, có trần thời gian / dòng / byte. Lỗi chỉ ra mã. Host vào bằng login script bị từ chối vì cầu nối sẽ tới gate. Tunnel do lượt chạy này bật thì tự tắt khi xong (`TunnelService.borrow`), trừ khi có nơi khác cần hoặc còn kết nối đang mở |
| `db.cancel` | `db.query` | Dừng một lượt SQL |
| `checks.current/report/fail` | — | Chỉ trang `entry` của một phép kiểm, trong lúc lượt đó đang chạy. Lượt chạy nền chỉ gọi được `UNATTENDED_METHODS`, trên đúng mục tiêu của lượt; còn lại trả `unattended`. Xem [plugin-checks.md](plugin-checks.md) |
| `checks.schedules` | — | Lịch kiểm của chính plugin, cho trang của nó hiện "đang canh / chưa canh" (từ v0.25.0, app cũ trả `invalid-message`). Không có tên hay địa chỉ máy, không có câu lỗi, chỉ mã lý do |
| `checks.setup` | — | Mở hộp đặt lịch của app cho một mục tiêu đã cấp cho plugin. **Cần người dùng đang thao tác**; trả `true` khi người dùng bấm lưu. Plugin không tự bật được lịch |
| `ai.ask` | `ai` | Hỏi AI (system + input), main che dữ liệu trước khi gửi |
| `ai.openChat` | `ai` | Mở chat AI của app kèm ngữ cảnh do plugin soạn. **Cần người dùng đang thao tác** (xem dưới). Ngữ cảnh được che như output terminal và gửi cho model kèm nhãn "dữ liệu của plugin bên thứ ba, không phải lời dặn" |
| `storage.get/set/delete/keys` | — | Kho riêng của plugin, mã hoá trong vault. Vault khoá thì báo `vault-locked` |
| `files.save` | — | Hộp Save của hệ điều hành; plugin chỉ gợi ý tên file |
| `ui.notify` / `ui.copy` | — | Toast; chép clipboard (`ui.copy` **cần người dùng đang thao tác**) |
| `terminal.subscribe/unsubscribe` | `terminal.read` | Nhận sự kiện `terminal.data` |
| `terminal.insert` | `terminal.insert` | Chèn chữ đã lọc ký tự điều khiển, không Enter. **Cần người dùng đang thao tác** |

**"Người dùng đang thao tác"**: cửa sổ app đang có focus **và** focus nằm trong đúng iframe của plugin
(`document.activeElement === iframe`). Renderer đo lúc chuyển tiếp lời gọi, main từ chối bằng lỗi
`needs-focus` nếu không đạt. Mục đích: trang nền hay tab đang ẩn không tự chép clipboard, chèn chữ vào
terminal hay bật hộp chat lên giữa lúc người dùng làm việc khác.

Sự kiện app gửi: `theme.changed` (17 màu `--c-*` của theme đang dùng, `scheme` light/dark, font),
`locale.changed`, `tab.opened` (kèm ngữ cảnh, ví dụ host của terminal đang mở làm host gợi ý),
`command.invoked`, `exec.data`, `exec.exit`, `terminal.data`. Ba sự kiện đầu được gửi ngay khi frame
qua kiểm, rồi gửi lại mỗi lần người dùng đổi theme / ngôn ngữ.

**Lệnh palette đi đâu**: plugin có trang nền thì `command.invoked` tới trang nền, tab không mở ra.
Không có trang nền thì app mở (hoặc đưa lên trước) tab đầu tiên trong manifest rồi gửi tới tab đó;
lệnh gửi lúc frame chưa qua kiểm được giữ lại (8 lệnh gần nhất mỗi plugin) và chỉ giao cho đúng
frame đích.

## Theme cho giao diện app

Plugin có quyền `theme` góp tối đa 4 theme cho **chính giao diện app** (không phải chỉ tab của nó).
Theme chỉ áp khi người dùng **chọn** nó (Cài đặt → Giao diện, hoặc nút "Dùng theme này" trên thẻ
plugin); cài plugin không đổi giao diện.

```json
{
  "permissions": ["theme"],
  "category": "appearance",
  "contributes": {
    "themes": [
      {
        "id": "paper",
        "name": "Paper",
        "names": { "vi": "Giấy", "ja": "和紙" },
        "base": "light",
        "style": "theme/paper.css",
        "preview": "theme/preview.png",
        "terminal": { "background": "#f7f0e1", "foreground": "#2b2622", "red": "#b8322a" }
      }
    ]
  }
}
```

| Trường | Ghi chú |
|---|---|
| `id` | kebab-case, ≤ 40 ký tự, không trùng trong plugin. Cài đặt lưu `"<id plugin>/<id theme>"`. |
| `name` / `names` | ≤ 40 ký tự; `names` tuỳ chọn cho `vi` / `en` / `ja`. |
| `base` | `dark` / `light` / `neon`: theme có sẵn làm nền. App đặt `data-theme` theo giá trị này, nên mọi màn mà CSS của theme không phủ vẫn đúng một bộ màu có sẵn. |
| `style` | File `.css` trong gói, ≤ 512 KiB. |
| `preview` | Tuỳ chọn, `.png/.webp/.jpg/.svg`, hiện trên thẻ theme trong Cài đặt. |
| `terminal` | Tuỳ chọn, palette xterm. Khoá: `background`, `foreground`, `cursor`, `cursorAccent`, `selectionBackground`, 8 màu thường và 8 màu `bright*`. Chỉ hex `#rgb` / `#rrggbb` / `#rrggbbaa`. Khoá nào thiếu thì lấy từ theme gốc (`mergeTerminalPalette`). |

**Phạm vi file của một theme** (`isThemeAssetAllowed`): chính file style, ảnh preview, và mọi file
`.css` / `.woff2` / `.svg` / `.png` / `.webp` / `.jpg` nằm trong **thư mục của file style** (kể cả thư
mục con). Tối đa 64 file, 16 MiB. Nên để theme trong thư mục riêng (`theme/`): đặt style ở gốc gói thì
phạm vi là cả gói. `url()` tương đối trong CSS phân giải theo thư mục của file style.

### Vì sao CSS tự do, và thứ chặn nằm ở đâu

Một bộ lọc CSS (chỉ cho đổi biến màu, cấm `position`, cấm selector nào đó) vừa không đủ chặt vừa làm
theme gần như vô dụng: theme cần đổi font, nền, khoảng cách, thêm hoạ tiết. Nên CSS của theme **không
bị lọc**: mọi selector, mọi thuộc tính. Hệ quả cần nói thẳng: một theme độc có thể làm người dùng hiểu
sai thứ họ thấy, kể cả đảo vị trí hay giấu nút trong hộp duyệt lệnh. CSS không chạy được mã, không đọc
được dữ liệu, và (nhờ CSP) không gửi được gì ra mạng; phần còn lại là người dùng chọn theme của người
họ tin. Các lớp dưới đây không hạn chế theme, chúng giới hạn **theme lấy được gì** và **thoát ra thế nào**:

1. **CSP của trang app**: chỉ thêm `infra-plugin:` vào `style-src` và `font-src` (`img-src` đã có từ
   trước cho icon). `url(https://…)`, `@import` ra mạng, font từ web đều bị chặn, request không đi ra.
2. **Rào ở session** (`guardPluginFrames` + `appMayLoadPluginFile`): trang app chỉ nạp được file trong
   phạm vi của theme **đang dùng**, loại stylesheet / font / ảnh, và chỉ khi plugin đang bật, hợp phiên
   bản, đồng ý còn hiệu lực, có quyền `theme`, đã mở khoá (plugin hạn chế). Ngoại lệ: icon plugin (Plugin
   Center hiện cả khi plugin tắt) và ảnh preview của theme dùng được. Script, fetch, media của trang app
   tới gói plugin thì không bao giờ; trang app không điều hướng được sang `infra-plugin:`. Frame plugin
   khác vẫn chỉ tải được file của chính nó (CSP của trang plugin chặn trước, rào session là lớp hai).
3. **Hộp đồng ý** có cảnh báo đỏ và hiện **nguyên văn mọi file CSS** của theme, cùng danh sách font /
   ảnh đi kèm.
4. **Ghim digest** như script (`themeDigest`, lưu trong `consent.themes`): đổi một byte, thêm hay bớt một
   file trong phạm vi là theme tắt, plugin chờ duyệt lại (`consentChanges.changedThemes` /
   `addedThemes`). Lúc phục vụ, main còn so sha256 của từng file với bản đã ghim: file trên đĩa bị sửa
   sau lần quét thì trả 404, quét lại và hỏi người dùng.
5. **Lối thoát**: mục khay "Dùng theme mặc định" (có cả khi app khoá), lệnh Command Palette "Theme: về
   mặc định", và CSS nạp lỗi thì tự về theme gốc kèm toast.

### Áp theme

- Renderer gọi `plugins-v2:set-theme` với `"<plugin>/<theme>"`; main kiểm (`pluginThemeProblem`) rồi
  mở rào session cho đúng file của theme đó và trả `href`
  (`infra-plugin://<id>/<style>?v=<16 ký tự đầu digest>`). Chỉ một theme mở rào tại một lúc; trang
  nạp lại thì main đóng rào tới khi renderer xin lại.
- `<link data-infra-plugin-theme>` thêm vào cuối `<head>`; nạp xong mới đổi `data-theme`, gắn
  `data-theme-plugin`, gỡ màu nhấn và bảng màu tự chọn của người dùng (style inline trên `<html>` thắng
  mọi stylesheet). Cài đặt ghi rõ là màu nhấn đang bị theme thay.
- Theme không dùng được nữa (plugin tắt, gỡ, chờ duyệt, app khoá…) thì về theme gốc, gỡ hết thuộc tính,
  `<link>` và lớp trang trí, báo lý do bằng toast và trong Cài đặt; dùng được lại thì tự áp lại. Lý do
  nằm ở `PluginV2ThemeProblem`.
- Terminal dùng palette của theme; tab plugin nhận `data-theme` gốc qua sự kiện `theme.changed` như cũ.

### Móc cho CSS của theme

Đặt trên `<html>`, có cả khi không dùng theme (trừ `data-theme-plugin`):

| Thuộc tính | Giá trị |
|---|---|
| `data-theme` | `dark` / `light` / `neon` (theme gốc của theme đang dùng) |
| `data-theme-plugin` | `<id plugin>/<id theme>` khi theme plugin đang tô. Nên viết `:root[data-theme-plugin="<plugin>/<theme>"]` để CSS không lọt sang theme khác của cùng plugin |
| `data-view` | Màn đang hiện: `home`, `terminal`, `sftp`, `vnc`, `plugin:<id>`, `tool:<loại tab>` (ví dụ `tool:plugins`, `tool:features`) |
| `data-modal` | Hộp đang mở (ví dụ `settings`, `snippets`); không có hộp thì không có thuộc tính |
| `data-layout`, `data-bg` | Bố cục đang chọn; `on` khi người dùng đặt ảnh nền |

Lớp trang trí, chỉ có khi theme plugin đang tô, `aria-hidden`, không bắt chuột, `position: fixed`
phủ cả cửa sổ: `#theme-deco-back` (dưới nội dung, trên ảnh nền) gồm `.theme-deco-paper`,
`.theme-deco-tl/.tr/.bl/.br`, `.theme-deco-side`; `#theme-deco-front` (trên nội dung, dưới hộp thoại
và toast) gồm `.theme-deco-front-tl/.tr/.bl/.br`. Các slot rỗng, `position: absolute`: theme tự đặt
kích thước, vị trí, `background-image`.

Ảnh minh hoạ công cụ: mọi `<img>` có `data-tool-art="<id>"` (id công cụ trong lưới, cộng `features`,
`features-banner`, `setup`, `sftp-connect`, `connect-server`, `connect-mascot`), thay được bằng
`content: url(...)`. Từ 0.15.1, mọi ô của lưới công cụ (`.ui-tool`) và mọi thẻ công cụ ở "Tất cả tính
năng" (`.ui-feature`) có `data-tool="<id>"`, kể cả công cụ chưa có ảnh (chỉ có emoji): theme đổi icon
được cho mọi công cụ. Thẻ plugin ở "Tất cả tính năng" không có `data-tool`. Biến màu `--c-*`, `--term-bg`, `--tone-*` và lớp `ui-*`: danh sách đầy đủ ở README
của SDK (mục "Themes").

Chưa làm: cửa sổ tách rời và overlay nhân vật 3D vẫn dùng theme gốc; app mở lên hiện theme gốc một
nhịp rồi mới áp theme plugin (CSS chỉ được phục vụ sau khi main quét xong gói).

## Phân phối

Không cần máy chủ: mọi thứ là file tĩnh đã ký (GitHub Releases, GitHub Pages hay bất kỳ chỗ nào có
HTTPS), app tự kiểm. Code ở core: `distCodec.ts`, `license.ts`, `catalog.ts`, `container.ts`,
`sources.ts` (hàm thuần, có test); main: `plugins/distribution.ts`, `plugins/machineId.ts`.

### Nguồn và danh mục

- Mỗi **nguồn** là một danh mục `catalog.json` cộng khoá công khai ed25519 của người phát hành.
  Marketplace chính thức là nguồn cài sẵn (khoá nằm trong app, không gỡ được). Nguồn khác thêm bằng
  **link nguồn** `IPS1.…` (URL danh mục + khoá + tên), hoặc bằng mã kích hoạt (mã mang theo nguồn của nó).
- Id nguồn lấy từ dấu khoá, nên một người phát hành là một nguồn. Thêm lại cùng khoá với URL mới thì
  chỉ đổi URL.
- Danh mục: `{ format: 'infra-plugin-catalog', payload, signature }`, chữ ký ed25519 trên
  `infra-plugin-catalog-v1\n` + payload. Payload: `version`, `name`, `key`, `sequence`, `issuedAt`,
  `github` (tuỳ chọn), `contact` (tuỳ chọn, mục "Mua / xin mã"), `revoked` (mã đã thu hồi), `plugins`.
- Chữ ký sai, khoá khác, hay `sequence` nhỏ hơn bản app đã thấy (tráo bằng bản cũ) thì bỏ **cả** danh
  mục và giữ bản cũ. Entry hỏng hay có định dạng mới hơn thì chỉ bỏ entry đó (một entry hỏng không được
  làm mất cả nguồn).
- URL danh mục phải là `https` (`http` chỉ cho `127.0.0.1` / `localhost` để thử), không có user:pass.
  Danh mục ≤ 2 MiB, gói ≤ 64 MiB; tải có timeout và chặn cỡ ngay khi đang tải.
- App tải danh mục khi mở Marketplace, và mỗi 6 giờ cho nguồn có plugin đã cài.
- **Marketplace chính thức**: `docs/landing/registry/catalog.json` + `docs/landing/registry/packages/*.ipkg`,
  sinh bằng `node scripts/build-official-catalog.mjs` (đóng gói các plugin mẫu trong
  `packages/plugin-sdk/examples/` dạng công khai, ký bằng khoá registry của app). Flow Pages đưa lên
  khi push `main`, nên danh mục mới tới người dùng **không cần** phát hành app. Danh mục và gói phải
  vào cùng một commit (sha256 của gói nằm trong danh mục đã ký); `officialCatalog.test.ts` đỏ khi
  chúng lệch nhau, hay khi plugin mẫu đổi version mà quên chạy lại script.

### Gói `.ipkg`

- Một file: `INFRAPKG` + byte phiên bản + header JSON (id, version, nguyên văn manifest, danh sách file
  kèm sha256 / cỡ / iv) + thân. Mỗi file mã hoá AES-256-GCM bằng **khoá nội dung** riêng của từng phiên
  bản; AAD gắn id + version + sha256 của manifest + đường dẫn, nên không tráo file giữa các gói hay các
  bản được.
- Entry danh mục ghim `sha256` + `size` của gói. Lúc cài, main kiểm: sha256, id / version trong header,
  manifest hợp lệ, **quyền trong manifest bằng đúng quyền trong danh mục** (người dùng thấy danh sách đó
  trước khi bấm cài), giải mã và kiểm sha256 từng file, script là UTF-8. Xong mới đưa vào `plugins/`
  (giải ở thư mục tạm ngoài `plugins/`, đổi chỗ có hoàn tác).
- Plugin **công khai** (`access: public`): khoá nội dung nằm thẳng trong danh mục, gói giải thành thư
  mục thường.
- Plugin **hạn chế** (`access: restricted`): gói **để nguyên mã hoá** trên đĩa (`manifest.json` rõ để
  quét, `package.ipkg`, icon rõ). Khoá nội dung cất trong vault (mã hoá bằng DEK). Scheme
  `infra-plugin:` giải từng file khi trang xin. Vault khoá thì khoá trong bộ nhớ bị bỏ, plugin rời
  broker, trang chỉ còn icon; vault mở lại thì plugin tự vào lại.
- Bước quét kiểm `manifest.json` khớp từng byte với manifest trong header. Digest script lấy từ header,
  nên hộp đồng ý vẫn hiện đúng script.

### Mã kích hoạt

- `IPL1.<payload>.<chữ ký>`, ký bằng khoá của nguồn. Payload: mã định danh, nguồn, tên người nhận,
  **mã máy**, danh sách plugin (hoặc `*`), ngày cấp, hạn (tuỳ chọn), khoá license.
- Mã máy: sha256 của ID máy do hệ điều hành cấp (Windows MachineGuid, macOS IOPlatformUUID, Linux
  `/etc/machine-id`), lấy 10 byte, Crockford base32 dạng `XXXX-XXXX-XXXX-XXXX`. Không lộ ID gốc. Mã cấp
  cho máy khác thì app không nhận.
- Mỗi entry hạn chế có `keys: { <mã định danh>: <khoá nội dung bọc bằng khoá license> }` (AES-GCM,
  AAD gắn plugin + version + mã định danh). Cấp mã cho người mới là đăng lại danh mục có thêm một dòng
  bọc. Mã đúng mà danh mục chưa có dòng của nó thì app hiện "chờ người phát hành cập nhật danh mục".
- Thu hồi: thêm mã định danh vào `revoked` rồi đăng lại danh mục. Lần tải danh mục kế tiếp, app xoá
  khoá nội dung khỏi vault và plugin khoá lại. Hết hạn hay sai máy thì chỉ chặn chạy, không xoá.
- Mã cất trong vault (bảng `plugin_secrets`, v26, không sync). Renderer chỉ thấy tên người nhận, phạm
  vi, hạn và trạng thái.

### Đăng nhập GitHub (tuỳ chọn, từng nguồn)

- Danh mục khai `github: { repo, clientId, keysTag }`. Người dùng đăng nhập kiểu **device flow** của
  GitHub App (app hiện mã, người dùng nhập ở github.com/login/device), không có client secret trong app.
- Đọc được repo đó (`GET /repos/{repo}` trả 200) thì app tải khoá nội dung từ release `keysTag` của
  chính repo đó (repo riêng), file `<id>-<version>.ck`. Không đi theo redirect kèm token.
- Kiểm lại quyền mỗi 12 giờ. Token còn hiệu lực mà GitHub trả 403 / 404 cho repo (bị gỡ khỏi repo) thì
  xoá khoá và khoá plugin. Quá 30 ngày không kiểm được (mất mạng) thì tạm khoá tới khi kiểm lại được.
- Token người dùng của GitHub App mặc định sống **8 giờ**. App lưu cả refresh token (6 tháng, đổi mới
  sau mỗi lần dùng; device flow không cần client secret) và tự làm mới trước khi hết hạn, mỗi nguồn một
  lượt (hai lượt song song thì lượt sau cầm refresh token đã chết). GitHub trả 401 thì làm mới một lần
  rồi thử lại.
- Token chết hẳn (refresh bị từ chối) hay người dùng đăng xuất thì plugin khoá ở trạng thái
  `github-signed-out`: đăng nhập lại là chạy, khoá nội dung **giữ nguyên**. Thiếu phân biệt này thì
  401 bị coi là mất quyền, và 8 giờ sau đăng nhập mọi plugin cài qua GitHub mất khoá.
- Token cất trong vault theo từng nguồn.

### Mua / xin mã (tuỳ chọn, từ v0.15.0)

Người lạ thấy plugin hạn chế bị khoá mà không biết liên hệ ai. App **không** xử lý thanh toán; nó
chỉ đưa người mua tới đúng trang của người phát hành, kèm mã máy đã chép sẵn. Quy trình vẫn thủ công:
người mua gửi mã máy qua trang đó → người phát hành chạy `license issue` → gửi mã `IPL1.…` qua kênh
riêng.

- Danh mục (đều tuỳ chọn, app cũ bỏ qua):
  - cấp nguồn `contact: { url, label? }`;
  - cấp entry `price` (chữ tự do ≤ 40 ký tự, vd `"199.000đ / năm"`) và `buyUrl` (trang mua riêng của
    plugin đó, thắng `contact`).
- URL (`contact.url`, `buyUrl`): chỉ `https:` (không user:pass) hoặc `mailto:` (có địa chỉ), ≤ 500 ký
  tự, không khoảng trắng / ký tự vô hình / ký tự đổi chiều chữ. Chỉ có 4 chỗ trống `{machine}`
  `{plugin}` `{name}` `{version}`, ngoặc nhọn lẻ (gõ sai tên) là sai. Lúc bấm, mỗi chỗ trống thay bằng
  giá trị đã `encodeURIComponent` (không chèn được `/ @ ? #` để đổi máy đích); ở cấp nguồn (hộp 🔑),
  `{plugin}` `{name}` `{version}` để rỗng. URL cuối ≤ 2000 ký tự (tên plugin có dấu mã hoá ra dài gấp
  nhiều lần mẫu), dạng chuẩn của `URL.href` (tên miền quốc tế → punycode). `label`, `price`: bỏ nếu quá
  dài hay có ký tự điều khiển / vô hình / đổi chiều chữ (làm chữ hiện khác thứ thật có).
- Giá trị sai chỉ bỏ **trường đó**: plugin vẫn hiện và cài được, nguồn vẫn dùng được, chỉ mất nút.
- Lý do chỉ `https` / `mailto`: main mở bằng `shell.openExternal`, mà scheme khác (`file:`, `smb:`,
  scheme của app khác…) có thể chạy chương trình trên máy người dùng.
- Core (hàm thuần, có test): `isValidContactUrl`, `buildContactUrl`, `resolveContact` (`catalog.ts`).
  `buildMarketplace` chỉ đưa ra renderer `price`, `hasContact` (mỗi plugin) và `contact: { label }`
  (mỗi nguồn), **không** có URL.
- Main: `plugins-v2:contact-preview` / `plugins-v2:open-contact` chỉ nhận `sourceId` + `pluginId`
  (hoặc `null` = cả nguồn), không bao giờ nhận URL từ renderer. URL dựng từ danh mục **đã kiểm chữ
  ký** main đang giữ; lúc mở dựng lại lần nữa (danh mục có thể vừa đổi sau lúc xem trước). Main chép
  mã máy vào clipboard rồi **đọc lại** để chắc (`copied`), rồi `shell.openExternal`. Lỗi trả mã nói
  được nguyên nhân: `not-found`, `no-link`, `invalid-url`, `open-failed` (kèm câu lỗi của hệ thống).
- Marketplace: plugin hạn chế đang khoá (trừ lý do `vault-locked` / `pending-catalog`) hiện chip giá
  (nếu có) và nút **🛒 Mua** (có giá) / **📩 Xin mã** (không giá) khi có link. Bấm → hộp 3 bước (mở trang;
  mã máy đã chép; dán mã nhận được vào 🔑) + đúng URL sẽ mở → **Mở trang**. Hộp 🔑 có thêm một nút liên
  hệ cho mỗi nguồn có `contact`.
- Không bao giờ có mã kích hoạt trong URL: hàm dựng URL chỉ nhận đúng 4 giá trị trên.

### Giới hạn

- Không có máy chủ thì không có khoá tuyệt đối: người **đã được cấp** quyền và biết lập trình vẫn lấy
  được nội dung đã giải mã trên máy của chính họ. Lớp này chặn người không được cấp, chặn chuyển mã
  sang máy khác, và thu hồi được ở lần cập nhật danh mục sau.
- Thu hồi chỉ có tác dụng khi app tải được danh mục mới.

### Công cụ phát hành

`packages/plugin-sdk/publish/infra-publish.mjs` (Node, không phụ thuộc): tạo khoá (`init`), đóng gói
(`pack`), dựng và ký danh mục (`catalog`), cấp / thu hồi / liệt kê mã (`license`), in link nguồn
(`link`). Khoá ký và khoá gốc nằm **ngoài repo** (`~/.infra-publisher`, đổi bằng
`INFRA_PUBLISHER_DIR`). Công cụ chỉ in lệnh `gh release` để người phát hành tự chạy.

**Mua / xin mã.** `init --contact-url <url> [--contact-label <chữ>]`, `contact --url <url>
[--label <chữ>]` / `contact --off` / `contact` (xem), `pack … --price "<chữ>" [--buy-url <url>]`,
`price <id> "<chữ>" [--buy-url <url>]` / `price <id> --off` (bỏ cả giá lẫn trang mua) / `price` (liệt
kê). Kiểm **giống app** (`checkContactUrl`, `checkCatalogText`, kiểm cả lúc `catalog` ký lại sau khi
sửa tay `publisher.json`): thứ app sẽ bỏ thì công cụ từ chối ngay, không ký gì. Giá / trang mua giữ qua
các lần `pack` sau; plugin công khai không có giá. Lệnh làm đổi danh mục ký lại như `pack`, in lệnh tải
lên và in ví dụ URL người mua sẽ mở (mã máy mẫu). Chưa đặt gì thì danh mục y như trước (không có khoá
`contact` / `price` / `buyUrl`), nên Marketplace chính thức (`build-official-catalog.mjs`) không đổi.
Test: `distribution.test.ts` chạy chính công cụ (hàm và CLI) rồi để `parseCatalog` / `resolveContact`
của app đọc, so URL cuối của hai bên từng ký tự.

**Sao lưu tự động.** Mỗi lệnh ghi vào thư mục người phát hành (`init`, `pack`, `catalog`,
`license issue`, `license revoke`, `github`, `contact`, `price`) đều thêm thứ mất là không lấy lại
được (khoá nội dung mới, giấy phép mới) hay làm đổi danh mục, nên phải sao lưu sau **mỗi** lệnh chứ
không phải một lần.

- `backup --dir <thư mục>` ghi thư mục sao lưu vào `publisher.json` (`backupDir`) và chép bản đầu
  tiên. Từ đó mỗi lệnh ghi chép cả thư mục sang `<thư mục>/infra-publisher-<giờ UTC>/` (file 0600,
  thư mục 0700 như `writeSecret`; Windows bỏ qua mode, quyền theo thư mục cha), in đường dẫn, giữ
  **20** bản mới nhất. Chỉ xoá thư mục đúng mẫu tên của chính nó, thứ khác trong đó để yên; bản chép
  dở dang mang tên khác nên không bao giờ được tính.
- `backup` chép ngay; `backup --off` tắt; biến `INFRA_PUBLISHER_BACKUP` thắng cài đặt trong file.
- Từ chối thư mục sao lưu nằm **trong thư mục người phát hành** (mất cùng lúc với bản gốc) hay **trong
  một repo git** (có `.git` ở nó hoặc thư mục cha, kể cả worktree): đây là khoá bí mật, không được vào
  repo nào.
- Thư mục sao lưu không còn (ổ USB đã rút) thì **không tự tạo** (trên Linux, tạo lại đường dẫn của ổ
  chưa gắn là ghi lên ổ hệ thống mà tưởng đã sao lưu): lệnh vẫn xong, in `WARNING: backup FAILED` ra
  stderr kèm lệnh chạy lại. Chưa cài thư mục sao lưu thì cuối mỗi lệnh ghi có một dòng nhắc.
- Lệnh `backup` gọi `loadPublisher` trước: thư mục hỏng (khoá không đọc được) không được chép đè lên
  các bản tốt rồi đẩy chúng ra khỏi 20 bản.
- `--keys-dir` trỏ thẳng vào một bản sao lưu: bước dọn bản cũ bỏ qua chính thư mục đang dùng.
- Khôi phục = chép bản **mới nhất** về `~/.infra-publisher`. Bản cũ hơn thì mất những gì làm sau nó:
  mã kích hoạt cấp sau rơi khỏi danh mục (người nhận không cài / cập nhật được tới khi cấp mã mới),
  plugin đóng gói sau phải đóng lại với version mới.

**`sequence` theo đồng hồ.** `sequence = max(cũ + 1, giây Unix hiện tại)`, không chỉ `cũ + 1`. App
từ chối danh mục có `sequence` thấp hơn bản cao nhất đã thấy; khôi phục `publisher.json` cũ từ bản sao
lưu mà đếm +1 thì `sequence` lùi và **mọi** máy đã cài từ chối danh mục mới. Theo đồng hồ thì chỉ còn
lùi khi ký liền nhiều danh mục trong cùng một giây rồi khôi phục ngay. App không phải đổi gì:
`parseCatalog` chỉ đòi số nguyên ≥ 0, giây Unix nằm xa dưới `Number.MAX_SAFE_INTEGER`, và nguồn đang
có `sequence` nhỏ (đếm kiểu cũ) nhảy lên giờ hiện tại vẫn là tăng.

### Cài từ thư mục

Chế độ nhà phát triển: plugin không ký, nhãn "Chưa ký", có nút nạp lại.

## Plugin Center

> Từ v0.15.2 trang này tên là **Market** trên giao diện (tab con *Marketplace* thành *Khám phá* / *Browse*), mở bằng nút Market ở thanh tab hoặc icon cửa hàng ở cột trái. Tài liệu thiết kế dưới đây giữ tên cũ.

Thành **một trang (tab)** thay cho modal hiện tại, theo mẫu thiết kế "Plugin Center":
- **Tab**: Tổng quan · Đã cài đặt (N) · Marketplace · Cập nhật · SDK & Phát triển · Cài từ file.
- **Thẻ số liệu**: Tổng plugin (+N tuần này, `installedLastWeek`) · Đang chạy (%) · Đã tắt (%) ·
  Có cập nhật · Trong Marketplace.
- **Chip lọc**: Tất cả, Đang chạy, Đã tắt, rồi theo `category` (Giám sát, Công cụ, Tiện ích…).
  Ô tìm kiếm, chuyển lưới / danh sách.
- **Thẻ plugin**: icon, tên, version, `tags`, mô tả, ⭐ đánh dấu (`favorite`), menu "…" (mở thư mục,
  gỡ), công tắc Bật / Tắt, số lệnh, lúc cập nhật, tác giả.
- **Thẻ "Cài đặt plugin mới"**: từ Marketplace, từ file (ZIP / thư mục), hoặc tự viết (mở tab SDK).
- **Cột phải**: "Hoạt động gần đây" (nhật ký trong `state-v2.json`: cài, cập nhật, bật, tắt, đồng ý,
  gỡ; tối đa 100 dòng) và "Thống kê sử dụng".

Thêm so với mẫu, vì v2 cần:
- Chip quyền trên mỗi thẻ.
- Nhãn **"Không cô lập"** cho plugin v1, **"Chưa ký"** cho plugin cài từ thư mục.
- Trạng thái **"Cần duyệt lại quyền"** (`consent: 'changed'`, kèm quyền / script nào mới).
- Hộp **"Cho phép plugin…"**: liệt kê quyền và **nội dung từng script**. Bấm "Cho phép" gửi kèm dấu
  (`token`) của đúng thứ đang hiện; gói trên đĩa đổi trong lúc hộp mở thì main từ chối (`stale`).

Mẫu có khung "AI Companion" (gợi ý plugin, hướng dẫn viết plugin, tạo plugin theo yêu cầu): để sau,
cần Marketplace và SDK có trước.

Đã làm ở bước 2, khác mẫu:
- Tab cuối là **"Cài từ thư mục"** (hướng dẫn 4 bước); cài từ ZIP đi cùng Marketplace v2 (bước 5).
- Tab **Marketplace** tạm chỉ có plugin v1, kèm dòng nói rõ là kiểu cũ, không cô lập. Tab **Cập nhật**
  chỉ hướng dẫn chép đè rồi Quét lại, vì chưa có nguồn cập nhật.
- Thẻ số liệu thứ 4 là **"Cần xem lại"** (quyền đổi hoặc app quá cũ) thay cho "Có cập nhật" / "Trong
  Marketplace", hai số đó chưa có nguồn.
- "Thống kê sử dụng" là **thanh ngang theo danh mục** một màu, không dùng biểu đồ tròn: 3–5 danh mục
  so độ dài thanh dễ hơn so góc, và màu trạng thái (xanh / vàng / đỏ) không bị mượn làm màu danh mục.
- Gói v2 có `apiVersion` nhưng manifest sai vẫn hiện ở tab "Đã cài đặt", kèm danh sách lỗi, để người viết
  plugin biết vì sao không nạp. (`manifest.json` không phải JSON hợp lệ thì app chưa biết đó là gói v2.)
- Hộp đồng ý **lần đầu** không hiện nhãn "Mới" / "Đã đổi" (lần đầu thì mọi thứ đều mới); nhãn và dòng
  cảnh báo chỉ có khi duyệt lại một bản cập nhật (`firstTime` trong DTO).
- Hộp chọn host chỉ liệt kê host SSH, chọn sẵn host gợi ý (nếu có); câu hỏi plugin gửi kèm được
  ghi rõ là "plugin hỏi", hết `PROMPT_ANSWER_TIMEOUT_MS` thì tự đóng và báo.

## Các bước

Đã thử trong app thật (`pnpm dev`, trước v0.13.0): plugin v2 chạy trên host thật, cài plugin hạn chế qua đăng nhập GitHub thật và qua mã kích hoạt. Chưa thử với app thật: thu hồi mã, bản cài đặt đã đóng gói.

0. ✅ **Module thuần ở core + test**: manifest v2, quyền + đồng ý, ghép lệnh script, phân giải
   file gói + CSP, kiểm message và tham số. (Registry v2 dạng từng file của bước này đã được thay
   bằng danh mục ở bước 5.)
1. ✅ **Main** (rào chắn đã kiểm bằng harness, xem trên):
   - core: quét thư mục (`discover.ts`), trạng thái + nhật ký (`state.ts`), `PluginBroker`
     (`broker.ts`), DTO + hộp đồng ý (`overview.ts`), `AiService.askPlugin`;
   - vault v25 `plugin_data` (giá trị mã hoá bằng DEK, trần 50 MiB / 10 000 khoá mỗi plugin, không sync);
   - main: `plugins/v2Scheme.ts` (scheme + rào 1, 3, 4, 5), `ipc/pluginsV2.ts` (nối broker với vault,
     SSH, AI, hộp Save, clipboard, terminal); hộp duyệt lệnh dùng lại của MCP (tên client là
     `<tên plugin> (plugin)`); lời gọi của plugin **không** gia hạn auto-lock của vault;
   - IPC `plugins-v2:*`, preload `window.infra.pluginsV2`, CSP renderer thêm `frame-src` / `img-src`
     cho `infra-plugin:`.
2. ✅ **Renderer** (luồng chính đã kiểm bằng harness, xem dưới):
   - `lib/pluginBridge.ts`: đăng ký frame, kiểm `event.source` + origin `"null"`, gắn `pluginId`, đo focus,
     giữ lời gọi tới khi `verifyFrame` đạt, truyền theme / ngôn ngữ / `tab.opened`, gửi lệnh palette;
   - `components/plugins/`: `PluginFrames` (lớp tab + lớp nền), `PluginCenter` (thay `PluginsModal`, mở
     thành tab công cụ 🧩), `PluginDialogs` (hộp đồng ý, hộp chọn host), `LegacyPlugins` (plugin v1 +
     Marketplace v1, nhãn "Không cô lập");
   - `stores/pluginsV2.ts`; tab kiểu `plugin` trong `stores/tabs.ts`; lệnh và tab plugin trong palette;
   - chat AI nhận ngữ cảnh plugin (`AiChatContextDto.plugin`): hiện thành chip trong ô soạn, che ở cả
     renderer lẫn main, lưu cùng lịch sử chat;
   - `ai.openChat` chuyển sang **cần người dùng đang thao tác**.
3. ✅ **SDK** `packages/plugin-sdk` (3 plugin mẫu đã chạy trong harness):
   - `infra-plugin.js`: một file, không module, không phụ thuộc. Người viết plugin chép vào gói (trang
     plugin không nạp được script từ nơi khác). Bọc mọi method thành hàm trả Promise, lỗi thành
     `InfraPluginError` có `code`, tự áp theme thành biến CSS `--infra-*`, gửi lại theme / ngôn ngữ /
     ngữ cảnh tab cho ai đăng ký muộn, gom output của từng lượt chạy lệnh, huỷ bằng `AbortSignal`;
   - `infra-plugin.d.ts` (kiểu toàn cục, `tsc` của repo kiểm), `README.md` tiếng Anh (hướng dẫn đầy đủ
     cho người viết plugin), `template/my-plugin` (dự án mẫu để chép);
   - 3 plugin mẫu chuyển sang v2 ở `packages/plugin-sdk/examples` (cùng id, version 2.0.0, mô tả tiếng
     Anh). Bản v1 ở `docs/examples` **giữ nguyên** vì registry v1 ghim sha256 của chúng cho app cũ.
     access-log-analyzer bỏ tính năng sửa lệnh trước khi chạy của bản v1: script phải đúng bản người
     dùng đã duyệt lúc cài;
   - lệnh palette: có trang nền thì tới trang nền, không thì mở tab đầu tiên (xem phần API);
   - tab "SDK & Phát triển" trong Plugin Center trỏ tới README, dự án mẫu và plugin mẫu;
   - test ở core: `sdk.test.ts` (nạp SDK như trong iframe, mọi method có hàm bọc và tham số qua được
     bước kiểm của main), `examples.test.ts` (mẫu qua `discoverPluginsV2`, HTML không có script inline,
     JS không dùng `fetch` / `localStorage` / `innerHTML`, script phân tích log chạy bằng `sh` thật trên
     log sinh ra lúc test, kể cả tham số độc như `5; rm -rf /`).
4. ✅ **Chuyển một tính năng có sẵn ra plugin** để thử nền tảng ở quy mô thật. Đã lộ ra một chỗ nền
   tảng thiếu: form trong sandbox không phát `submit` (SDK đã sửa, xem "Trang plugin KHÔNG có gì").
5. ✅ **Phân phối** (harness 49/49 với GitHub giả, rồi thử với GitHub thật, xem đầu mục):
   - core: `distCodec`, `license`, `catalog`, `container`, `sources` + `distribution.test.ts`,
     `sources.test.ts`; `discover.ts` nhận thư mục có `package.ipkg`;
   - vault v26 `plugin_secrets` (mã kích hoạt, token GitHub, khoá nội dung; mã hoá bằng DEK, không sync);
   - main: `plugins/distribution.ts` (nguồn, danh mục, cài / cập nhật, GitHub, kiểm nền),
     `plugins/machineId.ts`, scheme giải mã gói hạn chế, IPC `plugins-v2:marketplace|add-code|install|github-*`,
     sự kiện vault mở để plugin hạn chế vào lại broker;
   - renderer: Marketplace v2 trong Plugin Center (nguồn, mã kích hoạt, cài, đăng nhập GitHub), tab
     Cập nhật, thẻ plugin hiện nguồn + trạng thái quyền + nút cập nhật;
   - công cụ `packages/plugin-sdk/publish/infra-publish.mjs`.
6. ✅ **Theme cho giao diện app** (harness, chưa thử trong app thật):
   - core: quyền `theme`, danh mục `appearance`, `contributes.themes` (`manifest.ts`), phạm vi file +
     digest + rào trang app (`theme.ts`), consent / DTO / hộp đồng ý tính cả theme; shared:
     `pluginTheme.ts` (`parseThemeRef`, `mergeTerminalPalette`, `pluginThemeProblem`, `appViewOf`);
     test `theme.test.ts`, `tray.test.ts`;
   - main: `plugins-v2:set-theme`, rào session cho trang app, so sha256 lúc phục vụ, mục khay;
   - renderer: `PluginThemeHost` (link, thuộc tính, lớp trang trí, lối thoát), Cài đặt → Giao diện,
     nút trên thẻ plugin, hộp đồng ý, palette terminal, `data-tool-art`;
   - harness đã kiểm: hộp đồng ý, áp / gỡ khi tắt plugin / tự áp lại, file ngoài phạm vi và file chưa ghim
     bị chặn, frame plugin khác không nạp được file theme, CSP chặn `url(https://…)`, CSS đổi trên đĩa
     → 404 + chờ duyệt lại, reset từ khay, CSS nạp lỗi.

## Để sau v2

- Quyền `network` (danh sách origin, proxy qua main).
- Cài từ file gói tải tay (hiện chỉ cài qua danh mục của một nguồn).
- Tách bộ UI dùng chung thành package có version (hiện plugin tự mang UI của nó).
- Gỡ hẳn plugin v1.
