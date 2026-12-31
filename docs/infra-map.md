# Sơ đồ hạ tầng (Infrastructure Map)

Một tab vẽ toàn bộ hạ tầng thành sơ đồ: host nào đang chạy, service nào nối tới service nào, và
**khi một máy (thường là DB) hỏng thì những service nào bị ảnh hưởng**.

Tài liệu này là kế hoạch + ghi chú thiết kế. Trạng thái từng đợt ở cuối file.

## 1. Nguồn dữ liệu

| Dữ liệu | Có ở đâu | Dùng cho sơ đồ |
|---|---|---|
| Host, nhóm, chuỗi jump | vault (`HostDto.jumpChain`, `GroupDto`) | Node + đường SSH |
| CPU/RAM/disk, mạng vào/ra, service đang chạy | Monitoring (3 giây/lần) | Màu trạng thái, số trên node |
| Máy còn mở cổng SSH không | Uptime watcher (60 giây/lần, nếu bật) | Trạng thái host chưa bật Monitoring |
| Tunnel, cụm replication, URL đang theo dõi | vault / `http-checks.json` | Đường "đã khai báo" |
| **Kết nối TCP đang mở** | **mới:** quét bằng `ss` | Quan hệ phụ thuộc giữa các service |

## 2. Tự phát hiện kết nối (không cài gì lên server)

Lệnh chỉ-đọc chạy qua đúng đường SSH của host (`CONN_SCAN_COMMAND` ở
`packages/core/src/infraMap/connScan.ts`):

- `hostname -I`: các IP của máy, để ghép IP bên kia của kết nối về đúng host.
- `ss -tanp` (không có `ss` thì `netstat -tan`): cổng đang nghe + kết nối đang mở.
  Bỏ `TIME-WAIT` ngay trên server.
- `@@tw`: riêng `TIME-WAIT` **chiều ra** (cổng local thuộc dải ephemeral 32768–65535) được gộp sẵn
  trên server thành "bao nhiêu cái tới mỗi `ip:cổng`", tối đa 200 dòng. Chỉ lịch sử kết nối đọc nó
  (xem mục "Kết nối mất"), sơ đồ không vẽ cạnh từ nó.
- Kết nối **vào cổng 80/443** bị lọc khỏi danh sách chính ngay trên server (máy web bận có hàng
  nghìn dòng), thay bằng bảng gộp "bao nhiêu kết nối từ mỗi IP", tối đa 60 IP, cộng một con số tổng.

Từ đó:

- Cổng bên mình đang nghe → kết nối **vào**; ngược lại là kết nối **ra** tới `IP:cổng` bên kia.
- IP bên kia khớp IP của host đã lưu → cạnh `web-01 → app-03:3306` = *web-01 phụ thuộc MySQL trên app-03*.
- Nối tới `127.0.0.1` hay IP của chính máy → phụ thuộc **trong máy** (Tomcat → MySQL cục bộ), hiện trong panel chi tiết.
- IP nội bộ lạ → node "máy chưa có trong danh sách" + nút *Thêm làm host*.
- IP public nối vào → gộp thành node **Internet / client**; IP public mình nối ra → gộp theo cổng thành node **dịch vụ bên ngoài**.
- Tên service: lấy tên tiến trình nếu `ss -p` đọc được (tiến trình cùng user SSH, hoặc khi vào bằng root), không thì **đoán theo cổng** (ghi rõ trên giao diện).

Những điều đã tính trước:

- Bỏ cổng 22: chính phiên SSH của app sẽ hiện thành cạnh.
- Không dùng `awk`, `$`, `$(...)`, heredoc: host có login script bóc mất. Chỉ `grep`/`tr`/`cut`/`rev`/`sort`/`uniq`/`head`.
- `ss` đời cũ (CentOS 7) không có `-H`: parser tự bỏ dòng tiêu đề; đọc được cả địa chỉ `[::ffff:10.20.30.40]:3306` và `::ffff:10.20.30.40:3306`.
- IP trùng giữa nhiều host (bridge Docker `172.17.0.1` có ở mọi máy chạy Docker) **không dùng để ghép**.
- Với host vào bằng login script, `HostDto.hostname` là địa chỉ của gate chứ không phải máy đích → chỉ tin IP do chính máy báo (`hostname -I`).
- **Không quét mạng** (nmap, ping cả dải): dễ làm IDS báo động. Chỉ phát hiện thụ động.

### Lưu lượng theo đường (đợt 4)

Thêm đoạn `@@ti` vào lệnh quét: `ss -tin state established`, mỗi socket in 2 dòng (dòng địa chỉ +
dòng thông tin có `bytes_acked` / `bytes_received`). Vẫn chỉ grep/tr/head:

- Bỏ socket vào cổng 80/443 bằng `grep -E -A1 <dòng-socket-không-phải-cổng-web>` — giữ được cặp dòng
  socket + dòng thông tin. Dùng `grep -v` sẽ để lại dòng thông tin mồ côi, gán nhầm byte cho socket trước.
- `grep -o -E` chỉ giữ phần địa chỉ + hai bộ đếm byte, trần 9000 dòng.
- Tốc độ = chênh lệch byte giữa hai lần quét / khoảng thời gian (`packages/core/src/infraMap/traffic.ts`).
  Mốc lần trước chỉ nằm trong bộ nhớ main. Chỉ tính khi khoảng cách 10 giây – 15 phút; socket mới chỉ
  được tính trọn khi mốc trước đầy đủ (không bị cắt); bộ đếm giảm = socket dùng lại, lấy giá trị mới.
- `ss` chỉ in bộ đếm khi khác 0, và bản quá cũ không có → trạng thái `unsupported`, giao diện nói rõ.
- Hai đầu cùng đo một đường thì lấy MAX từng chiều (cùng một kết nối, cộng là đếm đôi).

### Quét bằng sudo (đợt 4, tuỳ chọn theo host)

`sudo -n ss -tanp 2>/dev/null && echo ROOT-OK || ss -tanp ...`: **không bao giờ hỏi mật khẩu**; sudo
đòi mật khẩu thì tự quay về quét thường. `ROOT-OK` in SAU output nên parser biết lần đó có chạy
được bằng sudo không (output bị cắt mất dấu → "không rõ"). Lợi: thấy tên tiến trình của mọi user.
Cái giá: mỗi lần quét có thể ghi một dòng vào auth log của server — giao diện nói trước điều này.

### Kết nối mất, không trả lời, CLOSE-WAIT dồn (đợt 3)

`packages/core/src/infraMap/connHistory.ts` giữ lịch sử từng kết nối ra (theo đầu kia + cổng) qua các
lần quét THÀNH CÔNG:

- **Thấy** = có ESTAB **hoặc** có TIME-WAIT chiều ra tới đúng `ip:cổng` đó. Client đóng kết nối sau
  mỗi request (Apache `ProxyPass … disablereuse=On`, HTTP không keep-alive) thì lúc quét hầu như chỉ
  còn TIME-WAIT; chỉ đếm ESTAB sẽ báo "mất kết nối / đã kết nối lại" giả liên tục. TIME-WAIT chỉ làm
  mới mục đã có, không tạo mục mới (service nghe ở cổng cao sẽ đẻ ra mục rác theo cổng của client).
- **Ổn định** = thấy ≥ 3 lần và ≥ 60% của tối đa **30 lần quét gần nhất** (không tính chuỗi vắng
  hiện tại). Kết nối chập chờn (cron, job theo giờ) không bao giờ bị báo mất. Trước đây tỉ lệ tính
  trên cả đời mục: một đợt báo giả dài kéo tỉ lệ xuống và giữ nó ở đó nhiều ngày.
- **Mất** = kết nối ổn định vắng mặt 2 lần quét liền. Lần quét bị cắt output không tính là vắng.
- **Máy tự gọi service của chính nó** (đầu kia là loopback hoặc IP trong `ips` của lần quét; ví dụ reverse
  proxy gọi lại vhost cùng máy, httpd → Tomcat `::1:8080`): chỉ là mất khi cổng đó **không còn ai nghe**
  (`ownPortState`, từ v0.22.1). Trước đó kết nối ngắn trượt 2 lần quét là báo "mất" rồi "nối lại" giả vài
  lần mỗi ngày; TIME-WAIT chiều ra không cứu được vì khi phía server đóng trước, TIME-WAIT nằm ở đầu cổng
  service. Cổng nghe lại thì báo "nối lại" ngay, không đợi quét trúng một kết nối. Output bị cắt mà không
  thấy dòng LISTEN thì không kết luận. Đánh đổi: tiến trình bên gọi ngừng dùng service mà service vẫn nghe
  thì không còn được báo.
- **Chỉ địa chỉ cố định mới bị báo mất**: IP nội bộ, loopback, hoặc IP của một host trong vault (kể
  cả IP public; main gom từ IP host tự khai khi quét, inventory và hostname là IP). Dịch vụ internet
  (Google, CDN, API bên thứ ba) trả IP xoay vòng theo DNS: client đổi sang IP mới mỗi vài phút nên
  IP cũ "vắng" dù dịch vụ vẫn sống, và cùng một IP bị báo mất trên cả cụm ở các giờ khác nhau. Kết
  nối đó vẫn được nhớ và vẽ; SYN-SENT / CLOSE-WAIT vẫn báo với mọi IP. Mục đang "mất" kiểu cũ được
  gỡ im lặng ở lần quét kế (không bắn "nối lại"). Vault khoá (không có tập IP) → theo dõi mọi IP
  như trước, để không lặng lẽ bỏ sót host thật.
- Sự kiện "nối lại" mang theo `lostAt`, chi tiết ghi "Mất từ …, kéo dài …" (từ v0.23.0): cảnh báo mất có thể
  nằm ở ngày khác, thiếu câu này thì trông như khôi phục mà chưa từng mất.
- **Chống nảy**: một kết nối đã báo "mất" 2 lần trong 1 giờ thì các lần mất / nối lại sau đó chỉ đổi
  trạng thái trên sơ đồ, không ghi thêm sự kiện, cho tới khi yên được 1 giờ.
- **SYN-SENT** hoặc **CLOSE-WAIT ≥ 20** kéo dài 2 lần quét → một cảnh báo mỗi đợt. Một đợt chỉ hết khi các
  lần quét thấy yên suốt 1 giờ (`PROBLEM_QUIET_MS`): client gọi máy chết theo nhịp nên lúc quét trúng lúc
  không, trước v0.20.1 mỗi lần quét trượt là hết đợt và báo lại từ đầu. Lúc app tắt và lần quét bị cắt
  output không tính là yên. Lỗi không bao giờ hết thì vẫn được nhắc lại khi mục bị quên (dòng cuối).
- Kết nối vào chỉ theo dõi CLOSE-WAIT từ IP nội bộ (client internet đến rồi đi liên tục).
- Quên sau 24 giờ mất hoặc 7 ngày không thấy; tối đa 400 mục mỗi host.

Sự kiện đi vào trung tâm thông báo (nguồn **Sơ đồ**) và thông báo khay nếu bật thông báo hệ điều hành;
nhiều sự kiện trong một lượt (DB chết kéo theo cả chục host) gộp thành **một** thông báo khay.
Câu cảnh báo ghi tên service theo cổng: ở kết nối ra, tên tiến trình là **bên gọi** (php-fpm gọi
MySQL), không được dùng làm tên service đầu kia.

Trên sơ đồ, kết nối đã mất là **nét đứt đỏ**, thắng màu vùng ảnh hưởng, và `impactOf(graph, node,
đườngHỏng)` coi nó là một chỗ hỏng: bên gọi bị ảnh hưởng trực tiếp, ai phụ thuộc bên gọi bị gián tiếp.

### Canh nền (đợt 3)

Khi tab đóng, main vẫn quét lại mỗi 2 phút (`pickMapWatchTargets`, `packages/core/src/infraMap/watch.ts`)
những host: đang bật Monitoring **và** đang trả lời, đã từng quét sơ đồ thành công, không đang quét
dở. Tối đa 2 host cùng lúc. Chỉ chạy khi vault mở và **không giữ vault mở** (không gọi
`touchActivity`). Không có ai để hỏi nên thiếu mật khẩu / host key lạ thì dừng im lặng, không ghi
lỗi đè lần quét tốt, và bỏ qua host đó 30 phút (người dùng tự bấm quét thì bỏ chặn ngay). Tắt bằng
ô "Canh nền" trên thanh công cụ.

## 3. Điểm chính: ảnh hưởng dây chuyền

`impactOf(graph, nodeHỏng[])` (hàm thuần ở `packages/shared/src/infraMap.ts`) đi ngược các cạnh
phụ thuộc (kết nối thấy được, đường tự vẽ, URL → host, slave → master), bắc cầu, chịu được vòng.

- **Tự động**: host mất Monitoring (hoặc watcher báo không vào được cổng SSH) → tô đỏ, các node phụ thuộc viền cam.
- **Bấm tay**: "Giả sử node này hỏng" để xem trước khi bảo trì/reboot.

Đường SSH (jump) và tunnel **không** tính vào ảnh hưởng: đó là đường của người quản trị, không phải đường của service.

### Cho Trợ lý AI và MCP (đợt 4)

Hai công cụ `get_infra_map` và `impact_of` (`packages/core/src/mcp/infraMapView.ts`). Đồ thị dựng ở
main bằng đúng `buildInfraGraph` như renderer, rồi chiếu xuống những gì AI được thấy:

- Chỉ host đã chia sẻ (MCP) / host của cuộc trò chuyện (Trợ lý AI). Host khác không xuất hiện.
- **Không có địa chỉ**: máy lạ thành `unknown-1`, `unknown-2`… (đánh số theo thứ tự node), dịch vụ
  ngoài thành `external-<cổng>`. Không có đường SSH/tunnel.
- Vùng ảnh hưởng tính trên **toàn bộ** đồ thị rồi mới lọc: chuỗi phụ thuộc đi qua một host chưa chia sẻ
  vẫn đúng, chỉ là host đó không được nêu tên.
- Tối đa 400 đường, đường có vấn đề xếp trước.

Xuất ảnh: nút **Xuất SVG** dựng lại cả sơ đồ từ vị trí node + kiểu đường đang hiện (không chụp DOM, nên
có đủ cả phần ngoài khung nhìn), màu theo giao diện đang dùng.

## 4. Giao diện

Tab riêng `infra-map`, mục Monitoring/fleet trong catalog công cụ.

- Thanh trên: chọn nhóm, bật/tắt loại đường, Quét + giờ quét, tự quét lại, Sắp xếp lại, Thêm node.
- Khung giữa: React Flow (`@xyflow/react`, MIT) — kéo, zoom, kéo node (nhớ vị trí), kéo từ chấm nối để vẽ đường phụ thuộc tay.
- Panel phải: chi tiết node (số liệu trực tiếp, service, vào/ra, phụ thuộc vào ai / ai phụ thuộc mình, nút Giả sử hỏng).
- Bố cục tự động theo tầng (hàm thuần `layoutInfraMap`): ai gọi đứng trên, ai bị gọi đứng dưới; master trên slave; máy chưa thấy kết nối xếp lưới riêng bên dưới. Tầng quá 10 node gập thành nhiều hàng, hàng lẻ lệch nửa ô để đường đi thẳng xuống lọt qua khe.
- Đường nằm DƯỚI node (z-index 0; React Flow đặt đường z>0 lên trên node → đè chữ). Đích nằm trên nguồn thì nối đỉnh nguồn → đáy đích, cùng hàng thì nối hai bên (`routeEdge`). Thu nhỏ dưới 0,55 thì ẩn nhãn trên đường bằng một class CSS.

| Kiểu đường | Nghĩa |
|---|---|
| Liền | Kết nối đang có thật (`ss`), dày theo số kết nối |
| Gạch | Khai báo: replication, URL → host |
| Mờ, gạch thưa | Đường SSH (jump) / tunnel |
| Chấm | Bạn tự vẽ |
| Đỏ / cam | Đầu kia đang hỏng / `SYN-SENT`, `CLOSE-WAIT` (chảy 4 giây lúc vừa xảy ra) |

Node tự thêm (LB, CDN, WAF, API ngoài) cho những thứ không SSH vào được; vẫn tính vào ảnh hưởng.

Không làm: service K8s, RPS/băng thông Cloudflare (cần API Cloudflare), số incident.

### Cụm & ma trận (đợt 5) — khung mở ra đầu tiên

Vẽ từng máy của một hệ thống thật (5 máy ứng dụng, 2 cụm DB mỗi cụm 1 master + 4 replica, 7 máy
Elasticsearch, cộng staging) ra một búi dây: máy nào cũng nối với máy nào. Người vận hành nghĩ theo
cụm ("các máy ứng dụng gọi cụm DB 1"), nên sơ đồ có ba cách xem, nút chọn ngay cạnh ô chọn nhóm:

| Cách xem | Là gì |
|---|---|
| **Ma trận** (mặc định) | Hàng = cụm gọi, cột = cụm được gọi, ô = tổng kết nối. Mỗi cặp cụm đúng một ô nên không bao giờ rối. Độ đậm một màu = nhiều / ít kết nối (thang log); vấn đề luôn đi kèm dấu: ▲ kết nối treo / chờ đóng, ✕ mất kết nối hoặc máy đích sập, ⇄ nối khác môi trường. Đường chéo = kết nối bên trong cụm (replication, ES nói chuyện qua 9300). |
| **Theo cụm** | Cột cố định trái → phải: đường vào → ứng dụng → dữ liệu → bên ngoài. Mỗi cụm một thẻ (số máy, trạng thái, replication, kết nối nội bộ), mỗi cặp cụm một đường, dày theo số kết nối, nhãn số nằm trong khe ngay trước cụm đích. Bấm ▾ để xem từng máy trong thẻ; bấm thẻ để làm mờ phần không liên quan. |
| **Từng máy** | Sơ đồ React Flow cũ (mục trên). Bấm một máy ở hai cách xem kia là sang đây và nhảy tới đúng máy đó. |

**App gợi ý cụm** (`clusterInfraGraph`, hàm thuần có test ở `packages/core/src/infraMap/infraCluster.test.ts`):

- Cùng nhóm + cùng môi trường + cùng **vai trò** → cùng cụm. Vai trò rút từ service đang nghe:
  ứng dụng / web / DB / cache / tìm kiếm / hàng đợi; service không nói gì về vai trò (SSH, node_exporter,
  Postfix, cổng lạ) bị bỏ qua, và có ứng dụng thì bỏ "web" (Apache đứng trước Tomcat vẫn là máy ứng
  dụng). `java` nói vai trò bằng cổng: 9200/9300 là Elasticsearch, 9092 Kafka, còn lại là ứng dụng.
- Máy dữ liệu tách tiếp theo nhóm máy nối với nhau: hai cụm MySQL độc lập trong cùng nhóm thành hai
  cụm. Máy dữ liệu đứng lẻ gom chung, không thành mười cụm một máy. Replication khai báo thì cụm
  mang tên cụm replication và biết máy nào là master. **Replication khai trên máy ứng dụng bị bỏ
  qua** khi gợi ý cụm: khi DB chỉ vào được qua máy ứng dụng, người ta hay khai cặp theo dõi trên
  chính các máy đó, và nếu tin nó thì cụm ứng dụng mang tên cụm DB, mọc nhãn "1 master · 4 replica".
- Tên cụm xếp service theo vai trò của cột (cột ứng dụng: ứng dụng → web → DB…), rồi số máy có, rồi
  service đọc được tên tiến trình đứng trước service chỉ đoán theo cổng — máy ứng dụng nghe 9200
  không bị gọi là "Elasticsearch".
- Môi trường đoán từ tên host + tên các nhóm chứa nó + cờ production của nhóm; tên kiểu
  `stg`/`staging`/`dev`/`test`/`uat` thắng cờ production.
- Cột: có ứng dụng → ứng dụng; chỉ dữ liệu → dữ liệu; chỉ web → đường vào, trừ khi chính nó gọi
  xuống tầng dữ liệu. Internet và URL kiểm tra ở đường vào; dịch vụ ngoài ở bên ngoài.
- **IP chưa khai báo gom theo service được gọi tới**: IP nhận MySQL / Elasticsearch / Redis… thành cụm
  "MySQL — N IP chưa khai báo" ở cột dữ liệu (DB chưa thêm vào app, hoặc chưa quét / Kiểm kê nên app
  chưa biết IP nội bộ của nó). IP lạ không mang vai trò gì mới về cụm "IP chưa khai báo" bên ngoài.
  Panel phải của cụm này nói cách gắn nó vào đúng máy.
- Đường gộp chỉ lấy phụ thuộc của service (`conn`, `manual`, `check`, `repl`). Jump/tunnel là đường
  quản trị: mọi máy đi qua gate, đưa vào thì cụm nào cũng nối với gate.

**User sửa chỗ sai** ở panel phải: đổi tên, đặt môi trường / cột, chuyển một máy sang cụm khác hoặc
tách ra cụm mới, gộp cả cụm vào cụm khác, "Trả về như app gợi ý". Chỉ phần đè lên gợi ý được lưu
(`clusters` trong cấu hình sơ đồ: `assign` node → cụm, `names`, `env`, `lane`), nên cụm vẫn tự theo
lần quét mới; chuyển một máy về đúng cụm gợi ý là xoá phần đè, và phần đè trỏ tới node / cụm không
còn bị dọn lúc lưu (dọn theo cả sơ đồ, không chỉ nhóm đang lọc).

**Lọc môi trường** (Production / Staging / Tất cả, mặc định Production nếu có): vẫn giữ cụm của môi
trường kia khi có đường nối chéo tới, để cảnh báo ⇄ không bị lọc mất. Internet / dịch vụ ngoài chỉ
hiện khi nối với thứ đang hiện.

## 5. Cam kết hiệu năng

1. Tab không hiện → không vẽ, không cập nhật, không tự quét.
2. Hiệu ứng chảy chỉ chạy **4 giây** khi tập đường cần chú ý đổi (máy vừa hỏng, bấm Giả sử hỏng,
   chọn node, quay lại tab), rồi đứng yên; vùng ảnh hưởng vẫn nổi nhờ màu + nét đậm. Lý do (đã đo):
   animation `stroke-dashoffset` không lên GPU được, **chỉ 5 đường chảy liên tục đã tốn ~1% CPU
   renderer + ~8,5% CPU tiến trình GPU**; đổi sang `steps(4)` cũng không giảm (Chromium vẫn chạy đủ
   khung hình khi còn animation). Quá 30 đường cần chảy thì không chảy. Tôn trọng "giảm chuyển động".
3. Không vẽ lại cả sơ đồ mỗi 3 giây: node tự đọc số đo của host mình, tối đa 5 giây/lần; đồ thị chỉ
   dựng lại khi **mức** trạng thái đổi; bố cục chỉ tính khi đồ thị đổi.
4. Không giữ output thô của `ss`: parse xong chỉ giữ bảng đã gộp. Trần output 1,5 MB/host, trần 4000 dòng.
5. Phía server: một host không quét chồng hai lượt; timeout 30 giây; tối đa 4 host cùng lúc;
   tự quét lại 2 phút/lần chỉ khi tab đang hiện.
6. Mặc định hiện một nhóm, không vẽ cả fleet.

### Số đo (harness, 2026-12-14)

`apps/desktop/_harness/infraMap/infraMap.cjs perf` (gitignore): 100 host / 210 đường dữ liệu giả, 100 host
gửi số đo 3 giây/lần, cửa sổ 1600×900, `backgroundThrottling: false`, mỗi ca 10 giây. CPU là % của
MỘT nhân, RAM là working set của renderer.

| Ca | CPU renderer | CPU tiến trình GPU | RAM |
|---|---|---|---|
| Đối chứng: chưa mở sơ đồ | 0% | 0% | 83 MB |
| Tab sơ đồ đang ẩn | 0% | 0% | ~104 MB |
| Mở tab, đứng yên | 0,1% | 0,2% | ~134 MB |
| Zoom liên tục (cuộn chuột 60 lần/giây) | ~4% | ~8% | ~255 MB |
| Zoom xong, đứng yên 5 giây | 0,1% | 0,2% | ~250 MB |
| Zoom xong, đứng yên 40 giây | 0,1% | 0,4% | ~153 MB (JS heap 43 → 15 MB) |
| Máy hỏng nhỏ (5 đường), 10 giây đầu (có 4 giây chảy) | 0,2% | 1,2% | ~142 MB |
| Máy hỏng nhỏ, từ giây 15 | 0,1% | 0,2% | ~151 MB |
| Máy hỏng lớn (quá 30 đường, không chảy) | 0,1% | 0,3% | ~135 MB |

So với ước lượng trước khi làm: CPU khi đứng yên ≈ 0 đúng như ước; RAM khi mở tab +50 MB với 100 host
(ước +20–40 MB) — hơi cao hơn; RAM lúc zoom là tạm thời, tự trả lại sau khoảng nửa phút.

## 6. File

- `packages/shared/src/infraMap.ts` — DTO, dựng đồ thị, `impactOf`, bố cục, trạng thái (renderer dùng được).
- `packages/shared/src/infraCluster.ts` — gợi ý cụm, gộp đường giữa cụm, ma trận, lọc môi trường, phần user sửa.
- `packages/core/src/infraMap/connScan.ts` — lệnh quét + parser.
- `packages/core/src/infraMap/InfraMapStore.ts` — lưu lần quét gần nhất + lịch sử kết nối + cấu hình sơ đồ (`infra-map.json` ở userData).
- `packages/core/src/infraMap/traffic.ts` · `connHistory.ts` · `mapEvents.ts` · `watch.ts` — lưu lượng, kết nối mất, câu cảnh báo, chọn host quét nền.
- `packages/core/src/mcp/infraMapView.ts` — chiếu sơ đồ cho AI/MCP (không địa chỉ, chỉ host đã chia sẻ).
- `apps/desktop/src/main/ipc/infraMap.ts` — quét có giới hạn song song, lưu, sự kiện + thông báo khay, canh nền, xuất SVG, sơ đồ cho MCP.
- `apps/desktop/src/renderer/src/components/infraMap/` — tab, canvas, node, panel; `ClusterMatrix` · `ClusterLanes` · `ClusterDetail` cho sơ đồ cụm.

Cấu hình sơ đồ (vị trí, node/đường tự vẽ, phần sửa cụm) lưu ở userData, **chưa đồng bộ** giữa các máy.

## 7. Trạng thái

**Bật từ v0.16.0** (`INFRA_MAP_RELEASED = true`). Muốn ẩn lại thì đổi cờ về `false`: nó chặn mục trong danh mục công
cụ + Ctrl+K, hai công cụ AI/MCP (không có trong danh sách, gọi thẳng thì như công cụ lạ, prompt không nhắc), quét nền, và
nút lọc nguồn "Sơ đồ" trong trung tâm thông báo; `pnpm dev` (renderer `import.meta.env.DEV`, main `!app.isPackaged`) vẫn hiện.

**Quét thử trên server thật trước khi bật (2026-12-23, qua MCP chỉ-đọc):** AlmaLinux 8/9 (`ss` iproute2 5.15, 6.2, 6.17),
một máy web bận (~3300 dòng socket, phần lớn TIME-WAIT: khúc chính còn ~990 dòng, bảng web 59 dòng, khúc lưu lượng ~1650 dòng,
đều dưới trần), và CentOS 7.9. Trên CentOS 7, kênh exec của user thường có PATH chỉ `/usr/local/bin:/usr/bin`, còn `ss` nằm
ở `/usr/sbin` → lệnh lặng lẽ rơi về `netstat` và khúc lưu lượng rỗng. Đã sửa: mọi lần gọi `ss` thử thêm `/usr/sbin/ss` và
`/sbin/ss` (test giữ ở `connScan.test.ts`). Đường `netstat` cũng đã kiểm bằng output thật. Chưa thử: `sudo -n` thật, host
qua login script (cần `sshpass` trên gate), thông báo khay, và toàn bộ giao diện trong app thật.

| Đợt | Nội dung | Trạng thái |
|---|---|---|
| 1 | Sơ đồ từ dữ liệu sẵn có + trạng thái + panel + kéo/zoom/nhớ vị trí + đường tự vẽ + ảnh hưởng | xong (v0.11.0), CHƯA test GUI app thật |
| 2 | Quét `ss` + đoán service + gợi ý máy lạ / cổng mới | xong (v0.11.0), CHƯA quét server thật |
| 3 | Cạnh biến mất (so lịch sử), `SYN-SENT`/`CLOSE-WAIT` thành cảnh báo + thông báo khay, quét nền ghép vào Monitoring | xong (v0.11.0), CHƯA test GUI app thật / CHƯA quét server thật |
| 4 | Byte theo cạnh (`ss -ti`), quét sudo, công cụ `get_infra_map` + `impact_of` cho AI/MCP (bỏ địa chỉ), xuất SVG | xong (v0.11.0), CHƯA quét server thật; xuất PNG chưa làm (SVG mở được ở mọi trình duyệt) |
| 5 | Cụm do app gợi ý + user sửa, **ma trận mặc định**, sơ đồ theo cột cố định, lọc Production / Staging, cảnh báo nối chéo môi trường | xong (chưa ship, vẫn ẩn), chụp harness `case=fleet`; CHƯA test GUI app thật |
| 6 | Chế độ tập trung một máy (chỉ hàng xóm 1–2 bước), "giả sử hỏng" dạng danh sách theo cụm, xuất SVG cho sơ đồ cụm | xong (chưa ship, vẫn ẩn). Logic thuần `neighborhood` (`infraMap.ts`), `clusterImpact` (`infraCluster.ts`), `buildClusterSvg` (`clusterSvg.ts`) có test; SVG đã render thử bằng Electron. Tập trung: nút ở panel chi tiết máy (chỉ ĐỔI HIỂN THỊ, ảnh hưởng vẫn tính trên cả sơ đồ). Giả sử hỏng theo cụm: nút ở panel chi tiết cụm + danh sách "Cụm bị ảnh hưởng" dưới banner. CHƯA test GUI app thật |

Sau đợt 6: nút **Dừng** cho lượt quét bấm tay (`INFRAMAP_CANCEL`): máy chưa tới lượt bỏ qua, máy đang quét dở thì thôi không chờ. CHƯA test GUI / CHƯA quét server thật.

Cùng đợt (v0.15.6, vẫn ẩn): ma trận cụm có thêm bố cục **Danh sách** bên cạnh **Bảng** (`ClusterMatrix.tsx`): mỗi cụm gọi đi là một thẻ, mỗi dòng là một cụm nó gọi kèm service, thanh tỉ lệ và số kết nối. Khi có từ 4 cụm gọi đi trở xuống thì mặc định là Danh sách (bảng lúc đó phần lớn là ô rỗng); lựa chọn của user nhớ ở localStorage `infra.infraMap.mxLayout`. Ô của bảng tô đậm hơn (14–60% màu nhấn, trước là 10–44%). CHƯA test GUI app thật.

## 8. Ghi chú phát hành

Đã chuyển vào CHANGELOG.md mục **[0.16.0]** (bản ở đó là bản chuẩn, có thêm đợt 6: tập trung một máy, "giả sử cả cụm hỏng",
xuất SVG ở mọi chế độ xem). Khối dưới là bản soạn lúc tính năng còn ẩn, giữ để đối chiếu.

### Added

- **Infrastructure map.** A new tab under Across the fleet (also in Ctrl+K) that draws your servers as a diagram and shows what breaks when one of them fails.
  - **It opens on a matrix of clusters, so a large system stays readable.** The app groups servers that do the same job into clusters, such as the 5 application servers, each MySQL primary with its replicas, or the Elasticsearch nodes, and keeps Production and Staging apart. Rows are the clusters that call, columns the clusters they call, and each cell is the number of connections between the two, shaded darker for more. A ▲ marks stuck connections, a ✕ a lost connection or a server that is down, and a ⇄ a link between Production and Staging, such as a staging server using the production database. Click a cell to see every server-to-server connection behind it. With only a few clusters the same numbers show as a **List** of cards, one per calling cluster, and a switch above the matrix moves between List and Table.
  - **Clusters view** lays the same clusters out in fixed columns, entry, applications, data and external, with one line per pair of clusters. Expand a cluster to see its servers, and click a server to open it in the per-server map.
  - **Fix the clusters the app got wrong.** Rename a cluster, set its environment or column, move a server to another cluster or into a new one, merge two clusters, or go back to the suggestion. Only your changes are saved, so clusters still follow new scans.
  - **It starts from what the app already knows:** your hosts and groups, the SSH jump paths, tunnels, replication clusters and URL checks. Each server shows its live CPU, RAM and traffic from Monitoring, with a green, orange or red dot.
  - **Scan to see which service talks to which.** The app reads the open TCP connections on each host over its usual SSH path (`hostname -I` and `ss`, or `netstat` where `ss` is missing). These commands only read, need no root, and install nothing. It then draws a line from each server to the ones it connects to, named after the service and showing how many connections, for example `MySQL ×24` or `HTTP 8080 ×14`. Visitors from the internet are grouped into one Internet node. Connections to outside services are grouped by service. SSH itself is left out. Up to 4 hosts are scanned at a time, and **Stop** ends a scan you started: hosts not reached yet are skipped. With Auto rescan on, hosts that scanned fine are read again every 2 minutes while the tab is visible.
  - **New servers and services are pointed out.** A private address your servers talk to that is not in your host list appears as a dashed node and in a suggestions list. Its Add as host button opens the host editor, filled in from the server that saw it: same group, jump path, user and key, but no password. A port that started listening within the last 24 hours is marked NEW.
  - **Connections in trouble turn orange:** connection attempts nobody answers (`SYN-SENT`), and connections the other side closed while this server never finished closing them (20 or more in `CLOSE-WAIT`).
  - **A lost connection turns into a red dashed line.** The app remembers which connections a server keeps open scan after scan. When a steady one is missing from two scans in a row, the line stays on the map in red, a banner names it, and the server that lost it, plus everything that depends on that server, is outlined as affected. Connections that come and go, such as a nightly job, are never reported as lost.
  - **Alerts go to the notification center and the tray.** A lost connection, a reconnect, a connection nobody answers for two scans, and a pile of `CLOSE-WAIT` each become an event under the new Map source that names the server, the other end and the service, such as web-01 losing MySQL on app-03. With OS notifications on, you also get a tray notification. When many happen at once, such as one database taking ten servers down with it, they are grouped into a single notification.
  - **Watch in background.** While the tab is closed, the app still rescans every 2 minutes the hosts that have Monitoring on, are answering it and were scanned for the map before, two at a time. It only runs while the vault is unlocked and does not keep the vault from locking. A host that needs a password typed in, or has a host key the app has not seen, is skipped instead of popping up a prompt. Turn it off with the Watch in background box.
  - **Traffic on each line.** Lines show how much data flows, for example `MySQL ×24 · 1.3 MB/s`, and clicking a line shows each direction. It is the average between the last two scans, read from the byte counters of `ss`, so it appears from the second scan. On machines whose `ss` has no byte counters, the details panel says so.
  - **Scan with sudo, per host.** Tick it in a host's details to see the process names of every user. The app runs `sudo -n`, which never asks for a password: if sudo wants one, the normal scan runs and the panel tells you. Each scan may add a line to the server's authentication log.
  - **The AI assistant and MCP clients can read the map.** Two new tools: `get_infra_map` lists what each shared host connects to and which connections are lost or not answered, and `impact_of` lists what is affected if a node fails. They only see shared hosts and never see an address: an unknown machine is called `unknown-1`, an outside service `external-443`.
  - **Export SVG** saves the whole map as an image, including the parts outside the view, in the positions you arranged.
  - **When a server stops answering, everything that depends on it is outlined in orange**, directly or through other servers, and a banner says how many nodes are affected. What if this fails shows the same for any node without anything being down.
  - **Click a node for details:** live metrics, the services it offers and how many clients each has, what it depends on, who depends on it, its SSH path and tunnels. From there you can open a terminal, scan it again or add it to Monitoring.
  - **Draw what the app cannot see.** Add nodes for things you cannot SSH into, such as a load balancer, a CDN, a firewall or an outside API, and drag from one node's dot to another to draw a dependency. They count when working out what is affected. Node positions are remembered on this computer and are not synced.
  - **Pick a group** so a large fleet stays readable, and turn each kind of line on or off. Large layers wrap into several rows, and line labels hide when you zoom far out.
  - **Light on your computer.** A hidden tab costs nothing. Lines move for 4 seconds when something changes and then stay still, because moving lines keep the GPU busy. On a test map of 100 servers and 210 lines, the open, idle tab used about 0.1% of one CPU core and about 50 MB of extra memory.
