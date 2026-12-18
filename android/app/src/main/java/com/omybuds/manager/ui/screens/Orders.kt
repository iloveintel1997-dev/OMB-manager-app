package com.omybuds.manager.ui.screens

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Edit
import com.omybuds.manager.data.api.OrderAddressRequest
import androidx.compose.material.icons.filled.ReceiptLong
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.AssignRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.NoteRequest
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.OrderDetail
import com.omybuds.manager.data.api.OrderStatusRequest
import com.omybuds.manager.data.api.OrderSummary
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.DriverAvatar
import com.omybuds.manager.ui.components.driverColor
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.KeyValue
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import java.util.UUID

private val ORDER_FILTERS = listOf(null to "All", "processing" to "Processing", "on-hold" to "On hold", "pending" to "Pending", "completed" to "Completed", "cancelled" to "Cancelled")

/** Delivery status in plain words, translated. */
fun deliveryLabel(status: String): String = t(
    when (status) {
        "READY" -> "Waiting for driver"
        "ASSIGNED" -> "Assigned"
        "PICKED_UP" -> "Picked up"
        "OUT_FOR_DELIVERY" -> "Out for delivery"
        "DELIVERED" -> "Delivered"
        "FAILED" -> "Delivery failed"
        "RETURNED" -> "Returned"
        "CANCELLED" -> "Cancelled"
        else -> Fmt.statusLabel(status)
    },
)

fun orderStatusLabel(status: String): String = t(Fmt.statusLabel(status))

internal fun deliveryColor(status: String): Color = when (status) {
    "DELIVERED" -> Color(0xFF1E8E4E)
    "FAILED", "RETURNED", "CANCELLED" -> OmbError
    "READY" -> OmbWarn
    else -> Color(0xFF2F6FA5)
}

/** Orders tab: website orders, and orders taken by phone, text or WhatsApp, side by side. */
@Composable
fun OrdersScreen(api: OmbApi, me: Me, onOpen: (Int) -> Unit) {
    // One place for all orders: website and phone / message orders together, newest first.
    var source by rememberSaveable { mutableStateOf("all") }
    val canPhone = me.can(Perm.INVENTORY_READ)
    Column(Modifier.fillMaxSize()) {
        if (canPhone) SourceSwitch(source) { source = it }
        if (canPhone && source == "phone") ManualSalesScreen(api, me) else WebsiteOrders(api, me, onOpen, includePhone = canPhone && source == "all")
    }
}

/** All / Website / Phone as one slim switch of three equal parts. */
@Composable
private fun SourceSwitch(source: String, onPick: (String) -> Unit) {
    Surface(
        shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp),
    ) {
        Row(Modifier.padding(3.dp)) {
            listOf("all" to "All orders", "website" to "Website", "phone" to "Phone & message").forEach { (v, l) ->
                val on = source == v
                val tint = sourceColor(v)
                Surface(
                    shape = RoundedCornerShape(50), color = if (on) tint ?: MaterialTheme.colorScheme.surface else Color.Transparent,
                    shadowElevation = if (on) 1.dp else 0.dp,
                    modifier = Modifier.weight(1f).height(34.dp).clickable { onPick(v) },
                ) {
                    Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        if (tint != null && !on) Box(Modifier.size(8.dp).background(tint, androidx.compose.foundation.shape.CircleShape))
                        Text(
                            (if (tint != null && !on) " " else "") + t(l), style = MaterialTheme.typography.labelLarge, maxLines = 1,
                            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                            color = when { on && tint != null -> Color.White; on -> MaterialTheme.colorScheme.onSurface; else -> tint ?: MaterialTheme.colorScheme.onSurfaceVariant },
                        )
                    }
                }
            }
        }
    }
}

/** Website orders are green, phone / message orders blue: the switch, the row stripes and the phone row tint. */
internal val PhoneBlue = Color(0xFF2F6FA5)
private fun sourceColor(source: String): Color? = when (source) { "website" -> OmbGreen; "phone" -> PhoneBlue; else -> null }

/** A row of the combined list: a website order or a phone / message order. */
private sealed interface OrderEntry {
    val at: java.time.Instant
    data class Web(val o: OrderSummary, override val at: java.time.Instant) : OrderEntry
    data class Phone(val s: com.omybuds.manager.data.api.ManualSale, override val at: java.time.Instant) : OrderEntry
}

private fun instantOf(iso: String?): java.time.Instant =
    iso?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant() }.getOrNull() ?: runCatching { java.time.Instant.parse(it) }.getOrNull() } ?: java.time.Instant.EPOCH

private val dayFormat = java.time.format.DateTimeFormatter.ofPattern("EEE, MMM d", java.util.Locale.CANADA)
private val timeFormat = java.time.format.DateTimeFormatter.ofPattern("HH:mm", java.util.Locale.CANADA)

/** "Today", "Yesterday" or the date, for a day header. */
private fun dayTitle(day: java.time.LocalDate, today: java.time.LocalDate): String = when (day) {
    today -> t("Today")
    today.minusDays(1) -> t("Yesterday")
    else -> dayFormat.format(day)
}

private fun OrderEntry.total(): java.math.BigDecimal = when (this) {
    is OrderEntry.Web -> Fmt.moneyValue(o.total)
    is OrderEntry.Phone -> if (s.status == "VOIDED") java.math.BigDecimal.ZERO else Fmt.moneyValue(s.total)
}

/** Still needs the owner: a website order waiting for a driver, or a phone order not delivered yet. */
private fun OrderEntry.waiting(): Boolean = when (this) {
    is OrderEntry.Web -> o.status == "processing" && (o.deliveryJob == null || o.deliveryJob.status == "READY")
    is OrderEntry.Phone -> s.status == "PENDING"
}

@Composable
private fun WebsiteOrders(api: OmbApi, me: Me, onOpen: (Int) -> Unit, includePhone: Boolean) {
    var status by rememberSaveable(includePhone) { mutableStateOf<String?>(if (includePhone) null else "processing") }
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    val loader = rememberLoader(status, submitted) { api.orders(submitted.ifBlank { null }, status, pageSize = 100) }
    // Phone orders waiting for their driver show with "Processing"; delivered ones with "Completed"; all with "All".
    val showPhone = includePhone && (status == null || status == "completed" || status == "processing")
    val phoneStatus = when (status) { "processing" -> "PENDING"; "completed" -> "ACTIVE"; else -> "all" }
    val phone = rememberLoader("phone-in-orders", showPhone, phoneStatus, submitted) {
        if (!showPhone) emptyList() else runCatching { api.manualSales(30, submitted.ifBlank { null }, phoneStatus).items }.getOrDefault(emptyList())
    }
    var delivering by remember { mutableStateOf<Int?>(null) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val driverNames = rememberLoader("orders-driver-names", showPhone) { if (!showPhone) emptyMap() else runCatching { api.drivers().items.associate { it.id to it.name } }.getOrDefault(emptyMap()) }
    var newPhone by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val canPhoneOrder = me.can(Perm.INVENTORY_APPROVE)
    // Days the owner opened or closed by hand; by default today and yesterday are open, older days folded.
    val toggled = remember { androidx.compose.runtime.mutableStateMapOf<java.time.LocalDate, Boolean>() }
    var openPhone by remember { mutableStateOf<Int?>(null) }
    val canComplete = me.can(Perm.ORDERS_UPDATE_STATUS)
    val attention = rememberLoader("orders-complete-all", canComplete) { if (!canComplete) null else runCatching { api.ordersAttention() }.getOrNull() }
    val deliveredOpen = (attention.state as? com.omybuds.manager.ui.components.Load.Ok)?.value?.deliveredNotCompleted ?: 0
    var askCompleteAll by remember { mutableStateOf(false) }
    var completingAll by remember { mutableStateOf(false) }
    var askPhone by remember { mutableStateOf<com.omybuds.manager.data.api.ManualSale?>(null) }
    fun completePhone(s: com.omybuds.manager.data.api.ManualSale) {
        delivering = s.id
        scope.launch {
            message = try {
                val r = api.deliverManualSale(s.id)
                phone.reload()
                tf("%s delivered. Stock updated.", s.number) + (r.stockSummary?.takeIf { it.isNotBlank() }?.let { "\n$it" } ?: "")
            } catch (x: Exception) { x.userMessage() }
            delivering = null
        }
    }
    if (askCompleteAll) CompleteAllDialog(deliveredOpen, onDismiss = { askCompleteAll = false }) {
        askCompleteAll = false
        completingAll = true
        scope.launch {
            message = try {
                val r = api.completeDelivered()
                loader.reload(); attention.reload()
                tf("%s orders completed on the website.", r.completed) + if (r.failed > 0) " " + tf("%s will retry automatically: %s", r.failed, r.retrying.joinToString(", ") { "#$it" }) else ""
            } catch (x: Exception) { x.userMessage() }
            completingAll = false
        }
    }
    askPhone?.let { s ->
        val names = (driverNames.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
        CompletePhoneDialog(s.number, names[s.driverId], onDismiss = { askPhone = null }) { askPhone = null; completePhone(s) }
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (searching || submitted.isNotEmpty()) OutlinedTextField(
                query, { query = it; if (it.isEmpty()) submitted = "" }, singleLine = true, placeholder = { Text(t("Search # / name / phone")) },
                leadingIcon = { Icon(Icons.Default.Search, null) },
                trailingIcon = { IconButton(onClick = { query = ""; submitted = ""; searching = false }) { Icon(Icons.Default.Close, t("Close")) } },
                shape = RoundedCornerShape(14.dp),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submitted = query.trim() }),
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp),
            )
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 4.dp, end = 16.dp)) {
                if (!searching && submitted.isEmpty()) IconButton(onClick = { searching = true }) { Icon(Icons.Default.Search, t("Search")) }
                else Spacer(Modifier.width(12.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ORDER_FILTERS.forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(t(l)) }) }
                }
            }
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) }
            if (deliveredOpen > 0) Card(
                shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = CompleteOrange.copy(alpha = 0.12f)),
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 6.dp),
            ) {
                Row(Modifier.padding(start = 14.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(tf("%s delivered, not completed yet", deliveredOpen), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    Button(
                        onClick = { askCompleteAll = true }, enabled = !completingAll,
                        colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = CompleteOrange),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                    ) {
                        if (completingAll) CircularProgressIndicator(Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
                        else Icon(Icons.Default.DoneAll, null, Modifier.size(18.dp))
                        Text(" " + tf("Complete all (%s)", deliveredOpen))
                    }
                }
            }
            LoadView(loader) { page ->
                val phoneList = (phone.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
                val names = (driverNames.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
                val zone = java.time.ZoneId.systemDefault()
                val today = java.time.LocalDate.now(zone)
                val entries = (page.items.map { OrderEntry.Web(it, instantOf(it.dateCreated)) } + phoneList.map { OrderEntry.Phone(it, instantOf(it.createdAt)) }).sortedByDescending { it.at }
                val days = entries.groupBy { it.at.atZone(zone).toLocalDate() }.toList().sortedByDescending { it.first }
                if (entries.isEmpty()) EmptyBox(t("No orders")) else
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (days.none { it.first == today }) item(key = "today-empty") {
                            DayHeader(t("Today"), 0, java.math.BigDecimal.ZERO, 0, open = true, isToday = true) {}
                            Text(t("No orders yet today."), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
                        }
                        days.forEach { (day, list) ->
                            val open = toggled[day] ?: (submitted.isNotEmpty() || !day.isBefore(today.minusDays(1)))
                            item(key = "day-$day") {
                                DayHeader(
                                    dayTitle(day, today), list.size, list.fold(java.math.BigDecimal.ZERO) { a, e -> a + e.total() }, list.count { it.waiting() },
                                    open = open, isToday = day == today,
                                ) { toggled[day] = !open }
                            }
                            if (open) items(list, key = { e -> when (e) { is OrderEntry.Web -> "w${e.o.id}"; is OrderEntry.Phone -> "p${e.s.id}" } }) { e ->
                                val time = timeFormat.format(e.at.atZone(zone))
                                when (e) {
                                    is OrderEntry.Web -> OrderRow(e.o, time) { onOpen(e.o.id) }
                                    is OrderEntry.Phone -> if (openPhone == e.s.id) Column {
                                        ManualSaleCard(
                                            e.s, canEdit = false, driverName = names[e.s.driverId], delivering = delivering == e.s.id,
                                            onDeliver = if (canPhoneOrder) ({ askPhone = e.s }) else null,
                                        ) {}
                                        TextButton(onClick = { openPhone = null }, modifier = Modifier.padding(horizontal = 16.dp)) { Text(t("Show less")) }
                                    } else PhoneOrderRow(
                                        e.s, time, names[e.s.driverId], completing = delivering == e.s.id,
                                        onComplete = if (canPhoneOrder && e.s.status == "PENDING") ({ askPhone = e.s }) else null,
                                    ) { openPhone = e.s.id }
                                }
                            }
                        }
                        item { Spacer(Modifier.height(88.dp)) }
                    }
            }
        }
        if (includePhone && canPhoneOrder) androidx.compose.material3.ExtendedFloatingActionButton(
            onClick = { newPhone = true }, icon = { Icon(Icons.Default.Call, null) }, text = { Text(t("New phone order")) },
            containerColor = OmbGreen, contentColor = androidx.compose.ui.graphics.Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }
    if (newPhone) ManualSaleEditor(api, onDismiss = { newPhone = false }) { saved ->
        newPhone = false
        message = savedMessage(saved)
        phone.reload(); loader.reload()
    }
}

/** Day header: name, how many orders, total, and how many still need the owner. Tap folds the day. */
@Composable
private fun DayHeader(title: String, count: Int, total: java.math.BigDecimal, waiting: Int, open: Boolean, isToday: Boolean, onToggle: () -> Unit) {
    val accent = if (isToday) OmbGreen else MaterialTheme.colorScheme.onSurfaceVariant
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (isToday) OmbGreen.copy(alpha = 0.10f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp).clickable(onClick = onToggle),
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = accent)
            Text("  ·  " + tf("%s orders", count), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (waiting > 0) {
                Spacer(Modifier.width(8.dp))
                Surface(shape = RoundedCornerShape(50), color = OmbWarn.copy(alpha = 0.15f)) {
                    Text(tf("%s waiting", waiting), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = OmbWarn, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                }
            }
            Spacer(Modifier.weight(1f))
            if (count > 0) Text(Fmt.money(total.toPlainString()), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = accent)
            Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Short payment name for a row: COD / EMT. */
private fun shortPay(title: String?): String? = title?.let {
    when {
        it.contains("cash", true) || it.contains("delivery", true) -> t("Cash")
        it.contains("transfer", true) || it.contains("interac", true) || it.contains("EMT", true) -> "EMT"
        else -> it
    }
}

/** City of a WooCommerce address, or null. */
private fun cityOf(e: kotlinx.serialization.json.JsonElement?): String? =
    ((e as? kotlinx.serialization.json.JsonObject)?.get("city") as? kotlinx.serialization.json.JsonPrimitive)?.content?.takeIf { it.isNotBlank() }

/** One website order in two short lines: who and how much, then delivery and driver. */
@Composable
private fun OrderRow(o: OrderSummary, time: String, onClick: () -> Unit) {
    val d = o.deliveryJob
    val stripe = when {
        o.status == "cancelled" || o.status == "failed" || o.status == "refunded" -> MaterialTheme.colorScheme.error
        o.status == "completed" -> OmbGreen
        d != null -> deliveryColor(d.status)
        else -> OmbWarn
    }
    Card(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onClick), shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp),
    ) {
        Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(stripe))
            Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Public, null, Modifier.size(14.dp), tint = OmbGreen)
                    Text(" #${o.wcOrderNumber}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    Text(
                        "  " + (o.customerName ?: "—"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                    )
                    Text(Fmt.money(o.total), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = OmbGreen)
                }
                Text(
                    listOfNotNull(time, cityOf(o.deliveryAddress), shortPay(o.paymentMethodTitle)).joinToString(" · ") + if (o.customerBlocked) "  ⛔ " + t("Blocked customer") else "",
                    style = MaterialTheme.typography.labelMedium, color = if (o.customerBlocked) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp),
                )
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
                    if (d == null || o.status != "processing") StatusChip(o.status, orderStatusLabel(o.status))
                    else Text(deliveryLabel(d.status), color = deliveryColor(d.status), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.weight(1f))
                    when {
                        d?.driver != null -> DriverPill(d.driver.id, d.driver.name)
                        d?.suggestedDriver != null && o.status == "processing" -> Text("★ " + d.suggestedDriver.name, style = MaterialTheme.typography.labelMedium, color = OmbWarn)
                    }
                }
            }
        }
    }
}

/** A phone / message order folded to two lines; tap shows the full card. */
@Composable
private fun PhoneOrderRow(s: com.omybuds.manager.data.api.ManualSale, time: String, driverName: String?, completing: Boolean = false, onComplete: (() -> Unit)? = null, onClick: () -> Unit) {
    val voided = s.status == "VOIDED"
    val waiting = s.status == "PENDING"
    val stripe = when { voided -> MaterialTheme.colorScheme.error; waiting -> CompleteOrange; else -> PhoneBlue }
    Card(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onClick), shape = RoundedCornerShape(14.dp),
        // A light blue card so phone / message orders stand apart from website orders (white, green stripe).
        colors = CardDefaults.cardColors(containerColor = androidx.compose.ui.graphics.lerp(MaterialTheme.colorScheme.surface, PhoneBlue, 0.08f)), elevation = CardDefaults.cardElevation(1.dp),
    ) {
        Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
            Box(Modifier.width(5.dp).fillMaxHeight().background(PhoneBlue))
            Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Call, null, Modifier.size(14.dp), tint = PhoneBlue)
                    Text(" " + s.number, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    Text(
                        "  " + (s.customerName ?: s.customerPhone ?: "—"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                    )
                    Text(
                        Fmt.money(s.total), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = OmbGreen,
                        textDecoration = if (voided) androidx.compose.ui.text.style.TextDecoration.LineThrough else null,
                    )
                }
                Text(
                    listOfNotNull(time, s.channel?.let { t(it) }, s.paymentMethod?.let { payLabel(it) }).joinToString(" · "),
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 2.dp),
                )
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
                    Text(
                        when { voided -> t("Cancelled"); waiting -> t("Waiting for delivery."); else -> t("Delivered") },
                        style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = stripe,
                    )
                    Spacer(Modifier.weight(1f))
                    if (s.driverId != null && driverName != null) DriverPill(s.driverId, driverName)
                    if (onComplete != null) Button(
                        onClick = onComplete, enabled = !completing,
                        colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = CompleteOrange),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp), modifier = Modifier.padding(start = 6.dp).height(32.dp),
                    ) {
                        if (completing) CircularProgressIndicator(Modifier.size(14.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text(t("Complete"), style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
    }
}

@Composable
private fun DriverPill(id: Int, name: String) {
    Surface(shape = RoundedCornerShape(50), color = driverColor(id).copy(alpha = 0.12f)) {
        Row(Modifier.padding(start = 4.dp, end = 10.dp, top = 3.dp, bottom = 3.dp), verticalAlignment = Alignment.CenterVertically) {
            DriverAvatar(id, name, 22.dp)
            Text(" $name", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = driverColor(id))
        }
    }
}

@Composable
fun OrderDetailScreen(api: OmbApi, me: Me, id: Int) {
    val loader = rememberLoader(id) { api.order(id) }
    LoadView(loader) { o -> OrderDetailBody(api, me, o) { loader.reload() } }
}

/** Fix a wrongly typed delivery address; saved on the website, then zone and driver suggestion are recomputed. */
@Composable
private fun AddressDialog(o: OrderDetail, onDismiss: () -> Unit, onSave: (OrderAddressRequest) -> Unit) {
    val a = (o.deliveryAddress as? kotlinx.serialization.json.JsonObject)?.mapValues { (it.value as? kotlinx.serialization.json.JsonPrimitive)?.content ?: "" } ?: emptyMap()
    var line1 by remember { mutableStateOf(a["address_1"] ?: "") }
    var line2 by remember { mutableStateOf(a["address_2"] ?: "") }
    var city by remember { mutableStateOf(a["city"] ?: "") }
    var postcode by remember { mutableStateOf(a["postcode"] ?: "") }
    var phone by remember { mutableStateOf(o.customerPhone ?: "") }
    var saving by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Edit address · #%s", o.wcOrderNumber)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(line1, { line1 = it }, label = { Text(t("Street address")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(line2, { line2 = it }, label = { Text(t("Apt, unit, buzzer")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(city, { city = it }, label = { Text(t("City")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(postcode, { postcode = it.uppercase() }, label = { Text(t("Postal code")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(phone, { phone = it }, label = { Text(t("Phone")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Text(t("Saved on the website too. The delivery zone and suggested driver are updated, and the driver gets the new address."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            TextButton(enabled = !saving && line1.trim().length >= 3 && city.trim().length >= 2, onClick = {
                saving = true
                onSave(OrderAddressRequest(line1.trim(), line2.trim().ifBlank { null }, city.trim(), postcode.trim().ifBlank { null }, phone.trim().takeIf { it.isNotBlank() && it != o.customerPhone }))
            }) { Text(if (saving) t("Saving…") else t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun SectionCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(Modifier.fillMaxWidth().padding(top = 12.dp), shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(14.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 6.dp))
            content()
        }
    }
}

@Composable
private fun OrderDetailBody(api: OmbApi, me: Me, o: OrderDetail, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var message by remember { mutableStateOf<String?>(null) }
    var showStatus by remember { mutableStateOf(false) }
    var showAssign by remember { mutableStateOf(false) }
    val messenger = rememberDriverMessenger(api)
    val confirm = rememberAssignConfirm()
    var addressFollowUp by remember { mutableStateOf<com.omybuds.manager.data.api.OrderAddressResult?>(null) }
    addressFollowUp?.let { r ->
        AddressFollowUpDialog(r, onDismiss = { addressFollowUp = null }, onMessage = { driverId -> addressFollowUp = null; messenger.show(r.jobId!!, driverId) }) { driverId ->
            addressFollowUp = null
            confirm.ask(o.wcOrderNumber, driverId, r.suggestedDriver?.name ?: "") {
                scope.launch {
                    message = try {
                        api.assign(r.jobId!!, AssignRequest(driverId)); reload(); messenger.show(r.jobId, driverId)
                        tf("Assigned to %s. The driver was notified.", r.suggestedDriver?.name ?: "")
                    } catch (e: Exception) { e.userMessage() }
                }
            }
        }
    }
    var confirmComplete by remember { mutableStateOf(false) }
    var editAddress by remember { mutableStateOf(false) }
    var completing by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    var pushNote by remember { mutableStateOf(false) }
    var swapping by remember { mutableStateOf<com.omybuds.manager.data.api.OrderItem?>(null) }
    swapping?.let { item ->
        SwapItemDialog(api, o.id, o.wcOrderNumber, item, onDismiss = { swapping = null }) { text ->
            swapping = null
            message = text
            reload()
        }
    }

    val job = o.deliveryJob
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp)) {
        // Header
        Card(shape = RoundedCornerShape(20.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(tf("Order #%s", o.wcOrderNumber), color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.weight(1f))
                    Surface(shape = RoundedCornerShape(50), color = Color.White.copy(alpha = 0.15f)) {
                        Text(orderStatusLabel(o.status), color = Color.White, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
                    }
                }
                Text(Fmt.dateTime(o.dateCreated), color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.bodySmall)
                Text(Fmt.money(o.total), color = OmbAccent, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
                Text(listOfNotNull(o.paymentMethodTitle, o.paymentRecon?.let { tf("%s of %s received", Fmt.money(it.receivedAmount), Fmt.money(it.expectedAmount)) }).joinToString(" · "), color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
            }
        }
        // One tap to finish the order here and on the website, so nobody has to open WordPress.
        if (me.can(Perm.ORDERS_UPDATE_STATUS) && o.status in setOf("processing", "on-hold", "pending")) {
            val delivered = job?.status == "DELIVERED"
            Button(
                onClick = { confirmComplete = true }, enabled = !completing,
                // Bright orange so it stands out from the green screen (Paul, 0.4.3).
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF57C00), contentColor = Color.White),
                elevation = ButtonDefaults.buttonElevation(defaultElevation = 4.dp),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp).height(52.dp),
            ) {
                if (completing) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else { Icon(Icons.Default.CheckCircle, null); Text("  " + t("Complete order"), fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.titleMedium) }
            }
            if (delivered) Text(t("The driver delivered it. Complete it to close the order on the website too."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 10.dp)) }

        // Delivery first: this is what the owner acts on.
        SectionCard(t("Delivery")) {
            if (job == null) Text(t("No delivery job yet.")) else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (job.driver != null) DriverAvatar(job.driver.id, job.driver.name, 44.dp)
                    else Box(Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
                        Icon(Icons.Default.Person, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(job.driver?.let { tf("Driver: %s", it.name) } ?: t("No driver assigned"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        Text(deliveryLabel(job.status) + " · " + (job.zone?.name?.let { tf("Zone: %s", it) } ?: t("No zone matched")), style = MaterialTheme.typography.bodySmall, color = deliveryColor(job.status))
                    }
                    job.driver?.phone?.let { ph ->
                        IconButton(onClick = { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(ph))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Icon(Icons.Default.Call, t("Call driver")) }
                    }
                }
                val suggested = job.suggestedDriver
                if (job.driver == null && suggested != null) {
                    Surface(shape = RoundedCornerShape(12.dp), color = OmbAccent.copy(alpha = 0.15f), modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
                        Column(Modifier.padding(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Star, null, Modifier.size(16.dp), tint = OmbGreen)
                                Text(" " + tf("Suggested driver: %s", suggested.name), fontWeight = FontWeight.SemiBold)
                            }
                            job.suggestionReason?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            if (me.can(Perm.DELIVERIES_ASSIGN) && job.status == "READY") Button(onClick = {
                                confirm.ask(o.wcOrderNumber, suggested.id, suggested.name) {
                                    scope.launch { message = try { api.assign(job.id, AssignRequest(suggested.id)); reload(); messenger.show(job.id, suggested.id); tf("Assigned to %s. The driver was notified.", suggested.name) } catch (e: Exception) { e.userMessage() } }
                                }
                            }, modifier = Modifier.padding(top = 8.dp).fillMaxWidth()) { Text(tf("Assign to %s", suggested.name)) }
                        }
                    }
                } else if (job.driver == null) job.suggestionReason?.let { Text(it, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 6.dp)) }
                if (me.can(Perm.DELIVERIES_ASSIGN) && job.status in setOf("READY", "ASSIGNED", "FAILED")) {
                    OutlinedButton(onClick = { showAssign = true }, modifier = Modifier.padding(top = 8.dp).fillMaxWidth()) { Text(if (job.driver == null) t("Choose a driver") else t("Reassign driver")) }
                }
                KeyValue(t("ID verified"), if (job.idVerified) t("Yes") else t("No"))
                job.failureReason?.let { KeyValue(t("Failure"), it) }
                if (job.events.isNotEmpty()) {
                    Text(t("Timeline"), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp))
                    job.events.forEachIndexed { i, e ->
                        Row {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(16.dp)) {
                                Box(Modifier.padding(top = 4.dp).size(10.dp).clip(CircleShape).background(deliveryColor(e.toStatus)))
                                if (i < job.events.lastIndex) Box(Modifier.width(2.dp).height(28.dp).background(MaterialTheme.colorScheme.surfaceVariant))
                            }
                            Column(Modifier.padding(start = 8.dp, bottom = 4.dp)) {
                                Text(deliveryLabel(e.toStatus) + (e.note?.let { " · " + translateEventNote(it) } ?: ""), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                                Text(Fmt.dateTime(e.occurredAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
                if (job.status == "DELIVERED" && me.can(Perm.FINANCIALS_VIEW)) SettlementCard(api, job.id)
            }
        }

        SectionCard(t("Customer")) {
            o.customerBlocked?.let { b ->
                Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.errorContainer, modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                    Column(Modifier.padding(10.dp)) {
                        Text("⛔ " + t("Blocked customer"), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onErrorContainer)
                        Text(t("No driver is suggested and the order cannot be given to a driver. Cancel it, or unblock the customer in Customers."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onErrorContainer)
                        b.reason?.let { Text(tf("Reason: %s", it), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.onErrorContainer) }
                    }
                }
            }
            Text(o.customerName ?: "—", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            val addr = Fmt.address(o.deliveryAddress)
            Text(addr, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 2.dp))
            o.customerNote?.takeIf { it.isNotBlank() }?.let { Text(tf("Note: %s", it), style = MaterialTheme.typography.bodySmall, color = OmbWarn, modifier = Modifier.padding(top = 4.dp)) }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                o.customerPhone?.let { ph ->
                    OutlinedButton(onClick = { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(ph))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Icon(Icons.Default.Call, null, Modifier.size(18.dp)); Text(" $ph") }
                }
                if (addr != "—") OutlinedButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(addr))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Icon(Icons.Default.Map, null, Modifier.size(18.dp)); Text(" " + t("Map")) }
            }
            if (me.can(Perm.ORDERS_UPDATE_STATUS) && o.status in setOf("processing", "on-hold", "pending")) {
                TextButton(onClick = { editAddress = true }, contentPadding = PaddingValues(horizontal = 0.dp)) { Icon(Icons.Default.Edit, null, Modifier.size(18.dp)); Text(" " + t("Edit address")) }
            }
            if (editAddress) AddressDialog(o, onDismiss = { editAddress = false }) { req ->
                editAddress = false
                scope.launch {
                    message = try {
                        val r = api.changeOrderAddress(o.id, req)
                        reload()
                        // Next step in one place: the driver of the new zone, and a message with the new address.
                        if (r.jobId != null && (r.driver != null || r.suggestedDriver != null)) addressFollowUp = r
                        t("Address saved on the website.") + (r.zone?.let { " " + tf("Delivery zone: %s.", it) } ?: "")
                    } catch (e: Exception) { e.userMessage() }
                }
            }
        }

        // Owner can give the customer another product when one ran out (not after delivery, not inside a bundle).
        val canSwap = me.can(Perm.ORDERS_UPDATE_STATUS) && o.status in setOf("processing", "on-hold", "pending") && job?.status != "DELIVERED"
        SectionCard(t("Items")) {
            o.items.forEach { i ->
                val child = i.parentLineItemId != null
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
                        Text("${i.quantity}×", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                    Text((if (child) "↳ " else "") + i.name, modifier = Modifier.weight(1f).padding(start = 10.dp), style = if (child) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium)
                    if (i.isBundleContainer || !child) Text(Fmt.money(i.total), fontWeight = FontWeight.Medium)
                    if (canSwap && !child && !i.isBundleContainer && i.wcLineItemId != 0) IconButton(onClick = { swapping = i }, modifier = Modifier.size(36.dp)) {
                        Icon(Icons.Default.SwapHoriz, t("Change item"), tint = OmbGreen, modifier = Modifier.size(20.dp))
                    }
                }
            }
            if (canSwap && o.items.any { it.parentLineItemId == null && !it.isBundleContainer }) Text(
                t("Item ran out? Tap ⇄ to give the customer another product."),
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp),
            )
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            KeyValue(t("Subtotal"), Fmt.money(o.subtotal))
            if (Fmt.moneyValue(o.discountTotal).signum() != 0) KeyValue(t("Discounts"), "−" + Fmt.money(o.discountTotal))
            if (Fmt.moneyValue(o.feeTotal).signum() != 0) KeyValue(t("Fees / points"), Fmt.money(o.feeTotal))
            KeyValue(t("Delivery fee"), Fmt.money(o.shippingTotal))
            if (Fmt.moneyValue(o.refundTotal).signum() != 0) KeyValue(t("Refunded"), "−" + Fmt.money(o.refundTotal))
            KeyValue(t("Total"), Fmt.money(o.total))
        }

        o.profitSnapshot?.let { p ->
            SectionCard(t("Profit (frozen at delivery)")) {
                KeyValue(t("Net product revenue"), Fmt.money(p.netProductRevenue))
                KeyValue(t("Cost of goods"), Fmt.money(p.cogs))
                KeyValue(t("Gross profit"), Fmt.money(p.grossProfit))
                if (p.missingCostLines > 0) Text(tf("%s lines have no purchase price; profit is overstated.", p.missingCostLines), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
        }

        if (me.can(Perm.ORDERS_UPDATE_STATUS)) {
            Button(onClick = { showStatus = true }, modifier = Modifier.padding(top = 16.dp).fillMaxWidth()) { Text(t("Change order status")) }
        }

        if (me.can(Perm.ORDERS_NOTE)) {
            SectionCard(t("Notes")) {
                o.notes.forEach { n -> Text("${Fmt.dateTime(n.createdAt)} · ${n.body}${if (n.wcNoteId != null) " (" + t("on website") + ")" else ""}", style = MaterialTheme.typography.bodySmall) }
                OutlinedTextField(note, { note = it }, label = { Text(t("Add internal note")) }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(pushNote, { pushNote = it })
                    Text(t("Also add as private note on the website order"), style = MaterialTheme.typography.bodySmall)
                }
                Button(enabled = note.isNotBlank(), onClick = {
                    scope.launch {
                        message = try { api.addOrderNote(o.id, NoteRequest(note.trim(), pushNote)); note = ""; reload(); t("Note saved.") } catch (e: Exception) { e.userMessage() }
                    }
                }) { Text(t("Save note")) }
            }
        }

        if (o.statusHistory.isNotEmpty()) {
            SectionCard(t("Status history")) {
                o.statusHistory.forEach { h -> Text("${Fmt.dateTime(h.changedAt)} · ${h.fromStatus?.let { orderStatusLabel(it) } ?: t("new")} → ${orderStatusLabel(h.toStatus)}${h.source?.let { " (${if (it == "WOOCOMMERCE") t("website") else t("app")})" } ?: ""}", style = MaterialTheme.typography.bodySmall) }
            }
        }
        Spacer(Modifier.height(24.dp))
    }

    if (showStatus) StatusDialog(o.status, onDismiss = { showStatus = false }) { status, reason ->
        showStatus = false
        scope.launch {
            message = try {
                val r = api.setOrderStatus(o.id, UUID.randomUUID().toString(), OrderStatusRequest(status, reason.ifBlank { null }))
                if (r.status == "DONE") { reload(); tf("Done: the order is now %s here and on the website.", orderStatusLabel(r.orderStatus ?: status)) }
                else t("Status change queued. The website is updated by the sync job; refresh in a minute.")
            } catch (e: Exception) { e.userMessage() }
        }
    }
    if (confirmComplete) AlertDialog(
        onDismissRequest = { confirmComplete = false },
        title = { Text(tf("Complete order #%s?", o.wcOrderNumber)) },
        text = {
            Text(
                if (job?.status == "DELIVERED") t("The order is marked completed in the app and on the website.")
                else t("The order is marked completed in the app and on the website. The driver has not marked it delivered, so its stock is taken from Inventory now."),
            )
        },
        confirmButton = {
            TextButton(onClick = {
                confirmComplete = false; completing = true
                scope.launch {
                    message = try {
                        val r = api.setOrderStatus(o.id, UUID.randomUUID().toString(), OrderStatusRequest("completed", null))
                        if (r.status == "DONE") { reload(); t("Completed here and on the website.") }
                        else t("Saved. The website is busy; the app keeps trying and updates it within a few minutes.")
                    } catch (e: Exception) { e.userMessage() } finally { completing = false }
                }
            }) { Text(t("Complete")) }
        },
        dismissButton = { TextButton(onClick = { confirmComplete = false }) { Text(t("Cancel")) } },
    )
    if (showAssign && job != null) AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { showAssign = false }) { driverId, driverName ->
        showAssign = false
        confirm.ask(o.wcOrderNumber, driverId, driverName) {
            scope.launch { message = try { api.assign(job.id, AssignRequest(driverId)); reload(); messenger.show(job.id, driverId); t("Driver assigned and notified.") } catch (e: Exception) { e.userMessage() } }
        }
    }
}

/** Server notes such as "Assigned to Phung" or "Reassigned from Anna to Phung", in the app language. */
private fun translateEventNote(note: String): String {
    Regex("^Reassigned from (.+) to (.+)$").find(note)?.let { return tf("Reassigned from %s to %s", it.groupValues[1], it.groupValues[2]) }
    Regex("^Reassigned from (.+)$").find(note)?.let { return tf("Reassigned from %s", it.groupValues[1]) }
    Regex("^Assigned to (.+)$").find(note)?.let { return tf("Assigned to %s", it.groupValues[1]) }
    Regex("^Created from WooCommerce status (.+)$").find(note)?.let { return tf("Created from website order (%s)", orderStatusLabel(it.groupValues[1])) }
    return t(note)
}

@Composable
private fun StatusDialog(current: String, onDismiss: () -> Unit, onConfirm: (String, String) -> Unit) {
    val options = listOf("processing", "on-hold", "completed", "cancelled").filter { it != current }
    var selected by remember { mutableStateOf(options.first()) }
    var reason by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Change status")) },
        text = {
            Column {
                options.forEach { s -> Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { selected = s }) { RadioButton(selected == s, { selected = s }); Text(orderStatusLabel(s)) } }
                if (selected == "cancelled") Text(t("Stock is not returned automatically. A restock review is created in Inventory for approval."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                OutlinedTextField(reason, { reason = it }, label = { Text(t("Reason")) }, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(selected, reason) }, enabled = selected != "cancelled" || reason.isNotBlank()) { Text(t("Confirm")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
fun AssignDialog(api: OmbApi, zone: com.omybuds.manager.data.api.ZoneRef?, suggestedId: Int?, onDismiss: () -> Unit, onPick: (Int, String) -> Unit) {
    val loader = rememberLoader(Unit) { api.drivers().items.filter { it.employmentStatus == "ACTIVE" } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Choose driver")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(if (zone != null) tf("Delivery zone: %s", zone.name) else t("This address is in no delivery zone. Add its postal code or city to a zone (Drivers → Zones) to get suggestions."),
                    style = MaterialTheme.typography.bodySmall, color = if (zone != null) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error)
                LoadView(loader) { drivers ->
                    // Suggested driver first, then drivers who cover this zone, then everyone else.
                    val sorted = drivers.sortedWith(compareBy({ it.id != suggestedId }, { d -> zone == null || d.zones.none { it.id == zone.id } }, { it.activeDeliveries }, { it.name }))
                    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (drivers.isEmpty()) Text(t("No active drivers."))
                        sorted.forEach { d ->
                            val inZone = zone != null && d.zones.any { it.id == zone.id }
                            val star = d.id == suggestedId
                            Surface(onClick = { onPick(d.id, d.name) }, shape = RoundedCornerShape(12.dp), color = if (star) OmbAccent.copy(alpha = 0.18f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), modifier = Modifier.fillMaxWidth()) {
                                Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    DriverAvatar(d.id, d.name, 36.dp)
                                    Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                        Text((if (star) "★ " else "") + d.name, fontWeight = FontWeight.SemiBold)
                                        Text(tf("%s active deliveries", d.activeDeliveries) + if (star) " · " + t("suggested") else if (inZone) " · " + t("covers this zone") else "", style = MaterialTheme.typography.labelSmall)
                                        Text(tf("Zones: %s", d.zones.joinToString { it.name }.ifBlank { t("none") }), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

/**
 * After an address change: the zone it is in now, the driver for that zone, and one tap to hand the order to them
 * (their stock then holds it) and message them, or to send the current driver the new address.
 */
@Composable
private fun AddressFollowUpDialog(r: com.omybuds.manager.data.api.OrderAddressResult, onDismiss: () -> Unit, onMessage: (Int) -> Unit, onSwitch: (Int) -> Unit) {
    val current = r.driver
    val suggested = r.suggestedDriver?.takeIf { it.id != current?.id && r.canReassign }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Address saved")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                r.zone?.let { Text(tf("Delivery zone: %s.", it) + if (r.zoneChanged) " " + t("(changed)") else "", fontWeight = FontWeight.SemiBold) }
                current?.let { Text(tf("Driver now: %s", it.name)) }
                if (suggested != null) Text(tf("Driver for this zone: %s", suggested.name), color = OmbGreen, fontWeight = FontWeight.SemiBold)
                if (suggested != null && current != null) Text(t("Switching moves the order (and the stock it holds) to the new driver."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                if (suggested != null) Button(onClick = { onSwitch(suggested.id) }) { Text(if (current == null) tf("Assign to %s and message", suggested.name) else tf("Switch to %s and message", suggested.name)) }
                if (current != null) TextButton(onClick = { onMessage(current.id) }) { Text(tf("Send %s the new address", current.name)) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Not now")) } },
    )
}
