package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.DriverDelivery
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.sync.DeliveryRepository
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.KeyValue
import com.omybuds.manager.ui.components.SectionTitle
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

/** Next allowed steps for a driver, mirroring the server workflow (the server re-validates). */
fun driverNextSteps(status: String): List<String> = when (status) {
    "ASSIGNED" -> listOf("PICKED_UP")
    "PICKED_UP" -> listOf("OUT_FOR_DELIVERY", "FAILED")
    "OUT_FOR_DELIVERY" -> listOf("DELIVERED", "FAILED")
    else -> emptyList()
}

@Composable
fun DriverHome(repo: DeliveryRepository, api: com.omybuds.manager.data.api.OmbApi? = null, onOpen: (Int) -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val scope = if (tab == 1) "history" else "active"
    val items by repo.observe(scope).collectAsState(initial = emptyList())
    val pending by repo.pending().collectAsState(initial = emptyList())
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    val co = rememberCoroutineScope()
    val refresh: () -> Unit = { co.launch { refreshing = true; error = repo.refresh(scope)?.userMessage(); refreshing = false } }
    LaunchedEffect(scope) { refresh() }

    Column(Modifier.fillMaxSize()) {
        TabRow(selectedTabIndex = tab) {
            Tab(tab == 0, { tab = 0 }, text = { Text(t("Active")) })
            Tab(tab == 1, { tab = 1 }, text = { Text(t("History")) })
            if (api != null) Tab(tab == 2, { tab = 2 }, text = { Text(t("My stock")) })
        }
        // The driver's own stock sheet (read only: the owner adds or takes stock).
        if (tab == 2 && api != null) {
            DriverSheetView(api, null, canEdit = false)
            return@Column
        }
        api?.let { MyShiftCard(it) }
        if (pending.isNotEmpty()) Card(Modifier.fillMaxWidth().padding(12.dp), colors = CardDefaults.cardColors(containerColor = OmbWarn.copy(alpha = 0.15f))) {
            Text(tf("%s update(s) waiting for connection. They will be sent automatically.", pending.size), Modifier.padding(12.dp))
        }
        repo.rejected.takeIf { it.isNotEmpty() }?.let { rej ->
            Card(Modifier.fillMaxWidth().padding(horizontal = 12.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                Text(tf("%s update(s) were refused by the server (the delivery may have been reassigned). Call the dispatcher.", rej.size), Modifier.padding(12.dp))
            }
        }
        error?.let { Text(tf("%s Showing saved copy.", it), color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(12.dp)) }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = refresh, enabled = !refreshing) { Text(if (refreshing) "Refreshing…" else "Refresh") }
        }
        if (items.isEmpty()) EmptyBox(if (tab == 0) "No assigned deliveries" else "No history yet") else
            LazyColumn(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(items, key = { it.id }) { d ->
                    Card(Modifier.fillMaxWidth().clickable { onOpen(d.id) }) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("#${d.orderNumber} · ${d.customerFirstName ?: ""}", fontWeight = FontWeight.SemiBold)
                                StatusChip(d.status)
                            }
                            Text(Fmt.address(d.deliveryAddress), style = MaterialTheme.typography.bodySmall)
                            d.amountToCollect?.let { Text(tf("Collect %s", Fmt.money(it)), color = OmbWarn, fontWeight = FontWeight.SemiBold) }
                        }
                    }
                }
            }
    }
}

@Composable
fun DriverDeliveryScreen(repo: DeliveryRepository, id: Int, onDone: () -> Unit) {
    var d by remember { mutableStateOf<DriverDelivery?>(null) }
    var confirm by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    LaunchedEffect(id) { d = repo.cached(id) }
    val delivery = d ?: run { EmptyBox(t("Delivery not available offline. Go back and refresh.")); return }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(tf("Order #%s", delivery.orderNumber), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            StatusChip(delivery.status)
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        SectionTitle(t("Customer"))
        KeyValue(t("Name"), delivery.customerFirstName ?: "—")
        val address = Fmt.address(delivery.deliveryAddress)
        Text(address, modifier = Modifier.padding(vertical = 4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(address))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }, enabled = address != "—") { Text(t("Navigate")) }
            delivery.customerPhone?.let { phone ->
                OutlinedButton(onClick = { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(phone))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Text(t("Call")) }
            }
        }
        delivery.instructions?.takeIf { it.isNotBlank() }?.let { KeyValue(t("Instructions"), it) }
        SectionTitle(t("Items"))
        delivery.items.forEach { KeyValue(it.name, "× ${it.quantity}") }
        SectionTitle(t("Payment"))
        KeyValue(t("Method"), delivery.paymentMethod ?: "—")
        KeyValue(t("To collect"), delivery.amountToCollect?.let(Fmt::money) ?: "Nothing (prepaid)")

        Text(t("Check government photo ID (19+) before handing over. Do not deliver if the ID does not match or the person appears intoxicated."),
            style = MaterialTheme.typography.bodySmall, color = OmbWarn, modifier = Modifier.padding(top = 16.dp))
        driverNextSteps(delivery.status).forEach { step ->
            val label = when (step) { "PICKED_UP" -> "Picked up"; "OUT_FOR_DELIVERY" -> "Start delivery"; "DELIVERED" -> "Delivered"; "FAILED" -> "Could not deliver"; else -> step }
            if (step == "FAILED") OutlinedButton(onClick = { confirm = step }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(label) }
            else Button(onClick = { confirm = step }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text(label) }
        }
    }

    confirm?.let { step ->
        StepDialog(step, delivery.amountToCollect, onDismiss = { confirm = null }) { note, idVerified, reason ->
            confirm = null
            scope.launch {
                message = try {
                    repo.changeStatus(delivery, step, note = note, idVerified = idVerified, failureReason = reason)
                    d = repo.cached(id) ?: delivery.copy(status = step)
                    if (step == "DELIVERED" || step == "FAILED") { onDone(); null } else "Saved."
                } catch (e: Exception) { e.userMessage() }
            }
        }
    }
}

@Composable
private fun StepDialog(step: String, collect: String?, onDismiss: () -> Unit, onConfirm: (String?, Boolean?, String?) -> Unit) {
    var idChecked by remember { mutableStateOf(false) }
    var cashTaken by remember { mutableStateOf(collect == null) }
    var reason by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    val reasons = listOf("Customer not home", "No valid ID / under 19", "Refused", "Wrong address", "Other")
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(when (step) { "DELIVERED" -> "Confirm delivery"; "FAILED" -> "Delivery failed"; else -> "Confirm" }) },
        text = {
            Column {
                when (step) {
                    "DELIVERED" -> {
                        Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(idChecked, { idChecked = it }); Text(t("I checked valid photo ID (19+)")) }
                        if (collect != null) Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(cashTaken, { cashTaken = it }); Text(tf("I collected %s", Fmt.money(collect))) }
                    }
                    "FAILED" -> reasons.forEach { r -> TextButton(onClick = { reason = r }) { Text((if (reason == r) "● " else "○ ") + r) } }
                }
                OutlinedTextField(note, { note = it.take(500) }, label = { Text(t("Note (optional)")) })
            }
        },
        confirmButton = {
            val ok = when (step) { "DELIVERED" -> idChecked && cashTaken; "FAILED" -> reason.isNotBlank(); else -> true }
            TextButton(enabled = ok, onClick = { onConfirm(note.ifBlank { null }, if (step == "DELIVERED") true else null, if (step == "FAILED") reason else null) }) { Text(t("Confirm")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
