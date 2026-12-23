# FINANCIAL SAFETY – SOURCE AUDIT (PHASE 0)

> Trạng thái: **Hoàn tất audit – chưa sửa file production nào.**
> Phương pháp: đọc mã nguồn `api/gas.js`, `src/Tab1.html`, `src/Tab3.html` + truy vấn **chỉ đọc** (SELECT) trên `KIAN_DATABASE_URL` và `STIEN_DATABASE_URL` ngày 2026-11-12.

## 1. Kiến trúc thực tế

| Lớp | Thành phần | Ghi chú |
|---|---|---|
| Frontend | `src/Index.html`, `src/Tab1.html`…`Tab8.html` → `scripts/bundle-html.js` → `public/index.html` | Shim `google.script.run` gọi `POST /api/gas` với `{ action, args }` + `Authorization: Bearer <token>` |
| Backend | `api/gas.js` (Vercel Serverless, ESM, `export default handler`) | Một `switch(action)` lớn |
| Tenant | `parseSessionToken(token)` (`api/gas.js` L39) → `{ userId, username, dbTarget, role }` | `dbTarget` quyết định DB. **Lưu ý:** nếu token không decode được, hàm fallback đoán tenant theo chuỗi `stien`/`tien` – không phải xác thực chặt |
| DB | Neon PostgreSQL, 2 DB tách biệt Kian / STien | Cùng schema |
| GAS cũ | `src/Server_*.js` | Không phải luồng production |

## 2. Nguồn dữ liệu đã xác minh

| Chỉ số | Nguồn chính thức | Ghi chú |
|---|---|---|
| Tiền thực tế | `wallets.current_balance` với `type IN ('DEBIT','CASH')`, `is_deleted=false`, `is_hidden=false` | DB hiện chỉ có `DEBIT`, `CREDIT`, `VIRTUAL` (chưa có `CASH`) |
| Dư nợ thẻ | `wallets.debt` (`type='CREDIT'`) | `wallets.current_balance` của CREDIT = hạn mức còn lại → **không bao giờ cộng** |
| Pre-order | `wallets.preorder` (`type='CREDIT'`) | Bao gồm cả đơn mua PRE-ORDER **và** chi tiêu gia đình PRE-ORDER trên thẻ |
| Công nợ | `debts.remaining_debt`, `type IN ('THU','TRA')`, `status IN ('DANG_NO','DA_TRA')` | Không có cột hạn trả (`due_date`), không có cột liên kết đơn |
| Tồn kho | `business_orders.inventory_remaining * unit_price` (Tab 3 `totalStockValue`) | Tính trong `getAppData` |
| Chi tiêu gia đình | `family_transactions` + `categories` (`HU_THUNHAP` / `HU_CHITIEU` / `HU_KHAC`) | `type` lẫn hoa thường (`Chi`/`CHI`/`Thu`/`THU`) |
| Tỷ lệ hũ Kian | `jar_configs` (theo tháng) | STien không dùng |

## 3. Luồng ghi liên quan

| Action | Ảnh hưởng ví |
|---|---|
| `savePurchaseOrder` (L4883) | DEBIT: `current_balance -= total`. CREDIT PRE-ORDER: `preorder += total`. CREDIT thường: `debt += total`. Mượn thẻ (`isMuonThe`): **không** đụng ví, tạo `debts` TRA nội dung `Mượn thẻ mua hàng đơn <PO>` |
| `confirmPreOrderPayment` | `preorder -= amt`, `debt += amt` (không tăng tổng nghĩa vụ) |
| `confirmRefundOrderPayment` | Cộng ví nhận hoàn khi xác nhận |
| `saveDebt` (L6143) | Tạo `debts`; nếu chọn ví thì đổi `current_balance` |

## 4. Kết quả dữ liệu thực tế

### Kian
- Ví hiển thị: DEBIT 8 ví, tổng **¥14,005,831**; CREDIT 10 thẻ: `debt` **¥469,579**, `preorder` **¥379,560**, tổng hạn mức ¥12,500,000.
- **Kiểm tra nhất quán Pre-order: KHỚP** – `wallets.preorder` = tổng PO PRE-ORDER mở trên từng thẻ.
- Công nợ mở: THU 34 dòng ¥487,925; TRA 39 dòng **¥6,896,603**, trong đó:
  - `1F – Mượn tiền mua nhà` ¥4,000,000 và `Mẹ – Tiền mua nhà` ¥2,000,000 (**khoản vay dài hạn**).
  - Phần còn lại ~¥896,603 là ứng hộ / đối tác trả hộ ngắn hạn.
  - **0** dòng TRA gắn ví CREDIT của mình, **0** dòng Mượn thẻ, **0** dòng có ledger hoặc tham chiếu PO → **hiện tại không có trùng TRA ↔ dư nợ thẻ.**
- `family_transactions`: dữ liệu từ 2026-08-18 → chỉ có **2 tháng hoàn chỉnh (09, 10)**. Hũ Thiết yếu: T9 ¥114,231 · T10 ¥325,697 (biến động lớn).
- 28 dòng `hu_id` rỗng – toàn bộ là `[Ứng hộ nhóm]` (khoản ứng cho nhóm, phải loại).
- Không có dòng hoàn tiền (Thu) nằm trong hũ `HU_CHITIEU`.
- `wallets.debt` **không khớp** tổng `wallet_ledger` CARD_DEBT (quy ước `direction` cũ không đồng nhất) → **không dùng ledger để tính nghĩa vụ**.

### STien
- DEBIT 9 ví ¥599,594; CREDIT 17 thẻ: `debt` = 0, `preorder` **¥2,778,490**; **hầu hết thẻ `credit_limit = 0`** (chưa cấu hình).
- Pre-order chủ yếu từ chi tiêu gia đình PRE-ORDER (chưa bấm "Đã trừ thẻ") – khớp `wallets.preorder`.
- Không có công nợ.
- `family_transactions` chỉ từ **2026-11-10** → `INSUFFICIENT_DATA`.

## 5. Điểm nguy cơ tính trùng / sai lệch

| # | Nguy cơ | Mức | Kết luận |
|---|---|---|---|
| R1 | Cộng `current_balance` của CREDIT vào tiền mặt | Cao | Lọc chặt `type IN ('DEBIT','CASH')` |
| R2 | Trừ cả `preorder` lẫn `debt` cho cùng khoản | Thấp | Luồng chuyển đổi tách bạch, đã kiểm chứng khớp |
| R3 | TRA trùng dư nợ thẻ | Thấp (hiện 0) | Cần quy tắc đối chiếu cho tương lai (xem Design §4) |
| R4 | Mượn thẻ: TRA + PO không ví | Trung bình | Tính đúng 1 lần ở TRA; PO không ví không vào preorder |
| R5 | Khoản vay dài hạn (mua nhà) bị coi là nghĩa vụ ngắn hạn | **Cao** | Phải phân loại kỳ hạn TRA |
| R6 | STien thiếu hạn mức thẻ → mọi đơn CREDIT "vượt hạn mức" | **Cao** | `credit_limit = 0` ⇒ `UNKNOWN`, không chặn |
| R7 | STien preorder lớn hơn tiền mặt → Tiền khả dụng âm sâu | Cao | Hiển thị đúng sự thật + cảnh báo dữ liệu |
| R8 | `savePurchaseOrder` gửi lại cùng `id` sẽ cộng ví 2 lần (`ON CONFLICT` chỉ upsert dòng đơn) | Trung bình (rủi ro **có sẵn**) | Ngoài phạm vi; ghi nhận |
| R9 | Fallback `parseSessionToken` đoán tenant | Trung bình (có sẵn) | Module mới chỉ chấp nhận token decode hợp lệ |
| R10 | Thiếu lịch sử chi tiêu | Cao | `INSUFFICIENT_DATA` + mức tối thiểu thủ công |

## 6. Thông tin còn thiếu
1. Hạn trả của từng khoản TRA (DB không có).
2. Hạn mức thẻ STien.
3. Quy ước hoàn tiền chi tiêu gia đình (hiện chưa có dữ liệu mẫu).
