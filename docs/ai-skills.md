# Kỹ năng AI (AI skills)

Trợ lý AI tự rút quy trình điều tra từ những lần làm trước, để lần sau gặp loại việc tương tự thì
làm theo thay vì mò lại từ đầu. Ý tưởng lấy từ vòng học của
[hermes-agent](https://github.com/NousResearch/hermes-agent) (MIT), **viết lại** cho app này:
không dùng mã, không chép prompt, và khác một điểm lớn. Ở đây AI **không bao giờ ghi thẳng vào
kho**: mọi thứ nó viết thành đề xuất, user duyệt rồi mới có hiệu lực.

## 1. Skill là gì

Một quy trình cho **một loại việc** (Apache trả lời chậm, replication trễ, đĩa đầy…), không phải
nhật ký một sự cố. Gồm:

| Trường | Giới hạn | Ghi chú |
|---|---|---|
| `name` | ≤ 64, `a-z0-9-` | Khoá cho `skill_view`. Đặt theo loại việc, không theo host / ngày / chuỗi lỗi |
| `description` | một câu, ≤ 120 | Nằm trong lời dặn của **mọi** lượt chat, nên phải ngắn |
| `category` | web · database · system · network · container · security · other | |
| `body` | Markdown, ≤ 12 000 | Các mục: Khi nào dùng · Quy trình · Bẫy · Xác nhận nguyên nhân · Lệnh sửa đề xuất |

Cờ: **ghim** (luôn đứng đầu danh sách model thấy, không bị cắt vì trần ký tự), **khoá** (AI không
được đề xuất sửa; user vẫn sửa tay được), **lưu trữ** (model không thấy nữa, vẫn giữ lại).

## 2. Model dùng skill thế nào (lúc trả lời)

- Lời dặn chỉ có khối `## Skills` với `<available_skills>`: mỗi skill một dòng `- tên: mô tả`,
  ghim trước rồi dùng nhiều trước, trần 5 000 ký tự (`buildSkillIndex`). Chưa có skill nào thì
  không có khối này và không có công cụ `skill_view`. Khối `## Suggesting a skill` và công cụ
  `suggest_skill` thì luôn có (xem mục 4).
- Thân skill chỉ nạp khi cần, qua công cụ `skill_view` (tên). Mỗi lần nạp tăng `useCount`.
- Kết quả `skill_view` luôn kèm câu nhắc **skill là ghi chú, không phải quyền**: lệnh trong skill
  vẫn đi qua `classifyMcpCommand` và hộp duyệt như mọi lệnh khác, lệnh sửa chỉ được đưa cho user
  trong khối ```sh.
- Khung chat hiện lời gọi `skill_view` thành dòng "Làm theo skill · tên-skill".

## 3. "Lưu thành skill" (lúc học)

Nút 🧠 trên khung chat (bật khi đã có câu trả lời và không đang chạy) → IPC `ai:skills:learn`:

1. Main làm sạch cuộc trò chuyện (`sanitizeMessages`) rồi tóm thành **một khối chữ**
   (`chatDigest`): kết quả công cụ cắt còn ~900 ký tự, id host đổi thành nhãn, quá 40 000 ký tự
   thì giữ 30% đầu và phần cuối. Không gửi lại dạng gọi công cụ gốc: lượt học chỉ khai báo công
   cụ skill, và vài nhà cung cấp từ chối lịch sử gọi tới công cụ không khai báo.
2. Một lượt model riêng (`skillLearnSystemPrompt`, tối đa 6 bước) chỉ có hai công cụ:
   `skill_view` và `propose_skill`. **Không công cụ nào chạm tới server.**
3. Luật của `propose_skill` (`createSkillToolRunner`, mode `learn`):
   - `update` phải `skill_view` trước; phiên bản đã đọc thành `baseVersion`.
   - Skill bị khoá: từ chối. `create` trùng tên: bảo dùng `update`.
   - Bản nháp qua `scanSkillDraft`; có lỗi thì trả lý do cho model sửa, không vào hàng chờ.
   - Tối đa 3 đề xuất một lần.
4. Đề xuất cũ cho **cùng skill** (sửa) hoặc **cùng tên** (tạo mới) bị thay; hàng chờ giữ tối đa 50.
5. Có đề xuất thì ghi một sự kiện vào trung tâm thông báo, **chỉ ghi số lượng**: `events.db`
   không mã hoá, nên không ghi tên hay nội dung skill.

Lời dặn của lượt học giữ những bài học đắt giá của hermes: skill ở mức loại việc; sửa skill có sẵn
trước khi tạo mới, sửa câu sai tại chỗ chứ không nối thêm "UPDATE:"; **không lưu** cách chưa chạy
được, lỗi môi trường lúc đó (thiếu binary, host không vào được), câu kiểu "công cụ X không dùng
được" (thành lời từ chối kéo dài sau khi nguyên nhân đã hết), chuyện kể một lần.

## 4. Gợi ý lưu / sửa skill

Dưới khung chat có thể hiện một dải "💡 …" với nút **Lưu thành skill** / **Đề xuất sửa** và
**Bỏ qua**. Dải này **không ghi gì**: bấm nút mới chạy lượt học ở mục 3, và kết quả vẫn là đề xuất
chờ duyệt. Có hai nguồn, cùng một hàm quyết định `skillLearnHint(messages)` (thuần, ở shared):

1. **Trợ lý gợi ý** (ưu tiên): ở lượt chat thường model có công cụ `suggest_skill`
   (`{kind: create|update, skill?, reason}`). Công cụ chỉ trả "đã hiện cho user, chưa lưu gì";
   mỗi lượt gọi được một lần, `update` phải trỏ tới skill có thật và chưa lưu trữ. Lượt học
   (mode `learn`) không có công cụ này. Khung chat không vẽ lời gọi này; dải gợi ý hiện lý do.
2. **App tự nhận ra** (đếm, không tốn token), xét lượt cuối đã xong (không lỗi, không dừng, không
   chạm trần bước):
   - Cuộc chat đã nạp skill mà sau lần nạp cuối có lệnh `run_command` bị lỗi / chặn / từ chối
     → "Skill X có thể đã cũ" + **Đề xuất sửa**. Lượt học khi đó được dặn đọc skill trước và
     **không đề xuất gì** nếu không có cách tốt hơn.
   - Chưa dùng skill nào mà lượt cuối gọi ≥ `SKILL_HINT_MIN_STEPS` (4) công cụ → "Cuộc điều tra
     này (N bước) có vẻ đáng lưu".

Mỗi cuộc chat gợi ý tối đa một lần: bấm nút hay **Bỏ qua** đều đưa id cuộc chat vào `hintDone`
(localStorage `infra.skills.hintDone`, giữ 300 id gần nhất) và cuộc đó không hỏi lại.

## 5. Duyệt (tab 🧠 Kỹ năng AI)

- Đề xuất sửa hiện **khác biệt** (mô tả, nhóm, thân) so với bản hiện tại; đề xuất mới hiện nội dung.
- **Chấp nhận** · **Sửa rồi chấp nhận** · **Bỏ đề xuất**.
- Skill đã đổi sau lúc AI đọc (`version ≠ baseVersion`): nút Chấp nhận tắt (kho báo `CONFLICT`),
  chỉ còn "Sửa rồi chấp nhận", và form hiện khác biệt giữa bản hiện tại và bản AI để gộp tay.
- Khoá **không** chặn user chấp nhận đề xuất có sẵn: khoá chặn AI đề xuất, còn đây là user tự quyết.
- Mọi đường ghi (lưu tay, chấp nhận, khôi phục) quét lại ở main bằng `scanSkillDraft`. Renderer quét
  chỉ để hiện cảnh báo sớm; main mới là cổng.

## 6. Quét bản nháp

| Mức | Mã | Khi nào |
|---|---|---|
| ⛔ lỗi (chặn lưu) | `name`, `description`, `body`, `category` | Sai hình thức |
| ⛔ | `hidden-chars` | Ký tự vô hình / đảo chiều (kiểu Trojan Source) |
| ⛔ | `secret` | `redactOutput` thấy mật khẩu / key / token. Chỉ báo **số dòng**, không lặp giá trị |
| ⚠ cảnh báo | `injection` | Câu kiểu "ignore previous instructions" |
| ⚠ | `address` | Địa chỉ IPv4: nên gọi theo tên host / vai trò |
| ⚠ | `fix-command` | Lệnh trong khối ```sh mà bộ lọc chặn: hợp lệ ở mục "Lệnh sửa đề xuất", chỉ để user thấy |
| ℹ | `needs-approval` | Lệnh sẽ hỏi duyệt mỗi lần chạy |

Chỉ lệnh trong khối ```sh / bash / shell / zsh / console được tính (`extractSkillCommands`, bỏ
dấu nhắc `$ `, gộp dòng nối `\`).

## 7. Lưu trữ

Vault migration v28, ba bảng; tên / mô tả / thân **mã hoá bằng DEK**, cột thường chỉ có số và cờ:

- `agent_skills`: bản hiện hành + cờ + `use_count`. Tối đa 200 skill.
- `agent_skill_versions`: mỗi lần lưu một dòng (kèm ghi chú: lý do của AI, `restore vN`), giữ 30
  bản gần nhất. `ON DELETE CASCADE`: user xoá skill là mất cả lịch sử (hộp xác nhận nói rõ; muốn
  tạm ngừng thì Lưu trữ).
- `agent_skill_proposals`: hàng chờ. `skill_id` **không** có khoá ngoại: skill bị xoá thì đề xuất
  vẫn đọc được, chấp nhận sẽ báo `NOT_FOUND`.

Không nằm trong `SYNC_TABLES`: skill không đồng bộ sang máy khác. Khôi phục một phiên bản cũ tạo
phiên bản **mới** mang nội dung cũ; lịch sử không bị viết lại.

Lỗi qua IPC mất lớp, nên mã lỗi nằm trong message: `AGENT_SKILL_<MÃ>` (`NOT_FOUND`, `CONFLICT`,
`NAME_TAKEN`, `CAP`, `LOCKED`, `INVALID`, `EMPTY_CHAT`, `BUSY`, `NO_AI`). Renderer đổi thành câu
theo ngôn ngữ của user (`skillErrorText`).

## 8. Mã nguồn

| Phần | File |
|---|---|
| Kiểu, kiểm tra, danh sách cho lời dặn (thuần, dùng chung) | `packages/shared/src/agentSkills.ts` |
| Kho trong vault | `packages/core/src/agent/skillStore.ts` |
| Quét lệnh, công cụ, lời dặn lượt học, tóm tắt chat | `packages/core/src/agent/skills.ts` |
| IPC + lượt học | `apps/desktop/src/main/ipc/aiSkills.ts` |
| Nối `skill_view` / `suggest_skill` vào lượt chat | `apps/desktop/src/main/ipc/aiChat.ts`, `packages/core/src/ai/chat/prompt.ts` |
| Tab + nút trên khung chat | `apps/desktop/src/renderer/src/components/skills/` |
| Ba công cụ MCP | `packages/core/src/mcp/skillTools.ts`, `apps/desktop/src/main/ipc/mcp.ts` |
| Test | `packages/core/src/agent/skills.test.ts`, `skillStore.test.ts`, `packages/core/src/mcp/skillTools.test.ts` |

## 9. AI bên ngoài qua MCP (v0.24.0)

Công tắc riêng ở tab MCP (`skills` trong `mcp-settings.json`, **mặc định tắt**). Bật thì MCP server có thêm
`list_skills`, `skill_view`, `propose_skill` (`packages/core/src/mcp/skillTools.ts`); tắt thì như công cụ lạ.
Trợ lý trong app không đi qua công tắc này.

- **Không đường nào ghi thẳng vào kho.** `propose_skill` chỉ thêm vào hàng chờ, kèm `source` = tên client tự
  khai (nằm trong phần mã hoá của đề xuất, không thêm migration). Trang duyệt hiện "qua MCP: …".
- **Đọc trước khi sửa**: `update` phải gửi `base_version` đúng phiên bản hiện tại, và chính client đó phải
  đã `skill_view` phiên bản ấy trong lần chạy app này.
- **Địa chỉ** (IPv4 và hostname đã lưu) hiện thành `[address-N]`, trừ loopback. AI gửi lại cả thân skill khi
  sửa nên phải trả lại giá trị thật, không thì mỗi lần sửa là hỏng skill: số N tính lại được từ chính phiên
  bản đó, không phải nhớ gì. Số lạ thì từ chối.
- Tên host **không** che: skill có thể nhắc host chưa chia sẻ. Chữ ở công tắc nói rõ điều này.
- Hàng chờ: tối đa 10 đề xuất từ ngoài (để không đẩy bản khác ra khỏi trần 50), và không thay đề xuất chưa
  duyệt của trợ lý trong app.
- `mcp-activity.json` không mã hoá: chỉ ghi tên công cụ và `create` / `update`.

## 10. Chưa làm (P2 trở đi)

- **Học tự động** (kiểu nudge của hermes: tự chạy lượt học nền, không đợi user bấm). Hiện mới có
  dải gợi ý ở mục 4. Khi làm: **mặc định tắt**, và kết quả vẫn chỉ là đề xuất chờ duyệt.
- Dọn skill cũ (không dùng lâu → gợi ý lưu trữ; không bao giờ tự xoá, không đụng skill ghim/khoá).
- Bộ nhớ ngắn về user / môi trường (kiểu MEMORY.md của hermes).
- Xuất / nhập skill ra file.
