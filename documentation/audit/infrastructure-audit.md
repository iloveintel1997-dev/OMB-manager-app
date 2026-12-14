# Infrastructure Audit – Omybuds Business Manager

- Ngày audit: 2026-12-14 (UTC)
- Phương pháp: đọc trực tiếp hPanel Hostinger và WP Admin của omybuds.com qua trình duyệt đã đăng nhập của chủ tài khoản (chỉ đọc, không thay đổi gì), tra DNS công khai qua dns.google, đối chiếu tài liệu chính thức của Hostinger.
- Không có thay đổi nào được thực hiện trên production.

## 1. Gói hosting (đã xác minh trong hPanel)

| Mục | Giá trị thực tế | Nguồn |
|---|---|---|
| Gói | **Business Web Hosting**, Active, hết hạn 2030-08-07 | hPanel › Websites, Plan details |
| Máy chủ | server2090, Asia (Malaysia); backup lưu ở Singapore | Plan details |
| Disk | 50 GB, đã dùng 15.39 GB (31%) | Resources usage |
| Inodes | 600,000, đã dùng 252,997 (42%) | Resources usage |
| RAM | 3,072 MB (**dùng chung cho cả 7 website**) | Plan details |
| CPU | 2 cores | Plan details |
| Max processes (NPROC) | 120 (tính cả thread, dùng chung) | Plan details |
| PHP workers | 60 | Plan details |
| Số website tối đa | 50 (đang dùng 7) | Plan details |
| I/O | 20,480 KB/s | Resources usage |
| IOPS | 512 | Resources usage |
| Node.js | 18.x, 20.x, 22.x, 24.x | Plan details › Web App details |
| Backend frameworks hỗ trợ | Express, Fastify, Hono, **NestJS**, Next.js, Nuxt, … | Plan details |
| Package managers | npm, yarn, pnpm, bun | Plan details |

## 2. Các website trên cùng gói Business

Gói này chứa **7 website**, tất cả chia chung CPU/RAM/IOPS/process:

1. honeydew-cat-294484.hostingersite.com (WordPress, tên miền tạm của Hostinger)
2. exosmoke.com
3. dankgrab.com
4. ohmybuds.ca
5. yummibuds.ca
6. islandpinks.com
7. **omybuds.com** (tạo 2026-08-07)

### Về "honeydew-cat-294484"
Đã kiểm tra `https://honeydew-cat-294484.hostingersite.com/wp-json/`: đây là **một bản WordPress riêng** (site name "Omybuds", description "Weed Delivery", có WooCommerce), chạy trên tên miền tạm, hPanel hiển thị "Connect your domain". Kết luận: **không phải omybuds.com**, mà là bản sao/staging của Omybuds. Biểu đồ Resource Usage trong ảnh chụp trước đây là của **toàn bộ gói** (7 site), không riêng site nào. Sẽ không deploy gì lên site này ngoài việc dùng nó làm môi trường thử webhook khi được đồng ý.

## 3. Mức sử dụng tài nguyên 7 ngày (08–15/12, toàn gói)

| Tài nguyên | Trung bình | Đỉnh | Giới hạn | Nhận xét |
|---|---|---|---|---|
| CPU | 15% | 38% | 100% | Còn dư |
| Memory | 114 MB | 398 MB | 3,072 MB | Còn dư nhiều |
| I/O | 2,440 KB/s | 4,987 KB/s | 20,480 KB/s | Còn dư |
| PHP workers | 5 | 12 | 60 | Còn dư |
| **IOPS** | 248 | **512** | 512 | **Đã chạm trần nhiều lần trong tuần** |
| Max processes | 6 | 25 | 120 | Còn dư |

**Rủi ro chính: IOPS.** Đỉnh 512/512 lặp lại nhiều lần. Backend mới phải giảm I/O đĩa tối đa: không ghi log file dày đặc, batch nhỏ, index đúng, không full-sync thường xuyên. Cần tìm hiểu site nào gây đỉnh IOPS (có thể là backup, LiteSpeed crawler hoặc một trong 6 site khác).

## 4. DNS (đã tra công khai)

| Bản ghi | Giá trị |
|---|---|
| NS | apollo.dns-parking.com, athena.dns-parking.com → **DNS do Hostinger quản lý** |
| Cloudflare | **Không** dùng Cloudflare |
| A omybuds.com | 145.79.24.17, 145.79.29.219 (Hostinger CDN) ; IP máy chủ trong hPanel: 145.79.25.152 |
| www | CNAME www.omybuds.com.cdn.hstgr.net (Hostinger CDN) |
| MX | mail.omybuds.com |
| api.omybuds.com | **chưa tồn tại** (NXDOMAIN) → còn trống |
| admin.omybuds.com | **chưa tồn tại** → còn trống |

## 5. Cron, deploy, DB

- Cron Jobs: có trong hPanel (Advanced › Cron Jobs), hỗ trợ chu kỳ **mỗi phút** (`*`). Hiện chưa có cron job nào được tạo cho omybuds.com. Theo tài liệu Hostinger: cron job bị dừng sau 30 phút, lệnh ≤ 255 ký tự, không dùng ký tự `%`, không nhận env của web app (phải dùng `--env-file`, cần Node ≥ 20.6) hoặc gọi một route HTTP có bảo vệ bằng secret.
- Node.js web app: deploy qua GitHub/GitLab (khuyến nghị, tự build khi push), upload zip, hoặc API. Mỗi Node app chiếm một "website slot" (còn 43 slot).
- Giới hạn Node trên gói Business/Unlimited (tài liệu Hostinger): timeout mỗi request 120 giây; **không có inbound WebSocket**; **không có background worker chạy liên tục**; không custom port, không Docker/Redis.
- MySQL: Hostinger cung cấp MySQL/MariaDB cho Node app, kết nối qua `127.0.0.1:3306` (không dùng `localhost` vì Node ≥17 phân giải ra `::1`). Tên DB/user có tiền tố tài khoản `u219576370_`.
- DB server hiện tại: MariaDB 12.3.4.
- Git và SSH: có mục GIT và SSH Access trong hPanel.

## 6. Việc cần làm tiếp (cần quyền hoặc phê duyệt)

- Tạo subdomain api.omybuds.com dưới dạng Node.js web app (tạo bản ghi DNS mới, không sửa bản ghi cũ) → **cần Paul phê duyệt** (thay đổi DNS production).
- Tạo database MySQL mới `u219576370_omybusiness` → thao tác không phá huỷ, nhưng làm sau khi Paul đồng ý kế hoạch deploy.
- Cần repository GitHub để deploy qua Hostinger.

## Nguồn tham khảo
- https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/
- https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/
- https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/
- https://docs.hostinger.com/node.js/creating-an-app
- https://docs.hostinger.com/node.js/overview-1
