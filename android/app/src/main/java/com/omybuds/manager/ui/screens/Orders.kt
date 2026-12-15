package com.omybuds.manager.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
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
import com.omybuds.manager.ui.components.SectionTitle
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import java.util.UUID

private val ORDER_FILTERS = listOf(null to "All", "processing" to "Processing", "on-hold" to "On hold", "pending" to "Pending", "completed" to "Completed", "cancelled" to "Cancelled")

@Composable
fun OrdersScreen(api: OmbApi, onOpen: (Int) -> Unit) {
    var status by rememberSaveable { mutableStateOf<String?>("processing") }
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    val loader = rememberLoader(status, submitted) { api.orders(submitted.ifBlank { null }, status, pageSize = 100) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        OutlinedTextField(
            query, { query = it }, singleLine = true, label = { Text("Search # / name / phone") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { submitted = query }),
            modifier = Modifier.fillMaxWidth(),
        )
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ORDER_FILTERS.forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(l) }) }
        }
        LoadView(loader) { page ->
            if (page.items.isEmpty()) EmptyBox("No orders") else
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    item { Text("${page.total} orders", style = MaterialTheme.typography.labelMedium) }
                    items(page.items, key = { it.id }) { OrderRow(it) { onOpen(it.id) } }
                }
        }
    }
}

@Composable
private fun OrderRow(o: OrderSummary, onClick: () -> Unit) {
    Card(Modifier.fillMaxWidth().clickable(onClick = onClick)) {
        Column(Modifier.padding(12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("#${o.wcOrderNumber}", fontWeight = FontWeight.SemiBold)
                StatusChip(o.status)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(o.customerName ?: "—")
                Text(Fmt.money(o.total), fontWeight = FontWeight.Medium)
            }
            Text(
                "${Fmt.dateTime(o.dateCreated)} · ${o.paymentMethodTitle ?: ""}" + (o.deliveryJob?.let { " · ${Fmt.statusLabel(it.status)}${it.driver?.let { d -> " (${d.name})" } ?: ""}" } ?: ""),
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
fun OrderDetailScreen(api: OmbApi, me: Me, id: Int) {
    val loader = rememberLoader(id) { api.order(id) }
    LoadView(loader) { o -> OrderDetailBody(api, me, o) { loader.reload() } }
}

@Composable
private fun OrderDetailBody(api: OmbApi, me: Me, o: OrderDetail, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    var showStatus by remember { mutableStateOf(false) }
    var showAssign by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    var pushNote by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Order #${o.wcOrderNumber}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            StatusChip(o.status)
        }
        Text(Fmt.dateTime(o.dateCreated), color = MaterialTheme.colorScheme.onSurfaceVariant)
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 8.dp)) }

        SectionTitle("Customer")
        KeyValue("Name", o.customerName ?: "—")
        KeyValue("Phone", o.customerPhone ?: "—")
        Text(Fmt.address(o.deliveryAddress), modifier = Modifier.padding(top = 4.dp))
        o.customerNote?.takeIf { it.isNotBlank() }?.let { Text("Note: $it", style = MaterialTheme.typography.bodySmall) }

        SectionTitle("Items")
        o.items.forEach { i ->
            val indent = if (i.parentLineItemId != null) "   ↳ " else ""
            KeyValue("$indent${i.name} × ${i.quantity}", if (i.isBundleContainer || i.parentLineItemId == null) Fmt.money(i.total) else "")
        }
        HorizontalDivider(Modifier.padding(vertical = 6.dp))
        KeyValue("Subtotal", Fmt.money(o.subtotal))
        KeyValue("Discounts", "−" + Fmt.money(o.discountTotal))
        if (Fmt.moneyValue(o.feeTotal).signum() != 0) KeyValue("Fees / points", Fmt.money(o.feeTotal))
        KeyValue("Delivery", Fmt.money(o.shippingTotal))
        if (Fmt.moneyValue(o.refundTotal).signum() != 0) KeyValue("Refunded", "−" + Fmt.money(o.refundTotal))
        KeyValue("Total", Fmt.money(o.total))
        KeyValue("Payment", o.paymentMethodTitle ?: "—")
        o.paymentRecon?.let { KeyValue("Payment status", "${Fmt.statusLabel(it.status)} (${Fmt.money(it.receivedAmount)} of ${Fmt.money(it.expectedAmount)})") }

        o.profitSnapshot?.let { p ->
            SectionTitle("Profit (frozen at completion)")
            KeyValue("Net product revenue", Fmt.money(p.netProductRevenue))
            KeyValue("Cost of goods", Fmt.money(p.cogs))
            KeyValue("Gross profit", Fmt.money(p.grossProfit))
            if (p.missingCostLines > 0) Text("${p.missingCostLines} lines have no cost recorded; profit is overstated.", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        }

        SectionTitle("Delivery")
        val job = o.deliveryJob
        if (job == null) Text("No delivery job yet.") else {
            KeyValue("Status", Fmt.statusLabel(job.status))
            KeyValue("Driver", job.driver?.name ?: "Unassigned")
            KeyValue("Zone", job.zone?.name ?: "No zone matched")
            val suggested = job.suggestedDriver
            if (job.driver == null && suggested != null) {
                KeyValue("Suggested driver", suggested.name)
                job.suggestionReason?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                if (me.can(Perm.DELIVERIES_ASSIGN) && job.status == "READY") Button(onClick = {
                    scope.launch { message = try { api.assign(job.id, AssignRequest(suggested.id)); reload(); "Assigned to ${suggested.name}. The driver was notified." } catch (e: Exception) { e.userMessage() } }
                }, modifier = Modifier.padding(top = 8.dp).fillMaxWidth()) { Text("Assign to ${suggested.name}") }
            } else if (job.driver == null) job.suggestionReason?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
            KeyValue("ID verified", if (job.idVerified) "Yes" else "No")
            job.failureReason?.let { KeyValue("Failure", it) }
            job.events.forEach { e -> Text("${Fmt.dateTime(e.occurredAt)} → ${Fmt.statusLabel(e.toStatus)}${e.note?.let { " · $it" } ?: ""}", style = MaterialTheme.typography.bodySmall) }
            if (me.can(Perm.DELIVERIES_ASSIGN) && job.status in setOf("READY", "ASSIGNED", "FAILED")) {
                OutlinedButton(onClick = { showAssign = true }, modifier = Modifier.padding(top = 8.dp)) { Text(if (job.driver == null) "Choose another driver" else "Reassign driver") }
            }
            if (job.status == "DELIVERED" && me.can(Perm.FINANCIALS_VIEW)) SettlementCard(api, job.id)
        }

        if (me.can(Perm.ORDERS_UPDATE_STATUS)) {
            Button(onClick = { showStatus = true }, modifier = Modifier.padding(top = 16.dp).fillMaxWidth()) { Text("Change order status") }
        }

        if (me.can(Perm.ORDERS_NOTE)) {
            SectionTitle("Notes")
            o.notes.forEach { n -> Text("${Fmt.dateTime(n.createdAt)} · ${n.body}${if (n.wcNoteId != null) " (on website)" else ""}", style = MaterialTheme.typography.bodySmall) }
            OutlinedTextField(note, { note = it }, label = { Text("Add internal note") }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(pushNote, { pushNote = it })
                Text("Also add as private note on the website order")
            }
            Button(enabled = note.isNotBlank(), onClick = {
                scope.launch {
                    message = try { api.addOrderNote(o.id, NoteRequest(note.trim(), pushNote)); note = ""; reload(); "Note saved." } catch (e: Exception) { e.userMessage() }
                }
            }) { Text("Save note") }
        }

        if (o.statusHistory.isNotEmpty()) {
            SectionTitle("Status history")
            o.statusHistory.forEach { h -> Text("${Fmt.dateTime(h.changedAt)} · ${h.fromStatus ?: "new"} → ${h.toStatus}${h.source?.let { " ($it)" } ?: ""}", style = MaterialTheme.typography.bodySmall) }
        }
    }

    if (showStatus) StatusDialog(o.status, onDismiss = { showStatus = false }) { status, reason ->
        showStatus = false
        scope.launch {
            message = try {
                api.setOrderStatus(o.id, UUID.randomUUID().toString(), OrderStatusRequest(status, reason.ifBlank { null }))
                "Status change queued. The website is updated by the sync job; refresh in a minute."
            } catch (e: Exception) { e.userMessage() }
        }
    }
    val job = o.deliveryJob
    if (showAssign && job != null) AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { showAssign = false }) { driverId ->
        showAssign = false
        scope.launch { message = try { api.assign(job.id, AssignRequest(driverId)); reload(); "Driver assigned and notified." } catch (e: Exception) { e.userMessage() } }
    }
}

@Composable
private fun StatusDialog(current: String, onDismiss: () -> Unit, onConfirm: (String, String) -> Unit) {
    val options = listOf("processing", "on-hold", "completed", "cancelled").filter { it != current }
    var selected by remember { mutableStateOf(options.first()) }
    var reason by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Change status") },
        text = {
            Column {
                options.forEach { s -> Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { selected = s }) { RadioButton(selected == s, { selected = s }); Text(Fmt.statusLabel(s)) } }
                if (selected == "cancelled") Text("Stock is not returned automatically. A restock review is created in Inventory for approval.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                OutlinedTextField(reason, { reason = it }, label = { Text("Reason") }, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(selected, reason) }, enabled = selected != "cancelled" || reason.isNotBlank()) { Text("Confirm") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun AssignDialog(api: OmbApi, zone: com.omybuds.manager.data.api.ZoneRef?, suggestedId: Int?, onDismiss: () -> Unit, onPick: (Int) -> Unit) {
    val loader = rememberLoader(Unit) { api.drivers().items.filter { it.employmentStatus == "ACTIVE" } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Choose driver") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(if (zone != null) "Delivery zone: ${zone.name}" else "This address is in no delivery zone. Add its postal code or city to a zone (Drivers → Zones) to get suggestions.",
                    style = MaterialTheme.typography.bodySmall, color = if (zone != null) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error)
                LoadView(loader) { drivers ->
                    // Suggested driver first, then drivers who cover this zone, then everyone else.
                    val sorted = drivers.sortedWith(compareBy({ it.id != suggestedId }, { d -> zone == null || d.zones.none { it.id == zone.id } }, { it.activeDeliveries }, { it.name }))
                    Column {
                        if (drivers.isEmpty()) Text("No active drivers.")
                        sorted.forEach { d ->
                            val inZone = zone != null && d.zones.any { it.id == zone.id }
                            TextButton(onClick = { onPick(d.id) }) {
                                Column {
                                    Text((if (d.id == suggestedId) "★ " else "") + "${d.name} · ${d.activeDeliveries} active" + if (d.id == suggestedId) " · suggested" else if (inZone) " · covers this zone" else "")
                                    Text("Zones: " + d.zones.joinToString { it.name }.ifBlank { "none" }, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
