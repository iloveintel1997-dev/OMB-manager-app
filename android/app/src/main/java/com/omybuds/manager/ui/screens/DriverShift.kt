package com.omybuds.manager.ui.screens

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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Undo
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.CloseShiftRequest
import com.omybuds.manager.data.api.ClosedShift
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.ShiftOrder
import com.omybuds.manager.data.api.ShiftTotals
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch
import java.util.UUID

private val CashColor = Color(0xFF1E8E4E)
private val EmtColor = Color(0xFF2F6FA5)

fun payLabel(pay: String): String = t(when (pay) { "CASH" -> "Cash"; "EMT" -> "EMT"; else -> "Other" })

/** Cash / EMT / other totals in three coloured boxes. */
@Composable
fun MoneyRow(cash: String, emt: String, other: String, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        MoneyBox(t("Cash to hand in"), cash, CashColor, Modifier.weight(1f))
        MoneyBox(t("EMT"), emt, EmtColor, Modifier.weight(1f))
        if ((other.toBigDecimalOrNull()?.signum() ?: 0) != 0) MoneyBox(t("Other"), other, Color.Gray, Modifier.weight(1f))
    }
}

@Composable
private fun MoneyBox(label: String, value: String, color: Color, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(14.dp), color = color.copy(alpha = 0.10f), modifier = modifier) {
        Column(Modifier.padding(10.dp)) {
            Text(Fmt.money(value), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = color)
            Text(label, style = MaterialTheme.typography.labelSmall, color = color)
        }
    }
}

/** One line per order of the shift: number, customer, how they paid, amount. */
@Composable
fun ShiftOrderRow(o: ShiftOrder) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(
                o.number + (if (o.kind == "phone") " · " + t("Phone") else "") + (o.customer?.let { " · $it" } ?: ""),
                fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(Fmt.dateTime(o.at) + if (o.outcome == "FAILED") " · " + t("Delivery failed") else "", style = MaterialTheme.typography.labelSmall, color = if (o.outcome == "FAILED") OmbError else MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Surface(shape = RoundedCornerShape(50), color = (if (o.pay == "CASH") CashColor else if (o.pay == "EMT") EmtColor else Color.Gray).copy(alpha = 0.12f)) {
            Text(payLabel(o.pay), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
        }
        Text(Fmt.money(o.total), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp), color = if (o.outcome == "FAILED") OmbError else MaterialTheme.colorScheme.onSurface)
    }
}

/** What a driver carries: amount, part already promised to their assigned orders, and what is free. */
/** One driver's shift: orders done, cash and EMT, end-of-shift close, past shifts. A tab of the driver screen. */
@Composable
fun DriverShiftContent(api: OmbApi, driverId: Int, canManage: Boolean, onOpenOrder: (Int) -> Unit) {
    val loader = rememberLoader("shift", driverId) { api.driverShift(driverId) }
    var message by remember { mutableStateOf<String?>(null) }
    var closing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LoadView(loader) { data ->
        val s = data.current
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { ShiftSummaryCard(s, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp)) }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (canManage) item {
                Button(
                    onClick = { closing = true }, colors = ButtonDefaults.buttonColors(containerColor = OmbGreen),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).height(48.dp),
                ) { Text(t("End shift and settle cash")) }
            }
            item { SectionTitle(tf("Orders this shift (%s)", s.orders.size)) }
            item {
                Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
                        if (s.orders.isEmpty()) Text(t("No orders yet in this shift."), modifier = Modifier.padding(vertical = 10.dp), style = MaterialTheme.typography.bodySmall)
                        s.orders.forEachIndexed { i, o ->
                            if (i > 0) HorizontalDivider()
                            Box(Modifier.clickable(enabled = o.kind == "website") { onOpenOrder(o.id) }) { ShiftOrderRow(o) }
                        }
                    }
                }
            }
            if (data.history.isNotEmpty()) {
                item { SectionTitle(t("Past shifts")) }
                items(data.history, key = { it.id }) { h -> ClosedShiftCard(h) }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
        if (closing) CloseShiftDialog(s, onDismiss = { closing = false }) { req ->
            closing = false
            scope.launch {
                message = try {
                    val r = api.closeDriverShift(driverId, req); loader.reload()
                    tf("Shift closed: %s orders · cash %s · EMT %s.", r.delivered, Fmt.money(r.cash), Fmt.money(r.emt))
                } catch (e: Exception) { e.userMessage() }
            }
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 6.dp))
}

/** The shift at a glance: since when, orders done (website / phone), failed, and the money. */
@Composable
fun ShiftSummaryCard(s: ShiftTotals, modifier: Modifier = Modifier) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Text(tf("Shift since %s", Fmt.dateTime(s.from)), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(verticalAlignment = Alignment.Bottom, modifier = Modifier.padding(top = 4.dp)) {
                Text(s.delivered.toString(), style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold, color = OmbGreen)
                Text("  " + t("orders completed"), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 6.dp))
            }
            Text(
                tf("%s website · %s phone", s.websiteDelivered, s.phoneDelivered) + if (s.failed > 0) " · " + tf("%s failed", s.failed) else "",
                style = MaterialTheme.typography.bodySmall, color = if (s.failed > 0) OmbWarn else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            MoneyRow(s.cash, s.emt, s.other, Modifier.padding(top = 10.dp))
            Text(tf("Total collected %s", Fmt.money(s.total)), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
private fun ClosedShiftCard(h: ClosedShift) {
    Card(shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Column(Modifier.padding(12.dp)) {
            Text(Fmt.dateTime(h.startedAt) + " → " + Fmt.dateTime(h.closedAt), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
            Text(tf("%s orders · cash %s · EMT %s", h.delivered, Fmt.money(h.cash), Fmt.money(h.emt)), style = MaterialTheme.typography.bodySmall)
            h.cashReceived?.let { r ->
                val diff = h.cashDifference?.toBigDecimalOrNull()
                Text(
                    tf("Cash handed in %s", Fmt.money(r)) + when { diff == null || diff.signum() == 0 -> " ✓"; diff.signum() < 0 -> " · " + tf("short %s", Fmt.money(diff.negate().toPlainString())); else -> " · " + tf("over %s", Fmt.money(diff.toPlainString())) },
                    style = MaterialTheme.typography.bodySmall, color = if (diff != null && diff.signum() < 0) OmbError else OmbGreen,
                )
            }
            h.note?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
        }
    }
}

@Composable
private fun CloseShiftDialog(s: ShiftTotals, onDismiss: () -> Unit, onClose: (CloseShiftRequest) -> Unit) {
    var cash by remember { mutableStateOf(s.cash) }
    var note by remember { mutableStateOf("") }
    val cashOk = cash.isBlank() || cash.toBigDecimalOrNull() != null
    val diff = cash.toBigDecimalOrNull()?.subtract(s.cash.toBigDecimalOrNull() ?: java.math.BigDecimal.ZERO)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("End shift")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(tf("%s orders completed", s.delivered), fontWeight = FontWeight.SemiBold)
                MoneyRow(s.cash, s.emt, s.other)
                Text(t("Check the e-Transfers arrived in the bank before closing."), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(
                    cash, { cash = it }, label = { Text(t("Cash handed in")) }, prefix = { Text("$") }, singleLine = true, isError = !cashOk,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(),
                    supportingText = {
                        if (diff != null && diff.signum() != 0) Text(if (diff.signum() < 0) tf("Short by %s", Fmt.money(diff.negate().toPlainString())) else tf("Over by %s", Fmt.money(diff.toPlainString())), color = if (diff.signum() < 0) OmbError else OmbWarn)
                    },
                )
                OutlinedTextField(note, { note = it }, label = { Text(t("Note (optional)")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton(enabled = cashOk, onClick = { onClose(CloseShiftRequest(cash.trim().ifBlank { null }?.toBigDecimalOrNull()?.setScale(2, java.math.RoundingMode.HALF_UP)?.toPlainString(), note.trim().ifBlank { null })) }) { Text(t("Close shift")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}


/** Driver's own view: today's shift totals and their orders. No costs or profit. */
@Composable
fun MyShiftCard(api: OmbApi) {
    val loader = rememberLoader("myshift") { api.myShift() }
    var open by remember { mutableStateOf(false) }
    val data = (loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value ?: return
    val s = data.current
    Card(onClick = { open = !open }, shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tf("My shift: %s orders", s.delivered), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = { loader.reload() }) { Text(t("Refresh")) }
            }
            MoneyRow(s.cash, s.emt, s.other)
            if (open) {
                s.orders.forEach { ShiftOrderRow(it) }
            } else Text(t("Tap for my orders this shift"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
        }
    }
}
