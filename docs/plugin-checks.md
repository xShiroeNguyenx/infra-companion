# Kiểm tra định kỳ cho plugin (v0.21.0)

> Trạng thái: **thiết kế, chưa code** (2026-12-28). Đọc kèm [PLUGIN-V2.md](PLUGIN-V2.md).

## Mục tiêu

Các plugin chẩn đoán (MySQL, web server, Tomcat, Redis/Memcached, Elasticsearch…) hiện chỉ cho kết quả khi
người dùng mở tab và bấm chạy. Sau bản này, người dùng bật một phép kiểm cho một máy hoặc một kết nối DB,
app tự chạy theo lịch và **chỉ báo khi có gì thay đổi**: vấn đề mới, nặng lên, đã hết, hoặc không kiểm được.

Đây cũng là nền cho kiểm tra nghiệp vụ (vd số đơn mỗi giờ so với cùng giờ tuần trước): chỉ là một plugin
khác, dùng cùng đường.

**Không làm trong bản này:** chạy khi app đã tắt, tự sửa lỗi, gọi AI theo lịch, plugin tự đặt lịch, lệnh tự do.

## Cách chạy một lượt

Dấu hiệu được tính bằng JavaScript của plugin (đọc output, so ngưỡng), không phải trong script shell. Vì vậy
main không thể tự chạy script rồi hiểu kết quả: phải có một trang của plugin tham gia.

```
Bộ lịch (main) ──▶ renderer dựng iframe ẩn vai "check" (check.html của plugin)
                        │  verifyFrame như mọi frame khác
                        ├─ checks.current  → { runId, checkId, target }
                        ├─ hosts.runScript / db.runScript   (đường có sẵn, script đã được đồng ý)
                        └─ checks.report   → { runId, signals[] }
main ──▶ so với lần trước (hàm thuần) ──▶ sự kiện, webhook, bảng tổng hợp ──▶ gỡ iframe
```

- **Mỗi lượt một iframe mới, xong là gỡ.** Không giữ trang nền sống cả ngày, lượt sau không dính trạng thái
  lượt trước. Plugin muốn nhớ gì thì dùng `storage`.
- **Main giữ đồng hồ**: quá hạn (mặc định 3 phút, trần 10 phút) thì huỷ lệnh đang chạy và ghi "không kiểm được".

Đã cân nhắc và bỏ:

| Cách | Vì sao bỏ |
|---|---|
| Script tự in dấu hiệu theo mẫu chung, main đọc | Phải viết lại phần phân tích của mọi plugin bằng shell/awk |
| Dùng trang nền (`background`) có sẵn | Chưa plugin chẩn đoán nào có; sống suốt nên tốn RAM; khó siết quyền riêng cho lượt chạy nền |

## Khai báo trong manifest

```json
"contributes": {
  "checks": [
    {
      "id": "health",
      "title": "MySQL health",
      "titles": { "vi": "Sức khoẻ MySQL", "ja": "MySQL の状態" },
      "entry": "check.html",
      "target": "host",
      "scripts": ["health"],
      "defaultEveryMinutes": 30,
      "minEveryMinutes": 10
    }
  ]
}
```

- `target`: `host` hoặc `db`, kéo theo quyền `hosts.exec` hoặc `db.query`. Không thêm quyền mới.
- `scripts`: danh sách script mà lượt chạy nền được dùng. Hộp bật lịch hiện đúng danh sách này.
- Tối đa 8 phép kiểm mỗi plugin. App không cho lịch dày hơn 5 phút, dù plugin khai thấp hơn.
- App trước 0.21.0 **bỏ qua `checks` mà không báo lỗi** (`validateManifestV2` chỉ đọc các khoá nó biết), nên
  plugin vẫn chạy như cũ, chỉ không có lịch. Plugin không bắt buộc nâng `engines.infra`, trừ khi trang chính
  của nó cũng cần API mới.

## Rào chắn của lượt chạy không người ngồi trước máy

Broker nhận vai của frame từ renderer, giống cờ `focused` hiện nay. Vai `check` chỉ được gọi:

`app.info` · `checks.current` · `checks.report` · `hosts.runScript` / `hosts.cancel` · `db.runScript` /
`db.cancel` · `storage.*`

Mọi thứ khác trả lỗi `unattended`. Cụ thể:

1. **Chỉ đúng mục tiêu của lượt**: `hostId` / `connectionId` khác với `checks.current` thì từ chối, kể cả
   khi người dùng đã cấp host đó cho plugin ở chỗ khác.
2. **Chỉ script có trong `scripts` của phép kiểm**, và vẫn so digest với bản đã đồng ý như bình thường.
   Plugin cập nhật mà chưa đồng ý lại thì lịch dừng và nói lý do.
3. **Không bao giờ bật hộp hỏi.** Host key dùng `makeKnownHostVerifier` (đã có, làm cho điện thoại): lạ hoặc
   đổi thì từ chối và ghi "không kiểm được". Host cần nhập mã hai lớp cũng vậy.
4. **Không `hosts.exec`** (có thể cần duyệt) và **không `ai.ask`** (tốn tiền mà không ai bấm).
5. **Không `touchActivity()`**: đồng hồ nền không được giữ vault mở.
6. **Không ghi vào Báo cáo hằng ngày**: báo cáo chỉ gồm việc người dùng làm. Hiện `onJobStart` và
   `pluginDb.run` ghi cho mọi lượt chạy, nên hai chỗ đó cần biết lượt nào là của lịch.

**Tải lên server:** tối đa 2 lượt cùng lúc trên toàn app, một lượt trên mỗi host. Lượt trước chưa xong thì bỏ
lượt sau, không dồn hàng. Mở app sau một đêm thì mỗi phép kiểm chỉ chạy một lần, rải đều chứ không cùng lúc.

## Dấu hiệu plugin trả về

```ts
infra.checks.report({
  runId,
  signals: [{ key: 'disk_low', level: 'danger', title: 'Đĩa còn 4%', detail: 'Còn 3.1 GB' }]
})
```

- `key` là danh tính của vấn đề, **không chứa số đo** (`disk_low`, không phải `disk_4pct`). Cùng `key` là
  cùng một vấn đề dù số trong `title` đổi. Vấn đề theo từng đối tượng thì ghép tên: `no_pk:shop.orders`.
- `level`: `danger` · `warn` · `info`. `info` chỉ hiện trong bảng, không bao giờ báo.
- Tối đa 50 dấu hiệu, `title` 160 ký tự, `detail` 500 ký tự, chữ thuần. Trùng `key` hay sai hình thì từ chối
  cả lượt, không lặng lẽ bỏ bớt.
- Không gọi `report` = **không kiểm được**, không phải "không có vấn đề". Gọi với danh sách rỗng mới là ổn.
- Chỉ số cộng dồn từ lúc khởi động (vd số kết nối bị từ chối) không hợp để báo theo lịch: nó không bao giờ
  về 0. Plugin phải tự so với lần trước bằng `storage`.

## Khi nào báo

Hàm thuần ở `packages/core/src/plugins/v2/checkState.ts`, cùng nguyên tắc với `trackProblem` của sơ đồ hạ
tầng (v0.20.1): **một vấn đề là một đợt, báo một lần**.

| Tình huống | Làm gì |
|---|---|
| Lượt đầu tiên | Ghi hết làm mốc, báo **một dòng tóm tắt** ("3 vấn đề có sẵn"). Không bắn từng cái |
| `danger` mới | Báo ngay |
| `warn` mới | Báo khi thấy ở 2 lượt liền |
| `warn` → `danger` | Báo lại, kể cả đang trong đợt |
| Vắng 2 lượt liền | Báo "đã hết", nhưng chỉ khi trước đó đã báo |
| Quay lại trong 1 giờ kể từ khi hết | Mở lại đợt cũ, không báo thêm |
| Lượt lỗi, bị bỏ, hết giờ | Giữ nguyên trạng thái mọi vấn đề |
| 3 lượt liền không kiểm được | Báo một lần "không kiểm được", kèm lý do |

Lịch 6 giờ một lần thì "1 giờ" không có nghĩa, nên khoảng yên là số lớn hơn giữa 1 giờ và 2 lần chu kỳ.

**Đường ra:** Thông báo (`recordEvent`, thêm nguồn `check`), webhook của Monitoring nếu đang bật, dải "Cần chú
ý" ở Dashboard, danh sách sự kiện cho điện thoại và MCP. `events.db` không mã hoá, nên `title` qua
`redactCommand` trước khi ghi, còn `detail` chỉ nằm trong vault.

## Khi vault khoá

Lượt chạy cần credential nên vault phải mở. Vault tự khoá sau 15 phút không thao tác, **trừ khi** người dùng
bật "Ghi nhớ trên máy này". Vì vậy:

- Vault khoá thì bỏ lượt và ghi lý do. Không giữ credential ở nơi nào khác để chạy tiếp.
- Hộp bật lịch nói thẳng điều này nếu "Ghi nhớ" đang tắt, vì không nói thì người dùng tưởng đêm vẫn được kiểm.
- Bảng tổng hợp hiện **độ phủ**: "24 giờ qua: 31/48 lượt, 17 lượt bỏ vì vault khoá". Cả chuỗi bỏ chỉ ghi một
  dòng thông báo, không phải mỗi lượt một dòng.

## Lưu ở đâu

| Thứ | Nơi | Ghi chú |
|---|---|---|
| Lịch (plugin, phép kiểm, id mục tiêu, chu kỳ, bật/tắt) | `plugin-checks.json` ở userData | Như `jobs.json`: phải đọc được lúc vault khoá để đếm lượt bỏ. Chỉ có id, không có tên hay địa chỉ |
| Kết quả và trạng thái đợt | Vault, migration **v31** (nối cuối) | `title` / `detail` mã hoá. Giữ 90 ngày. Không sync |

Gỡ plugin, xoá host hoặc xoá kết nối DB thì xoá lịch và kết quả đi kèm.

## Màn hình

Nằm trong trang **Lịch chạy tự động** có sẵn (F40), thành mục thứ hai "Kiểm tra của plugin". Không thêm công
cụ mới vào menu.

- **Danh sách theo máy**: mức nặng nhất, số vấn đề đang mở, lần kiểm gần nhất, độ phủ 24 giờ. Mở ra thấy từng
  dấu hiệu và thời điểm bắt đầu. Nút: Kiểm ngay, Tạm dừng, Mở plugin.
- **Bật một phép kiểm**: chọn plugin, phép kiểm, mục tiêu, chu kỳ. Hiện script sẽ chạy. **Mặc định tắt**, cài
  plugin không tự bật gì.

## Thứ tự làm

1. **Thử trước chỗ dễ hỏng nhất**: app nằm ở khay hơn 5 phút, dựng iframe ẩn rồi chạy trọn một lượt. Cửa sổ
   chính đang để Chromium hãm trang ẩn, nên `setTimeout` trong plugin có thể chậm tới một phút. Nếu lượt chạy
   không ổn định thì phải đổi cách dựng frame, và đó là lý do làm việc này đầu tiên.
2. Hàm thuần có test: đọc `checks` trong manifest, kiểm `checks.report`, `checkState`, chọn lượt tới hạn.
3. Broker: vai `check`, danh sách method, ràng buộc mục tiêu và script. Test từng thứ bị từ chối.
4. Main: bộ lịch, migration v31, sự kiện, webhook. Renderer: lớp iframe `check`.
5. Màn hình và i18n đủ 3 ngôn ngữ.
6. SDK (`infra.checks`), README của SDK, plugin mẫu.
7. MySQL Inspector là plugin đầu tiên. Dùng thật khoảng một tuần, đếm số báo nhầm, rồi mới sang plugin khác.

**Đạt khi:** một tuần chạy thật trên vài máy mà mỗi vấn đề chỉ báo một lần, không có hộp hỏi nào tự bật, và
bảng độ phủ khớp với số lượt đã chạy.

## Cần chốt trước khi code

1. **Vault khoá thì bỏ lượt** (đề xuất), hay cho giữ credential của riêng các máy đã bật lịch trong RAM để
   chạy tiếp? Cách sau kiểm được cả đêm mà không cần "Ghi nhớ", nhưng làm yếu ý nghĩa của việc khoá vault.
2. **Webhook mặc định**: chỉ `danger` (đề xuất) hay cả `warn`?
3. **Màn hình** nằm trong trang Lịch chạy tự động (đề xuất) hay thành một trang riêng?
