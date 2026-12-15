package com.omybuds.manager.ui.screens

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.ApproveReviewRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.ReviewItem
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn
import com.omybuds.manager.util.Fmt
import kotlinx.coroutines.launch

/** Website product reviews: approve them (published on the website) and give the customer loyalty points. */
@Composable
fun ReviewsScreen(api: OmbApi, me: Me, onOpenCustomer: (Int) -> Unit) {
    var status by rememberSaveable { mutableStateOf("hold") }
    val loader = rememberLoader(status) { api.reviews(status) }
    var approving by remember { mutableStateOf<ReviewItem?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val canAct = me.can(Perm.ORDERS_UPDATE_STATUS)

    LoadView(loader) { data ->
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(status == "hold", onClick = { status = "hold" }, label = { Text(tf("Waiting · %s", data.pending)) })
                    FilterChip(status == "approved", onClick = { status = "approved" }, label = { Text(t("Approved")) })
                }
            }
            message?.let { m -> item { Text(m, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp)) } }
            if (data.reviews.isEmpty()) item { EmptyBox(if (status == "hold") t("No reviews waiting for approval.") else t("No reviews")) }
            items(data.reviews, key = { it.id }) { r ->
                Card(shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("★".repeat(r.rating ?: 0) + "☆".repeat(5 - (r.rating ?: 0)), color = Color(0xFFF9A825), style = MaterialTheme.typography.titleMedium)
                            Spacer(Modifier.weight(1f))
                            r.date?.let { Text(Fmt.dateTime(it), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                        Text(r.product, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        if (r.review.isNotBlank()) Text("“${r.review}”", style = MaterialTheme.typography.bodyMedium)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(listOfNotNull(r.reviewer, r.email).joinToString(" · "), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                            if (r.verified) Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Default.Verified, null, tint = OmbGreen, modifier = Modifier.size(16.dp)); Text(" " + t("Verified buyer"), style = MaterialTheme.typography.labelSmall, color = OmbGreen) }
                        }
                        if (r.customerId != null) TextButton(onClick = { onOpenCustomer(r.customerId) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                            Text(tf("Customer · %s points", r.points ?: 0), style = MaterialTheme.typography.labelLarge)
                        } else Text(t("No website account with this email (no points can be given)."), style = MaterialTheme.typography.labelSmall, color = OmbWarn)
                        if (canAct && r.status == "hold") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { approving = r }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = OmbGreen), modifier = Modifier.weight(1f)) {
                                Icon(Icons.Default.CheckCircle, null, Modifier.size(18.dp)); Text(" " + t("Approve"))
                            }
                            OutlinedButton(onClick = {
                                busy = true
                                scope.launch {
                                    message = try { api.spamReview(r.id); loader.reload(); t("Marked as spam on the website.") } catch (e: Exception) { e.userMessage() }
                                    busy = false
                                }
                            }, enabled = !busy) { Text(t("Spam")) }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
        approving?.let { r ->
            var pts by remember(r.id) { mutableStateOf(data.defaultPoints.takeIf { it > 0 }?.toString() ?: "") }
            AlertDialog(
                onDismissRequest = { approving = null },
                title = { Text(t("Approve review")) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(t("The review is published on the website."), style = MaterialTheme.typography.bodySmall)
                        if (r.customerId != null) {
                            Text(t("Points for the customer (0 = none):"), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(0, 25, 50, 100).forEach { n -> FilterChip(pts == n.toString() || (n == 0 && pts.isBlank()), onClick = { pts = if (n == 0) "" else n.toString() }, label = { Text(n.toString()) }) }
                            }
                            OutlinedTextField(pts, { v -> pts = v.filter { it.isDigit() }.take(4) }, label = { Text(t("Points")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        approving = null
                        busy = true
                        scope.launch {
                            message = try {
                                val res = api.approveReview(r.id, ApproveReviewRequest(pts.toIntOrNull() ?: 0))
                                loader.reload()
                                (if (res.awarded > 0) tf("Approved. %s points given to the customer.", res.awarded) else t("Approved and published.")) + (res.note?.let { " " + t(it) } ?: "")
                            } catch (e: Exception) { e.userMessage() }
                            busy = false
                        }
                    }) { Text(t("Approve")) }
                },
                dismissButton = { TextButton(onClick = { approving = null }) { Text(t("Cancel")) } },
            )
        }
    }
}

/** Small banner on Customers: reviews waiting for approval. */
@Composable
fun ReviewsBanner(api: OmbApi, onOpen: () -> Unit) {
    val loader = rememberLoader("reviews-banner") { runCatching { api.reviews("hold").pending }.getOrDefault(0) }
    val n = (loader.state as? com.omybuds.manager.ui.components.Load.Ok)?.value ?: 0
    if (n > 0) Surface(onClick = onOpen, shape = RoundedCornerShape(14.dp), color = Color(0xFFFFF3E0), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("★", color = Color(0xFFF57C00), style = MaterialTheme.typography.titleMedium)
            Text("  " + tf("%s reviews waiting for approval", n), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text(t("Open"), color = Color(0xFFF57C00), style = MaterialTheme.typography.labelLarge)
        }
    }
}
