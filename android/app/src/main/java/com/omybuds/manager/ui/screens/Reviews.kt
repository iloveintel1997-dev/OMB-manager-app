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
import androidx.compose.material3.Button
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
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.util.Fmt

private val Gold = Color(0xFFF2B01E)

/**
 * Order reviews, exactly as the website has them. The owner approves them on the website (wp-admin → Reviews), which
 * publishes them and gives the customer 5 points; the app shows the same list and opens that page.
 */
@Composable
fun ReviewsScreen(api: OmbApi, me: com.omybuds.manager.data.api.Me, onOpenCustomer: (Int) -> Unit) {
    var status by rememberSaveable { mutableStateOf("pending") }
    val loader = rememberLoader("order-reviews", status) { api.reviews(status) }
    val context = LocalContext.current
    LoadView(loader) { data ->
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Card(shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = OmbGreen), modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp)) {
                    Column(Modifier.padding(16.dp)) {
                        Text(tf("%s reviews waiting for approval", data.pending), color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(tf("Approve them on the website: the customer gets %s points there. This list follows the website.", data.reviewPoints), color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
                        data.manageUrl?.let { url ->
                            Button(
                                onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } },
                                colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = OmbGreen), modifier = Modifier.padding(top = 10.dp),
                            ) { Icon(Icons.Filled.OpenInNew, null, Modifier.size(18.dp)); Text(" " + t("Approve on the website"), fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }
            item {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("pending" to "Waiting", "approved" to "Approved", "rejected" to "Rejected", "all" to "All").forEach { (v, l) -> FilterChip(selected = status == v, onClick = { status = v }, label = { Text(t(l)) }) }
                }
            }
            if (data.reviews.isEmpty()) item { EmptyBox(t("Nothing here")) }
            items(data.reviews, key = { it.wcOrderId }) { r -> OrderReviewCard(r) { r.customerId?.let(onOpenCustomer) } }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun OrderReviewCard(r: OrderReviewItem, onOpen: () -> Unit) {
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
        }
    }
}

/** Small banner on Customers: order reviews waiting for approval on the website. */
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
