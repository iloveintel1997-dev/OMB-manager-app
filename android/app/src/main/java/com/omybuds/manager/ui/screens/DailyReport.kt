package com.omybuds.manager.ui.screens

import android.content.Context
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.DateRequest
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StockImportRequest
import com.omybuds.manager.data.api.StockImportResult
import com.omybuds.manager.ui.components.DriverAvatar
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.ResponseBody
import java.time.LocalDate
import java.time.ZoneId

private const val XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
private val TORONTO: ZoneId = ZoneId.of("America/Toronto")

/** Writes a downloaded file to the place the user picked. */
private suspend fun saveTo(context: Context, uri: Uri, body: ResponseBody) = withContext(Dispatchers.IO) {
    context.contentResolver.openOutputStream(uri)?.use { out -> body.byteStream().use { it.copyTo(out) } } ?: error("This place cannot be written")
}

/**
 * Daily report (Paul, 2026-12-17): for one day (Toronto time), what each driver delivered and the money they took,
 * plus the main stock. The same Excel file is emailed every evening; here it can be saved for any day.
 */
@Composable
fun DailyReportScreen(api: OmbApi) {
    val today = LocalDate.now(TORONTO)
    var day by rememberSaveable { mutableStateOf(today.toString()) }
    val date = LocalDate.parse(day)
    val loader = rememberLoader("daily", day) { api.dailyReport(day) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val saver = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(XLSX)) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            message = try { saveTo(context, uri, api.dailyReportFile(day)); t("Saved.") } catch (e: Exception) { e.userMessage() }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { day = date.minusDays(1).toString() }) { Icon(Icons.Default.ChevronLeft, t("Previous day")) }
            Text(
                when (date) { today -> t("Today"); today.minusDays(1) -> t("Yesterday"); else -> date.toString() } + "  ·  " + date.toString(),
                style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { day = date.plusDays(1).toString() }, enabled = date < today) { Icon(Icons.Default.ChevronRight, t("Next day")) }
        }
        LoadView(loader) { r ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Card(colors = CardDefaults.cardColors(containerColor = OmbGreen.copy(alpha = 0.08f)), shape = RoundedCornerShape(16.dp)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp)) {
                        Text(tf("%s orders delivered", r.totals.delivered) + if (r.totals.failed > 0) " · " + tf("%s failed", r.totals.failed) else "", fontWeight = FontWeight.SemiBold)
                        Text(Fmt.money(r.totals.total), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = OmbGreen)
                        Text(tf("Cash %s · EMT %s", Fmt.money(r.totals.cash), Fmt.money(r.totals.emt)), style = MaterialTheme.typography.bodyMedium)
                        Text(
                            tf("Stock: %s items counted · %s low · %s out", r.stock.counted, r.stock.low, r.stock.out),
                            style = MaterialTheme.typography.labelMedium, color = if (r.stock.out > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(top = 6.dp),
                        )
                    }
                }
                if (r.drivers.isEmpty()) Text(t("No deliveries on this day."), color = MaterialTheme.colorScheme.onSurfaceVariant)
                r.drivers.forEach { d ->
                    Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
                        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            DriverAvatar(d.driverId, d.name, 38.dp)
                            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                Text(d.name, fontWeight = FontWeight.Bold)
                                Text(
                                    tf("%s delivered", d.delivered) + (if (d.phone > 0) " · " + tf("%s phone", d.phone) else "") + (if (d.failed > 0) " · " + tf("%s failed", d.failed) else ""),
                                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(tf("Cash %s · EMT %s", Fmt.money(d.cash), Fmt.money(d.emt)), style = MaterialTheme.typography.labelMedium)
                            }
                            Text(Fmt.money(d.total), fontWeight = FontWeight.Bold, color = OmbGreen)
                        }
                    }
                }
                Button(onClick = { saver.launch("Omybuds-daily-report-$day.xlsx") }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Default.Download, null, Modifier.size(18.dp)); Text(" " + t("Save Excel report"))
                }
                OutlinedButton(
                    onClick = {
                        busy = true
                        scope.launch {
                            message = try {
                                val run = api.sendDailyReport(DateRequest(day))
                                run.error ?: tf("Sent to %s.", run.sentTo ?: "")
                            } catch (e: Exception) { e.userMessage() }
                            busy = false
                            loader.reload()
                        }
                    },
                    enabled = !busy, modifier = Modifier.fillMaxWidth(),
                ) { Icon(Icons.Default.Email, null, Modifier.size(18.dp)); Text(" " + tf("Email it now to %s", r.email.to)) }
                message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
                HorizontalDivider()
                Text(
                    tf("Every day at %s (Toronto time) admins get a reminder to finish open orders; at %s the report is emailed to %s.", r.email.reminderTime, r.email.time, r.email.to),
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (!r.email.configured) Text(t("Email is not set up yet: add SMTP_HOST, SMTP_USER and SMTP_PASS in hPanel. You can still save the Excel file here."), style = MaterialTheme.typography.labelMedium, color = OmbWarn)
                r.email.last?.let { last ->
                    Text(
                        if (last.error != null) tf("Last email (%s): not sent · %s", last.date, last.error) else tf("Last email (%s): sent to %s", last.date, last.sentTo ?: ""),
                        style = MaterialTheme.typography.labelSmall, color = if (last.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/**
 * Stock update by Excel: save the template (the website's own product names, a hidden key per line), fill
 * "Count now" or "Received", upload it back. The app shows what will change and any wrong rows before saving.
 */
@Composable
fun StockExcelBar(api: OmbApi, onApplied: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var preview by remember { mutableStateOf<Pair<String, StockImportResult>?>(null) }
    val saver = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(XLSX)) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            error = try { saveTo(context, uri, api.stockTemplate()); t("Template saved. Fill it in, then upload it here.") } catch (e: Exception) { e.userMessage() }
            busy = false
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            error = try {
                val bytes = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } } ?: error(t("This file could not be read."))
                if (bytes.size > 5_000_000) error(t("The file is too large (max 5 MB)."))
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                preview = b64 to api.importStockTemplate(StockImportRequest(b64, apply = false))
                null
            } catch (e: Exception) { e.userMessage() }
            busy = false
        }
    }
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { saver.launch("Omybuds-stock-update-${LocalDate.now(TORONTO)}.xlsx") }, enabled = !busy, modifier = Modifier.weight(1f)) {
                Icon(Icons.Default.Download, null, Modifier.size(18.dp)); Text(" " + t("Excel template"), maxLines = 1)
            }
            OutlinedButton(onClick = { picker.launch(arrayOf(XLSX, "application/octet-stream")) }, enabled = !busy, modifier = Modifier.weight(1f)) {
                Icon(Icons.Default.UploadFile, null, Modifier.size(18.dp)); Text(" " + t("Upload filled file"), maxLines = 1)
            }
        }
        error?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 4.dp)) }
    }
    preview?.let { (b64, r) ->
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text(t("Check before saving")) },
            text = {
                Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (r.errors.isNotEmpty()) Surface(color = MaterialTheme.colorScheme.errorContainer, shape = RoundedCornerShape(10.dp)) {
                        Column(Modifier.padding(10.dp)) {
                            Text(tf("%s rows have problems. Fix them in the file and upload again:", r.errors.size), fontWeight = FontWeight.Bold)
                            r.errors.take(20).forEach { e -> Text(tf("Row %s: %s", e.row, t(e.text)), style = MaterialTheme.typography.bodySmall) }
                        }
                    }
                    if (r.lines.isEmpty() && r.errors.isEmpty()) Text(t("Nothing filled in: write numbers in \"Count now\" or \"Received\"."))
                    if (r.lines.isNotEmpty()) Text(tf("%s lines will change:", r.lines.size), fontWeight = FontWeight.SemiBold)
                    r.lines.forEach { l ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(l.product + if (l.size.isNotBlank()) " · ${l.size}" else "", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                Text(
                                    if (l.action == "count") tf("Counted %s %s", fmtAmount(l.amount), l.unit) else tf("Received +%s %s", fmtAmount(l.amount), l.unit),
                                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Text("${l.now} → ", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text("${l.result} ${l.unit}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = Color(0xFF2E7D32))
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        busy = true
                        scope.launch {
                            error = try {
                                val done = api.importStockTemplate(StockImportRequest(b64, apply = true))
                                preview = null
                                onApplied(tf("Stock updated: %s lines.", done.lines.size))
                                null
                            } catch (e: Exception) { e.userMessage() }
                            busy = false
                        }
                    },
                    enabled = !busy && r.errors.isEmpty() && r.lines.isNotEmpty(),
                ) { Text(t("Save to stock")) }
            },
            dismissButton = { TextButton(onClick = { preview = null }) { Text(t("Cancel")) } },
        )
    }
}

private fun fmtAmount(v: Double): String = if (v % 1.0 == 0.0) v.toLong().toString() else "%.2f".format(v).trimEnd('0').trimEnd('.')
