package com.omybuds.manager.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material.icons.filled.HelpOutline
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.omybuds.manager.data.api.GridEntry
import com.omybuds.manager.data.api.GridRequest
import com.omybuds.manager.data.api.GridRow
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StockImportResult
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import kotlinx.coroutines.launch
import java.util.UUID

private val SectionPink = Color(0xFFD9A6BA)
private val HeaderTint = Color(0xFFF3E5EB)
private val BoxFill = Color(0xFFFFF8E1)
private val OffSite = Color(0xFFF6F4F2)
private val CellW = 54.dp

/** Box width: 4 sizes fit next to the name on a 360 dp phone; more columns get narrower boxes. */
private fun cellWidth(columns: Int) = when {
    columns <= 3 -> 56.dp
    columns == 4 -> 50.dp
    else -> 44.dp
}

/** "1/4 oz" → "¼ oz" so four sizes fit on a phone. */
private fun shortCol(s: String) = s.replace("1/4", "¼").replace("1/2", "½").replace("1/8", "⅛")

/** Count now / Received as one slim switch. */
@Composable
private fun ModeSwitch(mode: String, onPick: (String) -> Unit) {
    Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(3.dp)) {
            listOf("count" to "Count now", "receive" to "Received").forEach { (v, l) ->
                val on = mode == v
                Surface(
                    shape = RoundedCornerShape(50), color = if (on) (if (v == "count") OmbGreen else Color(0xFF2F6FA5)) else Color.Transparent,
                    modifier = Modifier.weight(1f).height(38.dp).clickable { onPick(v) },
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(t(l), fontWeight = FontWeight.Bold, color = if (on) Color.White else MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

/** A small number box like a spreadsheet cell. */
@Composable
private fun PackBox(value: String, hint: String?, width: androidx.compose.ui.unit.Dp, onSite: Boolean = true, onChange: (String) -> Unit) {
    Box(
        Modifier.width(width).height(42.dp).padding(2.dp).background(if (value.isNotEmpty()) Color(0xFFFFE082) else if (onSite) BoxFill else OffSite, RoundedCornerShape(6.dp))
            .border(1.dp, if (value.isNotEmpty()) Color(0xFFF57C00) else Color(0xFFD7CCC8), RoundedCornerShape(6.dp)),
        contentAlignment = Alignment.Center,
    ) {
        if (value.isEmpty() && hint != null) Text(hint, color = Color(0xFFB0A8A0), fontSize = 14.sp)
        BasicTextField(
            value, { v -> onChange(v.filter(Char::isDigit).take(5)) }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            textStyle = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, color = Color(0xFF3E2723)),
            cursorBrush = SolidColor(OmbGreen), modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * "Update stock" (Paul, 2026-12-17): the main stock laid out like the admin's stock sheet. One table per category,
 * products as rows, sizes as columns; write packs in the boxes. Count now = what is really there; Received = new
 * packs added. Review shows every change before anything is saved.
 */
@Composable
fun StockUpdateScreen(api: OmbApi, onDone: () -> Unit) {
    val loader = rememberLoader("stock-grid") { api.stockGrid() }
    var mode by rememberSaveable { mutableStateOf("count") }
    var query by rememberSaveable { mutableStateOf("") }
    var section by rememberSaveable { mutableStateOf<String?>(null) }
    val values = remember { mutableStateMapOf<String, String>() }
    var preview by remember { mutableStateOf<StockImportResult?>(null) }
    var key by remember { mutableStateOf(UUID.randomUUID().toString()) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    // Key "productId|column": every box of a row can be written in, also sizes the website does not list.
    fun entries() = values.filterValues { it.isNotEmpty() }.map { (k, v) -> GridEntry(k.substringBefore('|').toInt(), k.substringAfter('|'), v.toInt()) }

    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ModeSwitch(mode) { if (it != mode) { mode = it; values.clear() } }
            Text(
                if (mode == "count") t("Write how many packs you have NOW in each size. Products you leave empty are not changed.")
                else t("Write only the NEW packs that arrived. They are added to the stock."),
                style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                query, { query = it }, singleLine = true, placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Default.Search, null) },
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth(),
            )
        }
        LoadView(loader) { grid ->
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FilterChip(section == null, { section = null }, label = { Text(t("All")) })
                grid.sections.forEach { s -> FilterChip(section == s.title, { section = s.title }, label = { Text(s.title) }) }
            }
            val shown = grid.sections.filter { section == null || it.title == section }
                .map { s -> s.copy(rows = s.rows.filter { matchesWords(it.name, query) }) }
                .filter { it.rows.isNotEmpty() }
            LazyColumn(Modifier.weight(1f)) {
                shown.forEach { s ->
                    item(key = "t-${s.title}") {
                        Surface(color = SectionPink, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
                            Text(s.title.uppercase(), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.padding(vertical = 6.dp))
                        }
                        Row(Modifier.fillMaxWidth().background(HeaderTint).padding(start = 12.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(t("PRODUCT"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                            s.columns.forEach { c -> Text(shortCol(t(c)), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center, maxLines = 1, modifier = Modifier.width(cellWidth(s.columns.size))) }
                        }
                    }
                    items(s.rows, key = { "r-${s.title}-${it.wcProductId}" }) { r -> GridRowView(r, s.columns, mode, values) }
                }
                item { Spacer(Modifier.height(20.dp)) }
            }
        }
        val filled = values.count { it.value.isNotEmpty() }
        Surface(shadowElevation = 8.dp) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                message?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(tf("%s boxes filled", filled), style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                    if (filled > 0) TextButton(onClick = { values.clear() }) { Text(t("Clear")) }
                    Button(
                        onClick = {
                            busy = true
                            scope.launch {
                                message = try { preview = api.saveStockGrid(key, GridRequest(mode, entries())); null } catch (e: Exception) { e.userMessage() }
                                busy = false
                            }
                        },
                        enabled = filled > 0 && !busy,
                    ) { Text(t("Review & save")) }
                }
            }
        }
    }
    preview?.let { r ->
        StockPreviewDialog(r, busy, onDismiss = { preview = null }) {
            busy = true
            scope.launch {
                message = try {
                    val done = api.saveStockGrid(key, GridRequest(mode, entries(), apply = true))
                    preview = null
                    values.clear()
                    key = UUID.randomUUID().toString()
                    loader.reload()
                    tf("Stock updated: %s lines.", done.lines.size)
                } catch (e: Exception) { e.userMessage() }
                busy = false
            }
        }
    }
}

@Composable
private fun GridRowView(r: GridRow, columns: List<String>, mode: String, values: MutableMap<String, String>) {
    val w = cellWidth(columns.size)
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 4.dp)) {
            Text(r.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val now = when {
                !r.counted -> t("not counted yet")
                r.now != null -> tf("now %s", r.now)
                else -> null
            }
            now?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = if (!r.counted) Color(0xFFF57C00) else MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        // Every box is open (Paul, 2026-12-17): a size the website does not list is just shown lighter.
        columns.forEach { c ->
            val cell = r.cells.find { it.column == c }
            val k = "${r.wcProductId}|$c"
            PackBox(values[k].orEmpty(), if (mode == "count") cell?.now?.toString() else null, w, onSite = cell?.onSite != false) { v -> if (v.isEmpty()) values.remove(k) else values[k] = v }
        }
    }
}

/** Every word typed must be in the name, in any order ("3000 gummies" finds "OH! Cannabis 3000mg THC Gummies"). */
internal fun matchesWords(name: String, query: String): Boolean {
    val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
    val n = name.lowercase()
    return words.all { n.contains(it) }
}

/** The entry card on Inventory: open the sheet-like update, or the step-by-step help. */
@Composable
fun StockUpdateCard(onUpdate: () -> Unit, onHelp: () -> Unit, modifier: Modifier = Modifier) {
    Card(modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen.copy(alpha = 0.08f))) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.EditNote, null, tint = OmbGreen, modifier = Modifier.size(26.dp))
                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                    Text(t("Update stock"), fontWeight = FontWeight.Bold)
                    Text(t("Like your stock sheet: sizes as columns, write the packs."), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = onUpdate, modifier = Modifier.weight(1f)) { Text(t("Update stock")) }
                TextButton(onClick = onHelp) { Icon(Icons.Default.HelpOutline, null, Modifier.size(18.dp)); Text(" " + t("How it works")) }
            }
        }
    }
}

// ── Step-by-step help with small pictures of the real screens ──

@Composable
private fun Step(n: Int, title: String, text: String, picture: @Composable () -> Unit) {
    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
        Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(28.dp).background(OmbGreen, CircleShape), contentAlignment = Alignment.Center) { Text("$n", color = Color.White, fontWeight = FontWeight.Bold) }
                Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 10.dp))
            }
            Text(text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp))
            Box(Modifier.fillMaxWidth().padding(top = 10.dp).background(Color(0xFFF7F7F5), RoundedCornerShape(12.dp)).padding(10.dp)) { picture() }
        }
    }
}

@Composable
private fun MiniButton(text: String, color: Color = OmbGreen) {
    Surface(color = color, shape = RoundedCornerShape(50)) { Text(text, color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) }
}

@Composable
private fun MiniTable(filled: Map<String, String>) {
    Column {
        Surface(color = SectionPink, modifier = Modifier.fillMaxWidth()) { Text("FLOWERS", fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(4.dp)) }
        Row(Modifier.fillMaxWidth().background(HeaderTint).padding(4.dp)) {
            Text(t("PRODUCT"), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            listOf("1 oz", "½ oz", "¼ oz").forEach { Text(it, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.width(CellW)) }
        }
        Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Tangilope", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                Text(tf("now %s", "3.5 oz"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            listOf("1 oz", "½ oz", "¼ oz").forEach { c ->
                val v = filled[c].orEmpty()
                Box(
                    Modifier.width(CellW).height(34.dp).padding(2.dp).background(if (v.isNotEmpty()) Color(0xFFFFE082) else BoxFill, RoundedCornerShape(6.dp))
                        .border(1.dp, if (v.isNotEmpty()) Color(0xFFF57C00) else Color(0xFFD7CCC8), RoundedCornerShape(6.dp)),
                    contentAlignment = Alignment.Center,
                ) { Text(v, fontWeight = FontWeight.Bold) }
            }
        }
    }
}

/** "How to use Inventory": every step with a small picture of what the screen looks like. */
@Composable
fun StockHelpScreen() {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(t("The app keeps ONE main stock. You count it or add new packs; deliveries take it off by themselves."), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Step(1, t("Open \"Update stock\""), t("Inventory tab → green card \"Update stock\". It looks like your stock sheet: one table per category, sizes as columns. Names are the website names, so orders take from the right line.")) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Default.EditNote, null, tint = OmbGreen); Spacer(Modifier.width(8.dp)); MiniButton(t("Update stock")) }
        }
        Step(2, t("Choose what you are entering"), t("\"Count now\" = how many packs are really there now (after counting). \"Received\" = only the new packs that just arrived; they are added.")) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { MiniButton(t("Count now")); MiniButton(t("Received"), Color(0xFF2F6FA5)) }
        }
        Step(3, t("Find the product"), t("Type part of the name in the search box, or tap a category (Flowers, Edibles, Concentrates…). Names come from the website, so they are always the same.")) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { listOf("All", "Flowers", "Edibles", "Vapes").forEach { c -> Surface(shape = RoundedCornerShape(8.dp), border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFBDBDBD))) { Text(t(c), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)) } } }
        }
        Step(4, t("Write the packs in the boxes"), t("One box per size. Flower sizes add up into one stock in ounces: 2 × 1 oz + 1 × ½ oz + 2 × ¼ oz = 3 oz. When counting a product, fill every size you have; an empty size on that row counts as 0. Products you leave empty are not changed. Every box can be written in.")) {
            MiniTable(mapOf("1 oz" to "2", "½ oz" to "1", "¼ oz" to "2"))
        }
        Step(5, t("Review & save"), t("Tap \"Review & save\". The app shows every line before → after. Check it, then tap \"Save to stock\". Nothing changes before that.")) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Tangilope · " + t("All sizes"), style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                Text("3.5 → ", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("3 oz", fontWeight = FontWeight.Bold, color = Color(0xFF2E7D32))
            }
        }
        Step(6, t("Prefer Excel?"), t("\"Excel template\" saves a file laid out the same way with two tabs: \"Count now\" and \"Received\". Fill the yellow boxes only, then \"Upload filled file\", check and save. Do not rename products or add rows: each row has a hidden key.")) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { MiniButton(t("Excel template"), Color(0xFF6D4C41)); MiniButton(t("Upload filled file"), Color(0xFF6D4C41)) }
        }
        Step(7, t("What happens next"), t("Stock goes down by itself when a driver marks an order Delivered, when you complete an order, or when a phone order is delivered. At 9:15 PM (Toronto) you get a reminder to complete open orders; at 9:30 PM the daily report (More → Daily report) shows what each driver delivered and what is left.")) {
            Text("21:15 ⏰ → 21:30 📊", fontWeight = FontWeight.Bold)
        }
        Text(t("Tip: count at the same time every day, before the drivers start."), style = MaterialTheme.typography.labelMedium, color = OmbGreen, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(24.dp))
    }
}
