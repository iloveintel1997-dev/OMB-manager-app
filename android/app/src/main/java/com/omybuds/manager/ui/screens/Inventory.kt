package com.omybuds.manager.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.AdjustmentRequest
import com.omybuds.manager.data.api.InventoryItem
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.util.UUID

private val ADJUST_REASONS = listOf("COUNT_CORRECTION" to "Count correction", "DAMAGE" to "Damaged", "RETURN" to "Customer return", "OPENING_BALANCE" to "Opening balance", "OTHER" to "Other")

@Composable
fun InventoryScreen(api: OmbApi, me: Me) {
    var filter by rememberSaveable { mutableStateOf("all") }
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    val loader = rememberLoader(filter, submitted) { api.inventory(submitted.ifBlank { null }, filter) }
    var adjusting by remember { mutableStateOf<InventoryItem?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        OutlinedTextField(query, { query = it }, singleLine = true, label = { Text("Search product") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }), modifier = Modifier.fillMaxWidth())
        Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("all" to "All", "uncounted" to "Not counted", "low" to "Low", "out" to "Out").forEach { (v, l) -> FilterChip(selected = filter == v, onClick = { filter = v }, label = { Text(l) }) }
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        LoadView(loader) { page ->
            if (page.items.isEmpty()) EmptyBox("No items") else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(page.items, key = { it.id }) { i ->
                    Card(Modifier.fillMaxWidth().clickable(enabled = me.can(Perm.INVENTORY_ADJUST)) { adjusting = i }) {
                        Column(Modifier.padding(12.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(i.label, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                i.alert?.let { StatusChip(it) }
                            }
                            Text((if (i.counted) "On hand: ${i.onHand}" else "Not counted yet: tap to enter the opening count") + " · alert at ≤ ${i.lowStockThreshold} · website: ${i.wooStockStatus ?: "—"}", style = MaterialTheme.typography.bodySmall)
                            Text("Price ${Fmt.money(i.retailPrice)}" + (i.unitCost?.let { " · cost ${Fmt.money(it)}" } ?: ""), style = MaterialTheme.typography.bodySmall)
                            if (i.counted && i.onHand <= 0 && i.wooStockStatus == "instock") Text("Website still shows in stock. Mark it out of stock on the website.", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }

    adjusting?.let { item ->
        AdjustDialog(item, onDismiss = { adjusting = null }) { req ->
            adjusting = null
            scope.launch {
                message = try {
                    val r = api.adjust(UUID.randomUUID().toString(), req)
                    loader.reload()
                    val status = ((r["adjustment"] as? JsonObject)?.get("status") as? JsonPrimitive)?.contentOrNull
                    if (status == "APPLIED") "Adjustment applied." else "Adjustment submitted. It takes effect after a manager approves it."
                } catch (e: Exception) { e.userMessage() }
            }
        }
    }
}

@Composable
private fun AdjustDialog(item: InventoryItem, onDismiss: () -> Unit, onSubmit: (AdjustmentRequest) -> Unit) {
    var delta by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("COUNT_CORRECTION") }
    var note by remember { mutableStateOf("") }
    var pushOut by remember { mutableStateOf(false) }
    val value = delta.toIntOrNull()
    val invalid = value == null || value == 0 || item.onHand + value < 0
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Adjust ${item.label}") },
        text = {
            Column {
                Text("Current on hand: ${item.onHand}")
                OutlinedTextField(delta, { delta = it.filter { c -> c.isDigit() || c == '-' }.take(6) }, label = { Text("Change (e.g. -2 or 5)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), singleLine = true)
                if (value != null && item.onHand + value < 0) Text("Stock cannot go below zero.", color = MaterialTheme.colorScheme.error)
                ADJUST_REASONS.forEach { (code, label) -> Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { reason = code }) { RadioButton(reason == code, { reason = code }); Text(label) } }
                OutlinedTextField(note, { note = it }, label = { Text("Note") })
                Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(pushOut, { pushOut = it }); Text("Also update the website stock status") }
            }
        },
        confirmButton = { TextButton(enabled = !invalid && (reason != "OTHER" || note.isNotBlank()), onClick = { onSubmit(AdjustmentRequest(item.wcProductId, item.wcVariationId, value!!, reason, note.ifBlank { null }, pushOut)) }) { Text("Submit") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
