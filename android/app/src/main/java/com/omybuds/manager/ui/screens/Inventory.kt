package com.omybuds.manager.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StockAmountRequest
import com.omybuds.manager.data.api.StockBlock
import com.omybuds.manager.data.api.StockOverview
import com.omybuds.manager.data.api.StockProduct
import com.omybuds.manager.data.api.StockSettingsRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.api.WebStatusRequest
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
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
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.UUID

private const val GRAMS_PER_OZ = 28

private enum class StockAction { RECEIVE, COUNT, ALERT, ADD, REMOVE }

@Composable
fun InventoryScreen(api: OmbApi, me: Me, onMessageOrders: () -> Unit = {}, onOpenDriver: (Int) -> Unit = {}, onUpdateStock: () -> Unit = {}, onHelp: () -> Unit = {}) {
    // Drivers' stock is back (Paul, 2026-12-18): each driver's Google Sheet is read into the app and their deliveries
    // come off it; lines not on their sheet come off the main stock.
    var view by rememberSaveable { mutableStateOf(0) }
    Column(Modifier.fillMaxSize()) {
        androidx.compose.material3.TabRow(selectedTabIndex = view, containerColor = MaterialTheme.colorScheme.surface) {
            androidx.compose.material3.Tab(view == 0, onClick = { view = 0 }, text = { Text(t("Drivers' stock"), fontWeight = FontWeight.SemiBold) })
            androidx.compose.material3.Tab(view == 1, onClick = { view = 1 }, text = { Text(t("Main stock"), fontWeight = FontWeight.SemiBold) })
        }
        if (view == 0) DriversStockView(api, me.can(Perm.INVENTORY_APPROVE), onOpenDriver) else MainStock(api, me, onUpdateStock, onHelp)
    }
}

@Composable
private fun MainStock(api: OmbApi, me: Me, onUpdateStock: () -> Unit, onHelp: () -> Unit) {
    var filter by rememberSaveable { mutableStateOf("all") }
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    val loader = rememberLoader(filter, submitted) { api.stockProducts(submitted.ifBlank { null }, filter) }
    var action by remember { mutableStateOf<Triple<StockAction, StockProduct, StockBlock>?>(null) }
    var webChange by remember { mutableStateOf<WebChange?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val canEdit = me.can(Perm.INVENTORY_APPROVE)

    Column(Modifier.fillMaxSize()) {
        LoadView(loader) { data ->
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { Spacer(Modifier.height(4.dp)) }
                item { SummaryRow(data, filter) { filter = it } }
                if (canEdit) item { StockUpdateCard(onUpdateStock, onHelp, Modifier.padding(horizontal = 16.dp)) }
                if (canEdit) item { StockExcelBar(api, onApplied = { message = it; loader.reload() }, modifier = Modifier.padding(horizontal = 16.dp)) }
                item {
                    OutlinedTextField(
                        query, { query = it }, singleLine = true, placeholder = { Text(t("Search product")) },
                        leadingIcon = { Icon(Icons.Default.Search, null) },
                        trailingIcon = { IconButton(onClick = { loader.reload() }) { Icon(Icons.Default.Refresh, t("Refresh")) } },
                        shape = RoundedCornerShape(14.dp),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }),
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                    )
                }
                message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
                if (data.products.isEmpty()) item { EmptyBox(t("No products")) }
                items(data.products, key = { it.wcProductId }) { p ->
                    ProductStockCard(p, canEdit, onWeb = { v, label, st -> webChange = WebChange(p, v, label, st) }) { a, b -> action = Triple(a, p, b) }
                }
                item { Spacer(Modifier.height(16.dp)) }
            }
        }
    }

    webChange?.let { w ->
        AlertDialog(
            onDismissRequest = { webChange = null },
            title = { Text(if (w.status == "outofstock") t("Show as out of stock on the website?") else t("Show as in stock on the website?")) },
            text = { Text(w.product.name + " · " + w.label + "\n\n" + t("Only the In stock / Out of stock label changes on the website. Quantities stay in the app.")) },
            confirmButton = {
                TextButton(onClick = {
                    webChange = null
                    scope.launch {
                        message = try {
                            val r = api.setWebsiteStatus(WebStatusRequest(w.product.wcProductId, w.variationId, w.status))
                            loader.reload()
                            if (r.pending == 0) (if (w.status == "outofstock") t("Done: shown as out of stock on the website.") else t("Done: shown as in stock on the website."))
                            else t("Saved. The website is busy; the app keeps trying and updates it within a few minutes.")
                        } catch (e: Exception) { e.userMessage() }
                    }
                }) { Text(t("Confirm")) }
            },
            dismissButton = { TextButton(onClick = { webChange = null }) { Text(t("Cancel")) } },
        )
    }
    action?.let { (kind, product, block) ->
        StockAmountDialog(kind, product, block, onDismiss = { action = null }) { req ->
            action = null
            scope.launch {
                message = try {
                    when (kind) {
                        StockAction.RECEIVE -> api.receiveStock(block.itemId, UUID.randomUUID().toString(), req)
                        StockAction.COUNT -> api.countStock(block.itemId, UUID.randomUUID().toString(), req)
                        StockAction.ALERT -> api.stockAlertLevel(block.itemId, req)
                        StockAction.ADD, StockAction.REMOVE -> api.adjustStock(block.itemId, UUID.randomUUID().toString(), com.omybuds.manager.data.api.StockAdjustRequest(req.amount, req.unit, if (kind == StockAction.ADD) "add" else "remove", req.note))
                    }
                    loader.reload()
                    when (kind) {
                        StockAction.RECEIVE -> tf("Stock added to %s.", product.name)
                        StockAction.COUNT -> tf("Count saved for %s.", product.name)
                        StockAction.ALERT -> t("Low-stock alert level saved.")
                        StockAction.ADD -> tf("Added to %s.", product.name)
                        StockAction.REMOVE -> tf("Taken away from %s.", product.name)
                    }
                } catch (e: Exception) { e.userMessage() }
            }
        }
    }
}

@Composable
private fun SummaryRow(data: StockOverview, filter: String, onFilter: (String) -> Unit) {
    val s = data.summary
    Column(Modifier.padding(horizontal = 16.dp)) {
        if (s.stockValue != null) {
            Card(colors = CardDefaults.cardColors(containerColor = OmbGreen), shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Inventory2, null, tint = OmbAccent, modifier = Modifier.size(32.dp))
                    Column(Modifier.padding(start = 12.dp)) {
                        Text(t("Stock value at purchase price"), color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.labelMedium)
                        Text(Fmt.money(s.stockValue), color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterTile(t("All"), s.products.toString(), OmbGreen, filter == "all", Modifier.weight(1f)) { onFilter("all") }
            FilterTile(t("Not counted"), s.uncounted.toString(), Color(0xFF5F6B66), filter == "uncounted", Modifier.weight(1f)) { onFilter("uncounted") }
            FilterTile(t("Low"), s.low.toString(), OmbWarn, filter == "low", Modifier.weight(1f)) { onFilter("low") }
            FilterTile(t("Out"), s.out.toString(), OmbError, filter == "out", Modifier.weight(1f)) { onFilter("out") }
        }
    }
}

@Composable
private fun FilterTile(label: String, value: String, color: Color, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Surface(
        onClick = onClick, shape = RoundedCornerShape(14.dp), modifier = modifier,
        color = if (selected) color.copy(alpha = 0.16f) else MaterialTheme.colorScheme.surface,
        border = if (selected) androidx.compose.foundation.BorderStroke(1.5.dp, color) else null,
    ) {
        Column(Modifier.padding(vertical = 10.dp, horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = color, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}


private data class WebChange(val product: StockProduct, val variationId: Int?, val label: String, val status: String)

@Composable
private fun ProductStockCard(p: StockProduct, canEdit: Boolean, onWeb: (Int?, String, String) -> Unit, onAction: (StockAction, StockBlock) -> Unit) {
    Card(Modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
                    if (p.imageUrl != null) AsyncImage(model = p.imageUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    else Icon(Icons.Default.Inventory2, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text(p.name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(if (p.kind == "WEIGHT") t("By weight · sizes share one stock") else if (p.stocks.firstOrNull()?.label == "All strains") t("Pieces · strains share one stock") else t("Pieces"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            p.stocks.forEachIndexed { i, b ->
                if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                StockBlockView(p, b, canEdit, onAction)
            }
            // Website In stock / Out of stock: folded away until needed.
            val anyOutWeb = if (p.variations.isEmpty()) p.websiteStatus == "outofstock" else p.variations.any { it.websiteStatus == "outofstock" }
            var webOpen by remember { mutableStateOf(false) }
            Surface(onClick = { webOpen = !webOpen }, shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f), modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
                Row(Modifier.padding(horizontal = 10.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(if (anyOutWeb) OmbError else OmbAccent))
                    Text("  " + if (anyOutWeb) t("Website: some sizes out of stock") else t("Website: in stock"), style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                    Text(if (webOpen) "▲" else "▼", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (webOpen) {
            if (p.variations.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        p.variations.forEach { v ->
                            val inStock = v.websiteStatus != "outofstock"
                            Surface(
                                shape = RoundedCornerShape(10.dp), color = if (inStock) MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f) else OmbError.copy(alpha = 0.10f),
                                modifier = if (canEdit) Modifier.clickable { onWeb(v.wcVariationId, v.option, if (inStock) "outofstock" else "instock") } else Modifier,
                            ) {
                                Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                                    Text(v.option, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                                    Text(Fmt.money(v.price) + (v.piecesLeft?.let { " · " + tf("%s left", it) } ?: ""), style = MaterialTheme.typography.labelSmall)
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(Modifier.size(7.dp).clip(CircleShape).background(if (inStock) OmbAccent else OmbError))
                                        Text(" " + if (inStock) t("Web: in stock") else t("Web: out of stock"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                    }
                }
                // Website shows only In stock / Out of stock, set by the owner here (quantities stay in the app).
                if (canEdit) {
                    val anyOut = if (p.variations.isEmpty()) p.websiteStatus == "outofstock" else p.variations.any { it.websiteStatus == "outofstock" }
                    val allOut = if (p.variations.isEmpty()) p.websiteStatus == "outofstock" else p.variations.all { it.websiteStatus == "outofstock" }
                    Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            if (allOut) t("Website: out of stock") else if (anyOut) t("Website: some sizes out of stock") else t("Website: in stock"),
                            style = MaterialTheme.typography.labelMedium, color = if (anyOut) OmbError else OmbGreen, modifier = Modifier.weight(1f),
                        )
                        if (!allOut) OutlinedButton(onClick = { onWeb(null, t("all sizes"), "outofstock") }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp)) { Text(t("Set out of stock"), style = MaterialTheme.typography.labelMedium) }
                        if (anyOut) FilledTonalButton(onClick = { onWeb(null, t("all sizes"), "instock") }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp)) { Text(t("Set in stock"), style = MaterialTheme.typography.labelMedium) }
                    }
                    if (p.variations.isNotEmpty()) Text(t("Tap a size to switch only that size."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun StockBlockView(p: StockProduct, b: StockBlock, canEdit: Boolean, onAction: (StockAction, StockBlock) -> Unit) {
    val grams = b.unit == "g"
    val unitLabel = if (grams) "g" else t("pcs")
    Column(Modifier.padding(top = 10.dp)) {
        if (p.stocks.size > 1 || p.kind != "WEIGHT") Text(if (b.label == "All strains" || b.label == "All sizes") t(b.label) else b.label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!b.counted) {
            Text(t("Not counted yet"), style = MaterialTheme.typography.titleMedium, color = Color(0xFF5F6B66), fontWeight = FontWeight.SemiBold)
            Text(t("Tap Count to enter how much you have now."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            val color = when (b.alert) { "OUT" -> OmbError; "LOW" -> OmbWarn; else -> OmbGreen }
            Row(verticalAlignment = Alignment.Bottom) {
                Text("${b.available} $unitLabel", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = color)
                if (grams) Text("  ≈ ${ozOf(b.available)} oz", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 3.dp))
                Spacer(Modifier.weight(1f))
                b.alert?.let { AlertBadge(it) }
            }
            Text(tf("On hand %s · in open orders %s", "${b.onHand} $unitLabel", "${b.reserved} $unitLabel"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val level = b.lowStockThreshold.toBigDecimalOrNull()?.toFloat() ?: 0f
            val avail = b.available.toBigDecimalOrNull()?.toFloat() ?: 0f
            if (level > 0f) {
                LinearProgressIndicator(progress = { (avail / (level * 4f)).coerceIn(0f, 1f) }, color = color, trackColor = color.copy(alpha = 0.15f), modifier = Modifier.fillMaxWidth().padding(top = 6.dp).height(6.dp).clip(RoundedCornerShape(3.dp)))
            }
        }
        if (b.costPerUnit != null) {
            Text(
                (if (grams) tf("Purchase price %s / oz · %s / g", Fmt.money(b.costPerOz), Fmt.money(b.costPerUnit)) else tf("Purchase price %s / piece", Fmt.money(b.costPerUnit))) +
                    (b.stockValue?.let { " · " + tf("value %s", Fmt.money(it)) } ?: ""),
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp),
            )
        } else if (canEdit) Text(t("No purchase price yet: add it when you receive stock."), style = MaterialTheme.typography.bodySmall, color = OmbWarn, modifier = Modifier.padding(top = 4.dp))
        // Quick − / + , then receive (with purchase price), count and alert level.
        if (canEdit) Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            QuickButton(false, enabled = b.counted && (b.onHand.toBigDecimalOrNull()?.signum() ?: 0) > 0) { onAction(StockAction.REMOVE, b) }
            QuickButton(true) { onAction(StockAction.ADD, b) }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { onAction(StockAction.RECEIVE, b) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp)) { Text(t("Receive")) }
            TextButton(onClick = { onAction(StockAction.COUNT, b) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp)) { Text(t("Count")) }
            IconButton(onClick = { onAction(StockAction.ALERT, b) }) { Icon(Icons.Default.NotificationsActive, t("Alert level"), tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

@Composable
private fun QuickButton(add: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    val color = if (add) OmbGreen else OmbError
    Surface(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(12.dp), color = color.copy(alpha = if (enabled) 0.12f else 0.04f), modifier = Modifier.size(width = 52.dp, height = 40.dp)) {
        Box(contentAlignment = Alignment.Center) { Icon(if (add) Icons.Default.Add else Icons.Default.Remove, if (add) t("Add") else t("Take away"), tint = if (enabled) color else Color.Gray) }
    }
}

@Composable
private fun AlertBadge(alert: String) {
    val (label, color) = when (alert) { "OUT" -> t("Out of stock") to OmbError; "LOW" -> t("Low") to OmbWarn; else -> alert to Color.Gray }
    Surface(shape = RoundedCornerShape(50), color = color.copy(alpha = 0.15f)) {
        Text(label, color = color, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
    }
}

private fun ozOf(grams: String): String = grams.toBigDecimalOrNull()?.divide(BigDecimal(GRAMS_PER_OZ), 2, RoundingMode.HALF_UP)?.stripTrailingZeros()?.toPlainString() ?: "—"

@Composable
private fun StockAmountDialog(kind: StockAction, p: StockProduct, b: StockBlock, onDismiss: () -> Unit, onSubmit: (StockAmountRequest) -> Unit) {
    val grams = b.unit == "g"
    var unit by remember { mutableStateOf(if (grams) (if (kind == StockAction.RECEIVE) "oz" else "g") else "unit") }
    val quick = kind == StockAction.ADD || kind == StockAction.REMOVE
    var amount by remember { mutableStateOf(if (quick && !grams) "1" else "") }
    var cost by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    val value = amount.replace(',', '.').toBigDecimalOrNull()
    val costValue = cost.replace(',', '.').toBigDecimalOrNull()
    val valid = value != null && (if (kind == StockAction.RECEIVE || quick) value.signum() > 0 else value.signum() >= 0) && (cost.isBlank() || costValue != null)
    val unitLabel = when (unit) { "g" -> "g"; "oz" -> "oz"; else -> t("pcs") }
    val title = when (kind) { StockAction.RECEIVE -> t("Receive stock"); StockAction.COUNT -> t("Stock count"); StockAction.ALERT -> t("Low-stock alert"); StockAction.ADD -> t("Add stock"); StockAction.REMOVE -> t("Take away stock") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Column { Text(title); Text(p.name + if (p.stocks.size > 1) " · ${b.label}" else "", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) } },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    when (kind) {
                        StockAction.RECEIVE -> t("How much arrived? It is added to the current stock.")
                        StockAction.COUNT -> tf("How much is on the shelf now? Current: %s", if (b.counted) "${b.onHand} ${if (grams) "g" else t("pcs")}" else t("not counted"))
                        StockAction.ALERT -> t("Warn me when the available stock falls to this amount.")
                        StockAction.ADD -> tf("Now: %s. How much to add?", "${b.onHand} ${if (grams) "g" else t("pcs")}")
                        StockAction.REMOVE -> tf("Now: %s. How much to take away?", "${b.onHand} ${if (grams) "g" else t("pcs")}")
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
                if (grams) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = unit == "oz", onClick = { unit = "oz" }, label = { Text(t("Ounces (oz)")) })
                    FilterChip(selected = unit == "g", onClick = { unit = "g" }, label = { Text(t("Grams (g)")) })
                }
                // One-tap amounts: packs for pieces, common weights for flower.
                if (quick) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (if (grams) listOf("3.5" to "g", "7" to "g", "14" to "g", "28" to "g", "1" to "oz") else listOf("1" to "unit", "2" to "unit", "5" to "unit", "10" to "unit")).forEach { (a, u) ->
                        FilterChip(selected = amount == a && unit == u, onClick = { amount = a; unit = u }, label = { Text(if (u == "unit") a else "$a $u") })
                    }
                }
                OutlinedTextField(amount, { amount = it.filter { c -> c.isDigit() || c == '.' || c == ',' }.take(9) }, singleLine = true,
                    label = { Text(tf("Amount (%s)", unitLabel)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                if (grams && value != null) Text(
                    if (unit == "oz") "= ${value.multiply(BigDecimal(GRAMS_PER_OZ)).stripTrailingZeros().toPlainString()} g"
                    else "= ${value.divide(BigDecimal(GRAMS_PER_OZ), 2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()} oz",
                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (kind == StockAction.RECEIVE) {
                    OutlinedTextField(cost, { cost = it.filter { c -> c.isDigit() || c == '.' || c == ',' }.take(10) }, singleLine = true,
                        label = { Text(tf("Purchase price per %s (optional)", unitLabel)) }, prefix = { Text("$") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                    if (value != null && costValue != null) Text(tf("Total cost %s", Fmt.money(value.multiply(costValue).setScale(2, RoundingMode.HALF_UP).toPlainString())), style = MaterialTheme.typography.labelMedium)
                }
                if (kind != StockAction.ALERT && !quick) OutlinedTextField(note, { note = it.take(255) }, label = { Text(t("Note (optional)")) }, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = {
            TextButton(enabled = valid, onClick = {
                onSubmit(StockAmountRequest(value!!.toDouble(), unit, costValue?.setScale(4, RoundingMode.HALF_UP)?.toPlainString()?.takeIf { kind == StockAction.RECEIVE }, note.ifBlank { null }))
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
