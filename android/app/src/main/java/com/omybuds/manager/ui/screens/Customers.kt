package com.omybuds.manager.ui.screens

import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Tune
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
    var filter by remember { mutableStateOf(CustomerFilter()) }
    var editingFilter by remember { mutableStateOf(false) }
    val loader = rememberLoader(submitted, segment, filter.toString()) {
        api.customers(
            submitted.ifBlank { null }, pageSize = 100, segment = segment, city = filter.city, minPoints = filter.minPoints, minOrders = filter.minOrders, maxOrders = filter.maxOrders,
            minSpent = filter.minSpent, orderedWithinDays = filter.orderedWithinDays, notOrderedDays = filter.notOrderedDays, account = filter.account, bonus = filter.bonus, sort = filter.sort,
        )
    }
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
            val active = filter.activeCount()
            FilterChip(
                selected = active > 0, onClick = { editingFilter = true },
                label = { Text(if (active > 0) tf("Filters · %s", active) else t("Filters")) },
                leadingIcon = { Icon(Icons.Filled.Tune, null, Modifier.size(18.dp)) },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = OmbAccent.copy(alpha = 0.35f)),
            )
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
    if (editingFilter) CustomerFilterDialog(api, filter, onDismiss = { editingFilter = false }) { filter = it; editingFilter = false }
}

/** Customer list filters (all optional). */
data class CustomerFilter(
    val city: String? = null, val minPoints: Int? = null, val minOrders: Int? = null, val maxOrders: Int? = null, val minSpent: Int? = null,
    val orderedWithinDays: Int? = null, val notOrderedDays: Int? = null, val account: String? = null, val bonus: String? = null, val sort: String = "recent",
) {
    fun activeCount() = listOf(city, minPoints, minOrders ?: maxOrders, minSpent, orderedWithinDays ?: notOrderedDays, account, bonus).count { it != null } + if (sort != "recent") 1 else 0
}

@Composable
private fun FilterGroup(title: String, content: @Composable () -> Unit) {
    Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) { content() }
}

@Composable
private fun CustomerFilterDialog(api: OmbApi, current: CustomerFilter, onDismiss: () -> Unit, onApply: (CustomerFilter) -> Unit) {
    var f by remember { mutableStateOf(current) }
    val cities = rememberLoader("customer-cities") { api.customerCities().cities }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Filter customers")) },
        text = {
            Column(Modifier.heightIn(max = 540.dp).verticalScroll(rememberScrollState())) {
                FilterGroup(t("Sort by")) {
                    listOf("recent" to "Last order", "spent" to "Most spent", "orders" to "Most orders", "points" to "Most points", "bonus" to "Most 1,000 bonuses", "newest" to "Newest account", "name" to "Name").forEach { (v, l) ->
                        FilterChip(f.sort == v, onClick = { f = f.copy(sort = v) }, label = { Text(t(l)) })
                    }
                }
                FilterGroup(t("City")) {
                    FilterChip(f.city == null, onClick = { f = f.copy(city = null) }, label = { Text(t("Any")) })
                    ((cities.state as? com.omybuds.manager.ui.components.Load.Ok)?.value.orEmpty()).take(30).forEach { c ->
                        FilterChip(f.city.equals(c.city, true), onClick = { f = f.copy(city = c.city) }, label = { Text("${c.city} · ${c.count}") })
                    }
                }
                FilterGroup(t("Points")) {
                    listOf(null to "Any", 100 to "100+", 500 to "500+", 1000 to "1,000+", 2000 to "2,000+").forEach { (v, l) -> FilterChip(f.minPoints == v, onClick = { f = f.copy(minPoints = v) }, label = { Text(t(l)) }) }
                }
                FilterGroup(t("1,000-point bonus (every 7 orders)")) {
                    listOf(null to "Any", "yes" to "Received at least once", "no" to "Never received").forEach { (v, l) -> FilterChip(f.bonus == v, onClick = { f = f.copy(bonus = v) }, label = { Text(t(l)) }) }
                }
                FilterGroup(t("Orders")) {
                    listOf(Triple(null, null, "Any"), Triple(1, 1, "1"), Triple(2, 6, "2–6"), Triple(7, null, "7+"), Triple(14, null, "14+")).forEach { (mn, mx, l) ->
                        FilterChip(f.minOrders == mn && f.maxOrders == mx, onClick = { f = f.copy(minOrders = mn, maxOrders = mx) }, label = { Text(t(l)) })
                    }
                }
                FilterGroup(t("Spent")) {
                    listOf(null to "Any", 200 to "$200+", 500 to "$500+", 1000 to "$1,000+", 3000 to "$3,000+").forEach { (v, l) -> FilterChip(f.minSpent == v, onClick = { f = f.copy(minSpent = v) }, label = { Text(t(l)) }) }
                }
                FilterGroup(t("Last order")) {
                    listOf(Triple(null, null, "Any"), Triple(7, null, "Last 7 days"), Triple(30, null, "Last 30 days"), Triple(null, 30, "None for 30+ days"), Triple(null, 60, "None for 60+ days"), Triple(null, 90, "None for 90+ days")).forEach { (w, n, l) ->
                        FilterChip(f.orderedWithinDays == w && f.notOrderedDays == n, onClick = { f = f.copy(orderedWithinDays = w, notOrderedDays = n) }, label = { Text(t(l)) })
                    }
                }
                FilterGroup(t("Website account")) {
                    listOf(null to "Any", "yes" to "Has an account", "no" to "Guest only").forEach { (v, l) -> FilterChip(f.account == v, onClick = { f = f.copy(account = v) }, label = { Text(t(l)) }) }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onApply(f) }) { Text(t("Apply")) } },
        dismissButton = { TextButton(onClick = { onApply(CustomerFilter()) }) { Text(t("Clear all")) } },
    )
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
                if (c.bonusCount > 0) Text(tf("1,000 bonus ×%s", c.bonusCount), style = MaterialTheme.typography.labelSmall, color = Color(0xFFB8860B), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 2.dp))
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
                else -> LoyaltyPanel(web, onOpenOrder)
            }
        }

        web?.bonus?.let { b -> Block(t("1,000-point bonus (every 7 orders)")) { BonusPanel(b) } }

        var deleted by remember { mutableStateOf(setOf<Int>()) }
        var deleting by remember { mutableStateOf<com.omybuds.manager.data.api.CustomerReview?>(null) }
        Block(t("Reviews")) {
            val reviews = web?.reviews.orEmpty().filter { it.commentId == null || it.commentId !in deleted }
            if (web != null && reviews.isEmpty()) Text(t("No reviews from this customer."), style = MaterialTheme.typography.bodySmall)
            reviews.forEachIndexed { i, r ->
                if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text((r.orderNumber?.let { "#$it · " } ?: "") + (r.product ?: "—"), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    (1..5).forEach { s -> Icon(if ((r.rating ?: 0) >= s) Icons.Filled.Star else Icons.Filled.StarBorder, null, Modifier.size(16.dp), tint = Color(0xFFF2B01E)) }
                    if (r.commentId != null && r.status != "rejected" && me.can(Perm.ORDERS_UPDATE_STATUS)) IconButton(onClick = { deleting = r }, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Filled.Delete, t("Delete review"), tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
                    }
                }
                if (r.review.isNotBlank()) Text(r.review, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 2.dp))
                Text(listOfNotNull(r.date?.let { Fmt.dateTime(it) }, reviewStatusLabel(r.status)).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = if (r.status == "pending" || r.status == "hold") Color(0xFFF57C00) else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        deleting?.let { r ->
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { deleting = null },
                title = { Text(t("Delete this review?")) },
                text = {
                    Text(
                        (if (r.status == "pending") t("It is still waiting for approval: it will be rejected, no points.") else t("It is removed from the website (moved to the trash). Points already given stay.")) +
                            "\n\n" + (r.product ?: "") + (if (r.review.isNotBlank()) ": " + r.review.take(140) else ""),
                    )
                },
                confirmButton = {
                    TextButton(onClick = {
                        val cid = r.commentId ?: return@TextButton
                        deleting = null
                        scope.launch {
                            message = try {
                                val res = api.deleteCustomerReview(c.id, cid)
                                deleted = deleted + cid
                                if (res.rejected) t("Review rejected and removed. No points given.") else t("Review deleted from the website.")
                            } catch (e: Exception) { e.userMessage() }
                        }
                    }) { Text(t("Delete"), color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = { TextButton(onClick = { deleting = null }) { Text(t("Keep")) } },
            )
        }

        val webOrders = web?.orders.orEmpty()
        var orderFilter by remember { mutableStateOf("all") }
        val onHold = webOrders.count { it.status == "on-hold" }
        Block(tf("Orders (%s)", if (webOrders.isNotEmpty()) webOrders.size else c.orders.size)) {
            if (webOrders.isNotEmpty()) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("all" to t("All"), "on-hold" to tf("On hold · %s", onHold), "open" to t("Open"), "completed" to t("Completed")).forEach { (v, l) ->
                        FilterChip(selected = orderFilter == v, onClick = { orderFilter = v }, label = { Text(l) })
                    }
                }
                val shown = webOrders.filter { o ->
                    when (orderFilter) {
                        "all" -> true
                        "open" -> o.status in setOf("pending", "processing", "on-hold")
                        else -> o.status == orderFilter
                    }
                }
                if (shown.isEmpty()) Text(t("No orders here."), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp))
                shown.forEachIndexed { i, o ->
                    if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                    LoyaltyOrderRow(o) { o.orderId?.let(onOpenOrder) }
                }
            } else {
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

private fun pointsLabel(type: String, points: Int = 0): String = when (type) {
    "registration" -> t("Sign-up bonus")
    "pro_conversion_points", "points_on_order", "order_points" -> t("Earned on an order")
    "referral_points", "reference_details" -> t("Referral")
    "cart_subtotal_point", "points_deduct", "deduct_points" -> t("Used on an order")
    "order__rewards_points" -> if (points == 1000) t("1,000 bonus (7 orders)") else t("Reward")
    "reward_every_7_orders", "omybuds_every_7_orders" -> t("1,000 bonus (7 orders)")
    "comment" -> t("Review")
    "admin_points" -> if (points < 0) t("Taken off by admin") else t("Added by admin")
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

private val PointsPlus = Color(0xFF2E7D32)
private val PointsPending = Color(0xFFF57C00)

private fun reviewStatusLabel(status: String?): String? = when (status) {
    null, "" -> null
    "approved" -> t("Approved")
    "pending", "hold" -> t("Waiting for approval")
    "rejected", "spam" -> t("Rejected")
    else -> t(status)
}

/** Balance, earned, used and waiting points; what is waiting; the full log with the order each entry belongs to. */
@Composable
private fun LoyaltyPanel(web: CustomerWebsite, onOpenOrder: (Int) -> Unit) {
    var all by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        PointsTile(t("Balance"), "${web.points ?: 0}", OmbGreen, Modifier.weight(1f))
        PointsTile(t("Earned"), "+${web.earned}", PointsPlus, Modifier.weight(1f))
        PointsTile(t("Used"), "−${web.spent}", MaterialTheme.colorScheme.error, Modifier.weight(1f))
        PointsTile(t("To be added"), "+${web.pendingTotal}", PointsPending, Modifier.weight(1f))
    }
    if (web.pending.isNotEmpty()) {
        Text(t("Waiting to be added"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp))
        web.pending.forEach { p ->
            Row(Modifier.fillMaxWidth().clickable(enabled = p.orderId != null) { p.orderId?.let(onOpenOrder) }.padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (p.kind == "review") tf("Review of order %s, waiting for approval", p.label.removePrefix("Review ")) else tf("Order %s: added when completed", p.label),
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f),
                )
                Text("+${p.points}", color = PointsPending, fontWeight = FontWeight.Bold)
            }
        }
    }
    Text(t("Points history"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 12.dp))
    val list = if (all) web.pointsHistory else web.pointsHistory.take(12)
    if (list.isEmpty()) Text(t("No points yet."), style = MaterialTheme.typography.bodySmall)
    list.forEach { h ->
        Row(Modifier.fillMaxWidth().clickable(enabled = h.orderId != null) { h.orderId?.let(onOpenOrder) }.padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(pointsLabel(h.type, h.points) + (h.orderNumber?.let { " · #$it" } ?: ""), style = MaterialTheme.typography.bodyMedium)
                Text(listOfNotNull(h.date?.take(16), h.reason?.takeIf { h.type == "admin_points" || h.type == "order__rewards_points" }).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text((if (h.points > 0) "+" else "−") + kotlin.math.abs(h.points), fontWeight = FontWeight.Bold, color = if (h.points >= 0) PointsPlus else MaterialTheme.colorScheme.error)
        }
    }
    if (web.pointsHistory.size > 12) TextButton(onClick = { all = !all }) { Text(if (all) t("Show less") else tf("Show all %s", web.pointsHistory.size)) }
}

@Composable
private fun PointsTile(label: String, value: String, color: Color, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(12.dp), color = color.copy(alpha = 0.10f), modifier = modifier) {
        Column(Modifier.padding(horizontal = 8.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = color, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium, maxLines = 1)
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
    }
}

/** One order with what it did to the points: earned, used (and the discount), waiting; and its review. */
@Composable
private fun LoyaltyOrderRow(o: com.omybuds.manager.data.api.LoyaltyOrder, onClick: () -> Unit) {
    val hold = o.status == "on-hold"
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("#${o.number}", fontWeight = FontWeight.SemiBold, color = if (hold) PointsPending else Color.Unspecified)
                o.date?.let { Text(it.take(16), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            StatusChip(o.status, orderStatusLabel(o.status))
            Text("  " + Fmt.money(o.total), fontWeight = FontWeight.SemiBold)
        }
        val chips = buildList {
            o.pointsEarned?.let { add(tf("+%s pts earned", it) to PointsPlus) }
            o.pointsSpent?.let { add((tf("−%s pts used", it) + (o.pointsDiscount?.let { d -> " (" + tf("%s off", Fmt.money(d)) + ")" } ?: "")) to Color(0xFFC62828)) }
            o.pointsPending?.let { add(tf("+%s pts when completed", it) to PointsPending) }
            o.review?.let { r -> add(("★ " + (reviewStatusLabel(r.status) ?: "")) to if (r.status == "approved") PointsPlus else PointsPending) }
        }
        if (chips.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            chips.forEach { (txt, col) ->
                Surface(shape = RoundedCornerShape(8.dp), color = col.copy(alpha = 0.12f)) {
                    Text(txt, color = col, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
                }
            }
        }
    }
}

/** The 7-order bonus: how many times, progress to the next one and whether the customer can claim it now. */
@Composable
private fun BonusPanel(b: com.omybuds.manager.data.api.BonusInfo) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(tf("Received %s times · %s points", b.count, "%,d".format(b.points)), fontWeight = FontWeight.SemiBold)
            b.lastAt?.let { Text(tf("Last on %s", Fmt.dateTime(it)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (b.ready) Surface(shape = RoundedCornerShape(50), color = Color(0xFFFFF3E0)) {
            Text(t("Ready to claim"), color = Color(0xFFE65100), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp))
        }
    }
    Text(tf("Next bonus: %s of %s completed orders", b.progress, b.every), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
    LinearProgressIndicator(progress = { b.progress.toFloat() / b.every.coerceAtLeast(1) }, color = Color(0xFFB8860B), modifier = Modifier.fillMaxWidth().padding(top = 4.dp).height(6.dp).clip(RoundedCornerShape(3.dp)))
    Text(
        if (b.ready) t("The customer has 7 completed orders since the last bonus: they can claim 1,000 points on the website (cart or My account).") else tf("%s completed orders in total.", b.completedOrders),
        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp),
    )
    if (b.history.size > 1) Text(t("History: ") + b.history.joinToString(", ") { it.date?.take(10) ?: "—" }, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 4.dp))
}
