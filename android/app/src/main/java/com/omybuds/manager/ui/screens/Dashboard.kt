package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChatBubble
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.PersonSearch
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.omybuds.manager.data.api.Dashboard
import com.omybuds.manager.data.api.FinancialSummary
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.util.RangePreset
import com.omybuds.manager.util.toRange
import java.math.BigDecimal
import java.math.RoundingMode

@Composable
fun RangeChips(selected: RangePreset, onSelect: (RangePreset) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RangePreset.entries.forEach { p ->
            FilterChip(
                selected = p == selected, onClick = { onSelect(p) }, label = { Text(t(p.label)) },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = OmbGreen, selectedLabelColor = Color.White),
            )
        }
    }
}

@Composable
fun DashboardScreen(api: OmbApi, onOpen: (String) -> Unit = {}) {
    var preset by rememberSaveable { mutableStateOf(RangePreset.TODAY) }
    val loader = rememberLoader(preset) { val r = preset.toRange(); api.dashboard(r.from, r.to, r.tzOffsetMinutes) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp)) { RangeChips(preset) { preset = it } }
        LoadView(loader) { d -> DashboardBody(d, preset, onOpen) { DailyReportCard(api, onOpen) } }
    }
}

private fun dec(v: String?): BigDecimal = v?.toBigDecimalOrNull() ?: BigDecimal.ZERO

@Composable
private fun DashboardBody(d: Dashboard, preset: RangePreset, onOpen: (String) -> Unit, daily: @Composable () -> Unit = {}) {
    val o = d.operations
    val f = d.financials
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 32.dp)) {
        // 1. Headline: money for the owner, order counts for staff without financial access.
        if (f != null) RevenueHero(f, d, preset) else OrdersHero(d)

        // 2. What needs attention now (tap to go there).
        d.attention?.let { a ->
            val items = buildList {
                if (a.readyUnassigned > 0) add(Triple(Icons.Filled.PersonSearch, tf("%s orders waiting for a driver", a.readyUnassigned), "deliveries"))
                if (a.deliveredNotCompleted > 0) add(Triple(Icons.Filled.CheckCircle, tf("%s delivered orders to complete", a.deliveredNotCompleted), "orders"))
                if (a.failedDeliveries > 0) add(Triple(Icons.Filled.ErrorOutline, tf("%s failed deliveries", a.failedDeliveries), "deliveries"))
                if (o.outOfStockItems + o.lowStockItems > 0) add(Triple(Icons.Filled.Inventory2, tf("%s out of stock · %s low", o.outOfStockItems, o.lowStockItems), "inventory"))
            }
            Section(t("Needs attention"))
            if (items.isEmpty()) {
                Panel {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.CheckCircle, null, tint = OmbAccent)
                        Text("  " + t("All caught up. Nothing waiting."), fontWeight = FontWeight.Medium)
                    }
                }
            } else Panel {
                items.forEachIndexed { i, (icon, text, route) ->
                    if (i > 0) HorizontalDivider(Modifier.padding(horizontal = 14.dp))
                    Row(Modifier.fillMaxWidth().clickable { onOpen(route) }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(34.dp).clip(CircleShape).background(OmbWarn.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) { Icon(icon, null, tint = OmbWarn, modifier = Modifier.size(20.dp)) }
                        Text(text, modifier = Modifier.weight(1f).padding(start = 12.dp), fontWeight = FontWeight.Medium)
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }

        // Daily report: deliveries, money and the stock left (Paul, 2026-12-17).
        daily()

        // 3. Orders pipeline.
        Section(t("Orders"))
        Panel {
            Column(Modifier.padding(14.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PipelineCell(t("Waiting"), o.pendingOrders, OmbWarn, Modifier.weight(1f))
                    PipelineCell(t("On the road"), o.ordersBeingDelivered, Color(0xFF2B6CB0), Modifier.weight(1f))
                    PipelineCell(t("Completed"), o.completedOrders, OmbAccent, Modifier.weight(1f))
                    PipelineCell(t("Cancelled"), o.cancelledOrders, OmbError, Modifier.weight(1f))
                }
                if (o.ordersTotal > 0) {
                    Spacer(Modifier.height(12.dp))
                    StackedBar(listOf(o.pendingOrders to OmbWarn, o.ordersBeingDelivered to Color(0xFF2B6CB0), o.completedOrders to OmbAccent, o.cancelledOrders to OmbError))
                    Text(tf("%s orders in this period", o.ordersTotal), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
                }
            }
        }

        if (f != null) {
            // 4. Profit breakdown, like a mini income statement.
            Section(t("Profit breakdown"))
            Panel {
                Column(Modifier.padding(14.dp)) {
                    MoneyLine(t("Product sales"), f.productSales)
                    if (dec(f.discounts).signum() != 0) MoneyLine(t("Discounts"), "-" + f.discounts, muted = true)
                    if (dec(f.refunds).signum() != 0) MoneyLine(t("Refunds"), "-" + f.refunds, muted = true)
                    MoneyLine(t("Net product revenue"), f.netProductRevenue, bold = true)
                    MoneyLine(t("Cost of goods"), "-" + f.cogs, muted = true)
                    MoneyLine(t("Gross profit"), f.grossProfit, bold = true, color = OmbGreen)
                    MoneyLine(t("Delivery fees"), f.deliveryRevenue, muted = true)
                    MoneyLine(t("Expenses"), "-" + f.operatingExpenses, muted = true)
                    HorizontalDivider(Modifier.padding(vertical = 6.dp))
                    MoneyLine(t("Net profit"), f.netProfit, bold = true, color = if (dec(f.netProfit).signum() < 0) OmbError else OmbGreen)
                    if (f.missingCostLines > 0) Text(tf("%s sold items have no purchase price yet, so profit is higher than real. Add prices in Inventory → Receive.", f.missingCostLines), style = MaterialTheme.typography.labelSmall, color = OmbWarn, modifier = Modifier.padding(top = 6.dp))
                }
            }

            // 5. Cash.
            Section(t("Cash"))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tile(t("Received"), Fmt.money(f.cashReceived), Modifier.weight(1f))
                Tile(t("Still to collect"), Fmt.money(f.outstandingPayments), Modifier.weight(1f), accent = if (dec(f.outstandingPayments).signum() > 0) OmbWarn else null)
            }

            // 6. Revenue chart.
            if (f.daily.size > 1) {
                Section(t("Revenue by day"))
                Panel { Box(Modifier.padding(14.dp)) { DailyChart(f) } }
            }

            // 7. Best sellers.
            if (d.topProducts.isNotEmpty()) {
                Section(t("Best sellers"))
                Panel {
                    val max = d.topProducts.maxOf { dec(it.revenue) }.takeIf { it.signum() > 0 } ?: BigDecimal.ONE
                    Column(Modifier.padding(vertical = 6.dp)) {
                        d.topProducts.forEachIndexed { i, p ->
                            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("${i + 1}", fontWeight = FontWeight.Bold, color = OmbGreen, modifier = Modifier.width(20.dp))
                                Box(Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
                                    if (p.imageUrl != null) AsyncImage(model = p.imageUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                                }
                                Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                                    Text(p.name, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    LinearProgressIndicator(
                                        progress = { dec(p.revenue).divide(max, 4, RoundingMode.HALF_UP).toFloat() },
                                        color = OmbAccent, trackColor = MaterialTheme.colorScheme.surfaceVariant,
                                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp).height(6.dp).clip(RoundedCornerShape(3.dp)),
                                    )
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(Fmt.money(p.revenue), fontWeight = FontWeight.SemiBold)
                                    Text(tf("%s sold", p.quantity), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                }
            }

            // 8. Message orders + stock value.
            val m = d.messageOrders
            if ((m != null && m.count > 0) || d.inventoryValue != null) Section(t("Outside the website & stock"))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (m != null && m.count > 0) Tile(
                    t("Message orders"), Fmt.money(m.total), Modifier.weight(1f).clickable { onOpen("manual") },
                    hint = tf("%s orders", m.count) + (m.profit?.let { " · " + tf("profit %s", Fmt.money(it)) } ?: ""), icon = Icons.Filled.ChatBubble,
                )
                d.inventoryValue?.let { iv ->
                    Tile(
                        t("Stock value (at cost)"), Fmt.money(iv.value), Modifier.weight(1f).clickable { onOpen("inventory") },
                        hint = if (iv.itemsWithoutCost > 0) tf("%s items without price", iv.itemsWithoutCost) else null, icon = Icons.Filled.Inventory2,
                    )
                }
            }
        }

        // 9. Drivers.
        if (o.driverPerformance.isNotEmpty()) {
            Section(t("Drivers"))
            Panel {
                Column(Modifier.padding(vertical = 6.dp)) {
                    o.driverPerformance.sortedByDescending { it.delivered }.forEach { p ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(36.dp).clip(CircleShape).background(OmbGreen), contentAlignment = Alignment.Center) {
                                Text(p.name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold)
                            }
                            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                Text(p.name, fontWeight = FontWeight.Medium)
                                Text(p.avgMinutes?.let { tf("about %s min per delivery", it) } ?: "", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text(tf("%s delivered", p.delivered), fontWeight = FontWeight.SemiBold, color = OmbGreen)
                                if (p.failed > 0) Text(tf("%s failed", p.failed), style = MaterialTheme.typography.labelSmall, color = OmbError)
                            }
                        }
                    }
                }
            }
        }
        Text(
            t("Figures come from website orders that are processing, on hold or completed. Tax is not counted as revenue. Message orders are shown separately."),
            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 16.dp),
        )
    }
}

@Composable
private fun RevenueHero(f: FinancialSummary, d: Dashboard, preset: RangePreset) {
    val npr = dec(f.netProductRevenue)
    val margin = if (npr.signum() > 0) dec(f.grossProfit).multiply(BigDecimal(100)).divide(npr, 0, RoundingMode.HALF_UP) else null
    val avg = if (f.orders > 0) npr.divide(BigDecimal(f.orders), 2, RoundingMode.HALF_UP) else null
    Card(shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(Modifier.padding(18.dp)) {
            Text(tf("Net revenue · %s", t(preset.label)), color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelLarge)
            Text(Fmt.money(f.netProductRevenue), color = Color.White, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                HeroFigure(t("Gross profit"), Fmt.money(f.grossProfit), OmbAccent)
                HeroFigure(t("Margin"), margin?.let { "$it%" } ?: "—", Color.White)
                HeroFigure(t("Orders"), f.orders.toString(), Color.White)
                HeroFigure(t("Avg order"), avg?.let { Fmt.money(it.toPlainString()) } ?: "—", Color.White)
            }
        }
    }
}

@Composable
private fun OrdersHero(d: Dashboard) {
    val o = d.operations
    Card(shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(Modifier.padding(18.dp)) {
            Text(t("Orders"), color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelLarge)
            Text(o.ordersTotal.toString(), color = Color.White, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                HeroFigure(t("Waiting"), o.pendingOrders.toString(), Color.White)
                HeroFigure(t("On the road"), o.ordersBeingDelivered.toString(), Color.White)
                HeroFigure(t("Completed"), o.completedOrders.toString(), OmbAccent)
            }
        }
    }
}

@Composable
private fun HeroFigure(label: String, value: String, color: Color) {
    Column {
        Text(value, color = color, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text(label, color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun Section(text: String) =
    Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 20.dp, bottom = 8.dp))

@Composable
private fun Panel(content: @Composable () -> Unit) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth()) { content() }
}

@Composable
private fun Tile(label: String, value: String, modifier: Modifier = Modifier, hint: String? = null, accent: Color? = null, icon: ImageVector? = null) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = modifier) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (icon != null) Icon(icon, null, tint = OmbGreen, modifier = Modifier.size(16.dp).padding(end = 4.dp))
                Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = accent ?: OmbGreen, modifier = Modifier.padding(top = 2.dp))
            if (hint != null) Text(hint, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun PipelineCell(label: String, value: Int, color: Color, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(12.dp), color = color.copy(alpha = 0.10f), modifier = modifier) {
        Column(Modifier.padding(vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value.toString(), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = color)
            Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun StackedBar(parts: List<Pair<Int, Color>>) {
    val total = parts.sumOf { it.first }.coerceAtLeast(1)
    Row(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
        parts.filter { it.first > 0 }.forEach { (n, c) -> Box(Modifier.weight(n.toFloat() / total).height(10.dp).background(c)) }
    }
}

@Composable
private fun MoneyLine(label: String, value: String, bold: Boolean = false, muted: Boolean = false, color: Color? = null) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(label, modifier = Modifier.weight(1f), fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, color = if (muted) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
        Text(
            if (value.startsWith("-")) "−" + Fmt.money(value.drop(1)) else Fmt.money(value),
            fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
            color = color ?: if (muted) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
        )
    }
}

/** Bars for net revenue with the gross profit part drawn darker inside each bar. */
@Composable
private fun DailyChart(f: FinancialSummary) {
    val rev = f.daily.map { dec(it.netProductRevenue).toFloat() }
    val prof = f.daily.map { dec(it.grossProfit).toFloat().coerceAtLeast(0f) }
    val max = (rev.maxOrNull() ?: 0f).coerceAtLeast(1f)
    val surface = MaterialTheme.colorScheme.surfaceVariant
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(OmbAccent)); Text("  " + t("Net revenue"), style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.width(12.dp))
            Box(Modifier.size(10.dp).clip(CircleShape).background(OmbGreen)); Text("  " + t("Gross profit"), style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.weight(1f))
            Text(tf("Best day %s", Fmt.money(rev.maxOrNull()?.toString())), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Canvas(Modifier.fillMaxWidth().height(150.dp).padding(top = 10.dp).semantics { contentDescription = "Daily revenue and profit chart" }) {
            val n = rev.size
            val slot = size.width / n
            val bw = (slot * 0.65f).coerceAtMost(28.dp.toPx())
            drawLine(surface, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 2f)
            rev.forEachIndexed { i, v ->
                val x = i * slot + (slot - bw) / 2
                val h = size.height * (v / max)
                drawRoundRect(OmbAccent, Offset(x, size.height - h), Size(bw, h), CornerRadius(6f, 6f))
                val ph = size.height * (prof[i].coerceAtMost(v) / max)
                drawRoundRect(OmbGreen, Offset(x, size.height - ph), Size(bw, ph), CornerRadius(6f, 6f))
            }
        }
        Row(Modifier.fillMaxWidth()) {
            val labels = f.daily.map { it.date.takeLast(5) }
            val step = (labels.size / 6).coerceAtLeast(1)
            labels.forEachIndexed { i, l -> Text(if (i % step == 0) l else "", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f), maxLines = 1) }
        }
    }
}
