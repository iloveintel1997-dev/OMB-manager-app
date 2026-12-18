package com.omybuds.manager.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Assessment
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import com.omybuds.manager.data.api.DailyDriver
import com.omybuds.manager.data.api.DailyProduct
import com.omybuds.manager.data.api.DailySnapshot
import com.omybuds.manager.data.api.DailyStockRow
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.DriverAvatar
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

private val OutRed = Color(0xFFC62828)
private val LowOrange = Color(0xFFF57C00)

/** Grams shown in ounces (flower is counted in oz), pieces as whole numbers. */
internal fun stockQty(unit: String, v: Double): String {
    if (unit != "g") return if (v % 1.0 == 0.0) v.toLong().toString() else "%.1f".format(v)
    val oz = v / 28.0
    return "%.2f".format(oz).trimEnd('0').trimEnd('.', ',').ifEmpty { "0" } + " oz"
}

private fun statusColor(s: String) = when (s) { "OUT" -> OutRed; "LOW" -> LowOrange; else -> OmbGreen }

/**
 * Dashboard → "Daily report" (Paul, 2026-12-17/18): shown first on the Dashboard, in the brand green so it is not
 * missed. One block per driver: orders, money and what they handed out, to check against each driver. Rebuilt every
 * night at the report time (about 10 PM Toronto) and whenever an admin taps ↻. Hidden for staff who may not see it.
 */
@Composable
fun DailyReportCard(api: OmbApi, onOpen: (String) -> Unit) {
    var snap by remember { mutableStateOf<DailySnapshot?>(null) }
    var hidden by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        try { snap = api.dailyDashboard() } catch (e: Exception) { hidden = true }
    }
    if (hidden) return
    val onGreen = Color.White
    Card(shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), elevation = CardDefaults.cardElevation(3.dp), modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(38.dp).background(Color.White.copy(alpha = 0.18f), CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.Assessment, null, tint = onGreen, modifier = Modifier.size(22.dp))
                }
                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                    val s = snap
                    Text(t("Daily report") + " · " + (if (s == null || s.date == s.today) t("Today") else s.date), fontWeight = FontWeight.Bold, color = onGreen, style = MaterialTheme.typography.titleMedium)
                    Text(
                        if (s == null) t("Loading…") else tf("Updated %s", Fmt.dateTime(s.builtAt)) + if (s.scheduled) " · " + t("automatic") else "",
                        style = MaterialTheme.typography.labelSmall, color = onGreen.copy(alpha = 0.8f),
                    )
                }
                if (busy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = onGreen)
                else IconButton(onClick = {
                    busy = true
                    scope.launch {
                        try { snap = api.refreshDaily(); error = null } catch (e: Exception) { error = e.userMessage() }
                        busy = false
                    }
                }) { Icon(Icons.Default.Refresh, t("Update now"), tint = onGreen) }
            }
            error?.let { Text(it, color = Color(0xFFFFCDD2), style = MaterialTheme.typography.labelSmall) }
            val s = snap ?: return@Column
            if (s.date != s.today) Text(t("This is an older report. Tap ↻ to update it for today."), style = MaterialTheme.typography.labelSmall, color = Color(0xFFFFE082), modifier = Modifier.padding(top = 4.dp))
            Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.Bottom) {
                Text(Fmt.money(s.totals.total), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = onGreen)
                Text("  " + tf("%s delivered", s.totals.delivered) + if (s.totals.failed > 0) " · " + tf("%s failed", s.totals.failed) else "", style = MaterialTheme.typography.labelMedium, color = onGreen, modifier = Modifier.padding(bottom = 4.dp))
            }
            Text(tf("Cash %s · EMT %s", Fmt.money(s.totals.cash), Fmt.money(s.totals.emt)), style = MaterialTheme.typography.bodySmall, color = onGreen.copy(alpha = 0.9f))
            if (s.drivers.isEmpty()) Text(t("No deliveries on this day."), color = onGreen.copy(alpha = 0.9f), modifier = Modifier.padding(top = 10.dp))
            // One white block per driver, so each driver can be checked on their own.
            s.drivers.forEach { d ->
                Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                        DriverDayRow(d)
                        d.items.take(6).forEach { ProductDayRow(it) }
                        if (d.items.size > 6) Text(tf("+ %s more items", d.items.size - 6), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(tf("Updates by itself every day at %s (Toronto time).", s.time), style = MaterialTheme.typography.labelSmall, color = onGreen.copy(alpha = 0.8f), modifier = Modifier.weight(1f))
                TextButton(onClick = { onOpen("dailyreport") }) {
                    Text(t("Details"), color = onGreen, fontWeight = FontWeight.Bold)
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = onGreen)
                }
            }
        }
    }
}

/** Full report: one card per driver; tap to see each order with its items, customer, payment and result. */
@Composable
internal fun DriverReportCard(d: DailyDriver) {
    var open by rememberSaveable(d.driverId) { mutableStateOf(true) }
    Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
        Column(Modifier.fillMaxWidth().padding(12.dp)) {
            Row(Modifier.fillMaxWidth().clickable { open = !open }, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { DriverDayRow(d) }
                Icon(if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (!open) return@Column
            if (d.items.isNotEmpty()) {
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                Text(t("Items delivered"), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                d.items.forEach { ProductDayRow(it) }
            }
            if (d.orders.isNotEmpty()) {
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                Text(tf("Orders (%s)", d.orders.size), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
                d.orders.forEach { o ->
                    val failed = o.outcome != "Delivered"
                    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("#" + o.ref.removePrefix("#") + "  ·  " + Fmt.dateTime(o.at, java.time.ZoneId.of("America/Toronto")).substringAfterLast(' '), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                            Text(Fmt.money(o.total), fontWeight = FontWeight.Bold, color = if (failed) OutRed else OmbGreen)
                        }
                        if (o.customer.isNotBlank()) Text(o.customer, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(o.items, style = MaterialTheme.typography.bodySmall)
                        Text(t(o.pay) + " · " + t(o.outcome), style = MaterialTheme.typography.labelSmall, color = if (failed) OutRed else MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun StockPill(text: String, color: Color, on: Boolean) {
    Surface(shape = RoundedCornerShape(50), color = if (on) color.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.padding(start = 6.dp)) {
        Text(text, color = if (on) color else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
    }
}

@Composable
internal fun DriverDayRow(d: DailyDriver) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        DriverAvatar(d.driverId, d.name, 30.dp)
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Text(d.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tf("%s delivered", d.delivered) + " · " + tf("Cash %s · EMT %s", Fmt.money(d.cash), Fmt.money(d.emt)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(Fmt.money(d.total), fontWeight = FontWeight.Bold)
    }
}

/** One stock line: name and size, what moved today, and what is left (coloured by status). */
@Composable
internal fun StockDayRow(r: DailyStockRow) {
    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(statusColor(r.status), CircleShape))
        Column(Modifier.weight(1f).padding(start = 8.dp, end = 6.dp)) {
            Text(r.product + if (r.size.isNotBlank()) " · " + t(r.size) else "", style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val moved = buildList {
                add(tf("start %s", stockQty(r.unit, r.start)))
                if (r.received != 0.0) add("+" + stockQty(r.unit, r.received) + " " + t("received"))
                if (r.delivered != 0.0) add("−" + stockQty(r.unit, r.delivered) + " " + t("delivered"))
                if (r.adjusted != 0.0) add((if (r.adjusted > 0) "+" else "−") + stockQty(r.unit, kotlin.math.abs(r.adjusted)) + " " + t("adjusted"))
            }
            Text(moved.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(stockQty(r.unit, r.end), fontWeight = FontWeight.Bold, color = statusColor(r.status))
            Text(when (r.status) { "OUT" -> t("Out"); "LOW" -> t("Low"); else -> t("left") }, style = MaterialTheme.typography.labelSmall, color = statusColor(r.status))
        }
    }
}

@Composable
internal fun ProductDayRow(p: DailyProduct) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(p.product, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text("× ${p.qty}", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
    }
}

/** Full report screen: items delivered and every stock line, with a "Low / out only" switch. */
@Composable
internal fun DailyStockSection(products: List<DailyProduct>, rows: List<DailyStockRow>) {
    var lowOnly by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (products.isNotEmpty()) {
            Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
                Column(Modifier.fillMaxWidth().padding(12.dp)) {
                    Text(t("Items delivered"), fontWeight = FontWeight.Bold)
                    products.forEach { ProductDayRow(it) }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
            Text(t("Inventory"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            FilterChip(lowOnly, { lowOnly = !lowOnly }, label = { Text(t("Low / out only")) })
        }
        val shown = rows.filter { !lowOnly || it.status != "OK" }
        Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
                if (shown.isEmpty()) Text(if (rows.isEmpty()) t("No stock counted yet. Count it in Inventory → Update stock.") else t("Nothing low or out."), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(vertical = 8.dp))
                shown.forEachIndexed { i, r ->
                    if (i > 0) HorizontalDivider()
                    StockDayRow(r)
                }
            }
        }
    }
}

@Composable
private fun Section(text: String) =
    Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 20.dp, bottom = 8.dp))
