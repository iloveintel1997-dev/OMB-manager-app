package com.omybuds.manager.ui.screens

import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenu
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material.icons.filled.TableChart
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.CatalogProduct
import com.omybuds.manager.data.api.Driver
import com.omybuds.manager.data.api.DriverSheet
import com.omybuds.manager.data.api.SharePartner
import com.omybuds.manager.data.api.StockShare
import com.omybuds.manager.data.api.GoogleSheetLink
import com.omybuds.manager.data.api.GoogleSheetLinkRequest
import com.omybuds.manager.data.api.GoogleSheetResult
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.SheetAdd
import com.omybuds.manager.data.api.SheetAddLine
import com.omybuds.manager.data.api.SheetAdjust
import com.omybuds.manager.data.api.SheetCell
import com.omybuds.manager.data.api.SheetImportRequest
import com.omybuds.manager.data.api.SheetImportResult
import com.omybuds.manager.data.api.SheetRemove
import com.omybuds.manager.data.api.SheetRow
import com.omybuds.manager.data.api.SheetSection
import com.omybuds.manager.data.api.SheetSet
import com.omybuds.manager.data.api.UpdateDriverRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.DriverAvatar
import com.omybuds.manager.ui.components.driverColor
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.Load
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import java.util.UUID

private val SheetHeader = Color(0xFF0F3D2E)
private val CellEmpty = Color(0xFFF1F3F2)

/** "1/4 oz" → "¼ oz" for narrow sheet columns. */
private fun colLabel(s: String) = s.replace("1/4", "¼").replace("1/2", "½").replace("1/8", "⅛")

/**
 * One driver: their own stock sheet (like the drivers' spreadsheets) and their shift. Opened by tapping a driver on
 * the Drivers tab.
 */
@Composable
fun DriverDetailScreen(api: OmbApi, me: Me, driverId: Int, startTab: Int = 0, onOpenOrder: (Int) -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(startTab) }
    val drivers = rememberLoader("drivers-detail", driverId) { api.drivers().items }
    val driver = (drivers.state as? Load.Ok)?.value?.find { it.id == driverId }
    Column(Modifier.fillMaxSize()) {
        driver?.let { DriverHeader(it) }
        TabRow(selectedTabIndex = tab, containerColor = MaterialTheme.colorScheme.surface, contentColor = OmbGreen) {
            Tab(tab == 0, onClick = { tab = 0 }, text = { Text(t("Inventory")) }, icon = { Icon(Icons.Filled.Inventory2, null) })
            Tab(tab == 1, onClick = { tab = 1 }, text = { Text(t("Shift")) }, icon = { Icon(Icons.Filled.History, null) })
        }
        when (tab) {
            0 -> DriverSheetView(api, driverId, canEdit = me.can(Perm.INVENTORY_APPROVE), canPair = me.can(Perm.DRIVERS_MANAGE), allDrivers = (drivers.state as? Load.Ok)?.value.orEmpty(), onPaired = { drivers.reload() })
            else -> DriverShiftContent(api, driverId, canManage = me.can(Perm.DRIVERS_MANAGE), onOpenOrder = onOpenOrder)
        }
    }
}

@Composable
private fun DriverHeader(d: Driver) {
    Row(Modifier.fillMaxWidth().background(driverColor(d.id).copy(alpha = 0.10f)).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        DriverAvatar(d.id, d.name, 44.dp, dimmed = d.employmentStatus != "ACTIVE")
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(d.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(
                (if (d.activeDeliveries > 0) tf("Delivering %s orders", d.activeDeliveries) else t("Free")) + (d.zones.takeIf { it.isNotEmpty() }?.let { " · " + it.joinToString(", ") { z -> z.name } } ?: ""),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** A cell being edited: which line, and its current count. */
private data class CellEdit(val row: SheetRow, val cell: SheetCell)

/**
 * The driver's stock sheet: one table per category (Flowers, Edibles, Concentrates, Vapes, Pre-rolls…) with the
 * sizes as columns, exactly like their spreadsheets. Tap a number to add or take packs. Owners can add products,
 * import the driver's Excel file and pair two drivers on one sheet.
 */
@Composable
fun DriverSheetView(api: OmbApi, pageDriverId: Int?, canEdit: Boolean, canPair: Boolean = false, allDrivers: List<Driver> = emptyList(), onPaired: () -> Unit = {}) {
    // Separate stock in a team: the page can show a teammate's stock too (chips at the top).
    var shownId by rememberSaveable(pageDriverId) { mutableStateOf(pageDriverId) }
    val driverId = shownId
    val loader = rememberLoader("sheet", driverId) { if (driverId == null) api.mySheet() else api.driverSheet(driverId) }
    var q by rememberSaveable { mutableStateOf("") }
    var section by rememberSaveable { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<CellEdit?>(null) }
    var adding by remember { mutableStateOf(false) }
    var pairing by remember { mutableStateOf(false) }
    var importPreview by remember { mutableStateOf<Pair<String, SheetImportResult>?>(null) }
    var showHistory by remember { mutableStateOf(false) }
    var linking by remember { mutableStateOf(false) }
    var undoing by remember { mutableStateOf<String?>(null) } // time of the read to undo, while asking
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun run(block: suspend () -> DriverSheet, done: String) {
        busy = true
        scope.launch {
            message = try { block(); loader.reload(); done } catch (e: Exception) { e.userMessage() }
            busy = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null || driverId == null) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            message = try {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error(t("This file could not be read."))
                if (bytes.size > 1_000_000) error(t("The file is too large (max 1 MB)."))
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                importPreview = b64 to api.sheetImport(driverId, UUID.randomUUID().toString(), SheetImportRequest(b64))
                null
            } catch (e: Exception) { e.userMessage() }
            busy = false
        }
    }

    LoadView(loader) { sheet ->
        val sections = sheet.sections.map { s -> s.copy(rows = s.rows.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }) }
            .filter { it.rows.isNotEmpty() && (section == null || it.title == section) }
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { SheetSummary(sheet, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
            if (canEdit && driverId != null) item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = { adding = true }, enabled = !busy, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.Add, null, Modifier.size(18.dp)); Text(" " + t("Add product"), maxLines = 1) }
                    OutlinedButton(onClick = { picker.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-excel", "application/octet-stream")) }, enabled = !busy, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Filled.UploadFile, null, Modifier.size(18.dp)); Text(" " + t("Import Excel"), maxLines = 1)
                    }
                }
            }
            if (canEdit && driverId != null) item {
                GoogleSheetCard(
                    sheet.googleSheet, busy, Modifier.padding(horizontal = 16.dp),
                    onLink = { linking = true },
                    onSync = {
                        busy = true
                        scope.launch {
                            message = try {
                                val r = api.syncGoogleSheet(driverId); loader.reload()
                                r.result?.let { sheetResultText(it) + if (it.status == "updated") "\n" + t("Pressed by mistake? Tap Undo last sync to put the stock back.") else "" }
                            } catch (e: Exception) { e.userMessage() }
                            busy = false
                        }
                    },
                    onUndo = { undoing = sheet.googleSheet?.undoAt },
                )
            } else if (sheet.googleSheet != null) item {
                Text(
                    t("This stock follows the driver's Google Sheet.") + (sheet.googleSheet.changedAt?.let { " · " + tf("updated %s", Fmt.dateTime(it)) } ?: ""),
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp),
                )
            }
            if (sheet.share.mode == "SEPARATE") item {
                val people = (listOf(SharePartner(sheet.driver.id, sheet.driver.name, sheet.holder.id, sheet.totals.packs)) + sheet.share.partners).sortedBy { it.id != pageDriverId }
                Column(Modifier.padding(horizontal = 16.dp)) {
                    Text(t("Separate stock, same team. Whose stock:"), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        people.forEach { p ->
                            FilterChip(selected = p.id == driverId, onClick = { if (pageDriverId != null) shownId = p.id }, label = { Text(tf("%s · %s packs", p.name, if (p.id == driverId) sheet.totals.packs else p.packs)) })
                        }
                    }
                }
            }
            if (canPair && pageDriverId != null && driverId == pageDriverId) item {
                ShareCard(sheet.share, onChange = { pairing = true })
            }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (sheet.sections.isNotEmpty()) item {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    StockLegend()
                    OutlinedTextField(q, { q = it }, placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Filled.Search, null) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FilterChip(section == null, onClick = { section = null }, label = { Text(t("All")) })
                        sheet.sections.forEach { s -> FilterChip(section == s.title, onClick = { section = if (section == s.title) null else s.title }, label = { Text("${t(s.title)} · ${s.rows.size}") }) }
                    }
                }
            }
            if (sheet.sections.isEmpty()) item {
                EmptyBox(if (canEdit) t("No stock yet. Add products or import the driver's Excel sheet.") else t("No stock on this sheet yet."))
            }
            items(sections, key = { it.title }) { s -> SheetTable(s, canEdit) { row, cell -> editing = CellEdit(row, cell) } }
            if (sheet.recent.isNotEmpty()) item {
                Column(Modifier.padding(horizontal = 16.dp)) {
                    TextButton(onClick = { showHistory = !showHistory }) { Icon(Icons.Filled.History, null, Modifier.size(18.dp)); Text(" " + if (showHistory) t("Hide recent changes") else t("Recent changes")) }
                    if (showHistory) sheet.recent.forEach { m ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                (if (m.delta > 0) "+" else "") + m.delta, fontWeight = FontWeight.Bold, color = if (m.delta >= 0) OmbGreen else OmbError,
                                modifier = Modifier.width(44.dp), textAlign = TextAlign.End,
                            )
                            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                Text(listOf(m.product, colLabel(m.size)).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                                Text(listOfNotNull(moveLabel(m.type), m.note, Fmt.dateTime(m.at)).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(32.dp)) }
        }

        editing?.let { e ->
            CellEditDialog(e, onDismiss = { editing = null },
                onAdjust = { delta -> editing = null; run({ api.sheetAdjust(driverId!!, UUID.randomUUID().toString(), SheetAdjust(e.row.wcProductId, e.cell.wcVariationId, delta)) }, tf("%s updated.", e.row.name)) },
                onSet = { qty -> editing = null; run({ api.sheetSet(driverId!!, UUID.randomUUID().toString(), SheetSet(e.row.wcProductId, e.cell.wcVariationId, qty)) }, tf("%s updated.", e.row.name)) },
                onRemove = { editing = null; run({ api.sheetRemove(driverId!!, UUID.randomUUID().toString(), SheetRemove(e.row.wcProductId, e.cell.wcVariationId)) }, tf("%s removed from the sheet.", e.row.name)) },
            )
        }
        if (adding && driverId != null) AddProductDialog(api, onDismiss = { adding = false }) { p, lines ->
            adding = false
            run({ api.sheetAdd(driverId, UUID.randomUUID().toString(), SheetAdd(p.wcProductId, lines)) }, tf("%s added.", p.name))
        }
        importPreview?.let { (b64, r) ->
            ImportPreviewDialog(r, onDismiss = { importPreview = null }) { replace ->
                importPreview = null
                busy = true
                scope.launch {
                    message = try {
                        val done = api.sheetImport(driverId!!, UUID.randomUUID().toString(), SheetImportRequest(b64, apply = true, replace = replace))
                        loader.reload()
                        tf("Imported %s lines from the sheet.", done.matched.size + done.custom.size)
                    } catch (e: Exception) { e.userMessage() }
                    busy = false
                }
            }
        }
        undoing?.let { at ->
            if (driverId != null) UndoSyncDialog(at, onDismiss = { undoing = null }) {
                undoing = null
                busy = true
                scope.launch {
                    message = try { val r = api.undoSheetSync(driverId); loader.reload(); tf("Undone: %s lines are back to before the read of %s.", r.undone, Fmt.dateTime(at)) } catch (e: Exception) { e.userMessage() }
                    busy = false
                }
            }
        }
        if (linking && driverId != null) GoogleSheetLinkDialog(sheet.googleSheet?.url, onDismiss = { linking = false }) { url ->
            linking = false
            busy = true
            scope.launch {
                message = try {
                    val r = api.linkGoogleSheet(driverId, GoogleSheetLinkRequest(url)); loader.reload()
                    r.result?.let { sheetResultText(it) } ?: t("Google Sheet unlinked. The stock stays as it is.")
                } catch (e: Exception) { e.userMessage() }
                busy = false
            }
        }
        if (pairing && pageDriverId != null) PairDialog(pageDriverId, sheet, allDrivers, onDismiss = { pairing = false }) { partner, mode ->
            pairing = false
            busy = true
            scope.launch {
                message = try {
                    api.updateDriver(pageDriverId, UpdateDriverRequest(shareStockWith = partner ?: 0, shareMode = mode)); loader.reload(); onPaired()
                    when {
                        partner == null -> t("This driver now has their own stock, not shared.")
                        mode == "SEPARATE" -> t("Team set: each keeps their own stock; deliveries use the teammate's stock when the driver has none.")
                        else -> t("Stock is now one shared stock for both.")
                    }
                } catch (e: Exception) { e.userMessage() }
                busy = false
            }
        }
    }
}

private fun sheetResultText(r: GoogleSheetResult): String = when (r.status) {
    "updated" -> tf("Read from Google Sheet: %s lines, %s changed.", r.lines, r.changed) + if (r.unmatched > 0) " " + tf("%s lines not recognised.", r.unmatched) else ""
    "unchanged" -> t("Google Sheet has not changed.")
    else -> r.error?.let { t(it) } ?: t("Could not read the sheet.")
}

/** The driver's Google Sheet: the app reads it every 30 minutes and follows it. */
@Composable
private fun GoogleSheetCard(g: GoogleSheetLink?, busy: Boolean, modifier: Modifier, onLink: () -> Unit, onSync: () -> Unit, onUndo: () -> Unit) {
    val uri = LocalUriHandler.current
    var showUnmatched by remember { mutableStateOf(false) }
    Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)), modifier = modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.TableChart, null, tint = OmbGreen, modifier = Modifier.size(22.dp))
                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                    Text(t("Google Sheet"), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    Text(
                        if (g == null) t("Not linked. Link the driver's sheet and the app follows it every 30 minutes.")
                        else listOfNotNull(
                            g.changedAt?.let { tf("updated %s", Fmt.dateTime(it)) },
                            g.checkedAt?.let { tf("checked %s", Fmt.dateTime(it)) },
                        ).joinToString(" · ").ifBlank { t("Waiting for the first read") },
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (g == null) FilledTonalButton(onClick = onLink, enabled = !busy) { Text(t("Link")) }
            }
            if (g != null) {
                g.error?.let { Text(t(it), color = OmbError, style = MaterialTheme.typography.bodySmall) }
                if (g.unmatched.isNotEmpty()) {
                    TextButton(onClick = { showUnmatched = !showUnmatched }, contentPadding = PaddingValues(0.dp)) {
                        Text(tf("%s lines not recognised", g.unmatched.size) + if (showUnmatched) " ▲" else " ▼", color = OmbWarn, style = MaterialTheme.typography.labelMedium)
                    }
                    if (showUnmatched) g.unmatched.forEach { u ->
                        Text("• " + listOf(u.product, u.size, u.value).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = onSync, enabled = !busy, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.Sync, null, Modifier.size(18.dp)); Text(" " + t("Sync now"), maxLines = 1) }
                    OutlinedButton(onClick = { runCatching { uri.openUri(g.url) } }, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.OpenInNew, null, Modifier.size(18.dp)); Text(" " + t("Open"), maxLines = 1) }
                    TextButton(onClick = onLink, enabled = !busy) { Text(t("Change")) }
                }
                g.undoAt?.let { at ->
                    OutlinedButton(onClick = onUndo, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.AutoMirrored.Filled.Undo, null, Modifier.size(18.dp), tint = OmbWarn)
                        Text(" " + tf("Undo last sync (%s)", Fmt.dateTime(at)), color = OmbWarn, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

@Composable
private fun GoogleSheetLinkDialog(current: String?, onDismiss: () -> Unit, onSave: (String?) -> Unit) {
    var url by remember { mutableStateOf(current ?: "") }
    val ok = url.contains("docs.google.com/spreadsheets/")
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Link Google Sheet")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(t("Paste the link of the driver's sheet. In Google Sheets: Share → General access → Anyone with the link → Viewer."), style = MaterialTheme.typography.bodySmall)
                Text(t("The sheet is the master: every 30 minutes, if the sheet changed, the app sets this stock to it. Products not in the sheet come off."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(url, { url = it.trim() }, placeholder = { Text("https://docs.google.com/spreadsheets/d/…") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton(onClick = { onSave(url) }, enabled = ok) { Text(t("Save and read now")) } },
        dismissButton = {
            Row {
                if (current != null) TextButton(onClick = { onSave(null) }) { Text(t("Unlink"), color = OmbError) }
                TextButton(onClick = onDismiss) { Text(t("Cancel")) }
            }
        },
    )
}

private fun moveLabel(type: String): String = t(
    when (type) {
        "ADD" -> "Added"
        "REMOVE" -> "Taken away"
        "COUNT" -> "Counted"
        "SALE" -> "Sold"
        "SALE_REVERSAL" -> "Sale undone"
        "CLEAR" -> "Removed from sheet"
        else -> type
    },
)

@Composable
private fun SheetSummary(sheet: DriverSheet, modifier: Modifier) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = SheetHeader), modifier = modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(t("Packs on hand"), color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelMedium)
                Text(sheet.totals.packs.toString(), color = Color.White, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
                Text(
                    tf("%s products", sheet.totals.products) + (sheet.updatedAt?.let { " · " + tf("updated %s", Fmt.dateTime(it)) } ?: ""),
                    color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelSmall,
                )
            }
            if (sheet.totals.low > 0) Surface(shape = RoundedCornerShape(12.dp), color = OmbWarn) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(sheet.totals.low.toString(), color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(t("empty / short"), color = Color.White, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

/**
 * One category as a list that fits a phone: each product on its own line (full name), with one chip per size it has
 * on the sheet ("¼ oz  6"). Sizes not on the sheet yet are behind "+ Size".
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SheetTable(s: SheetSection, canEdit: Boolean, onCell: (SheetRow, SheetCell) -> Unit) {
    val packs = s.rows.sumOf { r -> r.cells.filter { it.onSheet }.sumOf { maxOf(0, it.qty ?: 0) } }
    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column {
            Row(Modifier.fillMaxWidth().background(SheetHeader).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(t(s.title).uppercase(), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(tf("%s products · %s packs", s.rows.size, packs), color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
            s.rows.forEachIndexed { i, r ->
                if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                val on = r.cells.filter { it.onSheet }
                val off = r.cells.filter { !it.onSheet }
                var pickSize by remember { mutableStateOf(false) }
                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(r.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        val waiting = r.cells.sumOf { it.forOrders }
                        if (waiting > 0) Text(tf("%s in open orders", waiting), style = MaterialTheme.typography.labelSmall, color = OmbWarn, modifier = Modifier.padding(start = 8.dp))
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        on.forEach { c -> SizeChip(c, canEdit) { onCell(r, c) } }
                        if (canEdit && off.isNotEmpty()) Box {
                            Surface(
                                onClick = { if (off.size == 1) onCell(r, off[0]) else pickSize = true },
                                shape = RoundedCornerShape(10.dp), color = Color.Transparent,
                                border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                            ) {
                                Text(if (off.size == 1) "+ " + colLabel(off[0].option) else "+ " + t("Size"), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                            }
                            DropdownMenu(expanded = pickSize, onDismissRequest = { pickSize = false }) {
                                off.forEach { c -> DropdownMenuItem(text = { Text(colLabel(c.option)) }, onClick = { pickSize = false; onCell(r, c) }) }
                            }
                        }
                        if (on.isEmpty() && !canEdit) Text("–", color = MaterialTheme.colorScheme.outline)
                    }
                }
            }
        }
    }
}

/** One size of a product: size label and the packs left, coloured green / amber (needed by orders) / red (none). */
@Composable
private fun SizeChip(c: SheetCell, canEdit: Boolean, onClick: () -> Unit) {
    val qty = c.qty ?: 0
    val (bg, fg) = StockColors.of(qty, c.forOrders)
    Surface(onClick = onClick, enabled = canEdit, shape = RoundedCornerShape(10.dp), color = bg) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(colLabel(c.option), style = MaterialTheme.typography.labelMedium, color = fg.copy(alpha = 0.85f))
            Text("  $qty", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = fg)
            if (c.forOrders > 0) Text("  " + tf("%s in orders", c.forOrders), style = MaterialTheme.typography.labelSmall, color = fg)
        }
    }
}

@Composable
private fun CellEditDialog(e: CellEdit, onDismiss: () -> Unit, onAdjust: (Int) -> Unit, onSet: (Int) -> Unit, onRemove: () -> Unit) {
    val current = e.cell.qty ?: 0
    var delta by remember { mutableIntStateOf(0) }
    var exact by remember { mutableStateOf("") }
    val exactN = exact.toIntOrNull()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(e.row.name, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                Text(colLabel(e.cell.option), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(current.toString(), style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
                    if (delta != 0 && exactN == null) Text(
                        "  →  ${current + delta}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
                        color = if (delta > 0) OmbGreen else OmbError,
                    )
                }
                if (e.cell.forOrders > 0) Text(tf("%s packs are in open orders", e.cell.forOrders), style = MaterialTheme.typography.labelSmall, color = OmbWarn)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(-5, -1, 1, 5).forEach { step ->
                        val enabled = current + delta + step >= 0
                        Surface(
                            onClick = { delta += step; exact = "" }, enabled = enabled, shape = RoundedCornerShape(12.dp),
                            color = (if (step > 0) OmbGreen else OmbError).copy(alpha = if (enabled) 0.14f else 0.05f), modifier = Modifier.size(width = 56.dp, height = 48.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(if (step > 0) Icons.Filled.Add else Icons.Filled.Remove, null, Modifier.size(16.dp), tint = if (step > 0) OmbGreen else OmbError)
                                    Text(kotlin.math.abs(step).toString(), fontWeight = FontWeight.Bold, color = if (step > 0) OmbGreen else OmbError)
                                }
                            }
                        }
                    }
                }
                OutlinedTextField(
                    exact, { v -> exact = v.filter { it.isDigit() }.take(5); if (exact.isNotEmpty()) delta = 0 },
                    label = { Text(t("Or set the exact count")) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
                )
                if (e.cell.onSheet) TextButton(onClick = onRemove) { Text(t("Remove this size from the sheet"), color = OmbError) }
            }
        },
        confirmButton = {
            TextButton(enabled = exactN != null || delta != 0, onClick = { if (exactN != null) onSet(exactN) else onAdjust(delta) }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun AddProductDialog(api: OmbApi, onDismiss: () -> Unit, onAdd: (CatalogProduct, List<SheetAddLine>) -> Unit) {
    val catalog = rememberLoader("sheet-catalog") { api.sheetCatalog().items }
    var q by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<CatalogProduct?>(null) }
    val counts = remember { mutableStateMapOf<Int, String>() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(picked?.name ?: t("Add product")) },
        text = {
            Column(Modifier.heightIn(max = 480.dp)) {
                val p = picked
                if (p == null) {
                    OutlinedTextField(q, { q = it }, placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Filled.Search, null) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    LoadView(catalog) { list ->
                        val shown = list.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }.take(60)
                        Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 6.dp)) {
                            var lastSection: String? = null
                            shown.sortedWith(compareBy({ it.section }, { it.name })).forEach { c ->
                                if (c.section != lastSection) { lastSection = c.section; Text(t(c.section).uppercase(), style = MaterialTheme.typography.labelSmall, color = OmbGreen, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp, bottom = 2.dp)) }
                                Surface(onClick = { picked = c; counts.clear() }, shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f), modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                                    Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                                        Text(c.name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                        if (c.sizes.isNotEmpty()) Text(c.sizes.joinToString("  ·  ") { colLabel(it.option) }, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Text(t("How many packs of each size does the driver take?"), style = MaterialTheme.typography.bodySmall)
                    val sizes = p.sizes.ifEmpty { listOf(com.omybuds.manager.data.api.CatalogSize(0, t("Quantity"))) }
                    sizes.forEach { s ->
                        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(colLabel(s.option), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                            Stepper(counts[s.wcVariationId]?.toIntOrNull() ?: 0) { counts[s.wcVariationId] = it.toString() }
                        }
                    }
                    TextButton(onClick = { picked = null }) { Text(t("Choose another product")) }
                }
            }
        },
        confirmButton = {
            val p = picked
            val lines = p?.let { (it.sizes.map { s -> s.wcVariationId }.ifEmpty { listOf(0) }).mapNotNull { v -> counts[v]?.toIntOrNull()?.takeIf { n -> n > 0 }?.let { n -> SheetAddLine(v, n) } } }.orEmpty()
            TextButton(enabled = p != null && lines.isNotEmpty(), onClick = { onAdd(p!!, lines) }) { Text(t("Add to sheet")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun Stepper(value: Int, onChange: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Surface(onClick = { if (value > 0) onChange(value - 1) }, shape = CircleShape, color = OmbError.copy(alpha = 0.12f), modifier = Modifier.size(36.dp)) {
            Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Remove, t("Less"), tint = OmbError, modifier = Modifier.size(18.dp)) }
        }
        Text(value.toString(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.width(44.dp))
        Surface(onClick = { onChange(value + 1) }, shape = CircleShape, color = OmbGreen.copy(alpha = 0.14f), modifier = Modifier.size(36.dp)) {
            Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Add, t("More"), tint = OmbGreen, modifier = Modifier.size(18.dp)) }
        }
    }
}

@Composable
private fun ImportPreviewDialog(r: SheetImportResult, onDismiss: () -> Unit, onApply: (Boolean) -> Unit) {
    var replace by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Import from Excel")) },
        text = {
            Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(tf("%s website products, %s other items.", r.matched.size, r.custom.size), fontWeight = FontWeight.SemiBold)
                Text(t("Recognised lines get the count from the file. Check the list before importing."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                r.matched.forEach { m ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(m.productName + if (m.option.isNotBlank()) " · " + colLabel(m.option) else "", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                            if (m.from.any { !it.equals(m.productName, ignoreCase = true) }) Text(tf("in file: %s", m.from.joinToString(", ")), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Text(if (m.current != m.quantity) "${m.current} → ${m.quantity}" else m.quantity.toString(), fontWeight = FontWeight.Bold, color = if (m.current != m.quantity) OmbGreen else MaterialTheme.colorScheme.onSurface)
                    }
                }
                if (r.custom.isNotEmpty()) {
                    HorizontalDivider(Modifier.padding(vertical = 6.dp))
                    Text(t("Other items (not on the website), counted in pieces"), fontWeight = FontWeight.SemiBold)
                    r.custom.forEach { c ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(c.name + if (c.size.isNotBlank()) " · " + colLabel(c.size) else "", style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                            Text(c.quantity.toString(), fontWeight = FontWeight.Bold)
                        }
                    }
                }
                if (r.unmatched.isNotEmpty()) {
                    HorizontalDivider(Modifier.padding(vertical = 6.dp))
                    Text(t("Not recognised (add them by hand if needed)"), fontWeight = FontWeight.SemiBold, color = OmbWarn)
                    r.unmatched.forEach { u ->
                        Text("• ${u.product} · ${u.size}: ${u.value}  (${t(u.reason)})", style = MaterialTheme.typography.labelSmall)
                    }
                }
                Row(Modifier.fillMaxWidth().clickable { replace = !replace }.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(replace, { replace = it })
                    Text(t("Replace the whole sheet (remove products not in the file)"), style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = { TextButton(enabled = r.matched.isNotEmpty() || r.custom.isNotEmpty(), onClick = { onApply(replace) }) { Text(tf("Import %s lines", r.matched.size + r.custom.size)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun PairDialog(driverId: Int, sheet: DriverSheet, all: List<Driver>, onDismiss: () -> Unit, onPick: (Int?, String?) -> Unit) {
    val me = all.find { it.id == driverId }
    var partner by remember { mutableStateOf(sheet.share.partners.firstOrNull()?.id) }
    var mode by remember { mutableStateOf(if (sheet.share.mode == "SEPARATE") "SEPARATE" else "MERGED") }
    val others = all.filter { it.id != driverId && it.employmentStatus != "TERMINATED" }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Share stock: %s", me?.name ?: sheet.driver.name)) },
        text = {
            Column(Modifier.heightIn(max = 520.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(t("1. Work together with"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(partner == null, onClick = { partner = null }, label = { Text(t("Nobody")) })
                    others.forEach { d -> FilterChip(partner == d.id, onClick = { partner = d.id }, label = { Text(d.name) }) }
                }
                if (partner != null) {
                    val pn = others.find { it.id == partner }?.name ?: ""
                    Text(t("2. How they share"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp))
                    ModeOption(
                        selected = mode == "MERGED", title = t("One shared stock"),
                        body = tf("%s and %s use one stock sheet. Every delivery by either of them comes off it. Use it when they carry one bag together.", me?.name ?: "", pn),
                    ) { mode = "MERGED" }
                    ModeOption(
                        selected = mode == "SEPARATE", title = t("Keep separate stock"),
                        body = tf("Each keeps their own stock (and Google Sheet), shown separately. A delivery comes off the driver's own stock; if they don't have that product, off %s's.", pn),
                    ) { mode = "SEPARATE" }
                } else {
                    Text(t("The driver uses their own stock only."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        confirmButton = { TextButton(onClick = { onPick(partner, if (partner == null) null else mode) }) { Text(t("Save")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun ModeOption(selected: Boolean, title: String, body: String, onClick: () -> Unit) {
    Surface(
        onClick = onClick, shape = RoundedCornerShape(12.dp),
        color = if (selected) OmbGreen.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
        border = if (selected) androidx.compose.foundation.BorderStroke(1.5.dp, OmbGreen) else null,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp)) {
            Text((if (selected) "● " else "○ ") + title, fontWeight = FontWeight.Bold, color = if (selected) OmbGreen else MaterialTheme.colorScheme.onSurface)
            Text(body, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 2.dp))
        }
    }
}

/** How this driver shares stock, in plain words, with a button to change it. */
@Composable
private fun ShareCard(share: StockShare, onChange: () -> Unit) {
    val names = share.partners.joinToString(", ") { it.name }
    val (title, body) = when (share.mode) {
        "MERGED" -> tf("One shared stock with %s", names) to t("Both use this one stock. Every delivery by either of them comes off it.")
        "SEPARATE" -> tf("Same team as %s, separate stock", names) to t("Each keeps their own stock. A delivery comes off the driver's own stock first, then the teammate's.")
        else -> t("Own stock (not shared)") to t("Tap Change to share with another driver.")
    }
    Surface(onClick = onChange, shape = RoundedCornerShape(14.dp), color = if (share.mode == "NONE") MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f) else OmbGreen.copy(alpha = 0.1f), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Group, null, tint = OmbGreen, modifier = Modifier.size(22.dp))
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                Text(body, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(t("Change"), color = OmbGreen, style = MaterialTheme.typography.labelLarge)
        }
    }
}

/** Asks before putting the driver's stock back to how it was before the last Google Sheet read. */
@Composable
internal fun UndoSyncDialog(at: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.AutoMirrored.Filled.Undo, null, tint = OmbWarn) },
        title = { Text(t("Undo last sync?")) },
        text = {
            Text(
                tf("The stock goes back to how it was before the Google Sheet read of %s. Deliveries since then stay taken.", Fmt.dateTime(at)) + "\n\n" +
                    t("The app reads the sheet again only after the driver changes it."),
            )
        },
        confirmButton = { Button(onClick = onConfirm, colors = ButtonDefaults.buttonColors(containerColor = OmbWarn)) { Text(t("Undo")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
