package com.omybuds.manager.ui.screens

import androidx.compose.foundation.layout.PaddingValues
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
        if (canPhone) Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(Triple("all", "All orders", Icons.Default.ReceiptLong), Triple("website", "Website", Icons.Default.Public), Triple("phone", "Phone & message", Icons.Default.Call)).forEach { (v, l, icon) ->
                FilterChip(selected = source == v, onClick = { source = v }, label = { Text(t(l)) }, leadingIcon = { Icon(icon, null, Modifier.size(16.dp)) })
            }
        }
        if (canPhone && source == "phone") ManualSalesScreen(api, me) else WebsiteOrders(api, me, onOpen, includePhone = canPhone && source == "all")
    }
}

/** A row of the combined list: a website order or a phone / message order. */
private sealed interface OrderEntry {
    val at: java.time.Instant
    data class Web(val o: OrderSummary, override val at: java.time.Instant) : OrderEntry
    data class Phone(val s: com.omybuds.manager.data.api.ManualSale, override val at: java.time.Instant) : OrderEntry
}

private fun instantOf(iso: String?): java.time.Instant =
    iso?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant() }.getOrNull() ?: runCatching { java.time.Instant.parse(it) }.getOrNull() } ?: java.time.Instant.EPOCH

@Composable
private fun WebsiteOrders(api: OmbApi, me: Me, onOpen: (Int) -> Unit, includePhone: Boolean) {
    var status by rememberSaveable(includePhone) { mutableStateOf<String?>(if (includePhone) null else "processing") }
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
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
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            OutlinedTextField(
                query, { query = it; if (it.isEmpty()) submitted = "" }, singleLine = true, placeholder = { Text(t("Search # / name / phone")) },
                leadingIcon = { Icon(Icons.Default.Search, null) }, shape = RoundedCornerShape(14.dp),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submitted = query.trim() }),
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp),
            )
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ORDER_FILTERS.forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(t(l)) }) }
            }
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) }
            LoadView(loader) { page ->
                val phoneList = (phone.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
                val names = (driverNames.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
                val entries = (page.items.map { OrderEntry.Web(it, instantOf(it.dateCreated)) } + phoneList.map { OrderEntry.Phone(it, instantOf(it.createdAt)) }).sortedByDescending { it.at }
                if (entries.isEmpty()) EmptyBox(t("No orders")) else
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        item {
                            Text(
                                tf("%s orders", page.total) + if (phoneList.isNotEmpty()) " · " + tf("%s phone orders (30 days)", phoneList.size) else "",
                                style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp),
                            )
                        }
                        items(entries, key = { e -> when (e) { is OrderEntry.Web -> "w${e.o.id}"; is OrderEntry.Phone -> "p${e.s.id}" } }) { e ->
                            when (e) {
                                is OrderEntry.Web -> OrderRow(e.o) { onOpen(e.o.id) }
                                is OrderEntry.Phone -> ManualSaleCard(
                                    e.s, canEdit = false, driverName = names[e.s.driverId], delivering = delivering == e.s.id,
                                    onDeliver = if (canPhoneOrder) ({
                                        delivering = e.s.id
                                        scope.launch {
                                            message = try {
                                                val r = api.deliverManualSale(e.s.id)
                                                phone.reload()
                                                tf("%s delivered. Stock updated.", e.s.number) + (r.stockSummary?.takeIf { it.isNotBlank() }?.let { "\n$it" } ?: "")
                                            } catch (x: Exception) { x.userMessage() }
                                            delivering = null
                                        }
                                    }) else null,
                                ) {}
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

@Composable
private fun OrderRow(o: OrderSummary, onClick: () -> Unit) {
    Card(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onClick), shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("#${o.wcOrderNumber}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(8.dp))
                StatusChip(o.status, orderStatusLabel(o.status))
                Spacer(Modifier.weight(1f))
                Text(Fmt.money(o.total), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = OmbGreen)
            }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                Text(o.customerName ?: "—", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                if (o.customerBlocked) Text("  ⛔ " + t("Blocked customer"), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error)
            }
            val addr = Fmt.address(o.deliveryAddress)
            if (addr != "—") Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Place, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(" $addr", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text("${Fmt.dateTime(o.dateCreated)} · ${o.paymentMethodTitle ?: ""}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            o.deliveryJob?.let { d ->
                HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.surfaceVariant)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.LocalShipping, null, Modifier.size(18.dp), tint = deliveryColor(d.status))
                    Text(" " + deliveryLabel(d.status), color = deliveryColor(d.status), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.weight(1f))
                    when {
                        d.driver != null -> DriverPill(d.driver.name)
                        d.suggestedDriver != null -> Text(tf("Suggested: %s", d.suggestedDriver.name), style = MaterialTheme.typography.labelMedium, color = OmbWarn)
                        d.status == "READY" -> Text(t("No driver yet"), style = MaterialTheme.typography.labelMedium, color = OmbWarn)
                    }
                }
                d.zone?.let { Text(tf("Zone: %s", it.name), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
    }
}

@Composable
private fun DriverPill(name: String) {
    Surface(shape = RoundedCornerShape(50), color = OmbGreen.copy(alpha = 0.1f)) {
        Row(Modifier.padding(start = 4.dp, end = 10.dp, top = 3.dp, bottom = 3.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(20.dp).clip(CircleShape).background(OmbGreen), contentAlignment = Alignment.Center) {
                Text(name.take(1).uppercase(), color = Color.White, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
            }
            Text(" $name", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = OmbGreen)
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
    var addressFollowUp by remember { mutableStateOf<com.omybuds.manager.data.api.OrderAddressResult?>(null) }
    addressFollowUp?.let { r ->
        AddressFollowUpDialog(r, onDismiss = { addressFollowUp = null }, onMessage = { driverId -> addressFollowUp = null; messenger.show(r.jobId!!, driverId) }) { driverId ->
            addressFollowUp = null
            scope.launch {
                message = try {
                    api.assign(r.jobId!!, AssignRequest(driverId)); reload(); messenger.show(r.jobId, driverId)
                    tf("Assigned to %s. The driver was notified.", r.suggestedDriver?.name ?: "")
                } catch (e: Exception) { e.userMessage() }
            }
        }
    }
    var confirmComplete by remember { mutableStateOf(false) }
    var editAddress by remember { mutableStateOf(false) }
    var completing by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    var pushNote by remember { mutableStateOf(false) }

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
                    Box(Modifier.size(44.dp).clip(CircleShape).background(if (job.driver != null) OmbGreen else MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
                        if (job.driver != null) Text(job.driver.name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        else Icon(Icons.Default.Person, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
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
                                scope.launch { message = try { api.assign(job.id, AssignRequest(suggested.id)); reload(); messenger.show(job.id, suggested.id); tf("Assigned to %s. The driver was notified.", suggested.name) } catch (e: Exception) { e.userMessage() } }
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

        SectionCard(t("Items")) {
            o.items.forEach { i ->
                val child = i.parentLineItemId != null
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
                        Text("${i.quantity}×", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                    Text((if (child) "↳ " else "") + i.name, modifier = Modifier.weight(1f).padding(start = 10.dp), style = if (child) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium)
                    if (i.isBundleContainer || !child) Text(Fmt.money(i.total), fontWeight = FontWeight.Medium)
                }
            }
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
    if (showAssign && job != null) AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { showAssign = false }) { driverId ->
        showAssign = false
        scope.launch { message = try { api.assign(job.id, AssignRequest(driverId)); reload(); messenger.show(job.id, driverId); t("Driver assigned and notified.") } catch (e: Exception) { e.userMessage() } }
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
fun AssignDialog(api: OmbApi, zone: com.omybuds.manager.data.api.ZoneRef?, suggestedId: Int?, onDismiss: () -> Unit, onPick: (Int) -> Unit) {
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
                            Surface(onClick = { onPick(d.id) }, shape = RoundedCornerShape(12.dp), color = if (star) OmbAccent.copy(alpha = 0.18f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), modifier = Modifier.fillMaxWidth()) {
                                Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(34.dp).clip(CircleShape).background(OmbGreen), contentAlignment = Alignment.Center) {
                                        Text(d.name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold)
                                    }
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
