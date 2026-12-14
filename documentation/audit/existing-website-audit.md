# Existing Website Audit – omybuds.com

- Ngày audit: 2026-12-14. Chỉ đọc qua WooCommerce REST API (`wc/v3`) và WP REST API bằng phiên admin đã đăng nhập. Không ghi dữ liệu nào.
- Không xuất dữ liệu cá nhân khách hàng vào báo cáo này; chỉ thống kê cấu trúc và số lượng.

## 1. Nền tảng

| Mục | Giá trị |
|---|---|
| WordPress | 7.1.5 (single site) |
| WooCommerce | 11.3.2 |
| PHP | 8.3 (LiteSpeed) |
| DB | MariaDB 12.3.4, prefix `wp_`, ~335 MB (data 292 MB + index 42 MB) |
| WP memory limit | 2 GB, max_execution_time 360s |
| **Theme** | **Hello Elementor 3.5.2 + Elementor Pro** (không phải Flatsome như mô tả ban đầu) |
| Order storage | **HPOS** (`OrdersTableDataStore`), sync với bảng posts **tắt** |
| Tiền tệ | CAD, cửa hàng mặc định CA:ON |
| Thuế | `woocommerce_calc_taxes = no` → **WooCommerce không tính thuế**; mọi đơn có `total_tax = 0` |
| WP-Cron | bật |
| Cache | LiteSpeed Cache + object-cache drop-in + Hostinger CDN |
| Legacy REST API | tắt (không ảnh hưởng `wc/v3`) |

## 2. Plugin đang hoạt động (26)

FiboSearch, All-in-One WP Migration (+Unlimited), Block Specific Spam Woo Orders, Classic Editor, Code Snippets, Easy Table of Contents, Elementor + Elementor Pro, ElementsKit Lite, Essential Addons, Google for WooCommerce, Site Kit by Google, JetSmartFilters, LiteSpeed Cache, Order Minimum/Maximum Amount Limits, **Points and Rewards for WooCommerce** (WP Swings), Rank Math SEO, ShopEngine, Advanced Editor Tools, Notivo Notification, WooCommerce.com Update Manager, **WooCommerce Mix and Match Products**, WooCommerce, WP Mail SMTP, YayMail.

MU-plugins: Hostinger Preview Domain, Hostinger Smart Auto Updates, htpm-mu-plugin. 13 plugin không hoạt động (MailPoet, WPvivid, Jetpack VaultPress, …).

Code Snippets: 168 snippet, 58 đang bật. Các snippet liên quan đơn hàng/checkout: #37 (bỏ shipping address – dùng 1 địa chỉ), #124 (checkout 1 địa chỉ giao hàng, sửa checkout fields), #64 (free ship/điểm thưởng ở giỏ hàng). → **Địa chỉ giao hàng thực tế nằm trong billing address**.

## 3. Sản phẩm

- 131 sản phẩm: 115 variable, 9 simple, 7 mix-and-match (124 publish, 7 draft).
- Thuộc tính biến thể: `pa_weight` (1/4 OZ, 1/2 OZ, 1 OZ), `pa_strain`.
- **SKU: không có** trên biến thể (98/98 biến thể kiểm tra không có SKU) → phải dùng WooCommerce product/variation ID làm khóa.
- Meta tùy chỉnh đáng chú ý: không có trường giá vốn (cost) nào → giá vốn sẽ do Business Manager quản lý.

## 4. Tồn kho (quan trọng)

| Thiết lập | Giá trị |
|---|---|
| `woocommerce_manage_stock` (toàn cục) | yes |
| Hold stock | 60 phút |
| Low stock threshold | 2 ; Out of stock threshold 0 |
| Ẩn sản phẩm hết hàng | yes |
| **manage_stock trên sản phẩm** | **false cho 131/131 sản phẩm** |
| **manage_stock trên biến thể** | **false cho 98/98 biến thể đã kiểm tra** |

**Kết luận:** WooCommerce hiện **không theo dõi số lượng tồn kho**, chỉ bật/tắt trạng thái `instock`/`outofstock` thủ công. Do đó WooCommerce **không trừ kho** khi có đơn. Hệ quả thiết kế:
- Business Manager không được giả định là WooCommerce đã trừ kho; cũng không được tự ý bật `manage_stock` trên site (thay đổi production → cần phê duyệt).
- Đề xuất: Giai đoạn 1 Business Manager giữ sổ cái tồn kho (inventory ledger) nội bộ, trừ kho khi đơn chuyển sang trạng thái đã xác nhận, và chỉ đẩy `stock_status` lên WooCommerce khi được duyệt. Việc bật quản lý số lượng trên WooCommerce là một quyết định riêng của Paul.
- Mix-and-match: dòng đơn có `_mnm_container` / `_mnm_cart_key` → phải tách container và item con để không tính trùng doanh thu/giá vốn.

## 5. Đơn hàng

- Tổng: 2,853 completed, 40 cancelled, 3 on-hold, 2 processing, 0 refunded, 0 failed, 0 pending.
- Mẫu 50 đơn gần nhất (11–14/12): ~14 đơn/ngày; 100% tạo qua checkout; 47/50 có tài khoản khách.
- Trạng thái dùng: chỉ các trạng thái mặc định, **không có trạng thái tùy chỉnh**.
- Thanh toán: `bacs` hiển thị "Interac e-Transfer" (72%), `cod` Cash on delivery (28%). Cheque tắt. Không có cổng thanh toán thẻ → không có `transaction_id`, phí xử lý thanh toán = 0 trên WooCommerce.
- Giao hàng: zone "Canada": `flat_rate` "Delivery fee" $10, `free_shipping` từ $85. Zone không có location cụ thể.
- Coupon: 16/50 đơn có coupon. Điểm thưởng: meta `wps_cart_discount#points`, `wps_wpr_cart_points_deducted*` (giảm giá bằng điểm).
- Meta đơn tùy chỉnh: `_omybuds_different_shipping`, `_wc_order_attribution_*`, `is_vat_exempt`, `_googlesitekit_ga_purchase_event_tracked`, `wps_*`.
- Meta dòng sản phẩm: `pa_weight`, `pa_strain`, `weight`, `_mnm_*`, `_per_product_pricing`, `_bundle_weight`.

## 6. Khách hàng

- 355 khách đã mua, 130 tài khoản chưa mua.
- Vai trò `administrator` / `shop_manager` có trên site (không liệt kê tên).

## 7. API và Webhook hiện có

- **Webhook WooCommerce: 0** (chưa có webhook nào).
- Namespaces REST: wc/v3, wc/store, wc-analytics, rankmath, litespeed, code-snippets, elementor, jetpack, ai1wm, … Không thấy API tùy chỉnh liên quan đến đơn/kho.
- Ứng dụng mới sẽ cần: 1 cặp WooCommerce REST API key (Read/Write) tạo bởi user riêng (vd. `omb-integration`, quyền shop_manager), và webhooks: `order.created`, `order.updated`, `order.deleted`, `product.created`, `product.updated`, `customer.created`, `customer.updated`.

## 8. Tuân thủ (quan sát, cần xác minh)

- Không thấy plugin hoặc snippet xác minh tuổi (age gate/DOB) ở checkout trong lần kiểm tra này. Cần Paul xác nhận quy trình kiểm tra tuổi/ID hiện tại (vd. kiểm tra ID khi giao). Business Manager sẽ có bước "ID verified" bắt buộc trong Driver Mode trước khi đánh dấu giao thành công.
