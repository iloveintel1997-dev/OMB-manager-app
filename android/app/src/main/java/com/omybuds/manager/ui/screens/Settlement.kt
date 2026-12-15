package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.Settlement
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.KeyValue
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatCard
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.util.RangePreset
import com.omybuds.manager.util.toRange
import java.math.BigDecimal

/** Owner card shown on a delivered order: money in, costs, profit and stock left. */
@Composable
fun SettlementCard(api: OmbApi, deliveryJobId: Int) {
    val loader = rememberLoader(deliveryJobId) { api.settlement(deliveryJobId) }
    Card(Modifier.fillMaxWidth().padding(top = 12.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)) {
        Column(Modifier.padding(12.dp)) {
            Text(t("Delivery result"), fontWeight = FontWeight.SemiBold, color = OmbGreen)
            LoadView(loader) { s -> SettlementBody(s) }
        }
    }
}

@Composable
private fun SettlementBody(s: Settlement) {
    Column {
        KeyValue(t("Delivered"), Fmt.dateTime(s.deliveredAt))
        KeyValue(t("Driver"), s.driver?.name ?: "—")
        s.zone?.let { KeyValue(t("Zone"), it) }
        s.payment?.let { KeyValue(t("Payment"), "${t(Fmt.statusLabel(it.status))} · ${Fmt.money(it.received)} of ${Fmt.money(it.expected)}") }
        val p = s.profit
        if (p == null) Text(t("Profit not available yet.")) else {
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            KeyValue(t("Product revenue (after discounts)"), Fmt.money(p.netProductRevenue))
            KeyValue(t("Delivery fee"), Fmt.money(p.deliveryRevenue))
            KeyValue(t("Cost of goods"), "−" + Fmt.money(p.cogs))
            KeyValue(t("Driver pay"), "−" + Fmt.money(p.driverCost))
            KeyValue(t("Gross profit (products)"), Fmt.money(p.grossProfit))
            Text(tf("Contribution: %s", Fmt.money(p.contribution)), fontWeight = FontWeight.Bold, color = OmbGreen, modifier = Modifier.padding(top = 4.dp))
            Text(tf("Contribution = gross profit + delivery fee − driver pay, before shared expenses. Tax %s is excluded.", Fmt.money(p.taxCollected)), style = MaterialTheme.typography.labelSmall)
            if (p.missingCostLines > 0) Text(tf("%s items have no cost recorded, so profit is overstated.", p.missingCostLines), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        }
        if (s.stock.isNotEmpty()) {
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            Text(t("Stock after this order"), fontWeight = FontWeight.Medium)
            s.stock.forEach { line ->
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${line.name} (−${line.quantitySold})", modifier = Modifier.weight(1f))
                    Text(line.onHandNow?.let { "$it left" } ?: "not tracked")
                    line.alert?.takeIf { it != "NOT_TRACKED" }?.let { Text(" "); StatusChip(it) }
                }
            }
        }
    }
}

/** Delivered orders with profit, for the owner. */
@Composable
fun DeliveredOrdersScreen(api: OmbApi, onOpenOrder: (Int) -> Unit) {
    var preset by rememberSaveable { mutableStateOf(RangePreset.TODAY) }
    val loader = rememberLoader(preset) { val r = preset.toRange(); api.settlements(r.from, r.to) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        RangeChips(preset) { preset = it }
        LoadView(loader) { page ->
            val profit = page.items.mapNotNull { it.grossProfit?.toBigDecimalOrNull() }.fold(BigDecimal.ZERO, BigDecimal::add)
            val sales = page.items.mapNotNull { it.orderTotal.toBigDecimalOrNull() }.fold(BigDecimal.ZERO, BigDecimal::add)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                StatCard(t("Delivered"), page.total.toString(), Modifier.weight(1f))
                StatCard(t("Order totals"), Fmt.money(sales.toPlainString()), Modifier.weight(1f))
                StatCard(t("Gross profit"), Fmt.money(profit.toPlainString()), Modifier.weight(1f))
            }
            if (page.items.isEmpty()) EmptyBox(t("No delivered orders in this period")) else
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(page.items, key = { it.deliveryJobId }) { r ->
                        Card(Modifier.fillMaxWidth().clickable { onOpenOrder(r.orderId) }) {
                            Column(Modifier.padding(12.dp)) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("#${r.orderNumber}", fontWeight = FontWeight.SemiBold)
                                    Text(tf("Profit %s", Fmt.money(r.grossProfit)), color = OmbGreen, fontWeight = FontWeight.SemiBold)
                                }
                                Text("${Fmt.dateTime(r.deliveredAt)} · ${r.driver ?: "—"}${r.zone?.let { " · $it" } ?: ""}", style = MaterialTheme.typography.bodySmall)
                                Text(tf("Total %s · cost %s", Fmt.money(r.orderTotal), Fmt.money(r.cogs)) + if (r.missingCostLines > 0) " · cost missing" else "", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
        }
    }
}
