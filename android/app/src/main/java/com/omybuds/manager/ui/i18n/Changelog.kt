package com.omybuds.manager.ui.i18n

import android.content.Context

/** What changed in each version, shown once after an update (and any time from More → What's new). */
data class ReleaseNotes(val versionCode: Int, val versionName: String, val en: List<String>, val vi: List<String>) {
    fun lines(): List<String> = if (I18n.lang == "vi") vi else en
}

object Changelog {
    val releases = listOf(
        ReleaseNotes(
            35, "0.6.7",
            en = listOf(
                "Orders: \"Complete orders\" lists every open website and phone order, all ticked. Untick the ones not delivered yet and complete the rest in one tap.",
                "Change item: tap ⇄ on ANY item, also a strain inside a deal. The deal price stays the same.",
                "Phone orders: after saving with a driver, a ready WhatsApp message for the driver opens (you can edit it). Each phone order also has a \"Message the driver\" button.",
            ),
            vi = listOf(
                "Đơn hàng: nút \"Hoàn tất đơn\" liệt kê mọi đơn website và đơn điện thoại đang mở, đã chọn sẵn hết. Bỏ chọn đơn chưa giao rồi hoàn tất phần còn lại một lần.",
                "Đổi sản phẩm: bấm ⇄ trên BẤT KỲ món nào, kể cả strain trong deal. Giá deal giữ nguyên.",
                "Đơn điện thoại: lưu đơn có driver xong sẽ mở sẵn tin nhắn WhatsApp cho driver (sửa được). Mỗi đơn điện thoại cũng có nút \"Nhắn driver\".",
            ),
        ),
        ReleaseNotes(
            34, "0.6.6",
            en = listOf(
                "Sync pressed by mistake? Each driver's stock now has \"Undo last sync\": it goes back to how it was before that read. Sync now only applies a sheet that really changed.",
                "Phone orders: blue cards with a \"Complete\" button; completing takes the items from that driver's stock. The Website / Phone switch is coloured green / blue.",
                "Order detail: tap ⇄ on an item to give the customer another product (same price). The website order and the stock follow.",
                "Orders: \"Complete all\" for every order the drivers marked delivered. Reviews: \"Approve all\".",
            ),
            vi = listOf(
                "Lỡ bấm Sync nhầm? Kho mỗi tài xế có nút \"Hoàn tác lần sync\", trả kho về như trước lần đọc đó. Bấm Sync giờ chỉ áp dụng khi sheet thật sự thay đổi.",
                "Đơn điện thoại: thẻ màu xanh dương có nút \"Complete\"; hoàn tất sẽ trừ hàng vào kho của tài xế giao. Tab Website / Phone có màu xanh lá / xanh dương.",
                "Chi tiết đơn: bấm ⇄ ở một món để đổi sản phẩm khác cho khách (giữ giá). Đơn trên website và kho đều cập nhật theo.",
                "Đơn hàng: nút \"Hoàn tất tất cả\" cho mọi đơn tài xế đã giao. Đánh giá: nút \"Duyệt tất cả\".",
            ),
        ),
        ReleaseNotes(
            33, "0.6.5",
            en = listOf(
                "Drivers' stock is back: Inventory → \"Drivers' stock\" shows each driver's Google Sheet, read by the app every 30 minutes (or tap Sync).",
                "A delivered order comes off the stock of the driver who delivered it; lines not on their sheet come off the main stock.",
                "Tap a driver to see and change their stock; drivers see theirs under \"My stock\".",
            ),
            vi = listOf(
                "Kho tài xế đã quay lại: Kho hàng → \"Kho tài xế\" hiện Google Sheet của từng tài xế, app tự đọc mỗi 30 phút (hoặc bấm Đồng bộ).",
                "Đơn giao thành công được trừ vào kho của đúng tài xế đã giao; món không có trong sheet của họ thì trừ kho tổng.",
                "Bấm vào tài xế để xem và sửa kho của họ; tài xế xem kho của mình ở mục \"Kho của tôi\".",
            ),
        ),
        ReleaseNotes(
            32, "0.6.4",
            en = listOf(
                "After giving an order to a driver, the app offers a message to the customer (the phone on the order) by WhatsApp or SMS. Edit it if needed; it asks once more before sending.",
                "Daily report per driver: each driver's orders, items and money on their own, to check against them. Stock left is no longer in the report.",
                "The daily report is now the first, green card on the Dashboard.",
            ),
            vi = listOf(
                "Sau khi giao đơn cho tài xế, app gợi ý nhắn tin cho khách (số điện thoại trong đơn) qua WhatsApp hoặc SMS. Sửa nội dung nếu cần; app hỏi lại một lần trước khi gửi.",
                "Báo cáo ngày theo từng tài xế: đơn, hàng và tiền của từng người riêng để đối chiếu. Đã bỏ phần kho còn lại khỏi báo cáo.",
                "Báo cáo ngày giờ là thẻ xanh đầu tiên trên Dashboard.",
            ),
        ),
        ReleaseNotes(
            31, "0.6.3",
            en = listOf(
                "Dashboard → \"Daily report\": money and deliveries per driver, items delivered, and the stock left (out and low first).",
                "It updates by itself every night at 10 PM (Toronto time); tap ↻ to update it now.",
                "The full report (More → Daily report) now lists every stock line: start, received, delivered, left, with \"Low / out only\".",
            ),
            vi = listOf(
                "Dashboard → \"Báo cáo ngày\": tiền và số đơn từng tài xế, hàng đã giao, và kho còn lại (hết và sắp hết lên đầu).",
                "Tự cập nhật mỗi tối lúc 22h (giờ Toronto); bấm ↻ để cập nhật ngay.",
                "Báo cáo đầy đủ (Thêm → Báo cáo ngày) giờ có từng dòng kho: đầu ngày, nhập, đã giao, còn lại, kèm nút \"Chỉ sắp hết / hết\".",
            ),
        ),
        ReleaseNotes(
            30, "0.6.2",
            en = listOf(
                "Update stock: every box can be written in, also sizes the website does not list (flower in any weight, gummies / vapes in any strain).",
                "Products are grouped under their main category (e.g. OH! 3000mg Gummies is now under Edibles). Names are the website names, so orders take from the right line.",
                "Search finds every word in any order (\"3000 gummies\").",
                "Excel template laid out like the admin's stock sheet: two blocks of tables side by side, nothing locked.",
            ),
            vi = listOf(
                "Cập nhật kho: ô nào cũng nhập được, kể cả size website không liệt kê (hoa theo mọi trọng lượng, gummies / vape theo mọi loại).",
                "Sản phẩm xếp theo danh mục chính (vd. OH! 3000mg Gummies giờ nằm trong Edibles). Tên hàng là tên trên website nên đơn hàng trừ đúng dòng.",
                "Tìm kiếm khớp từng chữ, không cần đúng thứ tự (\"3000 gummies\").",
                "File Excel mẫu giống file kho của quản trị: 2 khối bảng cạnh nhau, không khoá ô nào.",
            ),
        ),
        ReleaseNotes(
            29, "0.6.1",
            en = listOf(
                "Inventory → \"Update stock\": the stock laid out like the drivers' sheets (one table per category, sizes as columns). Write packs as \"Count now\" or \"Received\", review, save. Flower sizes add up into ounces.",
                "The Excel template now looks the same, with two tabs: \"Count now\" and \"Received\".",
                "\"How it works\": a step-by-step guide with pictures for the Inventory tab.",
                "Orders tab: a red dot with the number of orders still waiting for a driver.",
            ),
            vi = listOf(
                "Kho hàng → \"Cập nhật kho\": kho hiển thị giống sheet tài xế (mỗi nhóm hàng một bảng, size là cột). Ghi số gói theo \"Đếm hiện có\" hoặc \"Hàng mới về\", xem lại rồi lưu. Các size hoa được cộng lại thành ounce.",
                "File Excel mẫu giờ cũng giống vậy, có 2 tab: \"Count now\" (đếm hiện có) và \"Received\" (hàng mới về).",
                "\"Cách dùng\": hướng dẫn từng bước có hình minh họa cho trang Kho.",
                "Tab Đơn hàng: chấm đỏ kèm số đơn còn chờ giao tài xế.",
            ),
        ),
        ReleaseNotes(
            28, "0.6.0",
            en = listOf(
                "One main stock: drivers no longer have stock in the app (no more Google Sheets, driver sheets or shared stock). Every delivery and phone order takes from the main Inventory.",
                "Daily report (More → Daily report): per driver, orders delivered, cash and EMT, plus the main stock. Save it as Excel for any day; it is also emailed every evening at 9:30 PM Toronto time.",
                "9:15 PM reminder: admins get a notification with the orders still open, so they complete them before the report.",
                "Inventory: Excel template with the website's own product names. Fill \"Count now\" or \"Received\", upload it, check the changes, then save. Lines are matched by a hidden key, never by typed names.",
                "App passwords now need 8 characters (any characters, @ included).",
            ),
            vi = listOf(
                "Một kho tổng: tài xế không còn kho riêng trong app (bỏ Google Sheet, sheet tài xế và kho dùng chung). Mọi đơn giao và đơn điện thoại đều trừ vào Kho hàng chính.",
                "Báo cáo ngày (Thêm → Báo cáo ngày): từng tài xế giao bao nhiêu đơn, tiền mặt, EMT, và kho tổng. Lưu Excel cho bất kỳ ngày nào; mỗi tối 21:30 giờ Toronto cũng tự gửi email.",
                "Nhắc lúc 21:15: admin nhận thông báo số đơn còn mở để hoàn tất trước khi ra báo cáo.",
                "Kho hàng: file Excel mẫu có sẵn đúng tên sản phẩm trên web. Điền \"Count now\" hoặc \"Received\", tải lên, xem trước rồi mới lưu. App khớp theo mã ẩn, không theo tên gõ tay.",
                "Mật khẩu tài khoản app giờ chỉ cần 8 ký tự (ký tự nào cũng được, kể cả @).",
            ),
        ),
        ReleaseNotes(
            27, "0.5.0",
            en = listOf(
                "Assigning asks first: every time you give an order to a driver (order page, Drivers, Delivery board) the app asks \"Give order #… to …?\". Nothing happens until you tap Yes.",
                "Message to the driver: shows clearly whether the customer left a note, and has a box to add your own note for the driver before you send it.",
                "Drivers tab: the waiting-orders box is smaller, with two equal buttons: the suggested driver and Other driver.",
                "Orders tab: grouped by day. Today is on top with its count, total and how many orders still wait; older days fold away. Each order is two short lines with a colour stripe. Tap the search icon to search.",
            ),
            vi = listOf(
                "Giao đơn có xác nhận: mỗi lần giao đơn cho tài xế (trang đơn, trang Tài xế, bảng Giao hàng) app hỏi \"Giao đơn #… cho …?\". Chỉ khi bấm Đúng mới giao.",
                "Tin nhắn cho tài xế: hiện rõ khách có ghi chú hay không, và có ô để bạn thêm ghi chú cho tài xế trước khi gửi.",
                "Trang Tài xế: khung đơn chờ nhỏ gọn hơn, 2 nút bằng nhau: tài xế được gợi ý và Tài xế khác.",
                "Trang Đơn hàng: chia theo ngày. Hôm nay ở trên cùng kèm số đơn, tổng tiền và số đơn còn chờ; các ngày cũ được thu gọn. Mỗi đơn chỉ 2 dòng với vạch màu. Bấm biểu tượng kính lúp để tìm.",
            ),
        ),
        ReleaseNotes(
            26, "0.4.9",
            en = listOf(
                "Drivers: each driver has their own colour everywhere (driver list, orders, assign lists). Driver cards are folded: name, status, zones and their orders as small chips; tap a card to open contact buttons, numbers, stock, shift and zones.",
                "Assigning: orders waiting for a driver are on top of the Drivers list, each with one button to give it to the suggested driver (then the message to the driver opens) or choose another.",
            ),
            vi = listOf(
                "Tài xế: mỗi tài xế có một màu riêng ở mọi nơi (danh sách tài xế, đơn hàng, danh sách giao đơn). Thẻ tài xế được thu gọn: tên, trạng thái, khu vực và các đơn đang giữ; bấm vào thẻ mới mở nút gọi/nhắn, số liệu, kho, ca làm và khu vực.",
                "Giao đơn: đơn đang chờ tài xế hiện ngay đầu trang Tài xế, mỗi đơn có nút giao luôn cho tài xế được gợi ý (rồi mở tin nhắn cho tài xế) hoặc chọn người khác.",
            ),
        ),
        ReleaseNotes(
            25, "0.4.8",
            en = listOf(
                "Shared driver stock is clearer: when two drivers work together, choose \"One shared stock\" or \"Keep separate stock\". With separate stock each keeps their own sheet, the page shows whose stock you are looking at, and a delivery comes off the driver's own stock first, then the teammate's.",
                "Nightly stock report: every day at 9:30 PM Toronto time, one Excel file per driver (start, added, taken off, sold, now, and each delivery) is e-mailed to the admin. Inventory → Drivers' stock shows the last run and has Send now.",
                "Customers: filters (city, points, orders, spent, last order, account, 1,000 bonus) and sorting; the 1,000-point bonus (every 7 orders): times received, progress and ready to claim; delete a customer's review that is not valid.",
                "Fixes: WhatsApp to a driver works when their WhatsApp field is empty (uses the phone); an approved or rejected review leaves the list at once.",
            ),
            vi = listOf(
                "Share kho tài xế rõ ràng hơn: khi 2 tài xế làm chung, chọn \"Gộp chung một kho\" hoặc \"Giữ kho riêng\". Kho riêng: mỗi người giữ kho của mình, trang hiển thị rõ đang xem kho của ai; giao đơn trừ kho của chính tài xế trước, thiếu thì trừ kho người cùng nhóm.",
                "Báo cáo kho mỗi tối: 9:30 tối giờ Toronto, mỗi tài xế một file Excel (đầu kỳ, thêm, bớt, đã bán, còn lại, từng đơn đã giao) gửi email cho admin. Kho hàng → Kho tài xế có trạng thái lần gửi gần nhất và nút Gửi ngay.",
                "Khách hàng: bộ lọc (thành phố, điểm, số đơn, chi tiêu, đơn gần nhất, tài khoản, thưởng 1.000) và sắp xếp; thưởng 1.000 điểm (mỗi 7 đơn): số lần đã nhận, tiến độ, đủ điều kiện nhận; xóa đánh giá không hợp lệ của khách.",
                "Sửa lỗi: nhắn WhatsApp cho tài xế khi ô WhatsApp trống (dùng số điện thoại); duyệt hoặc từ chối đánh giá thì biến mất khỏi danh sách ngay.",
            ),
        ),
        ReleaseNotes(
            24, "0.4.7",
            en = listOf(
                "Reviews: Approve and Reject are back in the app, with no points to choose. Approving runs the website's own approval: the review is published and the customer gets 5 points once, exactly as on the website. Reject sends it to the trash with no points.",
            ),
            vi = listOf(
                "Đánh giá: nút Duyệt và Từ chối đã quay lại trong app, không cần chọn điểm. Duyệt sẽ chạy đúng quy trình duyệt của web: đăng đánh giá và cộng 5 điểm cho khách một lần, y như duyệt trên web. Từ chối thì chuyển vào thùng rác, không cộng điểm.",
            ),
        ),
        ReleaseNotes(
            23, "0.4.6",
            en = listOf(
                "Customer page: points balance, earned, used and waiting (open orders and reviews waiting for approval), the full points history with the order of each entry, and every order with the points it earned or used and its review. Filter orders: On hold, Open, Completed.",
                "Reviews follow the website's order reviews: you approve them on the website (the customer gets 5 points there). The app shows Waiting / Approved / Rejected and opens the website's review page. Choosing points in the app is gone.",
            ),
            vi = listOf(
                "Trang khách hàng: điểm hiện có, đã nhận, đã dùng và đang chờ cộng (đơn chưa hoàn tất, đánh giá chờ duyệt), lịch sử điểm ghi rõ đơn nào, và mọi đơn kèm điểm nhận / điểm dùng và đánh giá. Lọc đơn: Đang hold, Đang mở, Hoàn tất.",
                "Đánh giá đồng bộ theo đánh giá đơn hàng trên web: anh duyệt trên web (khách được 5 điểm ở web). App hiện Chờ duyệt / Đã duyệt / Từ chối và mở trang duyệt của web. Bỏ phần chọn điểm trong app.",
            ),
        ),
        ReleaseNotes(
            22, "0.4.5",
            en = listOf(
                "After you assign an order to a driver, the app writes a message with the order details (customer, phone, address with map link, items, amount to collect, note). Change it if you like, then send it by WhatsApp or SMS.",
                "Edit address: right after saving, the app shows the new zone and its driver. One tap switches the order to that driver (the stock it holds moves with it) and opens the message with the new address; or send the new address to the current driver.",
            ),
            vi = listOf(
                "Sau khi giao đơn cho tài xế, app soạn sẵn tin nhắn chi tiết đơn (khách, số điện thoại, địa chỉ kèm link bản đồ, sản phẩm, tiền cần thu, ghi chú). Anh sửa nếu muốn rồi gửi qua WhatsApp hoặc SMS.",
                "Sửa địa chỉ: lưu xong app hiện vùng mới và tài xế của vùng đó. Một chạm là đổi đơn sang tài xế đó (hàng giữ cho đơn chuyển theo) và mở tin nhắn có địa chỉ mới; hoặc gửi địa chỉ mới cho tài xế hiện tại.",
            ),
        ),
        ReleaseNotes(
            21, "0.4.4",
            en = listOf(
                "Inventory opens on Drivers' stock, with every line shown. Tap \"Low / out only\" to see just what is running out.",
                "Phone & message orders: choose the driver first, then add products from that driver's stock (Other items too). The order waits for the driver; tap \"Mark delivered\" and it comes off their stock, with a notification of what is left.",
                "Waiting phone orders also show in Orders → Processing.",
                "If the app closes because of an error, it sends the error report the next time it opens so it can be fixed.",
            ),
            vi = listOf(
                "Kho hàng mở ở Kho tài xế, hiện đủ mọi dòng. Bấm \"Sắp hết / hết\" khi chỉ muốn xem hàng sắp hết.",
                "Đơn điện thoại & tin nhắn: chọn tài xế trước, rồi thêm sản phẩm từ kho của tài xế đó (cả mục Khác). Đơn chờ tài xế giao; bấm \"Đã giao\" là kho tài xế tự trừ và có thông báo còn lại bao nhiêu.",
                "Đơn điện thoại đang chờ giao cũng hiện trong Orders → Processing.",
                "Nếu app bị tắt do lỗi, lần mở sau app tự gửi báo lỗi về để sửa.",
            ),
        ),
        ReleaseNotes(
            20, "0.4.3",
            en = listOf(
                "Reviews & points: approve website reviews in the app and give the customer loyalty points (Customers shows how many wait; also in More).",
                "Orders: \"Edit address\" fixes a wrongly typed address on the website too; the delivery zone and suggested driver update and the driver gets the new address.",
                "Inventory → Drivers' stock: every driver's stock on one screen, low and empty lines first, with a button to read all Google Sheets now.",
                "Driver stock counts have clear colours: green 3+, yellow 1–2, orange short for orders, red none.",
                "When an order is delivered or completed, the notification says which stock it came from (the driver's sheet with packs left, or the main stock).",
                "Tapping a bottom tab always opens it from the start. The Complete order button is bright orange.",
            ),
            vi = listOf(
                "Đánh giá & điểm thưởng: duyệt đánh giá từ web ngay trong app và tặng điểm cho khách (mục Customers báo số đánh giá đang chờ; có cả trong More).",
                "Đơn hàng: nút \"Sửa địa chỉ\" sửa địa chỉ khách gõ sai, lưu cả trên web; vùng giao và tài xế gợi ý tự cập nhật, tài xế nhận địa chỉ mới.",
                "Kho hàng → Kho tài xế: xem kho của mọi tài xế trên một màn hình, hàng sắp hết và đã hết hiện trước, có nút đọc lại tất cả Google Sheet.",
                "Số hàng trong kho tài xế có màu rõ ràng: xanh từ 3 trở lên, vàng còn 1–2, cam là thiếu cho đơn, đỏ là hết.",
                "Khi đơn giao xong hoặc hoàn tất, thông báo ghi rõ trừ kho nào (kho tài xế và còn bao nhiêu, hay kho chính).",
                "Bấm tab dưới cùng luôn mở lại từ đầu. Nút Complete order màu cam nổi bật.",
            ),
        ),
        ReleaseNotes(
            19, "0.4.2",
            en = listOf(
                "Driver stock is easier to read on a phone: each product on its own line with its full name, and one chip per size (\"¼ oz  6\"). Tap a chip to change it; \"+ Size\" adds a size.",
                "Google Sheets are read more accurately: the right-hand list (PHANTOM OG, PINEAPPLE …) no longer goes to the product on the left, sizes typed as 1/2 and 1/4 are read correctly, accessories get their own count, and names must really match (BERRY KUSH is not Blueberry Kush).",
            ),
            vi = listOf(
                "Kho tài xế dễ xem hơn trên điện thoại: mỗi sản phẩm một dòng, hiện đủ tên, mỗi size là một ô nhỏ (\"¼ oz  6\"). Chạm vào ô để sửa số; \"+ Size\" để thêm size.",
                "Đọc Google Sheet chuẩn hơn: danh sách cột bên phải (PHANTOM OG, PINEAPPLE …) không còn bị gán nhầm sang sản phẩm bên trái, đọc đúng size 1/2 và 1/4, phụ kiện có số lượng riêng, và tên phải khớp thật (BERRY KUSH không phải Blueberry Kush).",
            ),
        ),
        ReleaseNotes(
            18, "0.4.1",
            en = listOf(
                "Drivers' sheets: lines that are not website products (e.g. OH CANNABIS 1000mg, ROSIN HASH, lighters) are now added too, under \"Other items\", counted in pieces. Tap a number to change it, like any other line.",
            ),
            vi = listOf(
                "Kho tài xế: những dòng trong sheet không phải sản phẩm trên web (vd. OH CANNABIS 1000mg, ROSIN HASH, bật lửa) giờ cũng được thêm vào, nằm ở mục \"Hàng khác\", đếm theo cái/gói. Chạm vào số để sửa như các dòng khác.",
            ),
        ),
        ReleaseNotes(
            17, "0.4.0",
            en = listOf(
                "Drivers' Google Sheets: tap a driver → Inventory → Google Sheet → Link, and paste the link of their sheet. The app reads it every 30 minutes and follows it (the sheet is the master). \"Sync now\" reads it at once. The sheet must be shared as \"Anyone with the link → Viewer\".",
            ),
            vi = listOf(
                "Google Sheet của tài xế: chạm vào tài xế → Kho hàng → Google Sheet → Liên kết, rồi dán link sheet của họ. App tự đọc sheet mỗi 30 phút và làm theo sheet (sheet là gốc). Nút \"Đồng bộ ngay\" đọc ngay lập tức. Sheet phải được chia sẻ \"Anyone with the link → Viewer\".",
            ),
        ),
        ReleaseNotes(
            16, "0.3.9",
            en = listOf(
                "Each driver has their own stock, like their spreadsheets: tap a driver → Inventory. One table per category with the sizes as columns; tap a number to add or take packs. Add products, or import the driver's Excel file directly. Two drivers working as a pair can share one stock. The old \"bag\" feature is removed.",
                "Orders a driver delivers (website or phone) come off their own stock automatically; other products come off the main Inventory.",
                "New-order notifications show the order value. Orders of $250+ and $500+ stand out (louder alert, colour). Tapping a notification opens that order.",
                "Orders: website and phone orders in one list, with a \"New phone order\" button.",
                "Inventory: quick − / + buttons and a simpler, cleaner card.",
                "Drivers: drivers with orders are at the top; each order shows its step (assigned → picked up → on the way), value, payment and time.",
            ),
            vi = listOf(
                "Mỗi tài xế có kho hàng riêng giống file sheet: chạm vào tài xế → Kho hàng. Mỗi nhóm hàng một bảng, các size là cột; chạm vào số để thêm hoặc bớt gói. Thêm sản phẩm hoặc nhập thẳng file Excel của tài xế. Hai tài xế đi theo cặp có thể dùng chung kho. Đã bỏ tính năng \"túi hàng\" cũ.",
                "Đơn tài xế giao (website hoặc điện thoại) tự trừ vào kho riêng của họ; sản phẩm khác trừ vào Kho hàng chính.",
                "Thông báo đơn mới ghi rõ giá trị đơn. Đơn từ $250 và $500 nổi bật hơn (âm báo mạnh hơn, màu). Chạm vào thông báo sẽ mở thẳng đơn đó.",
                "Đơn hàng: đơn website và đơn điện thoại chung một danh sách, có nút \"Đơn điện thoại mới\".",
                "Kho hàng: nút − / + nhanh, thẻ gọn và dễ nhìn hơn.",
                "Tài xế: tài xế đang có đơn nằm trên đầu; mỗi đơn hiện rõ bước (đã nhận → đã lấy hàng → đang giao), giá trị, cách trả và thời gian.",
            ),
        ),
        ReleaseNotes(
            15, "0.3.8",
            en = listOf(
                "Driver bags: give stock to a driver (Drivers → Shift & bag → Give stock). It moves from the store to their bag; orders sent to them show as reserved in the bag, and when delivered they come out of the bag automatically. Take stock back or count a bag any time.",
                "End of shift: each driver card shows this shift's completed orders, cash to hand in and EMT. \"End shift and settle cash\" records the cash handed in (short / over shown) and can bring the rest of the bag back.",
                "Phone orders: choose the driver and how the customer pays (cash / EMT); they count in the driver's shift and come out of their bag.",
                "Inventory shows how much is in the store and how much drivers carry.",
            ),
            vi = listOf(
                "Túi hàng tài xế: giao hàng cho tài xế (Tài xế → Ca & túi hàng → Giao hàng cho tài xế). Hàng chuyển từ cửa hàng sang túi tài xế; đơn đã giao cho họ hiện là đang giữ trong túi, khi giao xong tự trừ khỏi túi. Có thể lấy lại hoặc đếm lại túi bất cứ lúc nào.",
                "Cuối ca: mỗi thẻ tài xế hiện số đơn hoàn tất trong ca, tiền mặt phải nộp và EMT. \"Kết thúc ca và chốt tiền\" ghi số tiền mặt đã nộp (hiện thiếu/dư) và có thể lấy lại phần hàng còn lại.",
                "Đơn điện thoại: chọn tài xế và cách khách trả (tiền mặt / EMT); đơn được tính vào ca và trừ vào túi hàng của tài xế.",
                "Kho hàng hiện số đang ở cửa hàng và số tài xế đang giữ.",
            ),
        ),
        ReleaseNotes(
            14, "0.3.7",
            en = listOf(
                "Orders: the Orders tab now has two parts, Website and Phone & message. Phone orders moved here from More, with search, filters, call/WhatsApp buttons, and a returning-customer check by phone number (repeat their last order in one tap).",
                "Zones: Markham, West Gwillimbury and Milton added. Owners can add or remove cities that the website does not list (Zones → Add city).",
            ),
            vi = listOf(
                "Đơn hàng: tab Đơn hàng giờ có 2 phần, Website và Điện thoại & tin nhắn. Đơn điện thoại đã chuyển từ mục Thêm sang đây, có tìm kiếm, bộ lọc, nút gọi/WhatsApp, và tự nhận khách quen theo số điện thoại (lặp lại đơn trước chỉ 1 chạm).",
                "Khu vực: đã thêm Markham, West Gwillimbury và Milton. Chủ shop có thể tự thêm/bỏ thành phố mà website chưa ghi (Khu vực → Thêm thành phố).",
            ),
        ),
        ReleaseNotes(
            13, "0.3.6",
            en = listOf(
                "Connected to the live shop omybuds.com.",
                "Stock starts from today: every product is at 0 and not counted. Enter or count your stock; from then on delivered orders are deducted. Older orders never change stock.",
                "Zones tab: the cities listed on the website's Delivery page, by region, with who delivers there and orders waiting. Tap a city to choose its drivers. \"Sync\" re-reads the website.",
                "Drivers: you can now delete a driver (Edit → Delete driver). Past deliveries and pay stay in the records.",
            ),
            vi = listOf(
                "Đã kết nối với site thật omybuds.com.",
                "Kho tính từ hôm nay: mọi sản phẩm bắt đầu từ 0 và chưa kiểm. Anh nhập hoặc kiểm kho; từ đó các đơn đã giao mới được trừ. Đơn cũ không bao giờ làm thay đổi kho.",
                "Tab Khu vực: các thành phố trên trang Delivery của website, theo vùng, kèm tài xế phụ trách và đơn đang chờ. Chạm vào thành phố để chọn tài xế. Nút \"Đồng bộ\" đọc lại website.",
                "Tài xế: giờ có thể xoá tài xế (Sửa → Xoá tài xế). Lịch sử giao hàng và tiền công vẫn được lưu.",
            ),
        ),
        ReleaseNotes(
            12, "0.3.5",
            en = listOf(
                "Sign in with your username or your email. The first administrator can use the username \"admin\".",
                "More → Users: add app users with a username (email optional) and a role such as Administrator; change username or role, or disable a user.",
            ),
            vi = listOf(
                "Đăng nhập bằng tên đăng nhập hoặc email. Admin đầu tiên dùng được tên đăng nhập \"admin\".",
                "More → Users: thêm người dùng app bằng tên đăng nhập (email không bắt buộc) và vai trò như Administrator; đổi tên đăng nhập, vai trò hoặc khoá người dùng.",
            ),
        ),
        ReleaseNotes(
            11, "0.3.4",
            en = listOf(
                "Customers is now a main tab at the bottom.",
                "Block a customer who spams orders: their new orders (same account, phone or email) get no driver, cannot be given to a driver, and you are alerted. Unblock any time.",
                "Inventory: Hybrid / Indica / Sativa are no longer separate items. Pre-rolls, vapes and gummies are counted once per product; any strain sold takes from that count.",
                "Add or edit a driver by picking the cities from the website's delivery list (several allowed). Orders in those cities suggest that driver.",
            ),
            vi = listOf(
                "Khách hàng giờ là tab chính ở thanh dưới.",
                "Chặn khách spam đơn: đơn mới của họ (cùng tài khoản, số điện thoại hoặc email) không được gợi ý tài xế, không giao được cho tài xế, và bạn nhận cảnh báo. Có thể bỏ chặn bất cứ lúc nào.",
                "Kho: Hybrid / Indica / Sativa không còn là mục riêng. Pre-roll, vape, gummies được đếm 1 lần cho mỗi sản phẩm; bán loại nào cũng trừ vào số đó.",
                "Thêm hoặc sửa tài xế bằng cách chọn các thành phố trong danh sách giao hàng của website (chọn được nhiều). Đơn ở những thành phố đó sẽ gợi ý tài xế này.",
            ),
        ),
        ReleaseNotes(
            10, "0.3.3",
            en = listOf(
                "Customers: every website customer (also those who never ordered) with phone, city, points and spend. Profile with call / SMS / WhatsApp / email / map, loyalty points and history, reviews, all orders and private notes.",
                "Search fixed: orders by number, customer, driver, zone or product; products in Inventory; customers.",
                "Inventory: set a product or a single size In stock / Out of stock on the website from the app. Quantities stay in the app.",
            ),
            vi = listOf(
                "Khách hàng: mọi khách trên website (cả người chưa đặt đơn) kèm số điện thoại, thành phố, điểm và tổng chi tiêu. Hồ sơ có gọi / SMS / WhatsApp / email / bản đồ, điểm thưởng và lịch sử, đánh giá, tất cả đơn và ghi chú riêng.",
                "Đã sửa tìm kiếm: đơn theo số, khách, tài xế, khu vực hoặc sản phẩm; sản phẩm trong Kho; khách hàng.",
                "Kho: đặt Còn hàng / Hết hàng trên website cho cả sản phẩm hoặc từng size ngay trong app. Số lượng vẫn chỉ nằm trong app.",
            ),
        ),
        ReleaseNotes(
            9, "0.3.2",
            en = listOf(
                "\"Complete order\" button: closes the order in the app and on the website at once. No need to open WordPress.",
                "Stock is kept only in the app; the website is just for listing products.",
                "New Dashboard: revenue, profit and margin, what needs attention, orders pipeline, profit breakdown, best sellers, message orders and stock value.",
                "New Deliveries and Zones tabs: counts per status, address and driver on every card, one-tap \"Give to\" the suggested driver, zone cards with drivers and waiting orders, postal code checker.",
            ),
            vi = listOf(
                "Nút \"Hoàn tất đơn\": đóng đơn trong app và trên website cùng lúc. Không cần vào WordPress nữa.",
                "Số lượng hàng chỉ quản lý trong app; website chỉ để đăng sản phẩm.",
                "Trang Tổng quan mới: doanh thu, lợi nhuận và biên lợi nhuận, việc cần xử lý, tình trạng đơn, chi tiết lợi nhuận, sản phẩm bán chạy, đơn qua tin nhắn và giá trị kho.",
                "Tab Giao hàng và Khu vực mới: số đơn theo trạng thái, địa chỉ và tài xế trên mỗi thẻ, \"Giao cho\" tài xế gợi ý một chạm, thẻ khu vực kèm tài xế và đơn đang chờ, kiểm tra mã bưu điện.",
            ),
        ),
        ReleaseNotes(
            8, "0.3.1",
            en = listOf(
                "New Drivers screen: each driver with WhatsApp, call and SMS buttons, what they carry now, their zones and numbers.",
                "\"Give an order\": pick a waiting order for a driver in one tap (orders in their zones first), and send it to them on WhatsApp.",
                "Edit a driver in one place: name, phone, WhatsApp number, zones, active or not.",
                "Message orders: for customers who order by text, WhatsApp or phone. Pick products, a size or any weight in grams, and the stock is taken from Inventory right away (More → Message orders, or the button in Inventory).",
                "User guide: a short explanation pops up the first time you open each screen. Tap ? at the top to see it again, or More → User guide.",
                "This \"What's new\" window after every update.",
            ),
            vi = listOf(
                "Màn Tài xế mới: mỗi tài xế có nút WhatsApp, gọi, SMS, các đơn đang chở, khu vực và số liệu giao hàng.",
                "\"Giao đơn\": chọn đơn đang chờ cho tài xế chỉ với một chạm (đơn trong khu vực của họ hiện trước), và gửi đơn qua WhatsApp.",
                "Sửa tài xế ở một chỗ: tên, điện thoại, số WhatsApp, khu vực, đang làm hay nghỉ.",
                "Đơn qua tin nhắn: cho khách đặt qua tin nhắn, WhatsApp hoặc điện thoại. Chọn sản phẩm, size hoặc số gram bất kỳ, hàng bị trừ khỏi kho ngay (Thêm → Đơn qua tin nhắn, hoặc nút trong Kho hàng).",
                "Hướng dẫn sử dụng: lần đầu mở mỗi màn hình sẽ có popup giải thích. Bấm dấu ? ở trên để xem lại, hoặc Thêm → Hướng dẫn sử dụng.",
                "Hộp \"Có gì mới\" này sau mỗi lần cập nhật.",
            ),
        ),
        ReleaseNotes(
            7, "0.3.0",
            en = listOf(
                "Inventory by weight: sizes (1/4, 1/2, 1 oz, grams) share one stock in grams; receive stock in g or oz with purchase price; stock count; low-stock level.",
                "Stock leaves the shelf when the driver marks the order delivered; open orders only reserve it.",
                "Website In stock / Out of stock follows the app's counts (switch in Inventory).",
                "New Orders design with the driver's name on every order.",
                "Vietnamese language (More → Language).",
            ),
            vi = listOf(
                "Kho theo khối lượng: các size (1/4, 1/2, 1 oz, gram) dùng chung kho tính bằng gram; nhập hàng theo g hoặc oz kèm giá nhập; kiểm kho; mức cảnh báo sắp hết.",
                "Hàng chỉ bị trừ khi tài xế bấm đã giao; đơn chưa giao chỉ giữ hàng.",
                "Website tự hiện Còn hàng / Hết hàng theo số lượng trong app (công tắc trong Kho hàng).",
                "Giao diện Đơn hàng mới, ghi rõ tên tài xế của từng đơn.",
                "Tiếng Việt (Thêm → Ngôn ngữ).",
            ),
        ),
    )

    private const val PREFS = "omb_prefs"
    private const val KEY = "lastSeenVersionCode"

    /** Notes the user has not seen yet for this installed version, or null. Marks them as seen. */
    fun unseen(context: Context, installedCode: Int): ReleaseNotes? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val last = prefs.getInt(KEY, 0)
        if (last >= installedCode) return null
        prefs.edit().putInt(KEY, installedCode).apply()
        return releases.firstOrNull { it.versionCode == installedCode }
    }
}
