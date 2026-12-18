package com.omybuds.manager.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.OrderReviewItem
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

private val Gold = Color(0xFFF2B01E)

/**
 * Order reviews, exactly as the website has them. The owner approves or rejects them here or on the website
 * (wp-admin → Reviews); approving from the app runs the website's own approval, which publishes the review and gives
 * the customer 5 points once.
 */
@Composable
fun ReviewsScreen(api: OmbApi, me: com.omybuds.manager.data.api.Me, onOpenCustomer: (Int) -> Unit) {
    var status by rememberSaveable { mutableStateOf("pending") }
    // Reviews acted on here: shown with their new status at once, whatever the (cached) list still says.
    var acted by remember { mutableStateOf(mapOf<Int, String>()) }
    var fresh by remember { mutableStateOf(false) }
    val loader = rememberLoader("order-reviews", status) { api.reviews(status, fresh = fresh.takeIf { it }) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val canAct = me.can(Perm.ORDERS_UPDATE_STATUS)
    var busy by remember { mutableStateOf<Int?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var rejecting by remember { mutableStateOf<OrderReviewItem?>(null) }
    var askAll by remember { mutableStateOf<List<OrderReviewItem>?>(null) }
    var allProgress by remember { mutableStateOf<Pair<Int, Int>?>(null) } // done, of
    // "Approve all" (Paul, 2026-12-18): one after another through the website's own approval, so each customer gets
    // their points once, exactly as approving one by one.
    fun approveAll(list: List<OrderReviewItem>) {
        allProgress = 0 to list.size
        scope.launch {
            var ok = 0
            val failed = mutableListOf<String>()
            list.forEachIndexed { i, r ->
                try { api.approveOrderReview(r.wcOrderId); acted = acted + (r.wcOrderId to "approved"); ok++ } catch (e: Exception) { failed += "#" + r.orderNumber }
                allProgress = (i + 1) to list.size
            }
            message = tf("%s reviews approved. Points added on the website.", ok) + if (failed.isNotEmpty()) " " + tf("Not approved: %s. Try them again.", failed.joinToString(", ")) else ""
            allProgress = null
            fresh = true
            loader.reload()
        }
    }
    fun act(r: OrderReviewItem, approve: Boolean) {
        busy = r.wcOrderId
        scope.launch {
            message = try {
                if (approve) {
                    val res = api.approveOrderReview(r.wcOrderId)
                    acted = acted + (r.wcOrderId to "approved")
                    if (res.already) tf("#%s was already approved.", r.orderNumber) else tf("#%s approved. %s points added on the website.", r.orderNumber, res.points)
                } else {
                    api.rejectOrderReview(r.wcOrderId)
                    acted = acted + (r.wcOrderId to "rejected")
                    tf("#%s rejected. No points given.", r.orderNumber)
                }
            } catch (e: Exception) { e.userMessage() }
            busy = null
            fresh = true
            loader.reload()
        }
    }
    LoadView(loader) { loaded ->
        val shown = loaded.reviews.map { r -> acted[r.wcOrderId]?.let { r.copy(status = it) } ?: r }.filter { status == "all" || it.status == status }
        val data = loaded.copy(reviews = shown, pending = loaded.pending - loaded.reviews.count { it.status == "pending" && acted[it.wcOrderId] != null && acted[it.wcOrderId] != "pending" })
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp)) {
                    Column(Modifier.padding(16.dp)) {
                        Text(tf("%s reviews waiting for approval", data.pending), color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(tf("Approve here: the website publishes the review and gives the customer %s points, once. Same as approving on the website.", data.reviewPoints), color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
                        data.manageUrl?.let { url ->
                            TextButton(
                                onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } },
                                colors = ButtonDefaults.textButtonColors(contentColor = Color.White), modifier = Modifier.padding(top = 4.dp),
                            ) { Icon(Icons.Filled.OpenInNew, null, Modifier.size(16.dp)); Text(" " + t("Open the website page"), style = MaterialTheme.typography.labelMedium) }
                        }
                        val waiting = loaded.reviews.filter { it.status == "pending" && acted[it.wcOrderId] == null }
                        if (canAct && waiting.size > 1) Button(
                            onClick = { askAll = waiting }, enabled = allProgress == null && busy == null,
                            colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = OmbGreen),
                            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                        ) {
                            val pr = allProgress
                            Text(if (pr != null) tf("Approving %s of %s…", pr.first, pr.second) else tf("Approve all (%s)", waiting.size), fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
            item {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("pending" to "Waiting", "approved" to "Approved", "rejected" to "Rejected", "all" to "All").forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(t(l)) }) }
                }
            }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (data.reviews.isEmpty()) item { EmptyBox(t("Nothing here")) }
            items(data.reviews, key = { it.wcOrderId }) { r ->
                OrderReviewCard(
                    r, busy = busy == r.wcOrderId, canAct = canAct && r.status == "pending",
                    onApprove = { act(r, true) }, onReject = { rejecting = r },
                ) { r.customerId?.let(onOpenCustomer) }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
    rejecting?.let { r ->
        AlertDialog(
            onDismissRequest = { rejecting = null },
            title = { Text(tf("Reject the review of #%s?", r.orderNumber)) },
            text = { Text(t("The review is not published (it goes to the website's trash) and the customer gets no points. This cannot be approved later.")) },
            confirmButton = { TextButton(onClick = { rejecting = null; act(r, false) }) { Text(t("Reject"), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { rejecting = null }) { Text(t("Keep")) } },
        )
    }
    askAll?.let { list ->
        val points = list.sumOf { it.points }
        AlertDialog(
            onDismissRequest = { askAll = null },
            title = { Text(tf("Approve all %s reviews?", list.size)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(tf("Each review is published on the website and its customer gets their points once (%s points in all).", points))
                    Text(list.take(8).joinToString("\n") { "• #" + it.orderNumber + " · " + (it.customer ?: "—") }, style = MaterialTheme.typography.bodySmall)
                    if (list.size > 8) Text(tf("and %s more", list.size - 8), style = MaterialTheme.typography.bodySmall)
                }
            },
            confirmButton = { Button(onClick = { askAll = null; approveAll(list) }, colors = ButtonDefaults.buttonColors(containerColor = OmbGreen)) { Text(t("Approve all")) } },
            dismissButton = { TextButton(onClick = { askAll = null }) { Text(t("Cancel")) } },
        )
    }
}

@Composable
private fun OrderReviewCard(r: OrderReviewItem, busy: Boolean, canAct: Boolean, onApprove: () -> Unit, onReject: () -> Unit, onOpen: () -> Unit) {
    val (label, color) = when (r.status) {
        "approved" -> tf("Approved · +%s points", r.points) to OmbGreen
        "rejected" -> t("Rejected") to MaterialTheme.colorScheme.error
        else -> tf("Waiting · +%s points when approved", r.points) to Color(0xFFF57C00)
    }
    Card(shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(enabled = r.customerId != null, onClick = onOpen)) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("#${r.orderNumber}", fontWeight = FontWeight.Bold)
                Text("  " + (r.customer ?: r.email ?: "—"), modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                r.at?.let { Text(Fmt.dateTime(it), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            r.items.forEach { it ->
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                    Text(it.product, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    (1..5).forEach { s -> Icon(if ((it.rating ?: 0) >= s) Icons.Filled.Star else Icons.Filled.StarBorder, null, Modifier.size(15.dp), tint = Gold) }
                }
                if (it.text.isNotBlank()) Text(it.text, style = MaterialTheme.typography.bodySmall)
            }
            Surface(shape = RoundedCornerShape(8.dp), color = color.copy(alpha = 0.12f), modifier = Modifier.padding(top = 8.dp)) {
                Text(label, color = color, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
            }
            if (canAct) Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onApprove, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = OmbGreen), modifier = Modifier.weight(1f)) {
                    Text(if (busy) t("Working…") else tf("Approve (+%s points)", r.points), fontWeight = FontWeight.Bold)
                }
                OutlinedButton(onClick = onReject, enabled = !busy) { Text(t("Reject"), color = MaterialTheme.colorScheme.error) }
            }
        }
    }
}

/** Small banner on Customers: order reviews waiting for approval. */
@Composable
fun ReviewsBanner(api: OmbApi, onOpen: () -> Unit) {
    val loader = rememberLoader("reviews-banner") { runCatching { api.reviews("pending").pending }.getOrDefault(0) }
    val n = (loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value ?: 0
    if (n > 0) Surface(onClick = onOpen, shape = RoundedCornerShape(14.dp), color = Color(0xFFFFF3E0), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("★", color = Color(0xFFF57C00), style = MaterialTheme.typography.titleMedium)
            Text("  " + tf("%s reviews waiting for approval", n), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text(t("Open"), color = Color(0xFFF57C00), style = MaterialTheme.typography.labelLarge)
        }
    }
}
