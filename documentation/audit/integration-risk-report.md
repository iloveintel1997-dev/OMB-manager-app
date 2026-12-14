# Integration Risk Report

Mức độ: 🔴 cao · 🟠 trung bình · 🟢 thấp

| # | Rủi ro | Mức | Giảm thiểu |
|---|---|---|---|
| R1 | **WooCommerce không theo dõi số lượng tồn** (manage_stock=false ở mọi sản phẩm/biến thể). Yêu cầu "WooCommerce sở hữu số lượng tồn chính thức" hiện không đúng với thực tế. | 🔴 | Business Manager giữ sổ cái tồn kho nội bộ. Không bật manage_stock trên site khi chưa được Paul duyệt. Đưa ra 2 phương án cho Paul chọn (xem bên dưới). |
| R2 | **IOPS của gói đã chạm trần 512** nhiều lần trong 7 ngày, dùng chung 7 website. | 🔴 | Backend ghi DB theo lô, không log file, reconciliation incremental theo `modified_after`, chạy ngoài giờ cao điểm. Theo dõi IOPS sau deploy; nếu website chậm thì tắt reconciliation trước. |
| R3 | 7 website chung tài nguyên; một site khác có thể làm chậm backend hoặc ngược lại. | 🟠 | Giới hạn pool DB, bộ nhớ, batch size cấu hình được. |
| R4 | Không có SKU → khó đối chiếu kho với nhà cung cấp. | 🟠 | Dùng `wc_product_id`/`wc_variation_id` làm khóa ngoài; cho phép SKU nội bộ trong Business Manager (không ghi lên WooCommerce). |
| R5 | Đơn Mix-and-Match có container + item con → dễ tính trùng doanh thu/giá vốn hoặc trừ kho trùng. | 🟠 | Parser riêng: doanh thu lấy theo dòng có giá; trừ kho/giá vốn theo item con (`_mnm_container` trỏ về container). Có test riêng. |
| R6 | Webhook WooCommerce gửi qua Action Scheduler (WP-Cron) → có thể trễ hoặc bị tắt sau nhiều lần lỗi liên tiếp. | 🟠 | Reconciliation định kỳ kéo `orders?modified_after=` mỗi 10 phút; dashboard hiển thị webhook bị disable. |
| R7 | LiteSpeed/Hostinger CDN cache có thể cache response REST. | 🟢 | Backend gọi `wc/v3` có xác thực (không cache). Kiểm tra trên staging. |
| R8 | Điểm thưởng/coupon làm giảm doanh thu thực (fee âm/discount). | 🟠 | Tính Net Product Revenue từ `line_items.total` (đã trừ giảm giá), ghi rõ cách tính trong báo cáo. |
| R9 | Thanh toán e-Transfer/COD: WooCommerce không biết tiền đã thật sự nhận. | 🟠 | Module `payment_reconciliation`: nhân viên/driver xác nhận đã nhận tiền; tách "doanh thu" và "tiền đã thu". |
| R10 | Thuế không được tính trên WooCommerce (calc_taxes=no). | 🟠 | Báo cáo coi tax collected = 0 theo dữ liệu WooCommerce và ghi chú rõ; không tự suy ra thuế. Paul nên hỏi kế toán. |
| R11 | Không thấy cơ chế xác minh tuổi ở checkout. | 🟠 | Driver Mode bắt buộc xác nhận đã kiểm tra ID 19+ trước khi hoàn tất giao hàng. Paul xác nhận quy trình. |
| R12 | Máy chủ ở Malaysia, khách và nhân viên ở Canada. | 🟢 | Độ trễ chấp nhận được; app cache dữ liệu bằng Room. |
| R13 | Ghi ngược trạng thái đơn lên WooCommerce kích hoạt email khách (YayMail) và điểm thưởng. | 🟠 | Chỉ ánh xạ một số trạng thái được duyệt (vd. completed/cancelled); bảng ánh xạ cấu hình được, mặc định **tắt ghi ngược** cho tới khi test trên staging. |
| R14 | Repo GitHub chưa có; cần cho deploy Hostinger. | 🟢 | Paul tạo hoặc cho phép tạo repo private. |
| R15 | Credentials: cần WooCommerce API key, webhook secret, Firebase service account, Google Maps key. | 🟢 | Chỉ nhập vào biến môi trường hPanel, không qua chat, không commit. |

## Quyết định cần Paul (R1)
- **Phương án A (khuyến nghị, không đụng website):** WooCommerce tiếp tục chỉ có trạng thái còn/hết hàng. Business Manager giữ số lượng. Khi tồn = 0, nhân viên bấm "Đẩy hết hàng lên website" (được audit log).
- **Phương án B:** Bật manage_stock + nhập số lượng thật cho từng biến thể trên WooCommerce; khi đó WooCommerce tự trừ kho khi có đơn và Business Manager chỉ đối chiếu. Đây là thay đổi production, làm sau khi kiểm kê và có backup.

## Thứ tự triển khai an toàn
1. Build và test toàn bộ backend với dữ liệu giả lập (fixtures dựng từ cấu trúc thật, không chứa dữ liệu cá nhân).
2. Kết nối **chỉ đọc** với omybuds.com (API key Read) để đồng bộ đơn/sản phẩm vào cache.
3. Webhook trên staging (honeydew-cat) trước, rồi production.
4. Bật ghi ngược (status, notes, stock_status) từng loại một, sau phê duyệt.
