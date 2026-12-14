# Hosting Compatibility – Hostinger Business

Đối chiếu yêu cầu của Business Manager với khả năng **đã xác minh** của gói Business (xem infrastructure-audit.md).

| # | Hạng mục | Kết quả | Ghi chú / thiết kế thay thế |
|---|---|---|---|
| 1 | Node.js app | ✅ Có (Web Apps, "Push your code, we host it") | Mỗi app chiếm 1 website slot (7/50 đã dùng) |
| 2 | Phiên bản Node | ✅ 18, 20, 22, 24 | Chọn **Node 22 LTS** (NestJS 12, Prisma 7, firebase-admin 14 đều hỗ trợ) |
| 3 | NestJS | ✅ Được liệt kê chính thức | Dùng adapter Express mặc định |
| 4 | MySQL | ✅ MariaDB 12.3 trên cùng máy chủ | Kết nối `127.0.0.1:3306`; tạo DB riêng `u219576370_omybusiness` |
| 5 | CPU | 2 cores, dùng chung 7 site | Trung bình 15%, đỉnh 38% (7 ngày) |
| 6 | Memory | 3,072 MB dùng chung | Trung bình 114 MB. Ngân sách backend: **≤ 256 MB RSS**, connection pool 3–5 |
| 7 | Processes | 120 (tính cả thread) | Node dùng ~10 thread (libuv + V8). Giữ `UV_THREADPOOL_SIZE=2` |
| 8 | PHP workers | 60, đỉnh 12 | Webhook từ WooCommerce gửi bất đồng bộ (Action Scheduler) nên không giữ PHP worker lâu |
| 9 | Cron | ✅ tới mức mỗi phút; tối đa 30 phút/lần chạy | Hàng đợi chạy theo lô mỗi phút, mỗi lô ≤ 50 giây |
| 10 | Disk | 34.6 GB trống | Ảnh chứng minh giao hàng/biên lai: nén, giới hạn 1 MB/ảnh, chính sách lưu giữ |
| 11 | Inodes | 347k còn trống | `node_modules` ~ 30–60k inodes; tránh lưu nhiều file nhỏ |
| 12 | I/O / **IOPS** | I/O dư; **IOPS chạm trần 512** | Rủi ro số 1. Ghi log vào DB theo lô, không log file chi tiết, không full resync |
| 13 | Deploy | ✅ GitHub (auto build), zip, API | Chọn GitHub → cần repo |
| 14 | SSL / subdomain | ✅ SSL tự động cho site trên Hostinger; DNS do Hostinger quản lý | api.omybuds.com còn trống; tạo khi được duyệt |
| 15 | Hạn chế | ❌ inbound WebSocket, ❌ worker chạy nền liên tục, ❌ Redis/Docker, ⏱ request ≤ 120s | Không realtime socket: app dùng **FCM push + pull-to-refresh**. Không Redis: **hàng đợi bền trên MySQL** + cron |

## Quyết định kỹ thuật

1. **Runtime**: Node 22, NestJS 12 (Express), TypeScript 7.
2. **ORM**: Prisma 7.10 (bản stable; Prisma 8 mới là RC) với `@prisma/adapter-mariadb`. Prisma 7 không cần query-engine binary riêng, phù hợp shared hosting. Migration bằng `prisma migrate deploy` (không dùng `db push` trên production).
3. **Queue**: bảng `webhook_events` + `synchronization_jobs` trên MySQL, khóa hàng bằng `SELECT … FOR UPDATE SKIP LOCKED` (MariaDB ≥10.6 hỗ trợ). Cron mỗi phút gọi `POST /internal/cron/tick` có bảo vệ bằng secret header (dùng env của app, tránh giới hạn `--env-file`/255 ký tự).
4. **Băm mật khẩu**: Argon2id qua `@node-rs/argon2` (prebuilt binary, không cần biên dịch trên host). Cần kiểm tra lại khi build trên Hostinger; phương án dự phòng là `bcryptjs`.
5. **Admin web dashboard**: chưa làm ở giai đoạn đầu. Android app là giao diện chính; một trang trạng thái đồng bộ tối giản sẽ được backend phục vụ tại `/admin/sync` nếu cần. Tránh tốn thêm website slot và tài nguyên.
6. **Vị trí máy chủ**: Malaysia. Độ trễ Canada ↔ Malaysia ~200–250 ms/request; chấp nhận được cho app nội bộ. Lưu ý quyền riêng tư: dữ liệu cá nhân khách Canada đã nằm trên máy chủ này (website hiện tại), Business Manager không mở rộng thêm phạm vi lưu trữ.

## Chưa xác minh được (sẽ kiểm tra khi deploy lần đầu)
- Giới hạn bộ nhớ thực tế cho mỗi Node process (Hostinger không công bố riêng).
- Số kết nối MySQL tối đa cho mỗi user (`max_user_connections`).
- Thời gian build tối đa.
