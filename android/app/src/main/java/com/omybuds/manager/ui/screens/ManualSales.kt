package com.omybuds.manager.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Call
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import com.omybuds.manager.data.api.ManualCustomerLookup
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import com.omybuds.manager.data.api.SheetCell
import com.omybuds.manager.data.api.SheetRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.data.api.ManualSale
import com.omybuds.manager.data.api.ManualSaleLineRequest
import com.omybuds.manager.data.api.ManualSaleRequest
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StockProduct
import com.omybuds.manager.data.api.StockVariation
import com.omybuds.manager.data.api.VoidRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.UUID

private val Brand = Color(0xFF0F3D2E)

/** A line in the order being typed in. */
private data class DraftLine(
    val product: StockProduct,
    val variation: StockVariation?,
    val grams: Double?,
    val quantity: Int,
    val lineTotal: BigDecimal,
    /** Picked from the driver's stock ("Other items" lines only exist there). */
    val fromSheet: Boolean = false,
) {
    val title: String get() = product.name + when {
        grams != null -> " · ${fmtNum(grams)} g"
        variation != null && variation.option.isNotBlank() -> " · ${variation.option}"
        else -> ""
    }
}

private fun fmtNum(d: Double) = if (d % 1.0 == 0.0) d.toLong().toString() else d.toString()
private fun BigDecimal.plain() = setScale(2, RoundingMode.HALF_UP).toPlainString()

/** Orders that came by text message, WhatsApp or phone: stock is taken from Inventory as soon as you save. */
@Composable
fun ManualSalesScreen(api: OmbApi, me: Me) {
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    var status by rememberSaveable { mutableStateOf("all") }
    var days by rememberSaveable { mutableStateOf(30) }
    val loader = rememberLoader("manual", submitted, status, days) { api.manualSales(days, submitted.ifBlank { null }, status) }
    var editing by remember { mutableStateOf(false) }
    var voiding by remember { mutableStateOf<ManualSale?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val canEdit = me.can(Perm.INVENTORY_APPROVE)
    var delivering by remember { mutableStateOf<Int?>(null) }
    val messenger = rememberDriverMessenger(api)
    fun deliver(sale: ManualSale) {
        delivering = sale.id
        scope.launch {
            message = try {
                val r = api.deliverManualSale(sale.id)
                loader.reload()
                tf("%s delivered. Stock updated.", sale.number) + (r.stockSummary?.takeIf { it.isNotBlank() }?.let { "\n$it" } ?: "")
            } catch (e: Exception) { e.userMessage() }
            delivering = null
        }
    }
    val driverNames = rememberLoader("ms-names") { runCatching { api.drivers().items.associate { it.id to it.name } }.getOrDefault(emptyMap()) }

    Box(Modifier.fillMaxSize()) {
        LoadView(loader) { data ->
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = Brand),
                        shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp),
                    ) {
                        Column(Modifier.padding(16.dp)) {
                            Text(tf("Phone & message orders · last %s days", days), color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.labelMedium)
                            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), modifier = Modifier.padding(top = 6.dp)) {
                                SummaryFigure(t("Today"), data.summary.today.toString())
                                SummaryFigure(t("Orders"), data.summary.count.toString())
                                if (data.summary.waiting > 0) SummaryFigure(t("Waiting"), data.summary.waiting.toString())
                                data.summary.total?.let { SummaryFigure(t("Sales"), Fmt.money(it)) }
                                data.summary.profit?.let { SummaryFigure(t("Gross profit"), Fmt.money(it)) }
                            }
                            Text(
                                t("For orders by text, WhatsApp or phone. Pick the driver and add products from their stock: it comes off their stock when you mark the order delivered."),
                                color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp),
                            )
                        }
                    }
                }
                item {
                    OutlinedTextField(
                        query, { query = it; if (it.isEmpty()) submitted = "" }, singleLine = true, placeholder = { Text(t("Search name, phone, address or M-number")) },
                        leadingIcon = { Icon(Icons.Filled.Search, null) }, shape = RoundedCornerShape(14.dp),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query.trim() }),
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                    )
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("all" to "All", "PENDING" to "Waiting for delivery", "ACTIVE" to "Delivered", "VOIDED" to "Cancelled").forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(t(l)) }) }
                        listOf(7, 30, 90).forEach { d -> FilterChip(selected = days == d, onClick = { days = d }, label = { Text(tf("%s days", d)) }) }
                    }
                }
                message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
                if (data.items.isEmpty()) item { EmptyBox(if (submitted.isNotBlank()) t("No match") else t("No message orders yet")) }
                items(data.items, key = { it.id }) { s ->
                    ManualSaleCard(
                        s, canEdit, (driverNames.state as? com.omybuds.manager.ui.components.Load.Ok)?.value?.get(s.driverId), delivering = delivering == s.id,
                        onDeliver = if (canEdit) ({ deliver(s) }) else null, onMessageDriver = if (canEdit) ({ messenger.showPhone(s.id, s.driverId) }) else null,
                    ) { voiding = s }
                }
                item { Spacer(Modifier.height(88.dp)) }
            }
        }
        if (canEdit) ExtendedFloatingActionButton(
            onClick = { editing = true },
            icon = { Icon(Icons.Filled.Add, null) },
            text = { Text(t("New phone order")) },
            containerColor = Brand, contentColor = Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }

    if (editing) ManualSaleEditor(api, onDismiss = { editing = false }) { saved ->
        editing = false
        message = savedMessage(saved)
        loader.reload()
        // A phone order given to a driver: the message for them opens right away, like after assigning a website order.
        saved.driverId?.let { messenger.showPhone(saved.id, it) }
    }
    voiding?.let { s ->
        var reason by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { voiding = null },
            title = { Text(tf("Cancel %s?", s.number)) },
            text = {
                Column {
                    Text(if (s.status == "PENDING") t("Nothing was taken from stock yet.") else t("Only if the goods did not leave. Its stock goes back into Inventory."))
                    OutlinedTextField(reason, { reason = it }, label = { Text(t("Reason")) }, singleLine = true, modifier = Modifier.padding(top = 8.dp))
                }
            },
            confirmButton = {
                TextButton(enabled = reason.isNotBlank() && !busy, onClick = {
                    busy = true
                    scope.launch {
                        message = try {
                            api.voidManualSale(s.id, VoidRequest(reason.trim()))
                            loader.reload()
                            tf("%s cancelled. Stock returned.", s.number)
                        } catch (e: Exception) { e.userMessage() }
                        voiding = null
                    }
                }) { Text(t("Cancel order")) }
            },
            dismissButton = { TextButton(onClick = { voiding = null }) { Text(t("Keep")) } },
        )
    }
}

@Composable
private fun SummaryFigure(label: String, value: String) {
    Column {
        Text(value, color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(label, color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
internal fun ManualSaleCard(s: ManualSale, canEdit: Boolean, driverName: String? = null, delivering: Boolean = false, onDeliver: (() -> Unit)? = null, onMessageDriver: (() -> Unit)? = null, onVoid: () -> Unit) {
    val voided = s.status == "VOIDED"
    val waiting = s.status == "PENDING"
    Card(shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s.number, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.width(8.dp))
                s.channel?.let { StatusChip(it, t(it)) }
                Spacer(Modifier.weight(1f))
                Text(
                    Fmt.money(s.total), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium,
                    textDecoration = if (voided) TextDecoration.LineThrough else null,
                )
            }
            val who = listOfNotNull(s.customerName, s.customerPhone).joinToString(" · ")
            Text(Fmt.dateTime(s.createdAt) + if (who.isNotBlank()) " · $who" else "", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            s.address?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            val extra = listOfNotNull(s.paymentMethod?.let { payLabel(it) }, driverName?.let { tf("Driver: %s", it) }).joinToString(" · ")
            if (extra.isNotBlank()) Text(extra, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
            if (s.customerBlocked) StatusChip("cancelled", t("Blocked customer"))
            s.customerPhone?.takeIf { it.any(Char::isDigit) }?.let { phone ->
                val ctx = LocalContext.current
                val digits = phone.filter(Char::isDigit).let { if (it.length == 10) "1$it" else it }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                    OutlinedButton(onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone"))) } }) { Icon(Icons.Filled.Call, null, Modifier.width(16.dp)); Text(" " + t("Call")) }
                    OutlinedButton(onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits"))) } }) { Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.width(16.dp)); Text(" WhatsApp") }
                    OutlinedButton(onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$phone"))) } }) { Text(t("Text")) }
                }
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            s.lines.forEach { l ->
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                    Text(if (l.grams == null) "${l.quantity} × ${l.name}" else l.name, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    Text(Fmt.money(l.lineTotal), style = MaterialTheme.typography.bodyMedium)
                }
                Text(tf("Stock used: %s", l.stockUsed), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            s.note?.let { Text(it, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp)) }
            // The order written out for the driver, ready for WhatsApp (editable before sending), like website orders.
            if (onMessageDriver != null && !voided && s.driverId != null) OutlinedButton(onClick = onMessageDriver, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.width(16.dp), tint = Color(0xFF25D366))
                Text(" " + (driverName?.let { tf("Message %s (WhatsApp)", it) } ?: t("Message the driver")))
            }
            if (waiting) {
                Surface(shape = RoundedCornerShape(10.dp), color = Color(0xFFFFF3E0), modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    Text(
                        "⏳ " + (driverName?.let { tf("Waiting for %s to deliver. Stock comes off when you mark it delivered.", it) } ?: t("Waiting for delivery.")),
                        style = MaterialTheme.typography.bodySmall, color = Color(0xFF8A4B00), modifier = Modifier.padding(10.dp),
                    )
                }
                if (onDeliver != null) Button(
                    onClick = onDeliver, enabled = !delivering,
                    colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Color(0xFFF57C00), contentColor = Color.White),
                    elevation = androidx.compose.material3.ButtonDefaults.buttonElevation(defaultElevation = 3.dp),
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).height(48.dp),
                ) {
                    if (delivering) CircularProgressIndicator(Modifier.width(20.dp), color = Color.White, strokeWidth = 2.dp)
                    else Text("✓ " + t("Mark delivered"), fontWeight = FontWeight.Bold)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                if (s.profit != null && !voided) Text(tf("Profit %s", Fmt.money(s.profit)), color = Color(0xFF2E7D32), fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                if (voided) StatusChip("cancelled", t("Cancelled") + (s.voidReason?.let { " · $it" } ?: ""))
                else if (canEdit) TextButton(onClick = onVoid) { Text(t("Cancel order")) }
            }
        }
    }
}

/** Full-screen form: customer, products (size or custom weight), price, then save. */
@Composable
internal fun ManualSaleEditor(api: OmbApi, onDismiss: () -> Unit, onSaved: (ManualSale) -> Unit) {
    val idemKey = remember { UUID.randomUUID().toString() }
    val lines = remember { mutableStateListOf<DraftLine>() }
    var channel by remember { mutableStateOf("Phone") }
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var totalText by remember { mutableStateOf("") }
    var picking by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val sum = lines.fold(BigDecimal.ZERO) { a, l -> a + l.lineTotal }
    val totalOk = totalText.isBlank() || totalText.toBigDecimalOrNull() != null
    var lookup by remember { mutableStateOf<ManualCustomerLookup?>(null) }
    var driverId by remember { mutableStateOf<Int?>(null) }
    var deliverLater by remember { mutableStateOf(true) }
    var pickFromAll by remember { mutableStateOf(false) }
    var pay by remember { mutableStateOf("CASH") }
    val drivers = rememberLoader("ms-drivers") { runCatching { api.drivers().items.filter { it.employmentStatus == "ACTIVE" } }.getOrDefault(emptyList()) }
    // Look the number up once it is complete (10+ digits), after a short pause in typing.
    LaunchedEffect(phone) {
        lookup = null
        if (phone.count(Char::isDigit) >= 10) {
            kotlinx.coroutines.delay(400)
            lookup = runCatching { api.manualCustomerLookup(phone) }.getOrNull()
        }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, t("Close")) }
                    Text(t("New phone order"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                }
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(t("Came by"), fontWeight = FontWeight.SemiBold)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Phone", "Text", "WhatsApp", "Other").forEach { c -> FilterChip(selected = channel == c, onClick = { channel = c }, label = { Text(t(c)) }) }
                    }
                    OutlinedTextField(phone, { phone = it }, label = { Text(t("Phone (optional)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth(),
                        supportingText = { Text(t("Type the number first: a returning customer's details fill in.")) })
                    lookup?.takeIf { it.found }?.let { lk ->
                        Card(shape = RoundedCornerShape(12.dp), colors = CardDefaults.cardColors(containerColor = if (lk.blocked != null) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer)) {
                            Column(Modifier.fillMaxWidth().padding(10.dp)) {
                                if (lk.blocked != null) Text(t("Blocked customer") + (lk.blocked.reason?.let { ": $it" } ?: ""), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error)
                                Text(tf("Returning customer: %s", lk.name ?: "?"), fontWeight = FontWeight.SemiBold)
                                Text(tf("%s website orders · %s phone/message orders", lk.websiteOrders, lk.messageOrders), style = MaterialTheme.typography.bodySmall)
                                lk.lastOrder?.let { lo -> Text(tf("Last: %s · %s", lo.number, lo.lines.joinToString { l -> if (l.grams == null) "${l.quantity} × ${l.name}" else l.name }), style = MaterialTheme.typography.bodySmall) }
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    TextButton(onClick = {
                                        if (name.isBlank()) name = lk.name ?: ""
                                        if (address.isBlank()) address = lk.address ?: lk.city ?: ""
                                    }) { Text(t("Use details")) }
                                    lk.lastOrder?.let { lo ->
                                        TextButton(onClick = {
                                            if (name.isBlank()) name = lk.name ?: ""
                                            if (address.isBlank()) address = lk.address ?: lk.city ?: ""
                                            lo.lines.forEach { l ->
                                                val total = l.lineTotal.toBigDecimalOrNull() ?: BigDecimal.ZERO
                                                lines.add(DraftLine(StockProduct(l.wcProductId, l.name), if (l.wcVariationId != 0) StockVariation(l.wcVariationId, option = "") else null, l.grams?.toDoubleOrNull(), l.quantity, total))
                                            }
                                        }) { Text(t("Repeat last order")) }
                                    }
                                }
                            }
                        }
                    }
                    OutlinedTextField(name, { name = it }, label = { Text(t("Customer name (optional)")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(address, { address = it }, label = { Text(t("Address (optional)")) }, singleLine = true, modifier = Modifier.fillMaxWidth())

                    val driverList = (drivers.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
                    if (driverList.isNotEmpty()) {
                        Text(t("Driver who delivers"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp))
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(selected = driverId == null, onClick = { driverId = null; lines.removeAll { it.fromSheet } }, label = { Text(t("No driver")) })
                            driverList.forEach { d -> FilterChip(selected = driverId == d.id, onClick = { if (driverId != d.id) lines.removeAll { it.fromSheet }; driverId = d.id }, label = { Text(d.name) }) }
                        }
                        if (driverId != null) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                Column(Modifier.weight(1f)) {
                                    Text(t("The driver delivers it later"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        if (deliverLater) t("Stock comes off the driver's stock when you mark it delivered.") else t("Already delivered: stock comes off now."),
                                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Switch(checked = deliverLater, onCheckedChange = { deliverLater = it })
                            }
                        }
                    }
                    Text(t("Products"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp))
                    if (lines.isEmpty()) Text(if (driverId != null) t("Add products from the driver's stock.") else t("Add the products the customer asked for."), style = MaterialTheme.typography.bodySmall)
                    lines.forEachIndexed { i, l ->
                        Card(shape = RoundedCornerShape(12.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                            Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(if (l.grams == null) "${l.quantity} × ${l.title}" else l.title, fontWeight = FontWeight.SemiBold)
                                    Text(Fmt.money(l.lineTotal.plain()), style = MaterialTheme.typography.bodySmall)
                                }
                                IconButton(onClick = { lines.removeAt(i) }) { Icon(Icons.Filled.Delete, t("Remove")) }
                            }
                        }
                    }
                    val chosenDriver = driverList.find { it.id == driverId }
                    if (chosenDriver != null) {
                        Button(
                            onClick = { pickFromAll = false; picking = true }, modifier = Modifier.fillMaxWidth(),
                            colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Brand),
                        ) { Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp)); Text(tf("Add from %s's stock", chosenDriver.name)) }
                        TextButton(onClick = { pickFromAll = true; picking = true }, modifier = Modifier.fillMaxWidth()) { Text(t("Product not on the driver's stock (main stock)")) }
                    } else OutlinedButton(onClick = { pickFromAll = true; picking = true }, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp)); Text(t("Add product"))
                    }

                    OutlinedTextField(
                        totalText, { totalText = it }, label = { Text(t("Total paid by the customer")) },
                        placeholder = { Text(sum.plain()) }, prefix = { Text("$") },
                        supportingText = { Text(tf("Leave empty to use %s (sum of products).", Fmt.money(sum.plain()))) },
                        isError = !totalOk, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                    Text(t("Customer pays by"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 4.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("CASH" to "Cash", "EMT" to "EMT", "OTHER" to "Other").forEach { (v, l) -> FilterChip(selected = pay == v, onClick = { pay = v }, label = { Text(t(l)) }) }
                    }
                    OutlinedTextField(note, { note = it }, label = { Text(t("Note (optional)")) }, modifier = Modifier.fillMaxWidth())
                    error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    Spacer(Modifier.height(8.dp))
                }
                Button(
                    enabled = lines.isNotEmpty() && totalOk && !busy,
                    onClick = {
                        busy = true; error = null
                        scope.launch {
                            try {
                                val saved = api.createManualSale(
                                    idemKey,
                                    ManualSaleRequest(
                                        channel = channel,
                                        customerName = name.trim().ifBlank { null },
                                        customerPhone = phone.trim().ifBlank { null },
                                        address = address.trim().ifBlank { null },
                                        note = note.trim().ifBlank { null },
                                        lines = lines.map { ManualSaleLineRequest(it.product.wcProductId, it.variation?.wcVariationId ?: 0, it.quantity, it.grams, it.lineTotal.plain()) },
                                        total = totalText.trim().ifBlank { null }?.toBigDecimalOrNull()?.plain(),
                                        driverId = driverId,
                                        paymentMethod = pay,
                                        deliverLater = driverId != null && deliverLater,
                                    ),
                                )
                                onSaved(saved)
                            } catch (e: Exception) {
                                error = e.userMessage()
                            } finally { busy = false }
                        }
                    },
                    colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Brand),
                    modifier = Modifier.fillMaxWidth().padding(16.dp).height(52.dp),
                ) {
                    if (busy) CircularProgressIndicator(Modifier.width(20.dp), color = Color.White, strokeWidth = 2.dp)
                    else Text(
                        if (driverId != null && deliverLater) tf("Save · driver delivers · %s", Fmt.money((totalText.toBigDecimalOrNull() ?: sum).plain()))
                        else tf("Save and take from stock · %s", Fmt.money((totalText.toBigDecimalOrNull() ?: sum).plain())),
                    )
                }
            }
        }
    }
    val pickDriver = driverId
    if (picking && pickDriver != null && !pickFromAll) DriverStockPicker(api, pickDriver, onDismiss = { picking = false }, onOther = { pickFromAll = true }) { line -> lines.add(line); picking = false }
    else if (picking) ProductPicker(api, onDismiss = { picking = false }) { line -> lines.add(line); picking = false }
}

/** Search a product, choose a size (or a custom weight in grams), quantity and price. */
@Composable
private fun ProductPicker(api: OmbApi, onDismiss: () -> Unit, onAdd: (DraftLine) -> Unit) {
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    val loader = rememberLoader("pick", submitted) { api.stockProducts(submitted.ifBlank { null }, "all") }
    var product by remember { mutableStateOf<StockProduct?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(product?.name ?: t("Add product")) },
        text = {
            val p = product
            if (p == null) {
                Column {
                    OutlinedTextField(
                        query, { query = it; if (it.length >= 2 || it.isEmpty()) submitted = it }, singleLine = true,
                        placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Filled.Search, null) },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Box(Modifier.heightIn(max = 420.dp).padding(top = 8.dp)) {
                        LoadView(loader) { data ->
                            LazyColumn {
                                if (data.products.isEmpty()) item { Text(t("No products")) }
                                items(data.products, key = { it.wcProductId }) { sp ->
                                    val stock = sp.stocks.firstOrNull()
                                    Column(Modifier.fillMaxWidth().clickable { product = sp }.padding(vertical = 10.dp)) {
                                        Text(sp.name, fontWeight = FontWeight.SemiBold)
                                        Text(
                                            if (stock == null || !stock.counted) t("Not counted yet")
                                            else tf("Available: %s %s", stock.available, if (stock.unit == "g") "g" else t("pcs")),
                                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    HorizontalDivider()
                                }
                            }
                        }
                    }
                }
            } else LineForm(p, onBack = { product = null }, onAdd = onAdd)
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun LineForm(p: StockProduct, onBack: () -> Unit, onAdd: (DraftLine) -> Unit) {
    val weight = p.kind == "WEIGHT"
    val sizes = p.variations
    var size by remember { mutableStateOf(sizes.firstOrNull()) }
    var custom by remember { mutableStateOf(false) } // custom weight in grams
    var gramsText by remember { mutableStateOf("") }
    var qty by remember { mutableStateOf(1) }
    var priceText by remember { mutableStateOf("") }
    val unitPrice = (if (custom) null else (size?.price ?: p.price))?.toBigDecimalOrNull()
    val suggested = unitPrice?.multiply(BigDecimal(qty))
    LaunchedEffect(size, qty, custom) { priceText = suggested?.plain() ?: "" }
    val grams = gramsText.replace(',', '.').toDoubleOrNull()
    val price = priceText.toBigDecimalOrNull()
    val stock = p.stocks.firstOrNull()
    val ok = price != null && (if (custom) grams != null && grams > 0 else (sizes.isEmpty() || size != null))

    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = onBack) { Text("‹ " + t("Other product")) }
        stock?.let {
            Text(
                if (!it.counted) t("Not counted yet: stock will go below zero until you count it.")
                else tf("Available: %s %s", it.available, if (it.unit == "g") "g" else t("pcs")),
                style = MaterialTheme.typography.bodySmall,
            )
        }
        if (sizes.isNotEmpty() || weight) {
            Text(t("Size"), fontWeight = FontWeight.SemiBold)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                sizes.forEach { v ->
                    FilterChip(selected = !custom && size == v, onClick = { size = v; custom = false }, label = { Text(v.option + (v.price?.let { " · " + Fmt.money(it) } ?: "")) })
                }
                if (weight) FilterChip(selected = custom, onClick = { custom = true }, label = { Text(t("Other weight (g)")) })
            }
        }
        if (custom) {
            OutlinedTextField(gramsText, { gramsText = it }, label = { Text(t("Grams")) }, suffix = { Text("g") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
        } else {
            Text(t("Quantity"), fontWeight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { if (qty > 1) qty-- }) { Icon(Icons.Filled.Remove, "-") }
                Text(qty.toString(), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 12.dp))
                IconButton(onClick = { qty++ }) { Icon(Icons.Filled.Add, "+") }
            }
        }
        OutlinedTextField(
            priceText, { priceText = it }, label = { Text(t("Price for this line")) }, prefix = { Text("$") }, singleLine = true,
            supportingText = { Text(if (custom) t("Enter what the customer pays for this weight.") else t("Website price; change it if you gave a deal.")) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
        Button(enabled = ok, onClick = {
            onAdd(DraftLine(p, if (custom) null else size, if (custom) grams else null, if (custom) 1 else qty, price!!))
        }, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Brand), modifier = Modifier.fillMaxWidth()) { Text(t("Add to order")) }
    }
}

/** What to tell the owner once a phone order is saved. */
internal fun savedMessage(saved: ManualSale): String =
    if (saved.status == "PENDING") tf("Saved %s. Waiting for the driver: mark it delivered when they drop it off.", saved.number)
    else tf("Saved %s. Stock was taken from Inventory.", saved.number) + (saved.stockSummary?.takeIf { it.isNotBlank() }?.let { "\n$it" } ?: "")

/**
 * Pick from what the driver carries: their stock sheet (website products and "Other items"), with how many they have
 * left and what is already promised to orders.
 */
@Composable
private fun DriverStockPicker(api: OmbApi, driverId: Int, onDismiss: () -> Unit, onOther: () -> Unit, onAdd: (DraftLine) -> Unit) {
    val loader = rememberLoader("pick-sheet", driverId) { api.driverSheet(driverId) }
    var query by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<Pair<SheetRow, SheetCell>?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(chosen?.let { (r, c) -> r.name + if (c.option != "Qty") " · " + c.option else "" } ?: t("Driver's stock")) },
        text = {
            val pick = chosen
            if (pick == null) {
                Column {
                    OutlinedTextField(query, { query = it }, singleLine = true, placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Filled.Search, null) }, modifier = Modifier.fillMaxWidth())
                    Box(Modifier.heightIn(max = 440.dp).padding(top = 8.dp)) {
                        LoadView(loader) { sheet ->
                            val rows = sheet.sections.flatMap { it.rows }
                                .filter { r -> query.isBlank() || r.name.contains(query.trim(), ignoreCase = true) }
                                .mapNotNull { r -> r.cells.filter { it.onSheet && it.qty != null }.takeIf { it.isNotEmpty() }?.let { r to it } }
                            LazyColumn {
                                if (rows.isEmpty()) item { Text(t("Nothing on this driver's stock."), modifier = Modifier.padding(vertical = 8.dp)) }
                                items(rows.size) { i ->
                                    val (r, cells) = rows[i]
                                    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                                        Text(r.name, fontWeight = FontWeight.SemiBold)
                                        Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            cells.forEach { c ->
                                                val free = (c.qty ?: 0) - c.forOrders
                                                val (bg, fg) = StockColors.of(c.qty ?: 0, c.forOrders)
                                                Surface(onClick = { chosen = r to c }, shape = RoundedCornerShape(10.dp), color = bg) {
                                                    Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                                        Text(if (c.option == "Qty") t("Qty") else c.option.replace("1/4", "¼").replace("1/2", "½").replace("1/8", "⅛"), color = fg, style = MaterialTheme.typography.labelMedium)
                                                        Text("  ${c.qty}", color = fg, fontWeight = FontWeight.Bold)
                                                        if (c.forOrders > 0) Text(" (" + tf("%s free", free) + ")", color = fg, style = MaterialTheme.typography.labelSmall)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    HorizontalDivider()
                                }
                            }
                        }
                    }
                    TextButton(onClick = onOther) { Text(t("Product not on the driver's stock (main stock)")) }
                }
            } else {
                val (r, c) = pick
                var qty by remember(pick) { mutableStateOf(1) }
                val unit = c.price?.toBigDecimalOrNull()
                var priceText by remember(pick) { mutableStateOf(unit?.plain() ?: "") }
                LaunchedEffect(qty) { if (unit != null) priceText = unit.multiply(BigDecimal(qty)).plain() }
                val price = priceText.toBigDecimalOrNull()
                val free = (c.qty ?: 0) - c.forOrders
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { chosen = null }) { Text("‹ " + t("Other product")) }
                    Text(tf("On the driver's stock: %s (free %s)", c.qty ?: 0, free), style = MaterialTheme.typography.bodySmall)
                    Text(t("Quantity"), fontWeight = FontWeight.SemiBold)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { if (qty > 1) qty-- }) { Icon(Icons.Filled.Remove, "-") }
                        Text(qty.toString(), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 12.dp))
                        IconButton(onClick = { qty++ }) { Icon(Icons.Filled.Add, "+") }
                    }
                    if (qty > free) Text("⚠ " + tf("Only %s free on the driver's stock.", free.coerceAtLeast(0)), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(
                        priceText, { priceText = it }, label = { Text(t("Price for this line")) }, prefix = { Text("$") }, singleLine = true,
                        supportingText = { Text(if (unit != null) t("Website price; change it if you gave a deal.") else t("Enter what the customer pays.")) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    )
                    Button(enabled = price != null, onClick = {
                        val variation = StockVariation(c.wcVariationId, option = if (c.option == "Qty") "" else c.option, price = c.price)
                        onAdd(DraftLine(StockProduct(r.wcProductId, r.name), variation, null, qty, price!!, fromSheet = true))
                    }, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Brand), modifier = Modifier.fillMaxWidth()) { Text(t("Add to order")) }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
