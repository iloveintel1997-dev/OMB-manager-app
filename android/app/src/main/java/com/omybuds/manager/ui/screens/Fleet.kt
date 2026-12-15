package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import com.omybuds.manager.ui.components.PasswordField
import androidx.compose.foundation.layout.Arrangement
import com.omybuds.manager.data.api.WebsiteRegion
import androidx.compose.material3.Icon
import androidx.compose.material3.FilterChip
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.Icons
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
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

/** Drivers list with management actions for admins (add driver, choose zones, activate/deactivate). */
@Composable
fun DriverAdminList(api: OmbApi, canManage: Boolean) {
    val drivers = rememberLoader(Unit) { api.drivers().items }
    val zones = rememberLoader(Unit) { runCatching { api.zones().items }.getOrDefault(emptyList()) }
    var adding by remember { mutableStateOf(false) }
    var zonesFor by remember { mutableStateOf<Driver?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val zoneList = (zones.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()
    Column(Modifier.padding(horizontal = 16.dp)) {
        if (canManage) Button(onClick = { adding = true }, modifier = Modifier.padding(vertical = 8.dp)) { Text(t("Add driver")) }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        LoadView(drivers) { list ->
            if (list.isEmpty()) EmptyBox(t("No drivers yet")) else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(list, key = { it.id }) { d ->
                    val myZones = d.zones.map { z -> z.name + if (z.isPrimary) " ★" else "" }
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(d.name, fontWeight = FontWeight.SemiBold)
                                StatusChip(d.employmentStatus)
                            }
                            Text(t("Delivery zones: ") + myZones.ifEmpty { listOf("none yet") }.joinToString(), style = MaterialTheme.typography.bodyMedium,
                                color = if (myZones.isEmpty()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
                            Text(tf("%s active · %s delivered · %s failed", d.activeDeliveries, d.delivered, d.failed), style = MaterialTheme.typography.bodySmall)
                            d.phone?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                            if (d.userId == null) Text(t("No app login (admin assigns deliveries for them)"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            if (canManage) Row {
                                TextButton(onClick = { zonesFor = d }) { Text(t("Change zones")) }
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
    if (adding) AddDriverDialog(api, zoneList, onDismiss = { adding = false }) { form ->
        adding = false
        scope.launch {
            message = try {
                val zoneIds = form.zoneIds.toMutableList()
                // A new zone typed in the form is created first, then the driver is linked to it.
                form.newZone?.let { zoneIds += api.createZone(it).id }
                val userId = if (form.withLogin) {
                    api.createUser(CreateUserRequest(form.email.trim(), form.name.trim(), form.phone.ifBlank { null }, form.tempPassword, listOf("DRIVER"))).id
                } else null
                api.createDriver(CreateDriverRequest(form.name.trim(), form.phone.ifBlank { null }, form.email.trim().ifBlank { null }, userId, zoneIds, form.whatsapp.ifBlank { null }, form.cities))
                drivers.reload(); zones.reload()
                if (form.withLogin) "Driver added. Give them the temporary password in person; they must change it at first sign-in."
                else "Driver added. Orders in their zones will suggest them."
            } catch (e: Exception) { e.userMessage() }
        }
    }
    zonesFor?.let { d ->
        DriverZonesDialog(d, zoneList, onDismiss = { zonesFor = null }) { ids ->
            zonesFor = null
            scope.launch { message = try { api.updateDriver(d.id, UpdateDriverRequest(zoneIds = ids)); drivers.reload(); zones.reload(); "Zones updated for ${d.name}. Waiting deliveries were re-checked." } catch (e: Exception) { e.userMessage() } }
        }
    }
}

data class NewDriverForm(
    val name: String,
    val phone: String,
    val whatsapp: String = "",
    val zoneIds: List<Int>,
    val newZone: ZoneRequest?,
    val withLogin: Boolean,
    val email: String,
    val tempPassword: String,
    /** Website delivery cities picked for this driver (each is its own zone on the server). */
    val cities: List<String> = emptyList(),
)

/** Zone checkboxes shared by the add-driver and change-zones dialogs. */
@Composable
internal fun ZoneChecklist(zones: List<Zone>, selected: MutableMap<Int, Boolean>) {
    if (zones.isEmpty()) Text(t("No delivery zones yet. Create one below (or on the Zones tab)."), style = MaterialTheme.typography.bodySmall)
    zones.filter { it.isActive || selected[it.id] == true }.forEach { z ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(selected[z.id] == true, { selected[z.id] = it })
            Column(Modifier.weight(1f)) {
                Text(z.name)
                Text((z.postcodePrefixes + z.cities).joinToString(", ").ifBlank { "—" }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Cities from the website's Delivery page, loaded once per dialog. */
@Composable
internal fun rememberWebsiteCities(api: OmbApi): List<WebsiteRegion>? {
    val loader = rememberLoader(Unit) { api.websiteCities().regions }
    return (loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value
}

/**
 * Pick the website delivery cities a driver covers (several allowed). Orders with an address in a picked city
 * suggest this driver. Shows who already covers each city.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CityPicker(regions: List<WebsiteRegion>?, selected: MutableMap<String, Boolean>, self: Int? = null) {
    if (regions == null) { Text(t("Loading cities…"), style = MaterialTheme.typography.bodySmall); return }
    regions.forEach { r ->
        Text(t(r.region), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 8.dp, bottom = 2.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            r.cities.forEach { c ->
                val on = selected[c.city] == true
                val others = c.drivers.filter { it.id != self }.map { it.name.substringBefore(' ') }
                FilterChip(
                    selected = on,
                    onClick = { selected[c.city] = !on },
                    label = { Text(if (others.isEmpty()) c.city else "${c.city} · ${others.joinToString()}") },
                    leadingIcon = if (on) ({ Icon(Icons.Default.Check, null, Modifier.size(16.dp)) }) else null,
                )
            }
        }
    }
    val n = selected.count { it.value }
    Text(if (n == 0) t("No city picked yet") else tf("%s cities picked", n), style = MaterialTheme.typography.bodySmall, color = if (n == 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 4.dp))
}

/** Zones that are not one of the website cities (custom areas made on the Zones tab). */
internal fun customZones(zones: List<Zone>, regions: List<WebsiteRegion>?): List<Zone> {
    val cityZoneIds = regions.orEmpty().flatMap { r -> r.cities.mapNotNull { it.zoneId } }.toSet()
    return zones.filter { it.id !in cityZoneIds }
}

@Composable
internal fun AddDriverDialog(api: OmbApi, zones: List<Zone>, onDismiss: () -> Unit, onSave: (NewDriverForm) -> Unit) {
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var whatsapp by remember { mutableStateOf("") }
    val selected = remember { mutableStateMapOf<Int, Boolean>() }
    val regions = rememberWebsiteCities(api)
    val cities = remember { mutableStateMapOf<String, Boolean>() }
    var withLogin by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var temp by remember { mutableStateOf("") }
    val loginOk = !withLogin || (email.contains('@') && temp.length >= 12)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Add driver")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(name, { name = it }, label = { Text(t("Name")) }, singleLine = true)
                OutlinedTextField(phone, { phone = it }, label = { Text(t("Phone (optional)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
                OutlinedTextField(whatsapp, { whatsapp = it }, label = { Text(t("WhatsApp (if different from phone)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
                Text(t("Delivery cities"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp))
                Text(t("Pick every city this driver covers. New orders in these cities will suggest this driver."), style = MaterialTheme.typography.bodySmall)
                CityPicker(regions, cities)
                val extra = customZones(zones, regions)
                if (extra.isNotEmpty()) {
                    Text(t("Other zones"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp))
                    ZoneChecklist(extra, selected)
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                    Switch(withLogin, { withLogin = it })
                    Text(t("  Driver signs in to the app (optional)"))
                }
                if (withLogin) {
                    OutlinedTextField(email, { email = it }, label = { Text(t("Email (sign-in)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                    PasswordField(temp, { temp = it }, "Temporary password (12+)")
                }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && loginOk, onClick = {
                onSave(NewDriverForm(name, phone, whatsapp, selected.filterValues { it }.keys.toList(), null, withLogin, email, temp, cities = cities.filterValues { it }.keys.toList()))
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun DriverZonesDialog(driver: Driver, zones: List<Zone>, onDismiss: () -> Unit, onSave: (List<Int>) -> Unit) {
    val selected = remember { mutableStateMapOf<Int, Boolean>().apply { driver.zones.forEach { put(it.id, true) } } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Zones for %s", driver.name)) },
        text = { Column(Modifier.verticalScroll(rememberScrollState())) { ZoneChecklist(zones, selected) } },
        confirmButton = { TextButton(onClick = { onSave(selected.filterValues { it }.keys.toList()) }) { Text(t("Save")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

/** Delivery zones: postal-code prefixes / cities and the drivers who cover them. */

@Composable
internal fun ZoneDialog(zone: Zone?, onDismiss: () -> Unit, onSave: (ZoneRequest) -> Unit) {
    var name by remember { mutableStateOf(zone?.name ?: "") }
    var codes by remember { mutableStateOf(zone?.postcodePrefixes?.joinToString(", ") ?: "") }
    var cities by remember { mutableStateOf(zone?.cities?.joinToString(", ") ?: "") }
    var active by remember { mutableStateOf(zone?.isActive ?: true) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (zone == null) "New zone" else "Edit zone") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(name, { name = it }, label = { Text(t("Name")) }, singleLine = true)
                OutlinedTextField(codes, { codes = it }, label = { Text(t("Postal-code prefixes, comma separated")) }, supportingText = { Text(t("e.g. V8W, V8V. Longer prefixes win.")) })
                OutlinedTextField(cities, { cities = it }, label = { Text(t("Cities (used if no postal code matches)")) })
                Row(verticalAlignment = Alignment.CenterVertically) { Switch(active, { active = it }); Text(t("  Active")) }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && (splitList(codes).isNotEmpty() || splitList(cities).isNotEmpty()), onClick = {
                onSave(ZoneRequest(name.trim(), splitList(codes), splitList(cities), if (zone == null) null else active))
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
internal fun ZoneDriversDialog(api: OmbApi, zone: Zone, onDismiss: () -> Unit, onSave: (List<ZoneDriverLink>) -> Unit) {
    val loader = rememberLoader(Unit) { api.drivers().items.filter { it.employmentStatus == "ACTIVE" || zone.drivers.any { z -> z.id == it.id } } }
    val selected = remember { mutableStateMapOf<Int, Boolean>().apply { zone.drivers.forEach { put(it.id, true) } } }
    var primary by remember { mutableStateOf(zone.drivers.firstOrNull { it.isPrimary }?.id) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Drivers for %s", zone.name)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(t("Tick drivers who cover this zone. ★ = suggested first."), style = MaterialTheme.typography.bodySmall)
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
        confirmButton = { TextButton(onClick = { onSave(selected.filterValues { it }.keys.map { ZoneDriverLink(it, it == primary) }) }) { Text(t("Save")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
