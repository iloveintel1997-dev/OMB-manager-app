package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import com.omybuds.manager.ui.components.PasswordField
import android.content.Context
import android.content.Intent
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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.Session
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.KeyValue
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.SectionTitle
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.util.RangePreset
import com.omybuds.manager.util.toRange
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import com.omybuds.manager.data.api.ResyncRequest
import kotlinx.serialization.json.JsonArray
import okhttp3.ResponseBody
import java.io.File

data class MoreEntry(val route: String, val label: String, val permission: String?)

val MORE_ENTRIES = listOf(
    MoreEntry("dailyreport", "Daily report", Perm.INVENTORY_APPROVE),
    MoreEntry("delivered", "Delivered orders & profit", Perm.FINANCIALS_VIEW),
    MoreEntry("reviews", "Reviews & points", Perm.CUSTOMERS_READ),
    MoreEntry("financials", "Financial report", Perm.REPORTS_VIEW),
    MoreEntry("expenses", "Expenses", Perm.EXPENSES_READ),
    MoreEntry("suppliers", "Suppliers", Perm.SUPPLIERS_READ),
    MoreEntry("users", "Users", Perm.USERS_MANAGE),
    MoreEntry("sync", "Website sync status", Perm.SYNC_VIEW),
    MoreEntry("account", "My account", null),
    MoreEntry("guide", "User guide", null),
)

@Composable
fun MoreScreen(me: Me, api: OmbApi? = null, onOpen: (String) -> Unit) {
    LazyColumn(Modifier.fillMaxSize()) {
        item { ListItem(headlineContent = { Text(me.displayName, fontWeight = FontWeight.SemiBold) }, supportingContent = { Text(me.roles.joinToString()) }) }
        items(MORE_ENTRIES.filter { it.permission == null || me.can(it.permission) }) { e ->
            ListItem(headlineContent = { Text(t(e.label)) }, modifier = Modifier.clickable { onOpen(e.route) })
            HorizontalDivider()
        }
        item { LanguagePicker() }
        item { WhatsNewRow() }
        if (api != null) item { CheckForUpdates(api) }
    }
}

/** Generic read-only list for admin data that does not need custom screens yet. */
@Composable
fun JsonListScreen(title: String, fields: List<Pair<String, String>>, searchable: Boolean = false, load: suspend (String?) -> List<JsonObject>) {
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    val loader = rememberLoader(title, submitted) { load(submitted.ifBlank { null }) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        if (searchable) OutlinedTextField(query, { query = it }, singleLine = true, label = { Text(t("Search")) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }), modifier = Modifier.fillMaxWidth())
        LoadView(loader) { rows ->
            if (rows.isEmpty()) EmptyBox(tf("No %s yet", title)) else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                items(rows) { r ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            fields.forEachIndexed { idx, (key, label) ->
                                val v = Fmt.field(r, key) ?: return@forEachIndexed
                                val shown = if (key.contains("amount", true) || key.contains("total", true) || key.contains("spent", true)) Fmt.money(v) else if (key.endsWith("At") || key.endsWith("Date")) Fmt.dateTime(v).takeIf { it != "—" } ?: v else v
                                if (idx == 0) Text(shown, fontWeight = FontWeight.SemiBold) else Text("$label: $shown", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun FinancialScreen(api: OmbApi, me: Me) {
    var preset by rememberSaveable { mutableStateOf(RangePreset.MONTH) }
    val loader = rememberLoader(preset) { val r = preset.toRange(); api.financial(r.from, r.to, r.tzOffsetMinutes) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        RangeChips(preset) { preset = it }
        message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        LoadView(loader) { f ->
            Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
                SectionTitle(t("Revenue"))
                KeyValue(t("Orders"), f.orders.toString())
                KeyValue(t("Product sales"), Fmt.money(f.productSales))
                KeyValue(t("Discounts"), "−" + Fmt.money(f.discounts))
                KeyValue(t("Refunds"), "−" + Fmt.money(f.refunds))
                KeyValue(t("Net product revenue"), Fmt.money(f.netProductRevenue))
                KeyValue(t("Delivery revenue"), Fmt.money(f.deliveryRevenue))
                SectionTitle(t("Profit"))
                KeyValue(t("Cost of goods"), Fmt.money(f.cogs))
                KeyValue(t("Gross profit"), Fmt.money(f.grossProfit))
                KeyValue(t("Operating expenses"), Fmt.money(f.operatingExpenses))
                KeyValue(t("Operating profit"), Fmt.money(f.operatingProfit))
                KeyValue(t("Non-operating"), Fmt.money(f.nonOperatingExpenses))
                KeyValue(t("Net profit"), Fmt.money(f.netProfit))
                if (f.missingCostLines > 0) Text(tf("%s sold lines have no product cost. Add costs in Inventory for accurate profit.", f.missingCostLines), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                SectionTitle(t("Cash"))
                KeyValue(t("Received"), Fmt.money(f.cashReceived))
                KeyValue(t("Outstanding"), Fmt.money(f.outstandingPayments))
                KeyValue(t("Tax collected (not revenue)"), Fmt.money(f.taxCollected))
                if (f.expensesByCategory.isNotEmpty()) {
                    SectionTitle(t("Expenses by category"))
                    f.expensesByCategory.forEach { (k, v) -> KeyValue(t(Fmt.statusLabel(k)), Fmt.money(v)) }
                }
                if (me.can(Perm.REPORTS_EXPORT)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 16.dp)) {
                    listOf("csv" to "text/csv", "pdf" to "application/pdf").forEach { (ext, mime) ->
                        OutlinedButton(onClick = {
                            scope.launch {
                                message = try {
                                    val r = preset.toRange()
                                    val body = if (ext == "csv") api.financialCsv(r.from, r.to, r.tzOffsetMinutes) else api.financialPdf(r.from, r.to, r.tzOffsetMinutes)
                                    shareFile(context, body, "omybuds-financial-${preset.name.lowercase()}.$ext", mime); null
                                } catch (e: Exception) { e.userMessage() }
                            }
                        }) { Text(tf("Share %s", ext.uppercase())) }
                    }
                }
                f.method.takeIf { it.isNotEmpty() }?.joinToString("\n")?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 16.dp)) }
            }
        }
    }
}

private suspend fun shareFile(context: Context, body: ResponseBody, name: String, mime: String) {
    val file = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "exports").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() } // keep only the latest export on the device
        File(dir, name).also { f -> body.byteStream().use { input -> f.outputStream().use { input.copyTo(it) } } }
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    val send = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, "Share report").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

@Composable
fun SyncStatusScreen(api: OmbApi) {
    val loader = rememberLoader(Unit) { api.syncStatus() }
    var syncing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LoadView(loader) { s ->
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
            fun sub(k: String, f: String) = ((s[k] as? JsonObject)?.let { Fmt.field(it, f) }) ?: "0"
            KeyValue(t("Website connected"), Fmt.field(s, "wooConfigured") ?: "—")
            KeyValue(t("Writes to website enabled"), Fmt.field(s, "wooWritesEnabled") ?: "—")
            KeyValue(t("Last cron run"), Fmt.dateTime(Fmt.field(s, "lastCronTickAt")))
            KeyValue(t("Last webhook processed"), Fmt.dateTime(Fmt.field(s, "lastSuccessfulEventAt")))
            (s["webhookSetup"] as? JsonObject)?.let { KeyValue(t("Webhook check"), Fmt.field(it, "result") ?: "—") }
            Button(enabled = !syncing, onClick = {
                syncing = true; result = null
                scope.launch {
                    result = try {
                        val r = api.resyncOrders(ResyncRequest(7))
                        "Read ${r.pulled + r.failed} orders changed in the last ${r.days} days: ${r.pulled} saved, ${r.failed} failed." +
                            r.errors.joinToString("") { "\n• ${it.error}" }
                    } catch (e: Exception) { e.userMessage() }
                    syncing = false
                    loader.reload()
                }
            }, modifier = Modifier.padding(top = 12.dp).fillMaxWidth()) { Text(if (syncing) "Syncing…" else "Sync orders now (last 7 days)") }
            result?.let { Text(it, modifier = Modifier.padding(top = 8.dp)) }
            SectionTitle(t("Webhooks"))
            KeyValue(t("Pending"), sub("webhooks", "pending")); KeyValue(t("Failed"), sub("webhooks", "failed")); KeyValue(t("Dead"), sub("webhooks", "dead"))
            SectionTitle(t("Jobs"))
            KeyValue(t("Pending"), sub("jobs", "pending")); KeyValue(t("Failed"), sub("jobs", "failed")); KeyValue(t("Dead"), sub("jobs", "dead"))
            val errors = (s["recentErrors"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
            SectionTitle(t("Recent sync errors"))
            if (errors.isEmpty()) Text(t("None"), style = MaterialTheme.typography.bodySmall)
            errors.take(10).forEach { e ->
                Text("${Fmt.dateTime(Fmt.field(e, "createdAt"))}: ${Fmt.field(e, "error") ?: ""}", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 2.dp))
            }
            OutlinedButton(onClick = { loader.reload() }, modifier = Modifier.padding(top = 16.dp)) { Text(t("Refresh")) }
        }
    }
}

@Composable
fun AccountScreen(session: Session, me: Me, api: OmbApi? = null) {
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        KeyValue(t("Email"), me.email)
        KeyValue(t("Roles"), me.roles.joinToString())
        if (me.mustChangePassword) Text(t("Please change your temporary password."), color = MaterialTheme.colorScheme.error)
        SectionTitle(t("Change password"))
        PasswordField(current, { current = it }, "Current password", Modifier.fillMaxWidth())
        PasswordField(next, { next = it }, "New password (8+ characters)", Modifier.fillMaxWidth())
        message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(enabled = current.isNotBlank() && next.length >= 8, onClick = {
            scope.launch { message = try { session.changePassword(current, next); null } catch (e: Exception) { e.userMessage() } }
        }, modifier = Modifier.padding(top = 8.dp)) { Text(t("Change password")) }
        Text(t("All devices are signed out after a password change."), style = MaterialTheme.typography.bodySmall)
        if (api != null) {
            SectionTitle(t("Notifications"))
            var pushResult by remember { mutableStateOf<String?>(null) }
            OutlinedButton(onClick = {
                scope.launch {
                    pushResult = try {
                        if (!com.omybuds.manager.data.push.Push.configured) "This app version was built without push notifications."
                        else {
                            session.registerPushToken()
                            val r = api.testPush()
                            when {
                                !r.configured -> "The server is not set up for notifications yet."
                                r.devices == 0 -> "This phone is not registered yet. Allow notifications for the app, then try again."
                                r.sent > 0 -> "Test sent to ${r.sent} device(s). It should appear in a few seconds."
                                else -> "Sending failed: " + r.errors.joinToString()
                            }
                        }
                    } catch (e: Exception) { e.userMessage() }
                }
            }, modifier = Modifier.fillMaxWidth()) { Text(t("Send test notification")) }
            pushResult?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
        OutlinedButton(onClick = { scope.launch { session.logout() } }, modifier = Modifier.padding(top = 24.dp).fillMaxWidth()) { Text(t("Sign out")) }
    }
}

/** English / Tiếng Việt switch; the choice is kept on this phone. */
@Composable
fun LanguagePicker() {
    val context = androidx.compose.ui.platform.LocalContext.current
    ListItem(
        headlineContent = { Text(t("Language")) },
        supportingContent = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
                androidx.compose.material3.FilterChip(selected = com.omybuds.manager.ui.i18n.I18n.lang == "en", onClick = { com.omybuds.manager.ui.i18n.I18n.set(context, "en") }, label = { Text("English") })
                androidx.compose.material3.FilterChip(selected = com.omybuds.manager.ui.i18n.I18n.lang == "vi", onClick = { com.omybuds.manager.ui.i18n.I18n.set(context, "vi") }, label = { Text("Tiếng Việt") })
            }
        },
    )
    HorizontalDivider()
}
