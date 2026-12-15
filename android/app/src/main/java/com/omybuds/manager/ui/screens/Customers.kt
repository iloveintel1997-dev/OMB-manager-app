package com.omybuds.manager.ui.screens

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Loyalty
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import com.omybuds.manager.data.api.BlockRequest
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.CustomerNoteRequest
import com.omybuds.manager.data.api.CustomerProfile
import com.omybuds.manager.data.api.CustomerRow
import com.omybuds.manager.data.api.CustomerWebsite
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.StatusChip
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

private val SEGMENTS = listOf(null to "All", "returning" to "Returning", "new" to "One order", "no_orders" to "No orders yet", "inactive" to "Inactive 90+ days", "blocked" to "Blocked")

private fun initials(name: String?) = (name ?: "?").split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1).uppercase() }.ifBlank { "?" }

/** All customers: website accounts and everyone who ordered, with contact, points and spend. */
@Composable
fun CustomersScreen(api: OmbApi, onReviews: () -> Unit = {}, onOpen: (Int) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var submitted by rememberSaveable { mutableStateOf("") }
    var segment by rememberSaveable { mutableStateOf<String?>(null) }
    val loader = rememberLoader(submitted, segment) { api.customers(submitted.ifBlank { null }, pageSize = 100, segment = segment) }
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            query, { query = it }, singleLine = true, placeholder = { Text(t("Search name, phone or email")) },
            leadingIcon = { Icon(Icons.Filled.Search, null) },
            trailingIcon = { IconButton(onClick = { submitted = query; loader.reload() }) { Icon(Icons.Filled.Refresh, t("Refresh")) } },
            shape = RoundedCornerShape(14.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submitted = query }),
            modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp),
        )
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SEGMENTS.forEach { (key, label) ->
                FilterChip(selected = segment == key, onClick = { segment = key }, label = { Text(t(label)) },
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = OmbGreen, selectedLabelColor = Color.White))
            }
        }
        LoadView(loader) { page ->
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item { ReviewsBanner(api, onReviews) }
                item { Text(tf("%s customers", page.total), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp)) }
                if (page.items.isEmpty()) item { EmptyBox(t("No customers found")) }
                items(page.items, key = { it.id }) { c -> CustomerCard(c) { onOpen(c.id) } }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
}

@Composable
private fun CustomerCard(c: CustomerRow, onClick: () -> Unit) {
    Card(
        shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onClick),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(CircleShape).background(if (c.blockedAt != null) MaterialTheme.colorScheme.error else OmbGreen), contentAlignment = Alignment.Center) {
                Text(if (c.blockedAt != null) "⛔" else initials(c.displayName), color = Color.White, fontWeight = FontWeight.Bold)
            }
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Text(c.displayName ?: c.email ?: "—", fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (c.blockedAt != null) Text(t("Blocked") + (c.blockedReason?.let { " · $it" } ?: ""), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOfNotNull(c.phone, c.city).joinToString(" · ").ifBlank { c.email ?: "" }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                    Text(tf("%s orders", c.orderCount), style = MaterialTheme.typography.labelSmall)
                    c.lastOrderAt?.let { Text(" · " + tf("last %s", Fmt.dateTime(it)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(Fmt.money(c.totalSpent), fontWeight = FontWeight.Bold, color = OmbGreen)
                c.points?.let { p ->
                    Surface(shape = RoundedCornerShape(50), color = OmbAccent.copy(alpha = 0.18f), modifier = Modifier.padding(top = 4.dp)) {
                        Text(tf("%s pts", p), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = OmbGreen, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                    }
                }
            }
        }
    }
}

/** One customer: contact, spend, points with history, reviews, orders and private notes. */
@Composable
fun CustomerDetailScreen(api: OmbApi, me: Me, id: Int, onOpenOrder: (Int) -> Unit) {
    val loader = rememberLoader("customer", id) { api.customer(id) }
    var web by remember { mutableStateOf<CustomerWebsite?>(null) }
    var webError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id) { try { web = api.customerWebsite(id) } catch (e: Exception) { webError = e.userMessage() } }
    LoadView(loader) { c -> CustomerBody(api, me, c, web, webError, onOpenOrder) { loader.reload() } }
}

@Composable
private fun CustomerBody(api: OmbApi, me: Me, c: CustomerProfile, web: CustomerWebsite?, webError: String?, onOpenOrder: (Int) -> Unit, reload: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var note by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    var blocking by remember { mutableStateOf(false) }
    val phone = c.phone ?: web?.account?.billing?.phone
    val email = c.email ?: web?.account?.email
    val address = web?.account?.shipping?.address ?: web?.account?.billing?.address ?: c.addressHistory.firstOrNull()?.let { Fmt.address(it) }?.takeIf { it != "—" }
    fun open(uri: String, action: String = Intent.ACTION_VIEW) = runCatching { context.startActivity(Intent(action, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp)) {
        Card(shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(18.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(52.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
                        Text(initials(c.displayName), color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    }
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(c.displayName ?: email ?: "—", color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text(
                            listOfNotNull(
                                if (c.isReturning) t("Returning customer") else if (c.orderCount == 1) t("One order") else t("No orders yet"),
                                if (c.isInactive) t("inactive 90+ days") else null,
                                (web?.account?.registeredAt ?: c.registeredAt)?.let { tf("member since %s", it.take(10)) },
                            ).joinToString(" · "),
                            color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
                Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    HeroStat(t("Spent"), Fmt.money(c.totalSpent))
                    HeroStat(t("Orders"), c.orderCount.toString())
                    HeroStat(t("Avg order"), Fmt.money(c.averageOrderValue))
                    HeroStat(t("Points"), (web?.points ?: c.points)?.toString() ?: "—", OmbAccent)
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            ContactButton(Icons.Filled.Call, t("Call"), phone != null) { open("tel:" + Uri.encode(phone), Intent.ACTION_DIAL) }
            ContactButton(Icons.Filled.Sms, t("SMS"), phone != null) { open("sms:" + Uri.encode(phone)) }
            ContactButton(Icons.AutoMirrored.Filled.Chat, "WhatsApp", phone != null) {
                val digits = phone!!.filter { it.isDigit() }.let { if (it.length == 10) "1$it" else it }
                open("https://wa.me/$digits")
            }
            ContactButton(Icons.Filled.Email, t("Email"), email != null) { open("mailto:$email") }
            ContactButton(Icons.Filled.LocationOn, t("Map"), address != null) { open("geo:0,0?q=" + Uri.encode(address)) }
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 8.dp)) }

        if (c.blockedAt != null) {
            Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.errorContainer, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
                Column(Modifier.padding(14.dp)) {
                    Text("⛔ " + t("Blocked customer"), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onErrorContainer)
                    Text(tf("Since %s", Fmt.dateTime(c.blockedAt)) + (c.blockedReason?.let { " · $it" } ?: ""), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onErrorContainer)
                    Text(t("Their new orders (same account, phone or email) get no driver and you are alerted."), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onErrorContainer, modifier = Modifier.padding(top = 2.dp))
                    if (me.can(Perm.CUSTOMERS_NOTE)) OutlinedButton(onClick = {
                        scope.launch { message = try { api.unblockCustomer(c.id); reload(); t("Customer unblocked.") } catch (e: Exception) { e.userMessage() } }
                    }, modifier = Modifier.padding(top = 6.dp)) { Text(t("Unblock")) }
                }
            }
        } else if (me.can(Perm.CUSTOMERS_NOTE)) {
            OutlinedButton(onClick = { blocking = true }, colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error), modifier = Modifier.padding(top = 10.dp).fillMaxWidth()) {
                Text("⛔ " + t("Block customer (spam orders)"))
            }
        }
        if (blocking) BlockDialog(c.displayName ?: email ?: "", onDismiss = { blocking = false }) { reason ->
            blocking = false
            scope.launch { message = try { api.blockCustomer(c.id, BlockRequest(reason)); reload(); t("Customer blocked. Their open orders lost the driver suggestion.") } catch (e: Exception) { e.userMessage() } }
        }

        Block(t("Contact")) {
            Info(t("Phone"), phone)
            Info(t("Email"), email)
            web?.account?.username?.let { Info(t("Website login"), it) }
            Info(t("Delivery address"), web?.account?.shipping?.address)
            Info(t("Billing address"), web?.account?.billing?.address)
            if (web?.account == null) c.addressHistory.mapNotNull { a -> Fmt.address(a).takeIf { it != "—" } }.take(3).forEach { Info(t("Address used"), it) }
            c.ordersPer30Days?.let { Info(t("Orders per month"), it) }
            c.firstOrderAt?.let { Info(t("First order"), Fmt.dateTime(it)) }
            c.lastOrderAt?.let { Info(t("Last order"), Fmt.dateTime(it)) }
        }

        Block(t("Loyalty points")) {
            when {
                web == null && webError == null -> Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp); Text("  " + t("Loading from the website…")) }
                webError != null -> Text(tf("Could not load from the website: %s", webError), color = OmbWarn, style = MaterialTheme.typography.bodySmall)
                web?.points == null -> Text(t("No website account, so no points."), style = MaterialTheme.typography.bodySmall)
                else -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Loyalty, null, tint = OmbGreen)
                        Text("  " + tf("%s points now", web.points), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    }
                    web.pointsHistory.forEach { h ->
                        Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                            Column(Modifier.weight(1f)) {
                                Text(pointsLabel(h.type) + (h.orderId?.let { " · #$it" } ?: ""), style = MaterialTheme.typography.bodyMedium)
                                h.date?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                            Text((if (h.points > 0) "+" else "") + h.points, fontWeight = FontWeight.SemiBold, color = if (h.points >= 0) OmbGreen else MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
        }

        Block(t("Reviews")) {
            val reviews = web?.reviews.orEmpty()
            if (web != null && reviews.isEmpty()) Text(t("No reviews from this customer."), style = MaterialTheme.typography.bodySmall)
            reviews.forEachIndexed { i, r ->
                if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(r.product ?: "—", fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    (1..5).forEach { s -> Icon(if ((r.rating ?: 0) >= s) Icons.Filled.Star else Icons.Filled.StarBorder, null, Modifier.size(16.dp), tint = Color(0xFFF2B01E)) }
                }
                if (r.review.isNotBlank()) Text(r.review, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 2.dp))
                Text(listOfNotNull(r.date?.take(10), if (r.verified) t("verified buyer") else null, r.status?.takeIf { it != "approved" }?.let { t(it) }).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        Block(tf("Orders (%s)", c.orders.size)) {
            if (c.orders.isEmpty()) Text(t("No orders yet."), style = MaterialTheme.typography.bodySmall)
            c.orders.forEach { o ->
                Row(Modifier.fillMaxWidth().clickable { onOpenOrder(o.id) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("#${o.wcOrderNumber}", fontWeight = FontWeight.SemiBold)
                        Text(Fmt.dateTime(o.dateCreated), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    StatusChip(o.status, orderStatusLabel(o.status))
                    Text("  " + Fmt.money(o.total), fontWeight = FontWeight.SemiBold)
                }
            }
        }

        Block(t("Private notes")) {
            if (c.notes.isEmpty()) Text(t("Only staff see these notes."), style = MaterialTheme.typography.bodySmall)
            c.notes.forEach { n -> Text("${Fmt.dateTime(n.createdAt)} · ${n.body}", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(bottom = 4.dp)) }
            if (me.can(Perm.CUSTOMERS_NOTE)) {
                OutlinedTextField(note, { note = it }, label = { Text(t("Add a note (preferences, warnings…)")) }, modifier = Modifier.fillMaxWidth().padding(top = 6.dp))
                Button(enabled = note.isNotBlank(), onClick = {
                    scope.launch { message = try { api.addCustomerNote(c.id, CustomerNoteRequest(note.trim())); note = ""; reload(); t("Note saved.") } catch (e: Exception) { e.userMessage() } }
                }, colors = ButtonDefaults.buttonColors(containerColor = OmbGreen), modifier = Modifier.padding(top = 6.dp)) { Text(t("Save note")) }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun BlockDialog(name: String, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var reason by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Block %s?", name)) },
        text = {
            Column {
                Text(t("New orders from this customer (same account, phone or email) will not be suggested to drivers and cannot be given to a driver. Admins get an alert for each one. The website is not changed. You can unblock at any time."), style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(reason, { reason = it.take(255) }, label = { Text(t("Reason (e.g. fake orders)")) }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            }
        },
        confirmButton = { TextButton(enabled = reason.isNotBlank(), onClick = { onConfirm(reason.trim()) }) { Text(t("Block"), color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

private fun pointsLabel(type: String): String = when (type) {
    "registration" -> t("Sign-up bonus")
    "pro_conversion_points" -> t("Points from an order")
    "points_on_order", "order_points" -> t("Points from an order")
    "referral_points", "reference_details" -> t("Referral")
    "cart_subtotal_point", "points_deduct", "deduct_points" -> t("Points used")
    "admin_points" -> t("Changed by admin")
    else -> type.replace('_', ' ').replaceFirstChar { it.uppercase() }
}

@Composable
private fun HeroStat(label: String, value: String, color: Color = Color.White) {
    Column {
        Text(value, color = color, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text(label, color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun ContactButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        FilledTonalIconButton(onClick = onClick, enabled = enabled) { Icon(icon, label) }
        Text(label, style = MaterialTheme.typography.labelSmall, color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Block(title: String, content: @Composable () -> Unit) {
    Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(Modifier.padding(14.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 6.dp))
            content()
        }
    }
}

@Composable
private fun Info(label: String, value: String?) {
    if (value.isNullOrBlank()) return
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(130.dp))
        Text(value, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
    }
}
