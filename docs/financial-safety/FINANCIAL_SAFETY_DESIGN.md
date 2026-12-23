# FINANCIAL SAFETY – DESIGN (PHASE 1)

> **Tính năng thử nghiệm (EXPERIMENTAL).** Mục tiêu số 1: **không ảnh hưởng hệ thống hiện tại.**
> Trạng thái: Chờ duyệt – chưa code.

## 1. Nguyên tắc cô lập (Experimental Isolation)

| Nguyên tắc | Cách thực hiện |
|---|---|
| Tắt mặc định | `financial_safety_settings.enabled = false` cho cả Kian & STien. Khi tắt: không hiển thị UI, không gọi API, không đổi hành vi |
| Chỉ đọc dữ liệu cũ | Engine chỉ `SELECT` từ `wallets`, `debts`, `business_orders`, `family_transactions`, `categories`, `jar_configs`. **Không `UPDATE`/`INSERT` vào bảng cũ** |
| Ghi riêng | Chỉ ghi vào 3 bảng mới |
| Không sửa `savePurchaseOrder` | Giai đoạn thử nghiệm: kiểm tra chạy **trước** khi gọi lưu đơn (bước trung gian ở client + xác nhận server). Luồng lưu đơn cũ giữ nguyên 100% |
| Lỗi không lan | Mọi lỗi của engine → trả `INVALID` + lý do, **không bao giờ chặn** việc lưu đơn hay tải trang |
| Tải độc lập | Dashboard gọi API riêng, **không** gộp vào `getAppData` (không làm chậm trang) |
| Code tách file | `api/financialSafety.js` (logic) + 1 dòng route trong `api/gas.js`; UI là khối riêng trong `Tab1.html`/`Tab3.html` |
| Rollback | Tắt `enabled` (tức thì) → hoặc revert commit → hoặc `DROP` 3 bảng mới. Không cần khôi phục dữ liệu cũ |

## 2. Quyết định đã khóa

| Hạng mục | Quyết định |
|---|---|
| CashAndBank | `DEBIT`, `CASH`; loại `is_hidden`, `is_deleted` |
| CREDIT / VIRTUAL | Không tính tiền mặt |
| CardDebt | `SUM(wallets.debt)` CREDIT |
| PreOrderCommitments | `SUM(wallets.preorder)` CREDIT |
| HU_KHAC | Loại khỏi chi tiêu thiết yếu |
| Hũ thiết yếu | Lưu theo `categories.id` (`HU_CHITIEU`), riêng từng tenant |
| Inventory, THU | Hiển thị riêng, không cộng vào tiền khả dụng |
| Quỹ dự phòng | 3 tháng, chế độ AUTO / MANUAL / HYBRID |
| Cảnh báo | 4 cấp, chế độ WARN, bắt buộc tick + lý do |
| Tenant | Chỉ lấy từ session hợp lệ; **không** nhận `userId`/`dbTarget` từ frontend |

## 3. Giải pháp vấn đề 1 – Quỹ dự phòng: Target ≠ Saved

Vì nguyên tắc **không tách tài khoản**, không có "tài khoản tiết kiệm riêng". Quỹ được bảo vệ bằng **thứ tự ưu tiên phân bổ** trên cùng một nguồn tiền:

```
CashAndBank
  → (1) Nghĩa vụ ngắn hạn  (CardDebt + PreOrder + ShortTermTRA)
  → (2) Quỹ bảo vệ gia đình (ReserveTarget)
  → (3) SafetyBuffer
  → (4) Phần còn lại = AvailableToPurchase
```

| Chỉ số | Công thức | Ý nghĩa hiển thị |
|---|---|---|
| `ReserveTarget` | `EffectiveMonthlyExpense × ReserveMonths` | "Mục tiêu cần có" |
| `CashAfterObligations` | `CashAndBank − Obligations` | |
| `ReserveSaved` | `CLAMP(CashAfterObligations, 0, ReserveTarget)` | "Đã đảm bảo được" (số tiền thực tế đang phủ được) |
| `ReserveShortfall` | `ReserveTarget − ReserveSaved` | "Còn thiếu" |
| `ReserveCoverage` | `ReserveSaved / ReserveTarget` | % |
| `AvailableToPurchase` | `CashAndBank − Obligations − ReserveTarget − SafetyBuffer` | Có thể âm |

- Dùng **ReserveTarget** (không phải ReserveSaved) trong công thức sức mua ⇒ khi quỹ còn thiếu, `AvailableToPurchase ≤ 0` ⇒ mọi đơn mới vào `OVER_LIMIT` (WARN). Đây là ý nghĩa "gia đình được ưu tiên trước kinh doanh".
- Dashboard luôn hiển thị 3 con số tách biệt: **Mục tiêu / Đã đảm bảo / Còn thiếu** – không hiển thị mục tiêu như số tiền đang có.
- (Tùy chọn Giai đoạn 2) Cho phép gắn một số ví DEBIT làm "ví dự phòng" để tính `ReserveSaved` theo số dư thật.

## 4. Giải pháp vấn đề 2 – TRA trùng & Mượn thẻ

Engine phân loại **từng dòng** `debts` (`type='TRA'`, `remaining_debt > 0`, `status <> 'DA_TRA'`) theo thứ tự:

| Thứ tự | Nhận diện | Phân loại | Tính vào |
|---|---|---|---|
| 1 | Có trong `excluded_debt_ids` của settings | `EXCLUDED` | Không tính (hiển thị riêng) |
| 2 | Có trong `long_term_debt_ids` của settings | `LONG_TERM` | Không vào sức mua; hiển thị "Nợ dài hạn" |
| 3 | `wallet_id` là thẻ CREDIT của mình **và** có `wallet_ledger` cùng `order_id = debts.id` ghi `CARD_DEBT` | `IN_CARD_DEBT` | Không tính (đã nằm trong `wallets.debt`) |
| 4 | Nội dung `Mượn thẻ mua hàng đơn <PO>` và PO tồn tại với `wallet_id` rỗng | `BORROWED_CARD` | Tính **1 lần** ở `ShortTermTRA` (PO không ví → không vào preorder) |
| 5 | Nội dung tham chiếu PO có `wallet_id` là ví của mình | `POSSIBLE_DUPLICATE` | Không tính + cảnh báo "cần kiểm tra" |
| 6 | Còn lại | `SHORT_TERM` | Tính vào `ShortTermTRA` |

- Không loại TRA chỉ vì `wallet_id` trỏ tới CREDIT; phải có bằng chứng (ledger/PO).
- Với dữ liệu hiện tại của Kian: 2 khoản mua nhà (¥6,000,000) cần được đánh dấu `LONG_TERM` trong Safety Settings; 37 khoản còn lại → `SHORT_TERM` (~¥896,603).
- `debts` không có hạn trả ⇒ mặc định coi TRA là ngắn hạn, người dùng chủ động đánh dấu dài hạn (an toàn hơn).
- (Đề xuất Giai đoạn 2, không làm bây giờ) thêm cột `source_order_id` vào `debts` để liên kết chặt thay vì parse nội dung.

## 5. Giải pháp vấn đề 3 – ActualMonthlyAverage

```
Months   = 3 tháng HOÀN CHỈNH gần nhất (không tính tháng hiện tại)
Rows     = family_transactions
           WHERE hu_id ∈ EssentialJarIDs
             AND categories.type = 'HU_CHITIEU'
Loại     : HU_KHAC, HU_THUNHAP, hu_id rỗng / không resolve được
           content bắt đầu "[Ứng hộ nhóm]", "Điều chỉnh Hũ từ ", note chứa "Chuyển hũ"
           status DELETED / CANCELLED / VOID
           status PRE-ORDER  (theo yêu cầu – xem Câu hỏi Q2)
Dấu      : LOWER(type) ∈ ('chi','khoản chi','chi tiêu')  → +amount
           LOWER(type) ∈ ('thu','khoản thu')  trong hũ thiết yếu → −amount (hoàn tiền)
MonthTotal = MAX(0, Σ theo tháng)
Actual     = AVG(MonthTotal) trên số tháng có dữ liệu
```

| Trạng thái dữ liệu | Điều kiện | Xử lý |
|---|---|---|
| `OK` | đủ 3 tháng hoàn chỉnh | Dùng bình thường |
| `PARTIAL_DATA` | 1–2 tháng | Dùng nhưng gắn nhãn cảnh báo |
| `INSUFFICIENT_DATA` | 0 tháng | AUTO không dùng được → dùng `MonthlyEssentialFloor` |

`EffectiveMonthlyExpense`:
- `AUTO` = Actual (nếu `INSUFFICIENT_DATA` → `INVALID`, nhắc chuyển MANUAL)
- `MANUAL` = Floor
- `HYBRID` = `MAX(Actual, Floor)` (khuyến nghị mặc định)

Hiện trạng: Kian = `PARTIAL_DATA` (T9, T10); STien = `INSUFFICIENT_DATA`.

## 6. Công thức chính thức

```
CashAndBank        = Σ current_balance  (DEBIT, CASH; visible)
CardDebt           = Σ debt             (CREDIT; not deleted)
PreOrder           = Σ preorder         (CREDIT; not deleted)
ShortTermTRA       = Σ remaining_debt   (TRA phân loại SHORT_TERM + BORROWED_CARD)
Obligations        = CardDebt + PreOrder + ShortTermTRA
AvailableToPurchase= CashAndBank − Obligations − ReserveTarget − SafetyBuffer
InventoryRatio     = CashAndBank > 0 ? InventoryCost / CashAndBank × 100 : null
```

Đơn mua mới (mọi nguồn – DEBIT, CREDIT, Mượn thẻ – đều làm giảm sức mua đúng 1 lần):
```
AvailableAfter = AvailableToPurchase − PurchaseAmount
Ratio          = AvailableAfter / AvailableToPurchase   (chỉ khi AvailableToPurchase > 0)
```
- `isOpeningStock` (nhập tồn đầu kỳ, không chi tiền) → bỏ qua kiểm tra.

| Cấp | Điều kiện (mặc định, cấu hình được) |
|---|---|
| `NORMAL` | Ratio ≥ 50% |
| `CAUTION` | 20% ≤ Ratio < 50% |
| `HIGH_RISK` | 0 ≤ Ratio < 20% |
| `OVER_LIMIT` | AvailableAfter < 0 **hoặc** AvailableToPurchase ≤ 0 |
| `INVALID` | Thiếu dữ liệu / lỗi / settings không hợp lệ |

Kiểm tra hạn mức thẻ (độc lập):
```
credit_limit > 0 : CardAvailable = credit_limit − debt − preorder ; After = CardAvailable − amount
                   After < 0 → CARD_OVER_LIMIT (không được miễn bởi xác nhận rủi ro chung)
credit_limit = 0 : CARD_LIMIT_UNKNOWN → cảnh báo "Chưa cấu hình hạn mức", không chặn
```
> Ứng dụng hiện tại **không chặn** đơn vượt hạn mức thẻ. Vì là thử nghiệm, `CARD_OVER_LIMIT` hiển thị cảnh báo đỏ và **không cho bấm "Xác nhận tiếp tục" trong modal cảnh báo**; người dùng phải đổi thẻ hoặc hủy. (Xem Q3.)

## 7. Data Dictionary – 3 bảng mới (tạo trên cả 2 DB)

### `financial_safety_settings` (1 dòng / tenant)
| Cột | Kiểu | Mặc định |
|---|---|---|
| id | TEXT PK | `'default'` |
| user_id | TEXT | từ session |
| enabled | BOOLEAN | **false** |
| reserve_mode | TEXT | `'HYBRID'` |
| reserve_months | INT | 3 |
| essential_jar_ids | JSONB | `[]` |
| monthly_essential_floor | NUMERIC | 0 |
| safety_buffer | NUMERIC | 0 |
| threshold_normal_pct | NUMERIC | 50 |
| threshold_caution_pct | NUMERIC | 20 |
| long_term_debt_ids | JSONB | `[]` |
| excluded_debt_ids | JSONB | `[]` |
| updated_at | TIMESTAMPTZ | now() |

(Giá trị tính toán như `SuggestedMonthlyExpense`, `ReserveTarget` **không lưu** – luôn tính lại khi đọc để tránh số liệu cũ.)

### `purchase_risk_log`
| Cột | Kiểu |
|---|---|
| risk_id | TEXT PK |
| request_key | TEXT **UNIQUE** (idempotency) |
| purchase_id | TEXT (cập nhật sau khi lưu đơn thành công) |
| user_id | TEXT |
| checked_at | TIMESTAMPTZ |
| purchase_amount, available_before, available_after, risk_amount | NUMERIC |
| wallet_id | TEXT |
| card_status | TEXT |
| risk_level | TEXT |
| snapshot | JSONB (toàn bộ số liệu lúc kiểm tra) |
| user_decision | TEXT (`CONTINUE` / `CANCEL` / NULL) |
| reason | TEXT |
| confirmed_at | TIMESTAMPTZ |

### `shared_expense_review` (chỉ tạo cấu trúc, chưa có UI)
`review_id PK, transaction_id UNIQUE, user_id, total_amount, family_amount, business_amount, review_status ('PENDING'|'APPROVED'|'REJECTED'), reviewed_by, reviewed_at, note` + `CHECK (family_amount + business_amount = total_amount)` khi APPROVED.

## 8. API contracts (route trong `api/gas.js` → `api/financialSafety.js`)

| Action | Input (`args[0]`) | Output |
|---|---|---|
| `fsGetSettings` | – | `{ settings, jarOptions[], debtOptions[], warnings[] }` |
| `fsSaveSettings` | settings (không có userId) | validate server → `{ success, settings }` |
| `fsSuggestMonthlyExpense` | `{ months }` | `{ actual, monthsUsed, dataStatus, breakdown[] }` – **không ghi** |
| `fsGetDashboard` | – | snapshot đầy đủ (§6) + `status`, `reasons[]`, `warnings[]` |
| `fsValidatePurchase` | `{ requestKey, amount, walletId, isMuonThe, isOpeningStock }` | `{ riskId, riskLevel, cardStatus, numbers, requiresAck }` – ghi `purchase_risk_log` (idempotent theo `requestKey`) |
| `fsConfirmPurchaseRisk` | `{ riskId, decision, reason, acknowledged }` | Server **tính lại** snapshot; nếu `CONTINUE` hợp lệ → ghi quyết định |
| `fsLinkPurchase` | `{ riskId, purchaseId }` | Gắn mã đơn sau khi `savePurchaseOrder` thành công |

- Tất cả action: nếu `enabled = false` → trả `{ success:true, disabled:true }`.
- Tenant: dùng `sql` đã chọn từ session trong `handler`; từ chối nếu token không decode được (không dùng fallback đoán chuỗi).

## 9. Luồng `+ Mua` (thử nghiệm, không sửa backend lưu đơn)

```mermaid
sequenceDiagram
    participant U as Người dùng
    participant M as Modal + Mua (Tab 3)
    participant S as api/gas.js (fs*)
    participant P as savePurchaseOrder (giữ nguyên)
    U->>M: Nhập giá / đổi ví (debounce)
    M->>S: fsValidatePurchase (xem trước, badge cấp độ)
    U->>M: Bấm Lưu
    M->>S: fsValidatePurchase (requestKey mới, số liệu mới nhất)
    alt NORMAL / CAUTION / HIGH_RISK
        M->>P: Lưu như cũ
    else OVER_LIMIT
        M->>U: Modal cảnh báo (tick + lý do)
        U->>M: Xác nhận tiếp tục
        M->>S: fsConfirmPurchaseRisk (server kiểm tra lại)
        S-->>M: OK
        M->>P: Lưu như cũ
    else INVALID / lỗi engine
        M->>U: Thông báo nhẹ "Không kiểm tra được"
        M->>P: Lưu như cũ (không chặn)
    end
    P-->>M: orderId
    M->>S: fsLinkPurchase(riskId, orderId)
```

> Giới hạn có chủ đích của giai đoạn thử nghiệm: vì `savePurchaseOrder` không bị sửa, việc gọi thẳng API lưu đơn vẫn bỏ qua được cảnh báo. **Chế độ cưỡng chế phía server** (`savePurchaseOrder` yêu cầu `riskId` hợp lệ) sẽ bật ở giai đoạn sau khi thử nghiệm ổn định (cờ `enforce_server_check`, mặc định tắt).

## 10. Giao diện

- **Tab 1 – Thiết Lập**: thêm thẻ "🛡️ An toàn tài chính (Thử nghiệm)" – công tắc bật/tắt, chế độ quỹ, số tháng, chọn hũ thiết yếu (checkbox theo ID, cảnh báo nếu ID không còn tồn tại), mức tối thiểu, khoản đệm, 2 ngưỡng %, đánh dấu TRA dài hạn/loại trừ, nút **Gợi ý từ chi tiêu thực tế** (chỉ hiển thị), **Lưu thiết lập**.
- **Tab 1 – Thống Kê**: khối `Financial Health & Business Spending Capacity` đặt trên cùng, **chỉ render khi `enabled`**, tải bất đồng bộ sau khi trang đã hiển thị.
- **Tab 3 – + Mua**: badge cấp độ nhỏ cạnh tổng tiền + modal cảnh báo `OVER_LIMIT`; chỉ hoạt động khi `enabled`.

## 11. File

| Loại | File |
|---|---|
| Tạo | `api/financialSafety.js`, `scripts/fs-migrate.cjs` (tạo 3 bảng, idempotent `IF NOT EXISTS`), `scripts/fs-test.cjs` |
| Sửa | `api/gas.js` (thêm ~7 `case` chuyển tiếp, không đụng case cũ), `src/Tab1.html` (khối mới), `src/Tab3.html` (hook trước khi gọi `savePurchaseOrder` ~L4395) |
| Không đụng | `savePurchaseOrder`, `confirmPreOrderPayment`, `getAppData`, bảng cũ |

## 12. Rủi ro & Rollback

| Rủi ro | Giảm thiểu |
|---|---|
| Hook ở modal `+ Mua` làm hỏng lưu đơn | Bọc `try/catch` + timeout 4s; lỗi → lưu như cũ |
| Dashboard làm chậm Tab 1 | API riêng, tải sau, chỉ khi bật |
| Hai đơn đồng thời cùng qua kiểm tra | Chấp nhận ở chế độ WARN; ghi log cả hai |
| Số liệu STien âm sâu do Pre-order/hạn mức | Hiển thị `status` + lý do dữ liệu, gợi ý cấu hình |

Rollback: (1) tắt `enabled`; (2) revert commit + redeploy; (3) `DROP TABLE` 3 bảng mới. Dữ liệu cũ không bị đụng nên không cần khôi phục.

## 13. Câu hỏi cần chốt trước khi code
- **Q1.** Hai khoản `Mượn tiền mua nhà` (1F ¥4,000,000) và `Tiền mua nhà` (Mẹ ¥2,000,000): đánh dấu `LONG_TERM` (không trừ vào sức mua, chỉ hiển thị) – đồng ý?
- **Q2.** Chi tiêu gia đình trạng thái `PRE-ORDER` (quẹt thẻ chưa sao kê): yêu cầu là loại khỏi trung bình. Tuy nhiên với STien gần như toàn bộ chi tiêu thẻ đang là `PRE-ORDER` → nếu loại sẽ làm mức chi thiết yếu thấp giả. Đề xuất: **tính theo ngày phát sinh** (một dòng duy nhất, không trùng khi chuyển sang HOAN_TAT). Giữ loại bỏ hay đổi sang tính?
- **Q3.** `CARD_OVER_LIMIT`: chỉ cảnh báo đỏ + không cho tiếp tục trong modal (đề xuất), hay chỉ cảnh báo?
- **Q4.** `ReserveTarget` = 3 × chi tiêu tháng (đúng chính sách), hay cộng thêm 1 tháng sinh hoạt hiện tại (4 tháng)?
