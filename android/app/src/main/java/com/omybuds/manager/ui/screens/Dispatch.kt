package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.components.driverColor
import com.omybuds.manager.ui.components.DriverAvatar
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Button
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.animation.AnimatedVisibility
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AssignmentInd
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.AssignRequest
import com.omybuds.manager.data.api.CreateDriverRequest
import com.omybuds.manager.data.api.CreateUserRequest
import com.omybuds.manager.data.api.Driver
import com.omybuds.manager.data.api.DriverJob
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StaffDelivery
import com.omybuds.manager.data.api.UpdateDriverRequest
import com.omybuds.manager.data.api.Zone
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.Load
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

private val WhatsAppGreen = Color(0xFF25D366)

/** Digits for wa.me: 10-digit Canadian/US numbers get country code 1. */
fun whatsappDigits(raw: String?): String? {
    val d = raw?.filter { it.isDigit() }?.takeIf { it.length >= 7 } ?: return null
    return if (d.length == 10) "1$d" else d
}

/** The WhatsApp number to use: the WhatsApp field when it holds a number, else the phone (a blank field used to win). */
fun whatsappFor(whatsapp: String?, phone: String?): String? = whatsappDigits(whatsapp) ?: whatsappDigits(phone)

fun openWhatsApp(context: Context, number: String?, text: String? = null): Boolean {
    val d = whatsappDigits(number) ?: return false
    val url = "https://wa.me/$d" + (text?.let { "?text=" + Uri.encode(it) } ?: "")
    return runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
}

private fun dial(context: Context, phone: String) =
    runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(phone))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }

private fun sms(context: Context, phone: String, text: String? = null) =
    runCatching { context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(phone))).apply { text?.let { putExtra("sms_body", it) } }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }

/**
 * Dispatch board for the owner: every driver with contact buttons (WhatsApp, call, SMS), what they carry now,
 * their zones and numbers, and one tap to give them a waiting order.
 */
@Composable
fun DriverDispatchList(api: OmbApi, canManage: Boolean, canAssign: Boolean, onOpenDriver: (Int, Int) -> Unit = { _, _ -> }, onOpenOrder: (Int) -> Unit) {
    val drivers = rememberLoader(Unit) { api.drivers().items }
    val zones = rememberLoader(Unit) { runCatching { api.zones().items }.getOrDefault(emptyList()) }
    val waiting = rememberLoader(drivers.version) { runCatching { api.deliveries("READY", pageSize = 100).items }.getOrDefault(emptyList()) }
    val shifts = rememberLoader(drivers.version) { runCatching { api.driverShifts().items }.getOrDefault(emptyList()) }
    var filter by rememberSaveable { mutableStateOf("active") }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Driver?>(null) }
    var assigningTo by remember { mutableStateOf<Driver?>(null) }
    var assignOrder by remember { mutableStateOf<StaffDelivery?>(null) }
    var expanded by rememberSaveable { mutableStateOf(listOf<Int>()) }
    var showAllWaiting by rememberSaveable { mutableStateOf(false) }
    val messenger = rememberDriverMessenger(api)
    val confirm = rememberAssignConfirm()
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val zoneList = (zones.state as? Load.Ok)?.value.orEmpty()
    val waitingList = (waiting.state as? Load.Ok)?.value.orEmpty()

    Box(Modifier.fillMaxSize()) {
        LoadView(drivers) { list ->
            val shown = list.filter {
                when (filter) {
                    "active" -> it.employmentStatus == "ACTIVE"
                    "busy" -> it.employmentStatus == "ACTIVE" && it.activeDeliveries > 0
                    "free" -> it.employmentStatus == "ACTIVE" && it.activeDeliveries == 0
                    else -> true
                }
            }.sortedWith(compareBy({ it.employmentStatus != "ACTIVE" }, { -it.activeDeliveries }, { it.name }))
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val active = list.count { it.employmentStatus == "ACTIVE" }
                        MiniStat(t("Active drivers"), active.toString(), OmbGreen, Modifier.weight(1f))
                        MiniStat(t("Delivering now"), list.sumOf { it.activeDeliveries }.toString(), Color(0xFF2F6FA5), Modifier.weight(1f))
                        MiniStat(t("Waiting orders"), waitingList.size.toString(), if (waitingList.isEmpty()) OmbGreen else OmbWarn, Modifier.weight(1f))
                    }
                }
                item {
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("active" to "Active", "free" to "Free", "busy" to "Delivering", "all" to "All").forEach { (v, l) ->
                            FilterChip(selected = filter == v, onClick = { filter = v }, label = { Text(t(l)) })
                        }
                    }
                }
                message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
                if (canAssign && waitingList.isNotEmpty()) item {
                    WaitingOrders(
                        waitingList, list, showAll = showAllWaiting, onToggleAll = { showAllWaiting = !showAllWaiting }, onOpenOrder = onOpenOrder,
                        onGive = { job, driver ->
                            confirm.ask(job.order.wcOrderNumber, driver.id, driver.name) { scope.launch {
                                message = try {
                                    api.assign(job.id, AssignRequest(driver.id)); drivers.reload()
                                    messenger.show(job.id, driver.id)
                                    tf("Order #%s assigned to %s.", job.order.wcOrderNumber, driver.name)
                                } catch (e: Exception) { e.userMessage() }
                            } }
                        },
                        onChoose = { assignOrder = it },
                    )
                }
                if (shown.isEmpty()) item { EmptyBox(t("No drivers yet")) }
                items(shown, key = { it.id }) { d ->
                    DriverCard(
                        d, canManage, canAssign, waitingFor = waitingList.count { w -> w.zone != null && d.zones.any { it.id == w.zone.id } },
                        expanded = d.id in expanded, onToggle = { expanded = if (d.id in expanded) expanded - d.id else expanded + d.id },
                        onWhatsApp = { if (!openWhatsApp(context, whatsappFor(d.whatsapp, d.phone), tf("Hi %s, ", d.name))) message = t("Add a phone or WhatsApp number for this driver first.") },
                        onCall = { d.phone?.let { dial(context, it) } },
                        onSms = { d.phone?.let { sms(context, it) } },
                        onAssign = { assigningTo = d },
                        onEdit = { editing = d },
                        shift = (shifts.state as? Load.Ok)?.value?.find { it.driverId == d.id },
                        onOpen = { tab -> onOpenDriver(d.id, tab) },
                        onOpenOrder = onOpenOrder,
                        onSendJob = { j -> messenger.show(j.jobId, d.id) },
                    )
                }
                item { Spacer(Modifier.height(88.dp)) }
            }
        }
        if (canManage) ExtendedFloatingActionButton(
            onClick = { adding = true }, icon = { Icon(Icons.Default.Add, null) }, text = { Text(t("Add driver")) },
            containerColor = OmbGreen, contentColor = Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }

    if (adding) AddDriverDialog(api, zoneList, onDismiss = { adding = false }) { form ->
        adding = false
        scope.launch {
            message = try {
                val zoneIds = form.zoneIds.toMutableList()
                form.newZone?.let { zoneIds += api.createZone(it).id }
                val userId = if (form.withLogin) api.createUser(CreateUserRequest(form.email.trim(), form.name.trim(), form.phone.ifBlank { null }, form.tempPassword, listOf("DRIVER"))).id else null
                api.createDriver(CreateDriverRequest(form.name.trim(), form.phone.ifBlank { null }, form.email.trim().ifBlank { null }, userId, zoneIds, form.whatsapp.ifBlank { null }, form.cities))
                drivers.reload(); zones.reload()
                if (form.withLogin) t("Driver added. Give them the temporary password in person; they must change it at first sign-in.") else t("Driver added. Orders in their zones will suggest them.")
            } catch (e: Exception) { e.userMessage() }
        }
    }
    editing?.let { d ->
        EditDriverDialog(api, d, zoneList, onDismiss = { editing = null }, onDelete = {
            editing = null
            scope.launch { message = try { val r = api.deleteDriver(d.id); drivers.reload(); zones.reload(); if (r.archived) tf("%s deleted. Their past deliveries are kept.", d.name) else tf("%s deleted.", d.name) } catch (e: Exception) { e.userMessage() } }
        }) { req ->
            editing = null
            scope.launch { message = try { api.updateDriver(d.id, req); drivers.reload(); zones.reload(); tf("%s saved.", req.name ?: d.name) } catch (e: Exception) { e.userMessage() } }
        }
    }
    assignOrder?.let { job ->
        AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { assignOrder = null }) { driverId, driverName ->
            assignOrder = null
            confirm.ask(job.order.wcOrderNumber, driverId, driverName) { scope.launch {
                message = try {
                    api.assign(job.id, AssignRequest(driverId)); drivers.reload()
                    messenger.show(job.id, driverId)
                    tf("Order #%s assigned.", job.order.wcOrderNumber)
                } catch (e: Exception) { e.userMessage() }
            } }
        }
    }
    assigningTo?.let { d ->
        QuickAssignDialog(d, waitingList, onDismiss = { assigningTo = null }) { job, notify ->
            assigningTo = null
            confirm.ask(job.order.wcOrderNumber, d.id, d.name) { scope.launch {
                message = try {
                    api.assign(job.id, AssignRequest(d.id)); drivers.reload()
                    if (notify) messenger.show(job.id, d.id)
                    tf("Order #%s assigned to %s.", job.order.wcOrderNumber, d.name)
                } catch (e: Exception) { e.userMessage() }
            } }
        }
    }
}

@Composable
private fun MiniStat(label: String, value: String, color: Color, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surface, modifier = modifier) {
        Column(Modifier.padding(vertical = 10.dp, horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = color, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * One driver. Folded (default): their colour, name, what they carry now and one "Give order" button. Tap the card to
 * unfold contact buttons, numbers, stock, shift, zones and the full list of orders.
 */
@Composable
private fun DriverCard(
    d: Driver, canManage: Boolean, canAssign: Boolean, waitingFor: Int, expanded: Boolean, onToggle: () -> Unit,
    onWhatsApp: () -> Unit, onCall: () -> Unit, onSms: () -> Unit, onAssign: () -> Unit, onEdit: () -> Unit,
    onOpenOrder: (Int) -> Unit, onSendJob: (DriverJob) -> Unit,
    shift: com.omybuds.manager.data.api.DriverShiftRow? = null, onOpen: (Int) -> Unit = {},
) {
    val active = d.employmentStatus == "ACTIVE"
    val color = if (active) driverColor(d.id) else Color.Gray
    val stateColor = when { !active -> Color.Gray; d.activeDeliveries > 0 -> Color(0xFF2F6FA5); else -> Color(0xFF1E8E4E) }
    Card(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(if (expanded) 3.dp else 1.dp),
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(6.dp).fillMaxHeight().background(color))
            Column(Modifier.weight(1f).padding(start = 12.dp, end = 8.dp, top = 12.dp, bottom = 12.dp)) {
                Row(Modifier.clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
                    Box {
                        DriverAvatar(d.id, d.name, 46.dp, dimmed = !active)
                        Box(Modifier.align(Alignment.BottomEnd).size(14.dp).clip(CircleShape).background(Color.White).padding(2.dp).clip(CircleShape).background(stateColor))
                    }
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(d.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            listOfNotNull(
                                when { !active -> t("Inactive"); d.activeDeliveries > 0 -> tf("Delivering %s orders", d.activeDeliveries); else -> t("Free") },
                                shift?.stockPacks?.takeIf { it > 0 }?.let { tf("%s packs", it) },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall, color = stateColor, fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            if (d.zones.isEmpty()) t("No delivery zone yet") else d.zones.take(3).joinToString(", ") { it.name } + if (d.zones.size > 3) " +${d.zones.size - 3}" else "",
                            style = MaterialTheme.typography.labelSmall, color = if (d.zones.isEmpty()) OmbError else MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Icon(if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore, if (expanded) t("Less") else t("More"), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                // Folded: the orders as small chips (tap one to open it).
                if (!expanded && d.current.isNotEmpty()) {
                    Row(Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        d.current.forEach { j ->
                            val c = StepColors[j.status] ?: Color(0xFF2F6FA5)
                            Surface(onClick = { onOpenOrder(j.orderId) }, shape = RoundedCornerShape(50), color = c.copy(alpha = 0.12f)) {
                                Row(Modifier.padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(8.dp).clip(CircleShape).background(c))
                                    Text(" #${j.orderNumber}", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = c)
                                }
                            }
                        }
                    }
                }

                AnimatedVisibility(expanded) {
                    Column {
                        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            ContactButton(t("WhatsApp"), Icons.AutoMirrored.Filled.Chat, WhatsAppGreen, enabled = whatsappFor(d.whatsapp, d.phone) != null, onClick = onWhatsApp, modifier = Modifier.weight(1f))
                            ContactButton(t("Call"), Icons.Default.Call, OmbGreen, enabled = d.phone != null, onClick = onCall, modifier = Modifier.weight(1f))
                            ContactButton("SMS", Icons.Default.Sms, Color(0xFF2F6FA5), enabled = d.phone != null, onClick = onSms, modifier = Modifier.weight(1f))
                        }
                        Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                            Num(d.activeDeliveries.toString(), t("Delivering"))
                            Num(d.deliveredLast24h.toString(), t("Last 24 h"))
                            Num(d.delivered.toString(), t("Delivered"))
                            Num(d.failed.toString(), t("Failed"), if (d.failed > 0) OmbError else null)
                        }
                        Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Surface(onClick = { onOpen(0) }, shape = RoundedCornerShape(12.dp), color = color.copy(alpha = 0.08f), modifier = Modifier.weight(1f)) {
                                Row(Modifier.padding(horizontal = 10.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.Inventory2, null, tint = color, modifier = Modifier.size(22.dp))
                                    Column(Modifier.padding(start = 8.dp)) {
                                        Text(t("Inventory"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                        Text(tf("%s packs", shift?.stockPacks ?: 0), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                            Surface(onClick = { onOpen(1) }, shape = RoundedCornerShape(12.dp), color = Color(0xFF2F6FA5).copy(alpha = 0.08f), modifier = Modifier.weight(1f)) {
                                Row(Modifier.padding(horizontal = 10.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.History, null, tint = Color(0xFF2F6FA5), modifier = Modifier.size(22.dp))
                                    Column(Modifier.padding(start = 8.dp)) {
                                        Text(tf("Shift · %s orders", shift?.delivered ?: 0), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                                        Text(tf("Cash %s · EMT %s", Fmt.money(shift?.cash ?: "0"), Fmt.money(shift?.emt ?: "0")), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                        if (d.zones.isNotEmpty()) Row(Modifier.padding(top = 10.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            d.zones.forEach { z ->
                                Surface(shape = RoundedCornerShape(50), color = color.copy(alpha = 0.10f)) {
                                    Text((if (z.isPrimary) "★ " else "") + z.name, style = MaterialTheme.typography.labelMedium, color = color, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
                                }
                            }
                        }
                        if (d.userId == null) Text(t("No app login (admin assigns deliveries for them)"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp))
                        if (d.current.isNotEmpty()) {
                            HorizontalDivider(Modifier.padding(vertical = 10.dp))
                            Text(tf("Carrying now · %s", d.current.size), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                            d.current.forEach { j -> CurrentJobCard(j, onOpen = { onOpenOrder(j.orderId) }, onSend = { onSendJob(j) }) }
                        }
                        if (canManage) TextButton(onClick = onEdit, modifier = Modifier.padding(top = 4.dp)) {
                            Icon(Icons.Default.Edit, null, Modifier.size(16.dp)); Text(" " + t("Edit driver"))
                        }
                    }
                }

                if (canAssign && active) {
                    FilledTonalButton(
                        onClick = onAssign, modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
                        colors = ButtonDefaults.filledTonalButtonColors(containerColor = color.copy(alpha = 0.14f), contentColor = color),
                    ) {
                        Icon(Icons.Default.AssignmentInd, null, Modifier.size(18.dp))
                        Text(" " + t("Give an order") + if (waitingFor > 0) " · " + tf("%s waiting in their zones", waitingFor) else "", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

/**
 * Orders waiting for a driver, on top of the driver list: one tap gives an order to its suggested driver (in that
 * driver's colour) and opens the message to them; "Other" picks anyone.
 */
@Composable
private fun WaitingOrders(
    waiting: List<StaffDelivery>, drivers: List<Driver>, showAll: Boolean, onToggleAll: () -> Unit, onOpenOrder: (Int) -> Unit,
    onGive: (StaffDelivery, Driver) -> Unit, onChoose: (StaffDelivery) -> Unit,
) {
    val sorted = waiting.sortedBy { it.order.dateCreated }
    val shown = if (showAll) sorted else sorted.take(2)
    Card(
        shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF8E1)),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.AssignmentInd, null, tint = OmbWarn, modifier = Modifier.size(20.dp))
                Text(" " + tf("Waiting for a driver · %s", waiting.size), fontWeight = FontWeight.Bold, color = Color(0xFF5D4037), modifier = Modifier.weight(1f))
            }
            shown.forEach { w ->
                val suggested = w.suggestedDriver?.let { s -> drivers.find { it.id == s.id } }
                Surface(shape = RoundedCornerShape(12.dp), color = Color.White, modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
                    Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                        Row(Modifier.clickable { if (w.order.id > 0) onOpenOrder(w.order.id) }, verticalAlignment = Alignment.CenterVertically) {
                            Text("#${w.order.wcOrderNumber}", fontWeight = FontWeight.Bold)
                            Text("  " + (w.zone?.name ?: t("No zone")), style = MaterialTheme.typography.labelMedium, color = if (w.zone != null) OmbGreen else OmbWarn, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(Fmt.money(w.order.total), fontWeight = FontWeight.Bold, color = OmbGreen)
                        }
                        Text(listOfNotNull(w.order.customerName, since(w.order.dateCreated)?.let { tf("%s ago", it) }).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            val small = Modifier.weight(1f).height(34.dp)
                            val pad = PaddingValues(horizontal = 8.dp, vertical = 0.dp)
                            if (suggested != null) Button(
                                onClick = { onGive(w, suggested) }, colors = ButtonDefaults.buttonColors(containerColor = driverColor(suggested.id)), contentPadding = pad, modifier = small,
                            ) { Text("★ " + suggested.name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge) }
                            else Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), modifier = small) {
                                Box(contentAlignment = Alignment.Center) { Text(t("No suggestion"), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                            OutlinedButton(onClick = { onChoose(w) }, contentPadding = pad, modifier = small) {
                                Text(t("Other driver"), maxLines = 1, style = MaterialTheme.typography.labelLarge)
                            }
                        }
                    }
                }
            }
            if (sorted.size > 2) TextButton(onClick = onToggleAll, contentPadding = PaddingValues(horizontal = 4.dp)) { Text(if (showAll) t("Show less") else tf("Show all %s", sorted.size)) }
        }
    }
}

@Composable
private fun ContactButton(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color, enabled: Boolean, onClick: () -> Unit, modifier: Modifier) {
    Surface(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(12.dp), color = if (enabled) color.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f), modifier = modifier) {
        Row(Modifier.padding(vertical = 9.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(18.dp), tint = if (enabled) color else Color.Gray)
            Text(" $label", color = if (enabled) color else Color.Gray, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun Num(value: String, label: String, color: Color? = null) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = color ?: MaterialTheme.colorScheme.onSurface)
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun QuickAssignDialog(d: Driver, waiting: List<StaffDelivery>, onDismiss: () -> Unit, onPick: (StaffDelivery, Boolean) -> Unit) {
    var notify by remember { mutableStateOf(true) }
    val inZone = { w: StaffDelivery -> w.zone != null && d.zones.any { it.id == w.zone.id } }
    val sorted = waiting.sortedWith(compareBy({ it.suggestedDriver?.id != d.id }, { !inZone(it) }, { it.order.dateCreated }))
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                DriverAvatar(d.id, d.name, 32.dp)
                Text("  " + tf("Give an order to %s", d.name), color = driverColor(d.id), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (sorted.isEmpty()) Text(t("No orders are waiting for a driver."))
                sorted.forEach { w ->
                    val star = w.suggestedDriver?.id == d.id
                    Surface(onClick = { onPick(w, notify) }, shape = RoundedCornerShape(12.dp), color = if (star || inZone(w)) OmbAccent.copy(alpha = 0.16f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
                        Column(Modifier.padding(10.dp)) {
                            Text((if (star) "★ " else "") + "#${w.order.wcOrderNumber} · ${Fmt.money(w.order.total)}", fontWeight = FontWeight.SemiBold)
                            Text(listOfNotNull(w.order.customerName, w.zone?.name?.let { tf("Zone: %s", it) } ?: t("No zone matched"), Fmt.dateTime(w.order.dateCreated)).joinToString(" · "), style = MaterialTheme.typography.labelSmall)
                            if (star) Text(t("Suggested for this driver"), style = MaterialTheme.typography.labelSmall, color = OmbGreen)
                            else if (inZone(w)) Text(t("In this driver's zone"), style = MaterialTheme.typography.labelSmall, color = OmbGreen)
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                    Switch(notify, { notify = it })
                    Text("  " + t("Then send the order to the driver (WhatsApp / SMS)"), style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun EditDriverDialog(api: OmbApi, d: Driver, zones: List<Zone>, onDismiss: () -> Unit, onDelete: () -> Unit, onSave: (UpdateDriverRequest) -> Unit) {
    var confirmDelete by remember { mutableStateOf(false) }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(tf("Delete %s?", d.name)) },
            text = { Text(t("The driver is removed from the list and from all zones, and their app login is turned off. Past deliveries and pay records are kept. A driver who still carries orders cannot be deleted.")) },
            confirmButton = { TextButton(onClick = { confirmDelete = false; onDelete() }) { Text(t("Delete driver"), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text(t("Cancel")) } },
        )
    }
    var name by remember { mutableStateOf(d.name) }
    var phone by remember { mutableStateOf(d.phone ?: "") }
    var whatsapp by remember { mutableStateOf(d.whatsapp ?: "") }
    var active by remember { mutableStateOf(d.employmentStatus == "ACTIVE") }
    val selected = remember { mutableStateMapOf<Int, Boolean>().apply { d.zones.forEach { put(it.id, true) } } }
    val regions = rememberWebsiteCities(api)
    val cities = remember { mutableStateMapOf<String, Boolean>() }
    // Tick the cities this driver already covers once the list arrives.
    LaunchedEffect(regions) {
        val mine = d.zones.map { it.id }.toSet()
        regions?.flatMap { it.cities }?.forEach { c -> if (c.zoneId != null && c.zoneId in mine) cities[c.city] = true }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Edit %s", d.name)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text(t("Name")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(phone, { phone = it }, label = { Text(t("Phone")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(whatsapp, { whatsapp = it }, label = { Text(t("WhatsApp (if different from phone)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                Row(verticalAlignment = Alignment.CenterVertically) { Switch(active, { active = it }); Text("  " + t("Active (can receive orders)")) }
                Text(t("Delivery cities"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
                CityPicker(regions, cities, self = d.id)
                val extra = customZones(zones, regions)
                if (extra.isNotEmpty()) {
                    Text(t("Other zones"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
                    ZoneChecklist(extra, selected)
                }
                TextButton(onClick = { confirmDelete = true }, enabled = d.activeDeliveries == 0, modifier = Modifier.padding(top = 8.dp)) {
                    Icon(Icons.Default.Delete, null, tint = if (d.activeDeliveries == 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline)
                    Text("  " + if (d.activeDeliveries == 0) t("Delete driver") else t("Delete driver (finish or reassign their orders first)"), color = if (d.activeDeliveries == 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && regions != null, onClick = {
                // City zones come from the picked cities; the checklist only holds the other (custom) zones.
                val custom = customZones(zones, regions).map { it.id }.toSet()
                onSave(UpdateDriverRequest(employmentStatus = if (active) "ACTIVE" else "INACTIVE", phone = phone.trim(), name = name.trim(), zoneIds = selected.filterValues { it }.keys.filter { it in custom }, whatsapp = whatsapp.trim(), cities = cities.filterValues { it }.keys.toList()))
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

private val StepColors = mapOf("ASSIGNED" to Color(0xFF5C6BC0), "PICKED_UP" to Color(0xFF8E24AA), "OUT_FOR_DELIVERY" to Color(0xFFF57C00))
private val Steps = listOf("ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED")

/** Minutes / hours since an ISO time, e.g. "12 min", "2 h". */
private fun since(iso: String?): String? {
    val t0 = iso?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() } ?: return null
    val m = java.time.Duration.between(t0, java.time.Instant.now()).toMinutes().coerceAtLeast(0)
    return if (m < 60) "$m min" else "${m / 60} h ${m % 60} min"
}

/** One order a driver carries: status pill, progress through the steps, value, payment and where it goes. */
@Composable
private fun CurrentJobCard(j: DriverJob, onOpen: () -> Unit, onSend: () -> Unit) {
    val color = StepColors[j.status] ?: Color(0xFF2F6FA5)
    val step = Steps.indexOf(j.status).coerceAtLeast(0)
    Surface(onClick = onOpen, shape = RoundedCornerShape(14.dp), color = color.copy(alpha = 0.07f), modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
        Column(Modifier.padding(start = 12.dp, end = 4.dp, top = 10.dp, bottom = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Surface(shape = RoundedCornerShape(50), color = color) {
                    Text(deliveryLabel(j.status), color = Color.White, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
                }
                Text("  #${j.orderNumber}", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                j.total?.let { Text(Fmt.money(it), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall, color = OmbGreen) }
                IconButton(onClick = onSend) { Icon(Icons.AutoMirrored.Filled.Chat, t("Send on WhatsApp"), tint = WhatsAppGreen) }
            }
            // Progress: assigned → picked up → on the way → delivered.
            Row(Modifier.fillMaxWidth().padding(end = 8.dp, top = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Steps.forEachIndexed { i, _ ->
                    Box(Modifier.weight(1f).height(5.dp).clip(RoundedCornerShape(3.dp)).background(if (i <= step) color else color.copy(alpha = 0.18f)))
                }
            }
            Text(
                listOfNotNull(
                    j.payment?.let { if (it == "CASH") t("Cash") else if (it == "EMT") t("e-Transfer") else null },
                    j.items.takeIf { it > 0 }?.let { tf("%s items", it) },
                    since(j.since)?.let { tf("%s ago", it) },
                ).joinToString(" · "),
                style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = color, modifier = Modifier.padding(top = 6.dp),
            )
            Text(listOfNotNull(j.customerName, j.address ?: j.zone).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
