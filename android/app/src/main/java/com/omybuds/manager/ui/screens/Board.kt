package com.omybuds.manager.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.AlertDialog
import androidx.compose.material.icons.filled.Close
import com.omybuds.manager.data.api.ExtraCityRequest
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.omybuds.manager.data.api.WebsiteCity
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.Public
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.AssignRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StaffDelivery
import com.omybuds.manager.data.api.Zone
import com.omybuds.manager.data.api.ZoneDriversRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.DriverAvatar
import com.omybuds.manager.ui.components.driverColor
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.time.Duration
import java.time.Instant

private val BOARD_STATUSES = listOf("READY", "ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "FAILED", "DELIVERED")

private fun boardLabel(s: String) = when (s) {
    "READY" -> t("Waiting")
    "ASSIGNED" -> t("Assigned")
    "PICKED_UP" -> t("Picked up")
    "OUT_FOR_DELIVERY" -> t("On the way")
    "FAILED" -> t("Failed")
    "DELIVERED" -> t("Delivered")
    else -> deliveryLabel(s)
}

private fun ago(iso: String): String = runCatching {
    val m = Duration.between(Instant.parse(iso), Instant.now()).toMinutes()
    when {
        m < 1 -> t("just now")
        m < 60 -> tf("%s min ago", m)
        m < 60 * 24 -> tf("%s h ago", m / 60)
        else -> tf("%s days ago", m / 60 / 24)
    }
}.getOrDefault("")

private fun shortAddress(e: kotlinx.serialization.json.JsonElement?): String? {
    val o = e as? JsonObject ?: return null
    fun f(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    return listOfNotNull(f("address_1"), f("city"), f("postcode")).joinToString(", ").ifBlank { null }
}

/** Deliveries tab: one lane per status with counts, cards that say who, where and what to do next. */
@Composable
fun DeliveryBoard(api: OmbApi, me: Me, onOpenOrder: (Int) -> Unit) {
    var status by rememberSaveable { mutableStateOf("READY") }
    val loader = rememberLoader(status) { api.deliveries(status, pageSize = 100) }
    val scope = rememberCoroutineScope()
    var assignFor by remember { mutableStateOf<StaffDelivery?>(null) }
    val messenger = rememberDriverMessenger(api)
    val confirm = rememberAssignConfirm()
    var message by remember { mutableStateOf<String?>(null) }
    val canAssign = me.can(Perm.DELIVERIES_ASSIGN)

    LoadView(loader) { page ->
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BOARD_STATUSES.forEach { s ->
                        val n = page.counts[s] ?: 0
                        FilterChip(
                            selected = status == s, onClick = { status = s },
                            label = { Text(boardLabel(s) + if (n > 0) "  $n" else "") },
                            leadingIcon = { Box(Modifier.size(8.dp).clip(CircleShape).background(deliveryColor(s))) },
                            colors = FilterChipDefaults.filterChipColors(selectedContainerColor = OmbGreen, selectedLabelColor = Color.White),
                        )
                    }
                }
            }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (page.items.isEmpty()) item {
                EmptyBox(if (status == "READY") t("No orders waiting for a driver.") else t("Nothing here"))
            }
            items(page.items, key = { it.id }) { d ->
                DeliveryCard(d, canAssign, onOpen = { if (d.order.id > 0) onOpenOrder(d.order.id) }, onChoose = { assignFor = d }) { driverId, name ->
                    confirm.ask(d.order.wcOrderNumber, driverId, name) { scope.launch { message = try { api.assign(d.id, AssignRequest(driverId)); loader.reload(); messenger.show(d.id, driverId); tf("Assigned to %s. The driver was notified.", name) } catch (e: Exception) { e.userMessage() } } }
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
    assignFor?.let { job ->
        AssignDialog(api, job.zone, job.suggestedDriver?.id, onDismiss = { assignFor = null }) { driverId, driverName ->
            assignFor = null
            confirm.ask(job.order.wcOrderNumber, driverId, driverName) { scope.launch { message = try { api.assign(job.id, AssignRequest(driverId)); loader.reload(); messenger.show(job.id, driverId); t("Driver assigned and notified.") } catch (e: Exception) { e.userMessage() } } }
        }
    }
}

@Composable
private fun DeliveryCard(d: StaffDelivery, canAssign: Boolean, onOpen: () -> Unit, onChoose: () -> Unit, onAssign: (Int, String) -> Unit) {
    val context = LocalContext.current
    val color = deliveryColor(d.status)
    Card(
        shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onOpen),
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(5.dp).fillMaxHeight().background(color))
            Column(Modifier.padding(14.dp).weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("#${d.order.wcOrderNumber}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text("  · " + ago(d.order.dateCreated), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.weight(1f))
                    Text(Fmt.money(d.order.total), fontWeight = FontWeight.Bold, color = OmbGreen)
                }
                Text(listOfNotNull(d.order.customerName, d.order.paymentMethodTitle).joinToString(" · "), style = MaterialTheme.typography.bodyMedium)
                shortAddress(d.order.deliveryAddress)?.let { addr ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                        Icon(Icons.Filled.LocationOn, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(" $addr", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 10.dp)) {
                    Surface(shape = RoundedCornerShape(50), color = (if (d.zone != null) OmbGreen else OmbWarn).copy(alpha = 0.12f)) {
                        Text(d.zone?.name ?: t("No zone"), style = MaterialTheme.typography.labelMedium, color = if (d.zone != null) OmbGreen else OmbWarn, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
                    }
                    Spacer(Modifier.width(8.dp))
                    val driver = d.driver
                    if (driver != null) {
                        DriverAvatar(driver.id, driver.name, 26.dp)
                        Text(" " + driver.name, fontWeight = FontWeight.SemiBold, color = driverColor(driver.id), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        driver.phone?.let { ph -> IconButton(onClick = { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(ph))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }, modifier = Modifier.size(32.dp)) { Icon(Icons.Filled.Call, t("Call driver"), tint = OmbGreen) } }
                    } else {
                        Icon(Icons.Filled.Person, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(" " + t("No driver yet"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                    }
                }
                val suggested = d.suggestedDriver
                if (canAssign && d.status in setOf("READY", "ASSIGNED", "FAILED")) {
                    Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (d.driver == null && suggested != null) Button(
                            onClick = { onAssign(suggested.id, suggested.name) },
                            colors = ButtonDefaults.buttonColors(containerColor = driverColor(suggested.id)), modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Filled.Star, null, Modifier.size(16.dp), tint = OmbAccent)
                            Text(" " + tf("Give to %s", suggested.name.substringBefore(' ')), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        OutlinedButton(onClick = onChoose, modifier = Modifier.weight(1f)) { Text(if (d.driver == null) t("Choose driver") else t("Reassign"), maxLines = 1) }
                    }
                }
            }
        }
    }
}

/** Zones tab: which areas exist, who covers them, what waits there, and a postal-code checker. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ZonesScreen(api: OmbApi, canManage: Boolean) {
    val loader = rememberLoader(Unit) { api.zones() to api.websiteCities() }
    var editing by remember { mutableStateOf<Zone?>(null) }
    var creating by remember { mutableStateOf(false) }
    var driversFor by remember { mutableStateOf<Zone?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var syncing by remember { mutableStateOf(false) }
    var testCode by remember { mutableStateOf("") }
    var testResult by remember { mutableStateOf<String?>(null) }
    var showOther by rememberSaveable { mutableStateOf(false) }
    var addingCity by remember { mutableStateOf(false) }
    var removingCity by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Box(Modifier.fillMaxSize()) {
        LoadView(loader) { (data, web) ->
            val byId = data.items.associateBy { it.id }
            val cities = web.regions.flatMap { it.cities }
            val covered = cities.count { it.drivers.isNotEmpty() }
            val other = data.items.filter { it.id in web.otherZoneIds }
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    val drivers = data.items.flatMap { z -> z.drivers.map { it.id } }.toSet().size
                    val waiting = data.items.sumOf { it.readyDeliveries } + web.unmatchedReadyDeliveries
                    Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        ZoneStat(t("Cities covered"), "$covered/${cities.size}", Modifier.weight(1f), if (covered < cities.size) OmbWarn else null)
                        ZoneStat(t("Drivers"), drivers.toString(), Modifier.weight(1f))
                        ZoneStat(t("Waiting"), waiting.toString(), Modifier.weight(1f), if (waiting > 0) OmbWarn else null)
                    }
                }
                val uncovered = cities.filter { it.drivers.isEmpty() }
                if (uncovered.isNotEmpty() || web.unmatchedReadyDeliveries > 0) item {
                    Surface(shape = RoundedCornerShape(14.dp), color = OmbWarn.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        Column(Modifier.padding(12.dp)) {
                            if (uncovered.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Filled.Warning, null, tint = OmbWarn, modifier = Modifier.size(18.dp))
                                Text("  " + tf("No driver yet: %s", uncovered.joinToString { it.city }), style = MaterialTheme.typography.bodySmall)
                            }
                            if (web.unmatchedReadyDeliveries > 0) Text(tf("%s waiting orders are outside the website cities. Assign them on the Deliveries tab.", web.unmatchedReadyDeliveries), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
                        }
                    }
                }
                item {
                    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                      Column {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Filled.Public, null, tint = OmbGreen)
                            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                Text(t("Cities from the website"), fontWeight = FontWeight.SemiBold)
                                Text(
                                    if (web.source == "website" && web.fetchedAt != null) tf("From the Delivery page · checked %s", Fmt.dateTime(web.fetchedAt)) else t("Built-in copy of the Delivery page list"),
                                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            if (canManage) OutlinedButton(enabled = !syncing, onClick = {
                                syncing = true
                                scope.launch {
                                    message = try {
                                        val r = api.syncWebsiteCities(); loader.reload()
                                        if (!r.ok) tf("Could not read the website (%s). The current list is kept.", r.error ?: "?")
                                        else if (r.created.isEmpty()) tf("Up to date: %s cities.", r.cities) else tf("Added: %s", r.created.joinToString())
                                    } catch (e: Exception) { e.userMessage() }
                                    syncing = false
                                }
                            }) { Icon(Icons.Filled.Sync, null, Modifier.size(16.dp)); Text(" " + t("Sync")) }
                        }
                        if (canManage) Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(t("A city you deliver to is missing from the website list?"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                            TextButton(onClick = { addingCity = true }) { Icon(Icons.Filled.Add, null, Modifier.size(16.dp)); Text(" " + t("Add city")) }
                        }
                      }
                    }
                }
                message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
                web.regions.forEach { r ->
                    item(key = "r-" + r.region) {
                        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(t(r.region), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            Text(tf("%s/%s covered", r.cities.count { it.drivers.isNotEmpty() }, r.cities.size), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    item(key = "c-" + r.region) {
                        Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                            Column {
                                r.cities.forEachIndexed { idx, c ->
                                    if (idx > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)
                                    CityRow(c, enabled = canManage && c.zoneId != null && byId[c.zoneId] != null, onRemove = if (canManage && c.extra) ({ removingCity = c.city }) else null) { byId[c.zoneId]?.let { driversFor = it } }
                                }
                            }
                        }
                    }
                }
                item {
                    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        Column(Modifier.padding(12.dp)) {
                            Text(t("Which zone is this address in?"), fontWeight = FontWeight.SemiBold)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                OutlinedTextField(
                                    testCode, { testCode = it.uppercase() }, singleLine = true, placeholder = { Text(t("Postal code, e.g. L5B 4M7")) },
                                    leadingIcon = { Icon(Icons.Filled.Search, null) }, shape = RoundedCornerShape(12.dp),
                                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                                    keyboardActions = KeyboardActions(onSearch = { scope.launch { testResult = check(api, testCode) } }),
                                    modifier = Modifier.weight(1f),
                                )
                                TextButton(enabled = testCode.isNotBlank(), onClick = { scope.launch { testResult = check(api, testCode) } }) { Text(t("Check")) }
                            }
                            testResult?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = OmbGreen, modifier = Modifier.padding(top = 4.dp)) }
                        }
                    }
                }
                item {
                    Row(Modifier.fillMaxWidth().clickable { showOther = !showOther }.padding(horizontal = 20.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(tf("Other zones (%s)", other.size), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        Text(if (showOther) t("Hide") else t("Show"), color = OmbGreen, style = MaterialTheme.typography.labelLarge)
                    }
                }
                if (showOther) {
                    if (other.isEmpty()) item { Text(t("Custom areas by postal code (e.g. a downtown area) go here. Use + Add zone."), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 20.dp)) }
                    items(other, key = { it.id }) { z -> ZoneCard(z, canManage, onEdit = { editing = z }, onDrivers = { driversFor = z }) }
                }
                item { Spacer(Modifier.height(88.dp)) }
            }
        }
        if (canManage) ExtendedFloatingActionButton(
            onClick = { creating = true }, icon = { Icon(Icons.Filled.Add, null) }, text = { Text(t("Add zone")) },
            containerColor = OmbGreen, contentColor = Color.White, modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }
    if (creating || editing != null) ZoneDialog(editing, onDismiss = { creating = false; editing = null }) { req ->
        val z = editing
        creating = false; editing = null
        scope.launch {
            message = try { if (z == null) api.createZone(req) else api.updateZone(z.id, req); loader.reload(); t("Zone saved. Waiting deliveries were re-checked.") } catch (e: Exception) { e.userMessage() }
        }
    }
    if (addingCity) {
        val regions = ((loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value?.second?.regions ?: emptyList()).map { it.region }
        AddCityDialog(regions, onDismiss = { addingCity = false }) { city, region ->
            addingCity = false
            scope.launch { message = try { api.addExtraCity(ExtraCityRequest(city, region)); loader.reload(); tf("%s added. Pick its drivers below.", city) } catch (e: Exception) { e.userMessage() } }
        }
    }
    removingCity?.let { city ->
        AlertDialog(
            onDismissRequest = { removingCity = null },
            title = { Text(tf("Remove %s?", city)) },
            text = { Text(t("It leaves the city list. Its zone and drivers move to Other zones, so nothing is lost.")) },
            confirmButton = { TextButton(onClick = { removingCity = null; scope.launch { message = try { api.removeExtraCity(city); loader.reload(); tf("%s removed from the list.", city) } catch (e: Exception) { e.userMessage() } } }) { Text(t("Remove")) } },
            dismissButton = { TextButton(onClick = { removingCity = null }) { Text(t("Cancel")) } },
        )
    }
    driversFor?.let { z ->
        ZoneDriversDialog(api, z, onDismiss = { driversFor = null }) { links ->
            driversFor = null
            scope.launch { message = try { api.setZoneDrivers(z.id, ZoneDriversRequest(links)); loader.reload(); tf("Drivers updated for %s.", z.name) } catch (e: Exception) { e.userMessage() } }
        }
    }
}

/** One website city: who delivers there (★ = first choice) and orders waiting. Tap to choose drivers. */
@Composable
private fun CityRow(c: WebsiteCity, enabled: Boolean, onRemove: (() -> Unit)? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).clip(CircleShape).background(if (c.drivers.isEmpty()) OmbWarn else OmbGreen))
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.city, fontWeight = FontWeight.SemiBold)
                if (c.extra) Surface(shape = RoundedCornerShape(6.dp), color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.padding(start = 6.dp)) {
                    Text(t("Added in app"), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp))
                }
            }
            if (c.drivers.isEmpty()) Text(t("No driver yet"), style = MaterialTheme.typography.labelSmall, color = OmbWarn)
            else Text(c.drivers.joinToString { (if (it.isPrimary) "★ " else "") + it.name }, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (c.readyDeliveries > 0) Surface(shape = RoundedCornerShape(50), color = OmbWarn.copy(alpha = 0.15f)) {
            Text(tf("%s waiting", c.readyDeliveries), color = OmbWarn, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
        }
        if (onRemove != null) IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, t("Remove"), tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp)) }
        if (enabled) Icon(Icons.Filled.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Adds a delivery city that the website's Delivery page does not list. */
@Composable
private fun AddCityDialog(regions: List<String>, onDismiss: () -> Unit, onAdd: (String, String) -> Unit) {
    var city by remember { mutableStateOf("") }
    var region by remember { mutableStateOf(regions.firstOrNull() ?: "") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Add city")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(city, { city = it }, label = { Text(t("City")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Text(t("Region"), fontWeight = FontWeight.SemiBold)
                regions.forEach { r ->
                    Row(Modifier.fillMaxWidth().clickable { region = r }, verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.RadioButton(selected = region == r, onClick = { region = r }); Text(t(r))
                    }
                }
                Text(t("The city gets its own zone. Orders with that city or its postal codes go to the drivers you pick."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = { TextButton(enabled = city.trim().length >= 2 && region.isNotBlank(), onClick = { onAdd(city.trim(), region) }) { Text(t("Add")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ZoneCard(z: Zone, canManage: Boolean, onEdit: () -> Unit, onDrivers: () -> Unit) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(if (z.isActive) OmbGreen else MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Map, null, tint = if (z.isActive) Color.White else MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                    Text(z.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(if (z.isActive) t("Active") else t("Paused"), style = MaterialTheme.typography.labelSmall, color = if (z.isActive) OmbGreen else MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (z.readyDeliveries > 0) Surface(shape = RoundedCornerShape(50), color = OmbWarn.copy(alpha = 0.15f)) {
                    Text(tf("%s waiting", z.readyDeliveries), color = OmbWarn, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
                }
            }
            val areas = z.postcodePrefixes + z.cities
            if (areas.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 10.dp)) {
                areas.take(10).forEach { a -> Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.surfaceVariant) { Text(a, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)) } }
                if (areas.size > 10) Text(tf("+%s more", areas.size - 10), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 3.dp))
            }
            Text(
                if (z.drivers.isEmpty()) t("No driver covers this zone") else z.drivers.sortedByDescending { it.isPrimary }.joinToString { (if (it.isPrimary) "★ " else "") + it.name },
                color = if (z.drivers.isEmpty()) OmbWarn else MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp),
            )
            if (canManage) Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onEdit, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.Edit, null, Modifier.size(16.dp)); Text(" " + t("Edit area")) }
                OutlinedButton(onClick = onDrivers, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.Groups, null, Modifier.size(16.dp)); Text(" " + t("Drivers")) }
            }
        }
    }
}

private suspend fun check(api: OmbApi, code: String): String = try {
    api.matchZone(code.trim(), null).let { m -> if (m.zone != null) tf("Zone: %s", m.zone) + " · " + m.reason else t("No zone covers this address.") + " " + m.reason }
} catch (e: Exception) { e.userMessage() }

@Composable
private fun ZoneStat(label: String, value: String, modifier: Modifier, accent: Color? = null) {
    Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = modifier) {
        Column(Modifier.padding(12.dp)) {
            Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = accent ?: OmbGreen)
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
