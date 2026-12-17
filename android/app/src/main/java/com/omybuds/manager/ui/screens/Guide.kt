package com.omybuds.manager.ui.screens

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.ui.i18n.I18n
import com.omybuds.manager.ui.i18n.t

/** One help popup: what a screen is for and how to use it, in English and Vietnamese. */
data class GuidePage(
    val key: String,
    val titleEn: String,
    val titleVi: String,
    val introEn: String,
    val introVi: String,
    val stepsEn: List<String>,
    val stepsVi: List<String>,
    val tipEn: String? = null,
    val tipVi: String? = null,
) {
    private val vi get() = I18n.lang == "vi"
    fun title() = if (vi) titleVi else titleEn
    fun intro() = if (vi) introVi else introEn
    fun steps() = if (vi) stepsVi else stepsEn
    fun tip() = if (vi) tipVi else tipEn
}

/** Dialogs that should not be covered by a first-visit guide (e.g. What's new). */
object Overlays {
    var blocking by mutableStateOf(0)
}

object Guides {
    val pages: List<GuidePage> = listOf(
        GuidePage(
            "driver_detail", "Driver", "Tài xế",
            "One driver's shift: orders delivered, cash and EMT. Stock is one main stock in Inventory; drivers keep their own files outside the app.",
            "Ca làm của một tài xế: đơn đã giao, tiền mặt và EMT. Kho chỉ có một kho tổng ở mục Kho hàng; tài xế tự giữ file riêng ngoài app.",
            listOf(
                "Orders delivered in this shift, failed ones, cash to hand in and EMT.",
                "End shift and settle cash: records the cash handed in.",
                "Every evening the Daily report (More → Daily report) lists what each driver delivered, to compare with their own file.",
            ),
            listOf(
                "Các đơn đã giao trong ca, đơn thất bại, tiền mặt phải nộp và EMT.",
                "Kết thúc ca và chốt tiền: ghi lại số tiền mặt đã nộp.",
                "Mỗi tối Báo cáo ngày (Thêm → Báo cáo ngày) liệt kê từng tài xế đã giao gì, để đối chiếu với file riêng của họ.",
            ),
        ),
        GuidePage(
            "dailyreport", "Daily report", "Báo cáo ngày",
            "One day at a glance (Toronto time): what each driver delivered, cash and EMT, and the main stock.",
            "Tóm tắt một ngày (giờ Toronto): mỗi tài xế giao gì, tiền mặt và EMT, và kho tổng.",
            listOf(
                "Use the arrows to change the day.",
                "Save Excel report: Summary, Orders, Items by driver and Stock (start, received, adjusted, delivered, end).",
                "At 9:15 PM admins get a reminder to complete open orders; at 9:30 PM the report is emailed.",
            ),
            listOf(
                "Bấm mũi tên để đổi ngày.",
                "Lưu báo cáo Excel: Tổng hợp, Đơn hàng, Hàng theo tài xế và Kho (đầu ngày, nhập, điều chỉnh, đã giao, cuối ngày).",
                "21:15 admin nhận nhắc hoàn tất các đơn còn mở; 21:30 báo cáo được gửi email.",
            ),
            "Complete every delivered order before 9:30 PM so the report is right.",
            "Hoàn tất mọi đơn đã giao trước 21:30 để báo cáo đúng.",
        ),
        GuidePage(
            "dashboard", "Dashboard", "Tổng quan",
            "The shop at a glance: sales, profit, orders and stock for the period you choose.",
            "Nhìn nhanh toàn cửa hàng: doanh thu, lợi nhuận, đơn hàng và kho trong khoảng thời gian bạn chọn.",
            listOf(
                "Top card: net revenue, gross profit, margin, number of orders and average order for the period you pick.",
                "Needs attention: orders waiting for a driver, delivered orders to complete, failed deliveries, stock running out. Tap a line to go there.",
                "Orders: waiting, on the road, completed, cancelled. Profit breakdown: sales, discounts, cost of goods, expenses, net profit.",
                "Cash, revenue by day, best sellers, message orders and stock value at purchase price.",
            ),
            listOf(
                "Thẻ đầu: doanh thu thực, lợi nhuận gộp, biên lợi nhuận, số đơn và giá trị trung bình mỗi đơn trong khoảng thời gian bạn chọn.",
                "Cần xử lý: đơn chờ tài xế, đơn đã giao cần hoàn tất, chuyến giao thất bại, hàng sắp hết. Chạm vào dòng để đi tới đó.",
                "Đơn hàng: đang chờ, đang giao, hoàn tất, đã hủy. Chi tiết lợi nhuận: doanh thu, giảm giá, giá vốn, chi phí, lợi nhuận ròng.",
                "Tiền đã thu, doanh thu theo ngày, sản phẩm bán chạy, đơn qua tin nhắn và giá trị kho theo giá nhập.",
            ),
            "Figures come only from real website orders. Profit is exact only for products that have a purchase price (Inventory → Receive).",
            "Số liệu chỉ lấy từ đơn thật trên website. Lợi nhuận chỉ chính xác với sản phẩm đã có giá nhập (Kho hàng → Nhập hàng).",
        ),
        GuidePage(
            "orders", "Orders", "Đơn hàng",
            "Every website order arrives here by itself within seconds, with the customer, the delivery zone and the driver.",
            "Mọi đơn trên website tự về đây trong vài giây, kèm khách hàng, khu vực giao và tài xế.",
            listOf(
                "Search by order number, name or phone. Use the status filter at the top.",
                "Each card shows the driver's name, or \"No driver yet\" and the suggested driver for that zone.",
                "Tap an order to open it: delivery, customer (call / map), items, totals, profit and notes.",
                "Inside an order: Choose driver (the suggested driver is on top), Complete order, Add internal note.",
                "\"Complete order\" closes the order here and on the website at once, so nobody needs to open WordPress.",
                "Website and phone / message orders are in one list, newest first. Use the chips All orders / Website / Phone & message to show only one kind.",
                "\"New phone order\" (green button): type the phone number first: a returning customer's name and address fill in, and \"Repeat last order\" adds their last items. Stock is taken when you save.",
                "Tapping a new-order notification opens that order directly.",
            ),
            listOf(
                "Tìm theo số đơn, tên hoặc số điện thoại. Lọc theo trạng thái ở phía trên.",
                "Mỗi thẻ ghi tên tài xế, hoặc \"Chưa có tài xế\" và tài xế được gợi ý cho khu vực đó.",
                "Chạm vào đơn để mở: giao hàng, khách (gọi / bản đồ), sản phẩm, tổng tiền, lợi nhuận và ghi chú.",
                "Trong đơn: Chọn tài xế (tài xế gợi ý ở trên cùng), Hoàn tất đơn, Thêm ghi chú nội bộ.",
                "\"Hoàn tất đơn\" đóng đơn trong app và trên website cùng lúc, không cần vào WordPress.",
                "Đơn website và đơn điện thoại / tin nhắn nằm chung một danh sách, mới nhất ở trên. Dùng nút Tất cả đơn / Website / Điện thoại & tin nhắn để chỉ xem một loại.",
                "\"Đơn điện thoại mới\" (nút xanh): nhập số điện thoại trước: tên và địa chỉ khách quen tự điền, \"Lặp lại đơn trước\" thêm lại các món lần trước. Kho bị trừ khi bấm lưu.",
                "Chạm vào thông báo đơn mới sẽ mở thẳng đơn đó.",
            ),
            "If the website is busy, the app retries by itself within a few minutes.",
            "Nếu website đang bận, app tự thử lại trong vài phút.",
        ),
        GuidePage(
            "order", "Order details", "Chi tiết đơn",
            "Everything about one order, and what you can do with it.",
            "Toàn bộ thông tin một đơn và những việc bạn có thể làm với nó.",
            listOf(
                "Delivery card: zone, driver, Choose / Reassign driver and Call driver.",
                "Timeline: each step of the order and who did it.",
                "Customer: tap Call or Map. Items and totals are below.",
                "Profit is frozen when the driver marks the order delivered.",
                "Cancel or refund: stock is not put back automatically; a restock review appears in Inventory for approval.",
            ),
            listOf(
                "Thẻ giao hàng: khu vực, tài xế, Chọn / Đổi tài xế và Gọi tài xế.",
                "Dòng thời gian: từng bước của đơn và ai đã làm.",
                "Khách hàng: bấm Gọi hoặc Bản đồ. Sản phẩm và tổng tiền ở bên dưới.",
                "Lợi nhuận được chốt khi tài xế bấm đã giao.",
                "Hủy hoặc hoàn tiền: hàng không tự cộng lại kho; một mục xem xét nhập lại sẽ hiện trong Kho hàng để duyệt.",
            ),
        ),
        GuidePage(
            "deliveries", "Drivers", "Tài xế",
            "Manage your drivers and hand out orders. Three tabs: Drivers, Deliveries and Zones.",
            "Quản lý tài xế và giao đơn. Có 3 thẻ: Tài xế, Giao hàng và Khu vực.",
            listOf(
                "Drivers: each driver with WhatsApp, Call and SMS buttons, the orders they carry now, their zones and today's numbers. Filter: active, free, busy, all.",
                "\"Give an order\": pick a waiting order (orders in the driver's zones come first) and optionally send it to them on WhatsApp.",
                "\"Shift\" on a driver card: orders completed this shift, cash to hand in and EMT. \"End shift and settle cash\" records the cash handed in.",
                "Tap the pencil to edit name, phone, WhatsApp, zones, or set a driver inactive. \"Add driver\" needs only a name and zone(s).",
                "Deliveries: every delivery by status (waiting, assigned, on the way, failed, delivered) with address, zone and driver. \"Give to\" assigns the suggested driver in one tap.",
                "Zones: the cities on the website's Delivery page, by region, with who delivers there (★ = first choice) and orders waiting. Tap a city to choose its drivers. \"Sync\" re-reads the website. New orders in a city suggest that city's driver automatically.",
            ),
            listOf(
                "Tài xế: mỗi người có nút WhatsApp, Gọi, SMS, các đơn đang chở, khu vực và số liệu hôm nay. Lọc: đang làm, rảnh, bận, tất cả.",
                "\"Giao đơn\": chọn một đơn đang chờ (đơn trong khu vực của tài xế hiện trước) và có thể gửi cho họ qua WhatsApp.",
                "\"Ca làm\" trên thẻ tài xế: số đơn hoàn tất trong ca, tiền mặt phải nộp và EMT. \"Kết thúc ca và chốt tiền\" ghi số tiền mặt đã nộp.",
                "Bấm biểu tượng bút để sửa tên, số điện thoại, WhatsApp, khu vực, hoặc cho tài xế nghỉ. \"Thêm tài xế\" chỉ cần tên và khu vực.",
                "Giao hàng: mọi chuyến giao theo trạng thái (chờ, đã giao việc, đang đi, thất bại, đã giao) kèm địa chỉ, khu vực và tài xế. \"Giao cho\" giao đơn cho tài xế gợi ý chỉ một chạm.",
                "Khu vực: các thành phố trên trang Delivery của website, theo vùng, kèm tài xế phụ trách (★ = ưu tiên) và đơn đang chờ. Chạm vào thành phố để chọn tài xế. \"Đồng bộ\" đọc lại website. Đơn mới trong thành phố sẽ tự gợi ý tài xế của thành phố đó.",
            ),
            "A driver only sees their own deliveries, never profit, costs or the customer list.",
            "Tài xế chỉ thấy chuyến giao của mình, không bao giờ thấy lợi nhuận, giá vốn hay danh sách khách.",
        ),
        GuidePage(
            "inventory", "Inventory", "Kho hàng",
            "How much you have of each product, what it cost, and what the website shows as in or out of stock.",
            "Bạn còn bao nhiêu mỗi sản phẩm, giá nhập bao nhiêu, và website hiện còn hàng hay hết hàng.",
            listOf(
                "Flower and other weight products: all sizes (1/4, 1/2, 1 oz, grams) share one stock in grams. 1 oz = 28 g.",
                "Receive: add what arrived, in g, oz or pieces, with the purchase price. It is added to the current stock.",
                "Count: set what you really have now (after a physical count).",
                "Excel template: save it, fill only \"Count now\" or \"Received\" (weight in ounces), then \"Upload filled file\". Lines are matched by a hidden key, never by name, and you check the changes before saving.",
                "Low-stock alert: you are warned when available stock falls to that level.",
                "Stock leaves only when the driver marks the order delivered. Open orders just reserve it.",
                "Customer ordered by text or phone? Use \"Message order\" so the stock is taken right away.",
                "Quantities stay in the app. The website only shows In stock / Out of stock, and you set it here: tap a size, or \"Set out of stock\" / \"Set in stock\" for the whole product.",
                "New products you add on the website appear here by themselves.",
            ),
            listOf(
                "Hoa và sản phẩm bán theo khối lượng: mọi size (1/4, 1/2, 1 oz, gram) dùng chung một kho tính bằng gram. 1 oz = 28 g.",
                "Nhập hàng: cộng thêm hàng mới về, theo g, oz hoặc cái, kèm giá nhập.",
                "Kiểm kho: đặt lại đúng số lượng đang có (sau khi đếm thực tế).",
                "File Excel mẫu: lưu về, chỉ điền cột \"Count now\" (đếm thực tế) hoặc \"Received\" (nhập thêm), hàng theo khối lượng tính bằng ounce, rồi bấm \"Tải file đã điền\". App khớp theo mã ẩn chứ không theo tên, và cho xem trước rồi mới lưu.",
                "Cảnh báo sắp hết: app báo khi lượng còn lại xuống tới mức này.",
                "Hàng chỉ bị trừ khi tài xế bấm đã giao. Đơn chưa giao chỉ giữ hàng.",
                "Khách đặt qua tin nhắn hoặc điện thoại? Dùng \"Đơn qua tin nhắn\" để trừ kho ngay.",
                "Số lượng chỉ nằm trong app. Website chỉ hiện Còn hàng / Hết hàng, và bạn chỉnh ở đây: chạm vào một size, hoặc \"Đặt hết hàng\" / \"Đặt còn hàng\" cho cả sản phẩm.",
                "Sản phẩm mới bạn thêm trên website sẽ tự hiện ở đây.",
            ),
            "Count each product once (Count) so the app knows what you really have.",
            "Hãy kiểm kho mỗi sản phẩm một lần (Kiểm kho) để app biết bạn thực sự còn bao nhiêu.",
        ),
        GuidePage(
            "manual", "Message orders", "Đơn qua tin nhắn",
            "For customers who order by text, WhatsApp or phone instead of the website. Stock is taken from Inventory as soon as you save.",
            "Dành cho khách đặt qua tin nhắn, WhatsApp hoặc điện thoại thay vì website. Hàng bị trừ khỏi kho ngay khi bạn lưu.",
            listOf(
                "Tap \"New message order\", choose how it came and (optionally) the customer's name, phone and address.",
                "Add product: search, pick a size (1/4, 1/2, 1 oz...) or \"Other weight\" in grams, the quantity and the price.",
                "The price starts at the website price; change it if you gave a deal. The total can also be changed.",
                "Save: the weight or pieces are taken from Inventory right away.",
                "Entered by mistake or the customer cancelled before the goods left? Tap \"Cancel order\" with a reason: the stock goes back.",
            ),
            listOf(
                "Bấm \"Đơn qua tin nhắn mới\", chọn khách liên hệ qua đâu và (không bắt buộc) tên, số điện thoại, địa chỉ khách.",
                "Thêm sản phẩm: tìm, chọn size (1/4, 1/2, 1 oz...) hoặc \"Khối lượng khác\" theo gram, số lượng và giá.",
                "Giá mặc định là giá website; sửa nếu bạn bớt giá. Tổng tiền cũng sửa được.",
                "Lưu: khối lượng hoặc số cái bị trừ khỏi kho ngay.",
                "Nhập nhầm hoặc khách hủy trước khi giao? Bấm \"Hủy đơn\" kèm lý do: hàng được cộng lại vào kho.",
            ),
            "These orders are not sent to the website and do not appear in Orders. Profit shows when the product has a purchase price.",
            "Các đơn này không gửi lên website và không nằm trong mục Đơn hàng. Lợi nhuận hiện khi sản phẩm đã có giá nhập.",
        ),
        GuidePage(
            "more", "More", "Thêm",
            "Everything else: reports, customers, expenses, users, settings.",
            "Các mục còn lại: báo cáo, khách hàng, chi phí, người dùng, cài đặt.",
            listOf(
                "Message orders: sales by text, WhatsApp or phone that take stock right away.",
                "Customers: everyone who ordered, with order count and total spent.",
                "Delivered orders & profit: each delivered order with cost, driver pay and profit.",
                "Financial report, Expenses and Suppliers.",
                "Users: who can sign in and what they may do.",
                "Website sync status: whether orders and stock reach the app, with a \"Sync orders now\" button.",
                "Language, What's new, User guide and Check for updates.",
            ),
            listOf(
                "Đơn qua tin nhắn: bán qua tin nhắn, WhatsApp hoặc điện thoại, trừ kho ngay.",
                "Khách hàng: tất cả người đã đặt, kèm số đơn và tổng chi tiêu.",
                "Đơn đã giao & lợi nhuận: từng đơn đã giao với giá vốn, tiền tài xế và lợi nhuận.",
                "Báo cáo tài chính, Chi phí và Nhà cung cấp.",
                "Người dùng: ai được đăng nhập và được làm gì.",
                "Trạng thái đồng bộ website: đơn và kho có về app không, có nút \"Đồng bộ đơn ngay\".",
                "Ngôn ngữ, Có gì mới, Hướng dẫn sử dụng và Kiểm tra cập nhật.",
            ),
        ),
        GuidePage(
            "customers", "Customers", "Khách hàng",
            "Every customer: website accounts (also those who never ordered) and everyone who ordered, with phone, city, loyalty points and total spent.",
            "Tất cả khách hàng: tài khoản trên website (cả người chưa đặt đơn) và mọi người đã đặt, kèm số điện thoại, thành phố, điểm thưởng và tổng chi tiêu.",
            listOf(
                "Search by name, phone or email. Filter: returning, one order, no orders yet, inactive 90+ days, blocked.",
                "Tap a customer for the full profile.",
                "New website accounts are added automatically every day.",
            ),
            listOf(
                "Tìm theo tên, số điện thoại hoặc email. Lọc: khách quay lại, mới 1 đơn, chưa đặt đơn, không mua 90+ ngày, bị chặn.",
                "Chạm vào khách để xem hồ sơ đầy đủ.",
                "Tài khoản mới trên website được tự thêm vào mỗi ngày.",
            ),
            "This list is private: drivers never see it.",
            "Danh sách này là riêng tư: tài xế không bao giờ thấy.",
        ),
        GuidePage(
            "customer", "Customer profile", "Hồ sơ khách hàng",
            "Everything about one customer.",
            "Toàn bộ thông tin về một khách hàng.",
            listOf(
                "Top: total spent, orders, average order and loyalty points.",
                "Buttons: call, SMS, WhatsApp, email, map.",
                "Points: balance, earned, used, waiting (open orders and reviews), and the history with the order of each entry; orders with points used or earned and their review. All read live from the website.",
                "All their orders (tap to open) and private notes only staff can see.",
                "Block customer: for spam orders. Their new orders (same account, phone or email) get no driver and you are alerted. Unblock any time.",
            ),
            listOf(
                "Phía trên: tổng chi tiêu, số đơn, giá trị trung bình mỗi đơn và điểm thưởng.",
                "Nút: gọi, SMS, WhatsApp, email, bản đồ.",
                "Điểm thưởng kèm lịch sử, và các đánh giá sản phẩm khách đã viết (đọc trực tiếp từ website).",
                "Tất cả đơn của khách (chạm để mở) và ghi chú riêng chỉ nhân viên thấy.",
                "Chặn khách: dùng khi khách spam đơn. Đơn mới của họ (cùng tài khoản, số điện thoại hoặc email) không có tài xế và bạn nhận cảnh báo. Bỏ chặn bất cứ lúc nào.",
            ),
        ),
        GuidePage(
            "delivered", "Delivered orders & profit", "Đơn đã giao & lợi nhuận",
            "Each delivered order with its result: revenue, cost of goods, driver pay, delivery fee and profit.",
            "Từng đơn đã giao và kết quả: doanh thu, giá vốn, tiền tài xế, phí giao và lợi nhuận.",
            listOf(
                "Profit is frozen at the moment of delivery, so later price changes do not rewrite it.",
                "Tap an order to see the stock left after it.",
                "\"Profit not available yet\" means a product in the order has no purchase price.",
            ),
            listOf(
                "Lợi nhuận được chốt lúc giao, nên đổi giá sau này không làm thay đổi nó.",
                "Chạm vào đơn để xem lượng hàng còn lại sau đơn đó.",
                "\"Chưa có lợi nhuận\" nghĩa là có sản phẩm trong đơn chưa có giá nhập.",
            ),
        ),
        GuidePage(
            "reviews", "Reviews & points", "Đánh giá & điểm thưởng",
            "Order reviews from the website, in sync. Approve or reject them here; the website gives the customer 5 points, once.",
            "Đánh giá đơn hàng từ web, đồng bộ theo web. Anh duyệt hoặc từ chối ngay ở đây; web cộng 5 điểm cho khách, chỉ một lần.",
            listOf(
                "Waiting / Approved / Rejected follow the website.",
                "Approve publishes the review on the website and adds the points there; Reject sends it to the trash, no points.",
                "Tap a review to open the customer.",
            ),
            listOf(
                "Chờ duyệt / Đã duyệt / Từ chối theo đúng web.",
                "Duyệt: web đăng đánh giá và cộng điểm; Từ chối: chuyển vào thùng rác, không cộng điểm.",
                "Bấm vào đánh giá để mở khách hàng.",
            ),
        ),
        GuidePage(
            "financials", "Financial report", "Báo cáo tài chính",
            "Revenue, cost, expenses and profit for a period.",
            "Doanh thu, giá vốn, chi phí và lợi nhuận trong một khoảng thời gian.",
            listOf("Tax is not counted as revenue.", "Add your expenses so net profit is right."),
            listOf("Thuế không được tính vào doanh thu.", "Hãy nhập chi phí để lợi nhuận ròng chính xác."),
        ),
        GuidePage(
            "expenses", "Expenses", "Chi phí",
            "Business costs that are not products, such as rent, gas or packaging.",
            "Chi phí kinh doanh ngoài hàng hóa, như thuê mặt bằng, xăng hay bao bì.",
            listOf("They are subtracted in net profit on the Dashboard and the Financial report."),
            listOf("Các khoản này được trừ vào lợi nhuận ròng ở Tổng quan và Báo cáo tài chính."),
        ),
        GuidePage(
            "suppliers", "Suppliers", "Nhà cung cấp",
            "The people and companies you buy stock from, with their contacts.",
            "Người và công ty bạn nhập hàng, kèm thông tin liên hệ.",
            listOf("Use it to keep phone numbers and emails in one place."),
            listOf("Dùng để lưu số điện thoại và email ở một chỗ."),
        ),
        GuidePage(
            "users", "Users", "Người dùng",
            "Everyone who can sign in to the app, their status and last login.",
            "Tất cả người có thể đăng nhập app, trạng thái và lần đăng nhập gần nhất.",
            listOf(
                "Add user: name, username to sign in (email optional), role, and a temporary password you type and tell them in person.",
                "Tap a user to change their username or role, or disable them.",
                "Each user's role decides what they can see. Administrator = full access. Drivers only see their deliveries.",
            ),
            listOf(
                "Thêm người dùng: tên, tên đăng nhập (email không bắt buộc), vai trò, và mật khẩu tạm do bạn tự nhập rồi báo trực tiếp cho họ.",
                "Chạm vào một người để đổi tên đăng nhập, vai trò, hoặc khoá tài khoản.",
                "Vai trò quyết định họ thấy gì. Administrator = toàn quyền. Tài xế chỉ thấy chuyến giao của mình.",
            ),
        ),
        GuidePage(
            "sync", "Website sync status", "Trạng thái đồng bộ website",
            "Checks that the website and the app talk to each other.",
            "Kiểm tra website và app có kết nối với nhau không.",
            listOf(
                "If a new website order does not appear, tap \"Sync orders now\".",
                "Recent errors are listed here; send a screenshot if something keeps failing.",
            ),
            listOf(
                "Nếu đơn mới trên website không hiện, bấm \"Đồng bộ đơn ngay\".",
                "Các lỗi gần đây được liệt kê ở đây; gửi ảnh chụp màn hình nếu lỗi lặp lại.",
            ),
        ),
        GuidePage(
            "account", "My account", "Tài khoản",
            "Your sign-in, notifications and sign out.",
            "Thông tin đăng nhập, thông báo và đăng xuất.",
            listOf("\"Send test notification\" checks that this phone receives alerts for new orders."),
            listOf("\"Gửi thông báo thử\" kiểm tra điện thoại này có nhận thông báo đơn mới không."),
        ),
        GuidePage(
            "driver", "My deliveries", "Chuyến giao của tôi",
            "The orders you have to deliver today.",
            "Các đơn bạn cần giao hôm nay.",
            listOf(
                "Tap a delivery to see the address, items and the amount to collect.",
                "Navigate opens the map; Call calls the customer.",
                "Mark each step: picked up, on the way, delivered or failed.",
            ),
            listOf(
                "Chạm vào chuyến giao để xem địa chỉ, sản phẩm và số tiền cần thu.",
                "Chỉ đường mở bản đồ; Gọi để gọi khách.",
                "Bấm từng bước: đã lấy hàng, đang giao, đã giao hoặc giao thất bại.",
            ),
            "Always check government photo ID (19+) before handing over.",
            "Luôn kiểm tra giấy tờ tùy thân có ảnh (19+) trước khi giao.",
        ),
        GuidePage(
            "driver_job", "Delivery", "Chuyến giao",
            "One delivery: address, customer, items and payment.",
            "Một chuyến giao: địa chỉ, khách, sản phẩm và thanh toán.",
            listOf(
                "Check the ID box before marking delivered.",
                "\"To collect\" is the cash or e-Transfer amount to receive.",
                "If you cannot deliver, choose failed and give the reason.",
            ),
            listOf(
                "Đánh dấu ô kiểm tra giấy tờ trước khi bấm đã giao.",
                "\"Cần thu\" là số tiền mặt hoặc e-Transfer phải nhận.",
                "Nếu không giao được, chọn thất bại và ghi lý do.",
            ),
        ),
    )

    private val byKey = pages.associateBy { it.key }

    /** Guide key for a navigation route such as "order/{id}". */
    fun keyFor(route: String?): String? = when {
        route == null -> null
        route.startsWith("order/") -> "order"
        route.startsWith("driverdetail/") -> "driver_detail"
        route.startsWith("driver/") -> "driver_job"
        route.startsWith("customer/") -> "customer"
        else -> route.takeIf { byKey.containsKey(it) }
    }

    fun page(key: String?): GuidePage? = key?.let { byKey[it] }

    private const val PREFS = "omb_prefs"
    fun seen(context: Context, key: String) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("guideSeen_$key", false)
    fun markSeen(context: Context, key: String) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("guideSeen_$key", true).apply()
    fun resetAll(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit().apply { prefs.all.keys.filter { it.startsWith("guideSeen_") }.forEach { remove(it) } }.apply()
    }
}

/** "?" button for the top bar, plus the popup the first time a screen is opened. */
@Composable
fun GuideButton(route: String?) {
    val key = Guides.keyFor(route)
    val page = Guides.page(key) ?: return
    val context = LocalContext.current
    var open by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, Overlays.blocking) {
        if (Overlays.blocking == 0 && !Guides.seen(context, page.key)) open = true
    }
    IconButton(onClick = { open = true }) { Icon(Icons.AutoMirrored.Filled.HelpOutline, contentDescription = t("Help")) }
    if (open) GuideDialog(page) {
        Guides.markSeen(context, page.key)
        open = false
    }
}

@Composable
fun GuideDialog(page: GuidePage, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.AutoMirrored.Filled.HelpOutline, null, tint = Color(0xFF0F3D2E)) },
        title = { Text(page.title()) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(page.intro(), style = MaterialTheme.typography.bodyLarge)
                page.steps().forEachIndexed { i, s ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("${i + 1}.", fontWeight = FontWeight.Bold, color = Color(0xFF0F3D2E))
                        Text(s, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                page.tip()?.let { tip ->
                    Surface(color = Color(0xFFE8F3EC), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                            Icon(Icons.Filled.Lightbulb, null, tint = Color(0xFF2E7D32))
                            Text(tip, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                Text(t("Tap ? at the top of any screen to see this again."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(t("Got it")) } },
    )
}

/** More → User guide row. */
@Composable
fun UserGuideRow(onOpen: () -> Unit) {
    ListItem(
        headlineContent = { Text(t("User guide")) },
        supportingContent = { Text(t("What each screen is for and how to use it")) },
        leadingContent = { Icon(Icons.AutoMirrored.Filled.HelpOutline, null) },
        modifier = Modifier.clickable(onClick = onOpen),
    )
    HorizontalDivider()
}

/** Full user guide: every section, tap one to open its explanation. */
@Composable
fun UserGuideScreen(isDriver: Boolean = false) {
    val context = LocalContext.current
    var shown by remember { mutableStateOf<GuidePage?>(null) }
    var resetDone by remember { mutableStateOf(false) }
    val list = Guides.pages.filter { if (isDriver) it.key in setOf("driver", "driver_job", "account") else it.key !in setOf("driver", "driver_job") }
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Text(
                t("Tap a section to see what it does. Each screen also has a ? button at the top."),
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(16.dp),
            )
        }
        items(list) { p ->
            ListItem(
                headlineContent = { Text(p.title(), fontWeight = FontWeight.SemiBold) },
                supportingContent = { Text(p.intro(), maxLines = 2) },
                modifier = Modifier.clickable { shown = p },
            )
            HorizontalDivider()
        }
        item {
            TextButton(onClick = { Guides.resetAll(context); resetDone = true }, modifier = Modifier.padding(16.dp)) {
                Text(if (resetDone) t("Done: tips will show again on each screen.") else t("Show the tips again on every screen"))
            }
        }
    }
    shown?.let { GuideDialog(it) { shown = null } }
}
