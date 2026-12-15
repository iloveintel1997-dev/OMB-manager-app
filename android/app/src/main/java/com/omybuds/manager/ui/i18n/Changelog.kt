package com.omybuds.manager.ui.i18n

import android.content.Context

/** What changed in each version, shown once after an update (and any time from More → What's new). */
data class ReleaseNotes(val versionCode: Int, val versionName: String, val en: List<String>, val vi: List<String>) {
    fun lines(): List<String> = if (I18n.lang == "vi") vi else en
}

object Changelog {
    val releases = listOf(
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
