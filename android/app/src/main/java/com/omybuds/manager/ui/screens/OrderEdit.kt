package com.omybuds.manager.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.OrderItem
import com.omybuds.manager.data.api.StockProduct
import com.omybuds.manager.data.api.StockVariation
import com.omybuds.manager.data.api.SwapItemRequest
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

/** Orange used for "Complete" everywhere in the app. */
internal val CompleteOrange = Color(0xFFF57C00)

/**
 * Change one item of a customer's order (Paul, 2026-12-18): the product ran out before it was marked out of stock, so
 * the owner gives the customer another one. Search, pick the size and quantity, confirm. The website order changes at
 * the same price, and the delivery takes the new item from stock.
 */
@Composable
internal fun SwapItemDialog(api: OmbApi, orderId: Int, orderNumber: String, item: OrderItem, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    val loader = rememberLoader("swap-pick", submitted) { api.stockProducts(submitted.ifBlank { null }, "all") }
    var product by remember { mutableStateOf<StockProduct?>(null) }
    var size by remember { mutableStateOf<StockVariation?>(null) }
    var qty by remember { mutableStateOf(item.quantity.coerceIn(1, 100)) }
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val p = product
    val newName = p?.let { it.name + (size?.let { s -> " - " + s.option } ?: "") }

    if (confirming && p != null) {
        AlertDialog(
            onDismissRequest = { if (!busy) confirming = false },
            icon = { Icon(Icons.Filled.SwapHoriz, null) },
            title = { Text(tf("Change item on order #%s?", orderNumber)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("− ${item.quantity}× ${item.name}", color = MaterialTheme.colorScheme.error)
                    Text("+ ${qty}× $newName", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
                    Text(tf("The price stays %s, so the order total does not change.", Fmt.money(item.total)), style = MaterialTheme.typography.bodySmall)
                    Text(t("The website order changes now. Stock follows the new item when the order is delivered."), style = MaterialTheme.typography.bodySmall)
                    error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                }
            },
            confirmButton = {
                Button(enabled = !busy, onClick = {
                    busy = true; error = null
                    scope.launch {
                        try {
                            val r = api.swapOrderItem(orderId, SwapItemRequest(item.wcLineItemId, p.wcProductId, size?.wcVariationId ?: 0, qty))
                            onDone(r.text.ifBlank { t("Item changed.") })
                        } catch (e: Exception) { error = e.userMessage() }
                        busy = false
                    }
                }) {
                    if (busy) CircularProgressIndicator(Modifier.padding(end = 6.dp).size(18.dp), strokeWidth = 2.dp, color = Color.White)
                    Text(t("Yes, change it"))
                }
            },
            dismissButton = { TextButton(onClick = { confirming = false }, enabled = !busy) { Text(t("Back")) } },
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (p == null) t("Change item") else p.name) },
        text = {
            if (p == null) {
                Column {
                    Text(tf("Replace: %s", "${item.quantity}× ${item.name}"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(
                        query, { query = it; if (it.length >= 2 || it.isEmpty()) submitted = it }, singleLine = true,
                        placeholder = { Text(t("Search product")) }, leadingIcon = { Icon(Icons.Filled.Search, null) },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }),
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                    Box(Modifier.heightIn(max = 420.dp).padding(top = 8.dp)) {
                        LoadView(loader) { data ->
                            LazyColumn {
                                if (data.products.isEmpty()) item { Text(t("No products")) }
                                items(data.products, key = { it.wcProductId }) { sp ->
                                    val out = sp.websiteStatus == "outofstock"
                                    Column(Modifier.fillMaxWidth().clickable { product = sp; size = sp.variations.firstOrNull { it.websiteStatus != "outofstock" } ?: sp.variations.firstOrNull() }.padding(vertical = 10.dp)) {
                                        Text(sp.name, fontWeight = FontWeight.SemiBold, color = if (out) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
                                        val stock = sp.stocks.firstOrNull()
                                        Text(
                                            listOfNotNull(
                                                if (out) t("Out of stock on website") else null,
                                                stock?.takeIf { it.counted }?.let { tf("Available: %s %s", it.available, if (it.unit == "g") "g" else t("pcs")) },
                                            ).joinToString(" · ").ifBlank { sp.price?.let { Fmt.money(it) } ?: "" },
                                            style = MaterialTheme.typography.bodySmall, color = if (out) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    HorizontalDivider()
                                }
                            }
                        }
                    }
                }
            } else {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { product = null; size = null }) { Text("‹ " + t("Other product")) }
                    if (p.variations.isNotEmpty()) {
                        Text(t("Size"), fontWeight = FontWeight.SemiBold)
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            p.variations.forEach { v ->
                                FilterChip(
                                    selected = size == v, onClick = { size = v },
                                    label = { Text(v.option + if (v.websiteStatus == "outofstock") " · " + t("out") else "") },
                                )
                            }
                        }
                    }
                    Text(t("Quantity"), fontWeight = FontWeight.SemiBold)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { if (qty > 1) qty-- }) { Icon(Icons.Filled.Remove, "-") }
                        Text(qty.toString(), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 12.dp))
                        IconButton(onClick = { if (qty < 100) qty++ }) { Icon(Icons.Filled.Add, "+") }
                    }
                    Text(tf("The price stays %s, so the order total does not change.", Fmt.money(item.total)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        confirmButton = {
            if (p != null) Button(enabled = p.variations.isEmpty() || size != null, onClick = { confirming = true }) { Text(t("Next")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

/** "Complete all" asks once, with the count, before every delivered order is completed on the website. */
@Composable
internal fun CompleteAllDialog(count: Int, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Filled.DoneAll, null, tint = CompleteOrange) },
        title = { Text(tf("Complete %s orders?", count)) },
        text = { Text(t("Every website order the drivers marked delivered becomes Completed here and on the website. Orders not delivered yet are not touched.")) },
        confirmButton = { Button(onClick = onConfirm, colors = ButtonDefaults.buttonColors(containerColor = CompleteOrange)) { Text(t("Complete all")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

/** Completing a phone order takes its items from stock (the driver's sheet first), so it asks once. */
@Composable
internal fun CompletePhoneDialog(number: String, driverName: String?, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Filled.DoneAll, null, tint = CompleteOrange) },
        title = { Text(tf("Complete %s?", number)) },
        text = {
            Text(
                if (driverName != null) tf("The order is marked delivered. Its items come off %s's stock (items not on their sheet come off the main stock).", driverName)
                else t("The order is marked delivered and its items come off the main stock."),
            )
        },
        confirmButton = { Button(onClick = onConfirm, colors = ButtonDefaults.buttonColors(containerColor = CompleteOrange)) { Text(t("Complete")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
