package com.omybuds.manager.ui.screens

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
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

/** Which delivery to message the driver about, after it was assigned. */
class DriverMessenger {
    internal var target by mutableStateOf<Pair<Int, Int?>?>(null)
    /** Opens the message for delivery [jobId] (for [driverId], or the driver it is assigned to). */
    fun show(jobId: Int, driverId: Int? = null) { target = jobId to driverId }
}

/** Call once per screen; then `messenger.show(jobId, driverId)` after assigning opens the message to send. */
@Composable
fun rememberDriverMessenger(api: OmbApi): DriverMessenger {
    val m = remember { DriverMessenger() }
    m.target?.let { (job, driver) -> DriverMessageDialog(api, job, driver) { m.target = null } }
    return m
}

/**
 * The order's details written for the driver (customer, phone, address with map link, items, amount to collect).
 * The owner can change the text, then send it by WhatsApp or SMS from their own phone.
 */
@Composable
fun DriverMessageDialog(api: OmbApi, jobId: Int, driverId: Int?, onDismiss: () -> Unit) {
    val context = LocalContext.current
    var text by remember { mutableStateOf("") }
    var name by remember { mutableStateOf<String?>(null) }
    var phone by remember { mutableStateOf<String?>(null) }
    var whatsapp by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(jobId, driverId) {
        try {
            val m = api.driverMessage(jobId, driverId)
            text = m.text; name = m.driver?.name; phone = m.driver?.phone; whatsapp = m.driver?.whatsapp
        } catch (e: Exception) { error = e.userMessage() }
        loading = false
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(name?.let { tf("Message %s", it) } ?: t("Message the driver")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when {
                    loading -> CircularProgressIndicator(Modifier.size(28.dp))
                    error != null -> Text(error!!, color = MaterialTheme.colorScheme.error)
                    else -> {
                        Text(t("Check or change the message, then send it."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        OutlinedTextField(text, { text = it }, modifier = Modifier.fillMaxWidth().heightIn(min = 220.dp))
                        val wa = whatsappFor(whatsapp, phone)
                        if (wa == null && phone == null) Text(t("This driver has no phone number. Add it in Drivers → Edit."), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(
                                enabled = wa != null && text.isNotBlank(),
                                onClick = { if (openWhatsApp(context, wa, text)) onDismiss() else error = t("WhatsApp could not be opened.") },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF25D366), contentColor = Color.White),
                                modifier = Modifier.weight(1f),
                            ) { Icon(Icons.AutoMirrored.Filled.Chat, null, Modifier.size(18.dp)); Text(" WhatsApp", fontWeight = FontWeight.Bold) }
                            OutlinedButton(
                                enabled = phone != null && text.isNotBlank(),
                                onClick = {
                                    val ok = runCatching {
                                        context.startActivity(
                                            android.content.Intent(android.content.Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:" + android.net.Uri.encode(phone)))
                                                .putExtra("sms_body", text).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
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
