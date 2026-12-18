package com.omybuds.manager.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.FilterChip
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.automirrored.filled.Undo
import com.omybuds.manager.ui.theme.OmbWarn
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.HolderLine
import com.omybuds.manager.data.api.HolderStock
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

/** Stock level colours shared by the driver sheets: green = enough, amber = 1–2 left, orange = orders need more, red = none. */
internal object StockColors {
    val Ok = Color(0xFF2E7D32)
    val Low = Color(0xFFFFB300)
    val Short = Color(0xFFEF6C00)
    val Out = Color(0xFFD32F2F)
    /** Background and text colour for a count. */
    fun of(qty: Int, forOrders: Int = 0): Pair<Color, Color> = when {
        qty <= 0 -> Out to Color.White
        qty - forOrders < 0 -> Short to Color.White
        qty <= 2 -> Low to Color(0xFF3E2723)
        else -> Ok to Color.White
    }
}

@Composable
internal fun StockLegend(modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        listOf(StockColors.Ok to t("3 or more"), StockColors.Low to t("1–2 left"), StockColors.Short to t("short for orders"), StockColors.Out to t("none")).forEach { (c, l) ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).padding(0.dp)) { Surface(shape = CircleShape, color = c, modifier = Modifier.size(10.dp)) {} }
                Text(" $l", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/**
 * Inventory tab → Drivers: every driver's stock at a glance. Each sheet shows what is low or out first; "Show all"
 * lists the rest. Editing stays on the driver's page (tap the name).
 */
@Composable
fun DriversStockView(api: OmbApi, canEdit: Boolean, onOpenDriver: (Int) -> Unit) {
    val loader = rememberLoader("drivers-stock") { api.driversStock() }
    var query by rememberSaveable { mutableStateOf("") }
    var lowOnly by rememberSaveable { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var syncing by remember { mutableStateOf(false) }
    var undoing by remember { mutableStateOf<HolderStock?>(null) }
    val scope = rememberCoroutineScope()
    LoadView(loader) { data ->
        val q = query.trim()
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(query, { query = it }, placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Default.Search, null) }, singleLine = true, shape = RoundedCornerShape(14.dp), modifier = Modifier.weight(1f))
                    if (canEdit) FilledTonalButton(onClick = {
                        syncing = true
                        scope.launch {
                            message = try {
                                val r = api.syncAllSheets()
                                loader.reload()
                                val bad = r.results.count { it.status == "error" }
                                val changed = r.results.count { it.status == "updated" }
                                tf("Read %s Google Sheets.", r.results.size) + (if (bad > 0) " " + tf("%s could not be read.", bad) else "") +
                                    (if (changed > 0) "\n" + tf("%s changed. Pressed by mistake? Tap Undo on that driver.", changed) else " " + t("Nothing changed."))
                            } catch (e: Exception) { e.userMessage() }
                            syncing = false
                        }
                    }, enabled = !syncing) {
                        if (syncing) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp) else Icon(Icons.Default.Sync, null, Modifier.size(18.dp))
                        Text(" " + t("Sync"))
                    }
                }
            }
            item {
                val lowCount = data.holders.sumOf { h -> h.lines.count { isLow(it) } }
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = !lowOnly, onClick = { lowOnly = false }, label = { Text(t("All lines")) })
                    FilterChip(
                        selected = lowOnly, onClick = { lowOnly = !lowOnly },
                        label = { Text(tf("Low / out only · %s", lowCount)) },
                        leadingIcon = { Box(Modifier.size(10.dp).background(StockColors.Out, CircleShape)) },
                    )
                }
            }
            item { StockLegend(Modifier.padding(horizontal = 16.dp)) }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (data.holders.isEmpty()) item { EmptyBox(t("No driver has stock yet. Open a driver to add stock or link their Google Sheet.")) }
            items(data.holders, key = { it.holderId }) { h ->
                val lines = h.lines.filter { (q.isBlank() || it.name.contains(q, ignoreCase = true)) && (!lowOnly || isLow(it)) }
                if ((q.isBlank() && !lowOnly) || lines.isNotEmpty()) HolderCard(h, lines, lowOnly, onUndo = if (canEdit && h.googleSheet?.undoAt != null) ({ undoing = h }) else null) { onOpenDriver(h.holderId) }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }
    undoing?.let { h ->
        val at = h.googleSheet?.undoAt ?: return@let
        UndoSyncDialog(at, onDismiss = { undoing = null }) {
            undoing = null
            syncing = true
            scope.launch {
                message = try { val r = api.undoSheetSync(h.holderId); loader.reload(); tf("Undone for %s: %s lines are back to before the read of %s.", h.team.joinToString(" & ") { it.name }, r.undone, Fmt.dateTime(at)) } catch (e: Exception) { e.userMessage() }
                syncing = false
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HolderCard(h: HolderStock, lines: List<HolderLine>, lowOnly: Boolean, onUndo: (() -> Unit)?, onOpen: () -> Unit) {
    val low = h.lines.filter { isLow(it) }
    val shown = lines
    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column {
            Surface(onClick = onOpen, color = Color(0xFF0F3D2E)) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(h.team.joinToString(" & ") { it.name }, color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        when {
                            h.team.size > 1 -> t("One shared stock")
                            h.share.mode == "SEPARATE" -> tf("Own stock · team with %s", h.share.partners.joinToString(", ") { it.name })
                            else -> null
                        }?.let { Text(it, color = Color(0xFFB9F6CA), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        val sheet = h.googleSheet
                        Text(
                            when {
                                sheet == null -> t("No Google Sheet")
                                sheet.error != null -> "⚠ " + t(sheet.error)
                                else -> tf("Google Sheet · updated %s", sheet.changedAt?.let { Fmt.dateTime(it) } ?: "—")
                            },
                            color = if (sheet?.error != null) Color(0xFFFFCDD2) else Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(tf("%s packs", h.totals.packs), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        if (low.isNotEmpty()) Text(tf("%s low / out", low.size), color = Color(0xFFFFE082), style = MaterialTheme.typography.labelSmall)
                    }
                    Icon(Icons.Default.ChevronRight, null, tint = Color.White)
                }
            }
            if (onUndo != null) Row(Modifier.fillMaxWidth().background(OmbWarn.copy(alpha = 0.10f)).padding(start = 14.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(tf("Last sync changed stock · %s", h.googleSheet?.undoAt?.let { Fmt.dateTime(it) } ?: ""), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                TextButton(onClick = onUndo) { Icon(Icons.AutoMirrored.Filled.Undo, null, Modifier.size(16.dp), tint = OmbWarn); Text(" " + t("Undo"), color = OmbWarn) }
            }
            if (shown.isEmpty()) Text(if (lowOnly) "✓ " + t("Nothing low: every line has 3 or more.") else t("No stock on this sheet yet."), style = MaterialTheme.typography.bodySmall, color = StockColors.Ok, modifier = Modifier.padding(14.dp))
            // One line per product, its sizes as coloured counts.
            shown.groupBy { it.name }.entries.forEachIndexed { i, (name, sizes) ->
                if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f))
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f).padding(end = 8.dp))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        sizes.forEach { l -> CountPill(l.size, l.qty, l.forOrders) }
                    }
                }
            }
        }
    }
}

/** 2 or fewer left, or not enough for the orders waiting. */
private fun isLow(l: HolderLine) = l.qty <= 2 || l.qty - l.forOrders < 0

/** A size with its count on a solid colour: easy to read at a glance. */
@Composable
internal fun CountPill(size: String, qty: Int, forOrders: Int) {
    val (bg, fg) = StockColors.of(qty, forOrders)
    Surface(shape = RoundedCornerShape(8.dp), color = bg) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(size.replace("1/4", "¼").replace("1/2", "½").replace("1/8", "⅛"), color = fg.copy(alpha = 0.85f), style = MaterialTheme.typography.labelSmall)
            Text(" $qty", color = fg, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
        }
    }
}

/** The nightly stock report e-mailed to the admin (9:30 PM Toronto): where it goes, the last run, "Send now". */
@Composable
private fun NightlyReportCard(api: OmbApi) {
    val loader = rememberLoader("driver-report-status") { api.driverReportStatus() }
    var sending by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val st = (loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value ?: return
    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column(Modifier.padding(14.dp)) {
            Text(t("Nightly stock report"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
            Text(tf("Every day at %s Toronto time: one Excel file per driver (sold, added, left) e-mailed to %s.", st.time, st.to), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 2.dp))
            if (!st.emailConfigured) Text(t("E-mail is not set up yet on the server, so nothing can be sent."), color = StockColors.Short, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
            st.latest?.let { r ->
                Text(
                    if (r.error == null) tf("Last sent %s to %s (%s files).", Fmt.dateTime(r.at), r.sentTo ?: "", r.files) else tf("Last try %s failed: %s", Fmt.dateTime(r.at), r.error),
                    style = MaterialTheme.typography.labelSmall, color = if (r.error == null) MaterialTheme.colorScheme.onSurfaceVariant else StockColors.Out, modifier = Modifier.padding(top = 6.dp),
                )
            }
            result?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 6.dp)) }
            TextButton(enabled = !sending, onClick = {
                sending = true
                scope.launch {
                    result = try {
                        val r = api.sendDriverReport()
                        loader.reload()
                        if (r.error == null) tf("Sent to %s: %s files.", r.sentTo ?: "", r.files) else t(r.error)
                    } catch (e: Exception) { e.userMessage() }
                    sending = false
                }
            }) { Text(if (sending) t("Sending…") else t("Send now")) }
        }
    }
}
