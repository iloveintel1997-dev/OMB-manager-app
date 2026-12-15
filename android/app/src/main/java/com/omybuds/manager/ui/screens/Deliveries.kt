package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import com.omybuds.manager.data.api.StaffDelivery
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.AssignRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

private val DELIVERY_FILTERS = listOf("READY", "ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "FAILED", "DELIVERED")

/** Staff view: delivery jobs board and driver list. */
@Composable
fun DeliveriesScreen(api: OmbApi, me: Me, onOpenOrder: (Int) -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    Column(Modifier.fillMaxSize()) {
        TabRow(selectedTabIndex = tab) {
            Tab(tab == 0, { tab = 0 }, text = { Text(t("Drivers")) })
            Tab(tab == 1, { tab = 1 }, text = { Text(t("Deliveries")) })
            Tab(tab == 2, { tab = 2 }, text = { Text(t("Zones")) })
        }
        when (tab) {
            0 -> DriverDispatchList(api, canManage = me.can(Perm.DRIVERS_MANAGE), canAssign = me.can(Perm.DELIVERIES_ASSIGN), onOpenOrder = onOpenOrder)
            1 -> DeliveryBoard(api, me)
            else -> ZonesScreen(api, canManage = me.can(Perm.DRIVERS_MANAGE))
        }
    }
}

@Composable
private fun DeliveryBoard(api: OmbApi, me: Me) {
    var status by rememberSaveable { mutableStateOf("READY") }
    val loader = rememberLoader(status) { api.deliveries(status) }
    val scope = rememberCoroutineScope()
    var assignFor by remember { mutableStateOf<StaffDelivery?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    Column(Modifier.padding(horizontal = 16.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DELIVERY_FILTERS.forEach { s -> FilterChip(selected = status == s, onClick = { status = s }, label = { Text(Fmt.statusLabel(s)) }) }
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        LoadView(loader) { page ->
            if (page.items.isEmpty()) EmptyBox(t("Nothing here")) else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(page.items, key = { it.id }) { d ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("#${d.order.wcOrderNumber}", fontWeight = FontWeight.SemiBold)
                                StatusChip(d.status)
                            }
                            Text("${d.order.customerName ?: "—"} · ${Fmt.money(d.order.total)}")
                            Text(tf("Driver: %s", d.driver?.name ?: "unassigned") + (d.zone?.let { " · zone ${it.name}" } ?: " · no zone"), style = MaterialTheme.typography.bodySmall)
                            val suggested = d.suggestedDriver
                            if (d.driver == null && suggested != null) Text(tf("Suggested: %s", suggested.name), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                            if (me.can(Perm.DELIVERIES_ASSIGN) && d.status in setOf("READY", "ASSIGNED", "FAILED")) Row {
                                if (d.driver == null && suggested != null) TextButton(onClick = {
                                    scope.launch { message = try { api.assign(d.id, AssignRequest(suggested.id)); loader.reload(); "Assigned to ${suggested.name}. The driver was notified." } catch (e: Exception) { e.userMessage() } }
                                }) { Text(tf("Assign to %s", suggested.name.substringBefore(' '))) }
                                TextButton(onClick = { assignFor = d }) { Text(if (d.driver == null) "Choose driver" else "Reassign") }
                            }
                        }
                    }
                }
            }
        }
    }
    assignFor?.let { job ->
        val jobId = job.id
        AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { assignFor = null }) { driverId ->
            assignFor = null
            scope.launch { message = try { api.assign(jobId, AssignRequest(driverId)); loader.reload(); "Assigned. The driver was notified." } catch (e: Exception) { e.userMessage() } }
        }
    }
}
