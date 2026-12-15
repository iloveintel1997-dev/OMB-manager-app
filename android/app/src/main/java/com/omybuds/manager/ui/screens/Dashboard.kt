package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.Dashboard
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.ui.components.BarChart
import com.omybuds.manager.ui.components.KeyValue
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.SectionTitle
import com.omybuds.manager.ui.components.StatCard
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.util.RangePreset
import com.omybuds.manager.util.toRange

@Composable
fun RangeChips(selected: RangePreset, onSelect: (RangePreset) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RangePreset.entries.forEach { p -> FilterChip(selected = p == selected, onClick = { onSelect(p) }, label = { Text(t(p.label)) }) }
    }
}

@Composable
fun DashboardScreen(api: OmbApi) {
    var preset by rememberSaveable { mutableStateOf(RangePreset.TODAY) }
    val loader = rememberLoader(preset) { val r = preset.toRange(); api.dashboard(r.from, r.to, r.tzOffsetMinutes) }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        RangeChips(preset) { preset = it }
        LoadView(loader) { d -> DashboardBody(d) }
    }
}

@Composable
private fun DashboardBody(d: Dashboard) {
    val o = d.operations
    Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
            StatCard(t("Orders"), o.ordersTotal.toString(), Modifier.weight(1f))
            StatCard(t("Pending"), o.pendingOrders.toString(), Modifier.weight(1f))
            StatCard(t("Delivering"), o.ordersBeingDelivered.toString(), Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
            StatCard(t("Completed"), o.completedOrders.toString(), Modifier.weight(1f))
            StatCard(t("Cancelled"), o.cancelledOrders.toString(), Modifier.weight(1f))
            StatCard(t("Low / out"), "${o.lowStockItems} / ${o.outOfStockItems}", Modifier.weight(1f))
        }
        val f = d.financials
        if (f != null) {
            SectionTitle(t("Money"))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatCard(t("Net product revenue"), Fmt.money(f.netProductRevenue), Modifier.weight(1f))
                StatCard(t("Gross profit"), Fmt.money(f.grossProfit), Modifier.weight(1f), hint = if (f.missingCostLines > 0) "${f.missingCostLines} lines missing cost" else null)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                StatCard(t("Expenses"), Fmt.money(f.operatingExpenses), Modifier.weight(1f))
                StatCard(t("Net profit"), Fmt.money(f.netProfit), Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                StatCard(t("Cash received"), Fmt.money(f.cashReceived), Modifier.weight(1f))
                StatCard(t("Outstanding"), Fmt.money(f.outstandingPayments), Modifier.weight(1f))
            }
            d.inventoryValue?.let { iv ->
                StatCard(t("Inventory value (at cost)"), Fmt.money(iv.value), Modifier.fillMaxWidth().padding(top = 8.dp), hint = if (iv.itemsWithoutCost > 0) "${iv.itemsWithoutCost} items without cost" else null)
            }
            if (f.daily.size > 1) {
                SectionTitle(t("Net product revenue by day"))
                BarChart(
                    values = f.daily.map { Fmt.moneyValue(it.netProductRevenue).toFloat() },
                    labels = f.daily.map { it.date },
                    description = "Daily net product revenue chart",
                )
            }
        }
        if (o.driverPerformance.isNotEmpty()) {
            SectionTitle(t("Drivers"))
            o.driverPerformance.forEach { p ->
                KeyValue(p.name, "${p.delivered} delivered · ${p.failed} failed" + (p.avgMinutes?.let { " · ~$it min" } ?: ""))
            }
        }
        Text(t("Figures come from synchronized WooCommerce orders. Tax is excluded from revenue and profit."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 16.dp))
    }
}
