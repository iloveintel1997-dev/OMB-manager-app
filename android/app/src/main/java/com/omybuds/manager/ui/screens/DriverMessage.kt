package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.components.driverColor
import com.omybuds.manager.ui.components.DriverAvatar
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material3.Surface
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.DriverMessage
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

/** Which delivery to message the driver about, after it was assigned. */
class DriverMessenger {
    internal var target by mutableStateOf<MessageTarget?>(null)
    /** After the driver's message: the optional message to the customer who placed the order. */
    internal var customer by mutableStateOf<DriverMessage?>(null)
    /** Opens the message for delivery [jobId] (for [driverId], or the driver it is assigned to). */
    fun show(jobId: Int, driverId: Int? = null) { target = MessageTarget(jobId, driverId, phone = false) }
    /** Same message for phone order [saleId] (Paul, 2026-12-21). */
    fun showPhone(saleId: Int, driverId: Int? = null) { target = MessageTarget(saleId, driverId, phone = true) }
}
internal data class MessageTarget(val id: Int, val driverId: Int?, val phone: Boolean)

/** An assignment waiting for the owner's "yes". */
class AssignConfirm {
    internal var pending by mutableStateOf<PendingAssign?>(null)
    /** Asks "Give order #[orderNumber] to [driverName]?" and runs [onYes] only after Yes. */
    fun ask(orderNumber: String, driverId: Int, driverName: String, onYes: () -> Unit) { pending = PendingAssign(orderNumber, driverId, driverName, onYes) }
}
internal data class PendingAssign(val orderNumber: String, val driverId: Int, val driverName: String, val onYes: () -> Unit)

/** Call once per screen; then wrap every assign in `confirm.ask(...) { ... }` so a wrong tap gives nothing away. */
@Composable
fun rememberAssignConfirm(): AssignConfirm {
    val c = remember { AssignConfirm() }
    c.pending?.let { p ->
        AlertDialog(
            onDismissRequest = { c.pending = null },
            icon = { DriverAvatar(p.driverId, p.driverName, 48.dp) },
            title = { Text(tf("Give order #%s to %s?", p.orderNumber, p.driverName), textAlign = TextAlign.Center) },
            text = { Text(t("After you confirm, the message with the order details opens so you can add a note and send it to the driver."), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center) },
            confirmButton = {
                Button(onClick = { c.pending = null; p.onYes() }, colors = ButtonDefaults.buttonColors(containerColor = driverColor(p.driverId))) {
                    Text(tf("Yes, give to %s", p.driverName), fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { c.pending = null }) { Text(t("Cancel")) } },
        )
    }
    return c
}

/** Call once per screen; then `messenger.show(jobId, driverId)` after assigning opens the message to send. */
@Composable
fun rememberDriverMessenger(api: OmbApi): DriverMessenger {
    val m = remember { DriverMessenger() }
    m.target?.let { tg -> DriverMessageDialog(api, tg.id, tg.driverId, phoneOrder = tg.phone, onCustomer = { m.customer = it }) { m.target = null } }
    m.customer?.let { CustomerMessageDialog(it) { m.customer = null } }
    return m
}

/**
 * The order's details written for the driver (customer, phone, address with map link, items, amount to collect).
 * The owner can change the text, then send it by WhatsApp or SMS from their own phone.
 */
@Composable
fun DriverMessageDialog(api: OmbApi, jobId: Int, driverId: Int?, phoneOrder: Boolean = false, onCustomer: (DriverMessage) -> Unit = {}, onClose: () -> Unit) {
    val context = LocalContext.current
    var loaded by remember { mutableStateOf<DriverMessage?>(null) }
    // Whichever way this closes (sent or "Not now"), offer the message to the customer next.
    val onDismiss = { loaded?.takeIf { it.customer?.phone != null }?.let(onCustomer); onClose() }
    var text by remember { mutableStateOf("") }
    var name by remember { mutableStateOf<String?>(null) }
    var phone by remember { mutableStateOf<String?>(null) }
    var whatsapp by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var customerNote by remember { mutableStateOf<String?>(null) }
    var driverNote by remember { mutableStateOf("") }
    var orderNumber by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(jobId, driverId) {
        try {
            val m = if (phoneOrder) api.phoneDriverMessage(jobId, driverId) else api.driverMessage(jobId, driverId)
            loaded = m
            text = m.text; name = m.driver?.name; phone = m.driver?.phone; whatsapp = m.driver?.whatsapp
            customerNote = m.customerNote?.takeIf { it.isNotBlank() }; orderNumber = m.orderNumber
        } catch (e: Exception) { error = e.userMessage() }
        loading = false
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(name?.let { n -> orderNumber?.let { tf("Order #%s → %s", it, n) } ?: tf("Message %s", n) } ?: t("Message the driver")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when {
                    loading -> CircularProgressIndicator(Modifier.size(28.dp))
                    error != null -> Text(error!!, color = MaterialTheme.colorScheme.error)
                    else -> {
                        // 1. What the customer wrote on the order (or that they wrote nothing).
                        Surface(shape = RoundedCornerShape(12.dp), color = if (customerNote != null) Color(0xFFFFF3E0) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f), modifier = Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(10.dp)) {
                                Text(if (customerNote != null) t("⚠ Customer note on this order") else t("No note from the customer"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, color = if (customerNote != null) Color(0xFFE65100) else MaterialTheme.colorScheme.onSurfaceVariant)
                                customerNote?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 2.dp)); Text(t("It is already in the message."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                        // 2. The owner's own note for the driver, added at the end of the message.
                        OutlinedTextField(
                            driverNote, { driverNote = it }, label = { Text(t("Note for the driver (optional)")) },
                            placeholder = { Text(t("e.g. call before arriving, collect cash, bring change")) }, minLines = 2, modifier = Modifier.fillMaxWidth(),
                        )
                        // 3. The message itself, editable.
                        Text(t("Message (you can edit it):"), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        OutlinedTextField(text, { text = it }, modifier = Modifier.fillMaxWidth().heightIn(min = 200.dp))
                        val finalText = text.trimEnd() + if (driverNote.isNotBlank()) "\n\n" + t("Note for you: ") + driverNote.trim() else ""
                        val wa = whatsappFor(whatsapp, phone)
                        if (wa == null && phone == null) Text(t("This driver has no phone number. Add it in Drivers → Edit."), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(
                                enabled = wa != null && text.isNotBlank(),
                                onClick = { if (openWhatsApp(context, wa, finalText)) onDismiss() else error = t("WhatsApp could not be opened.") },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF25D366), contentColor = Color.White),
                                modifier = Modifier.weight(1f),
                            ) { Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.size(18.dp)); Text(" WhatsApp", fontWeight = FontWeight.Bold) }
                            OutlinedButton(
                                enabled = phone != null && text.isNotBlank(),
                                onClick = {
                                    val ok = runCatching {
                                        context.startActivity(
                                            android.content.Intent(android.content.Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:" + android.net.Uri.encode(phone)))
                                                .putExtra("sms_body", finalText).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                                        )
                                    }.isSuccess
                                    if (ok) onDismiss() else error = t("Messages could not be opened.")
                                },
                                modifier = Modifier.weight(1f),
                            ) { Icon(Icons.Filled.Sms, null, Modifier.size(18.dp)); Text(" SMS", fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Not now")) } },
    )
}

/**
 * The message to the customer who placed the order, to the phone number on the order (Paul, 2026-12-18). The owner
 * can edit it, picks WhatsApp or SMS, then confirms once more before the app opens; it is sent from the owner's phone.
 */
@Composable
fun CustomerMessageDialog(m: DriverMessage, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val phone = m.customer?.phone ?: return
    val who = m.customer.name?.takeIf { it.isNotBlank() } ?: t("the customer")
    var text by remember { mutableStateOf(m.customerText) }
    var channel by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val wa = whatsappFor(null, phone)
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.AutoMirrored.Filled.Chat, null, tint = Color(0xFF25D366)) },
        title = { Text(m.orderNumber?.let { tf("Message the customer of order #%s?", it) } ?: t("Message the customer?"), textAlign = TextAlign.Center) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(10.dp)) {
                        Text(who, fontWeight = FontWeight.Bold)
                        Text(phone, style = MaterialTheme.typography.bodyMedium)
                        Text(t("Phone number from the order"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Text(t("Message (you can edit it):"), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                OutlinedTextField(text, { text = it }, modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        enabled = wa != null && text.isNotBlank(), onClick = { channel = "WhatsApp" },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF25D366), contentColor = Color.White), modifier = Modifier.weight(1f),
                    ) { Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.size(18.dp)); Text(" WhatsApp", fontWeight = FontWeight.Bold) }
                    OutlinedButton(enabled = text.isNotBlank(), onClick = { channel = "SMS" }, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Filled.Sms, null, Modifier.size(18.dp)); Text(" SMS", fontWeight = FontWeight.Bold)
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Don't send")) } },
    )
    // One more "yes" before anything opens, so a wrong tap sends nothing.
    channel?.let { ch ->
        AlertDialog(
            onDismissRequest = { channel = null },
            title = { Text(tf("Send to %s by %s?", who, ch), textAlign = TextAlign.Center) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(phone, fontWeight = FontWeight.Bold)
                    Surface(shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)) {
                        Text(text.trim(), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(10.dp))
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    val ok = if (ch == "WhatsApp") openWhatsApp(context, wa, text.trim())
                    else runCatching {
                        context.startActivity(
                            android.content.Intent(android.content.Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:" + android.net.Uri.encode(phone)))
                                .putExtra("sms_body", text.trim()).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                    }.isSuccess
                    channel = null
                    if (ok) onDismiss() else error = if (ch == "WhatsApp") t("WhatsApp could not be opened.") else t("Messages could not be opened.")
                }) { Text(t("Yes, send"), fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { channel = null }) { Text(t("Cancel")) } },
        )
    }
}
