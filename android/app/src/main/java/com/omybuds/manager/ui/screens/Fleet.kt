package com.omybuds.manager.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.CreateDriverRequest
import com.omybuds.manager.data.api.CreateUserRequest
import com.omybuds.manager.data.api.Driver
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.UpdateDriverRequest
import com.omybuds.manager.data.api.Zone
import com.omybuds.manager.data.api.ZoneDriverLink
import com.omybuds.manager.data.api.ZoneDriversRequest
import com.omybuds.manager.data.api.ZoneRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import kotlinx.coroutines.launch

fun splitList(text: String): List<String> = text.split(',', ';', '\n').map { it.trim() }.filter { it.isNotEmpty() }

/** Drivers list with management actions for admins (add driver + login, activate/deactivate). */
@Composable
fun DriverAdminList(api: OmbApi, canManage: Boolean) {
    val drivers = rememberLoader(Unit) { api.drivers().items }
    val zones = rememberLoader(Unit) { runCatching { api.zones().items }.getOrDefault(emptyList()) }
    var adding by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(Modifier.padding(horizontal = 16.dp)) {
        if (canManage) Button(onClick = { adding = true }, modifier = Modifier.padding(vertical = 8.dp)) { Text("Add driver") }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        LoadView(drivers) { list ->
            val zoneList = (zones.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
            if (list.isEmpty()) EmptyBox("No drivers yet") else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(list, key = { it.id }) { d ->
                    val myZones = zoneList.filter { z -> z.drivers.any { it.id == d.id } }.map { z -> z.name + if (z.drivers.first { it.id == d.id }.isPrimary) " (primary)" else "" }
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(d.name, fontWeight = FontWeight.SemiBold)
                                StatusChip(d.employmentStatus)
                            }
                            Text("${d.activeDeliveries} active · ${d.delivered} delivered · ${d.failed} failed", style = MaterialTheme.typography.bodySmall)
                            Text("Zones: " + myZones.ifEmpty { listOf("none") }.joinToString(), style = MaterialTheme.typography.bodySmall)
                            d.phone?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                            if (canManage) {
                                val next = if (d.employmentStatus == "ACTIVE") "INACTIVE" else "ACTIVE"
                                TextButton(onClick = {
                                    scope.launch { message = try { api.updateDriver(d.id, UpdateDriverRequest(employmentStatus = next)); drivers.reload(); "${d.name} is now ${next.lowercase()}." } catch (e: Exception) { e.userMessage() } }
                                }) { Text(if (next == "ACTIVE") "Activate" else "Deactivate") }
                            }
                        }
                    }
                }
            }
        }
    }
    if (adding) AddDriverDialog(onDismiss = { adding = false }) { name, email, phone, temp ->
        adding = false
        scope.launch {
            message = try {
                // A driver needs a sign-in with the DRIVER role, then a driver profile linked to it.
                val user = api.createUser(CreateUserRequest(email.trim(), name.trim(), phone.ifBlank { null }, temp, listOf("DRIVER")))
                api.createDriver(CreateDriverRequest(name.trim(), phone.ifBlank { null }, email.trim(), user.id))
                drivers.reload()
                "Driver added. Give them the temporary password in person; they must change it at first sign-in."
            } catch (e: Exception) { e.userMessage() }
        }
    }
}

@Composable
private fun AddDriverDialog(onDismiss: () -> Unit, onSave: (String, String, String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var temp by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add driver") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
                OutlinedTextField(email, { email = it }, label = { Text("Email (sign-in)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                OutlinedTextField(phone, { phone = it }, label = { Text("Phone") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
                OutlinedTextField(temp, { temp = it }, label = { Text("Temporary password (12+)") }, singleLine = true, visualTransformation = PasswordVisualTransformation())
            }
        },
        confirmButton = { TextButton(enabled = name.isNotBlank() && email.contains('@') && temp.length >= 12, onClick = { onSave(name, email, phone, temp) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Delivery zones: postal-code prefixes / cities and the drivers who cover them. */
@Composable
fun ZonesScreen(api: OmbApi, canManage: Boolean) {
    val loader = rememberLoader(Unit) { api.zones() }
    var editing by remember { mutableStateOf<Zone?>(null) }
    var creating by remember { mutableStateOf(false) }
    var driversFor by remember { mutableStateOf<Zone?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var testCode by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Column(Modifier.padding(horizontal = 16.dp)) {
        if (canManage) Button(onClick = { creating = true }, modifier = Modifier.padding(vertical = 8.dp)) { Text("Add zone") }
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(testCode, { testCode = it }, label = { Text("Test a postal code") }, singleLine = true, modifier = Modifier.weight(1f))
            TextButton(enabled = testCode.isNotBlank(), onClick = { scope.launch { message = try { api.matchZone(testCode, null).let { (it.zone ?: "No zone") + " — " + it.reason } } catch (e: Exception) { e.userMessage() } } }) { Text("Check") }
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        LoadView(loader) { data ->
            if (data.unmatchedReadyDeliveries > 0) Text("${data.unmatchedReadyDeliveries} waiting deliveries match no zone.", color = MaterialTheme.colorScheme.error)
            if (data.items.isEmpty()) EmptyBox("No zones yet. Add one with postal-code prefixes like V8W.") else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                items(data.items, key = { it.id }) { z ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(z.name, fontWeight = FontWeight.SemiBold)
                                StatusChip(if (z.isActive) "active" else "inactive")
                            }
                            if (z.postcodePrefixes.isNotEmpty()) Text("Postal codes: " + z.postcodePrefixes.joinToString(), style = MaterialTheme.typography.bodySmall)
                            if (z.cities.isNotEmpty()) Text("Cities: " + z.cities.joinToString(), style = MaterialTheme.typography.bodySmall)
                            Text("Drivers: " + z.drivers.joinToString { it.name + if (it.isPrimary) " ★" else "" }.ifEmpty { "none" }, style = MaterialTheme.typography.bodySmall)
                            Text("${z.readyDeliveries} waiting for a driver", style = MaterialTheme.typography.bodySmall)
                            if (canManage) Row {
                                TextButton(onClick = { editing = z }) { Text("Edit") }
                                TextButton(onClick = { driversFor = z }) { Text("Drivers") }
                            }
                        }
                    }
                }
            }
        }
    }
    if (creating || editing != null) ZoneDialog(editing, onDismiss = { creating = false; editing = null }) { req ->
        val z = editing
        creating = false; editing = null
        scope.launch {
            message = try { if (z == null) api.createZone(req) else api.updateZone(z.id, req); loader.reload(); "Zone saved. Waiting deliveries were re-checked." } catch (e: Exception) { e.userMessage() }
        }
    }
    driversFor?.let { z ->
        ZoneDriversDialog(api, z, onDismiss = { driversFor = null }) { links ->
            driversFor = null
            scope.launch { message = try { api.setZoneDrivers(z.id, ZoneDriversRequest(links)); loader.reload(); "Drivers updated for ${z.name}." } catch (e: Exception) { e.userMessage() } }
        }
    }
}

@Composable
private fun ZoneDialog(zone: Zone?, onDismiss: () -> Unit, onSave: (ZoneRequest) -> Unit) {
    var name by remember { mutableStateOf(zone?.name ?: "") }
    var codes by remember { mutableStateOf(zone?.postcodePrefixes?.joinToString(", ") ?: "") }
    var cities by remember { mutableStateOf(zone?.cities?.joinToString(", ") ?: "") }
    var active by remember { mutableStateOf(zone?.isActive ?: true) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (zone == null) "New zone" else "Edit zone") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
                OutlinedTextField(codes, { codes = it }, label = { Text("Postal-code prefixes, comma separated") }, supportingText = { Text("e.g. V8W, V8V. Longer prefixes win.") })
                OutlinedTextField(cities, { cities = it }, label = { Text("Cities (used if no postal code matches)") })
                Row(verticalAlignment = Alignment.CenterVertically) { Switch(active, { active = it }); Text("  Active") }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && (splitList(codes).isNotEmpty() || splitList(cities).isNotEmpty()), onClick = {
                onSave(ZoneRequest(name.trim(), splitList(codes), splitList(cities), if (zone == null) null else active))
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun ZoneDriversDialog(api: OmbApi, zone: Zone, onDismiss: () -> Unit, onSave: (List<ZoneDriverLink>) -> Unit) {
    val loader = rememberLoader(Unit) { api.drivers().items.filter { it.employmentStatus == "ACTIVE" || zone.drivers.any { z -> z.id == it.id } } }
    val selected = remember { mutableStateMapOf<Int, Boolean>().apply { zone.drivers.forEach { put(it.id, true) } } }
    var primary by remember { mutableStateOf(zone.drivers.firstOrNull { it.isPrimary }?.id) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Drivers for ${zone.name}") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("Tick drivers who cover this zone. ★ = suggested first.", style = MaterialTheme.typography.bodySmall)
                LoadView(loader) { drivers: List<Driver> ->
                    Column {
                        drivers.forEach { d ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(selected[d.id] == true, { on -> selected[d.id] = on; if (!on && primary == d.id) primary = null })
                                Text(d.name, modifier = Modifier.weight(1f))
                                RadioButton(primary == d.id, { primary = d.id; selected[d.id] = true })
                                Text("★")
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSave(selected.filterValues { it }.keys.map { ZoneDriverLink(it, it == primary) }) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
