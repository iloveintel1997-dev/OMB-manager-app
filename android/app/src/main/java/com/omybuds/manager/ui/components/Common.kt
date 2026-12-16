package com.omybuds.manager.ui.components

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.currentCompositeKeyHash
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.theme.OmbAccent
import com.omybuds.manager.ui.theme.OmbError
import com.omybuds.manager.ui.theme.OmbGreen
import com.omybuds.manager.ui.theme.OmbWarn

sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data class Ok<T>(val value: T) : Load<T>
    data class Err(val message: String) : Load<Nothing>
}

class Loader<T>(private val cacheKey: String?, private val block: suspend () -> T) {
    @Suppress("UNCHECKED_CAST")
    var state by mutableStateOf<Load<T>>(cacheKey?.let { LoadCache.get(it) }?.let { Load.Ok(it as T) } ?: Load.Loading)
        private set
    var version by mutableIntStateOf(0)
        private set
    /** True while fresh data is being fetched behind data already on screen. */
    var refreshing by mutableStateOf(false)
        private set
    fun reload() { version++ }
    suspend fun run() {
        // Data already on screen (e.g. coming back to a tab) stays visible while it refreshes, so the list keeps its
        // scroll position instead of jumping back to the top.
        val showing = state is Load.Ok
        if (showing) refreshing = true else state = Load.Loading
        try {
            val v = block()
            state = Load.Ok(v)
            cacheKey?.let { LoadCache.put(it, v) }
        } catch (e: Exception) {
            if (!showing) state = Load.Err(e.userMessage())
        } finally {
            refreshing = false
        }
    }
}

/** Last data shown per screen position (memory only), so returning to a tab shows it at once. */
object LoadCache {
    private val map = object : LinkedHashMap<String, Any?>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Any?>?) = size > 60
    }
    @Synchronized fun get(k: String): Any? = map[k]
    @Synchronized fun put(k: String, v: Any?) { map[k] = v }
    @Synchronized fun clear() = map.clear()
}

/** Loads data with [block] whenever any key changes or reload() is called. */
@Composable
fun <T> rememberLoader(vararg keys: Any?, block: suspend () -> T): Loader<T> {
    val site = currentCompositeKeyHash
    // The block's class names the call site in the code, so two screens can never read each other's data.
    val loader = remember(*keys) { Loader("$site|${block::class.java.name}|${keys.joinToString("|")}", block) }
    LaunchedEffect(loader, loader.version) { loader.run() }
    return loader
}

@Composable
fun <T> LoadView(loader: Loader<T>, content: @Composable (T) -> Unit) {
    when (val s = loader.state) {
        Load.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        is Load.Err -> ErrorBox(s.message) { loader.reload() }
        is Load.Ok -> content(s.value)
    }
}

@Composable
fun ErrorBox(message: String, onRetry: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = MaterialTheme.colorScheme.error)
        Button(onClick = onRetry, modifier = Modifier.padding(top = 12.dp)) { Text(t("Retry")) }
    }
}

@Composable
fun EmptyBox(text: String) {
    Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) { Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant) }
}

@Composable
fun StatCard(label: String, value: String, modifier: Modifier = Modifier, hint: String? = null) {
    Card(modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(12.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = OmbGreen)
            if (hint != null) Text(hint, style = MaterialTheme.typography.labelSmall, color = OmbWarn)
        }
    }
}

@Composable
fun StatusChip(status: String, label: String? = null) {
    val s = status.lowercase()
    val color = when {
        s in setOf("completed", "delivered") -> OmbAccent
        s in setOf("cancelled", "failed", "refunded", "returned", "out") -> OmbError
        s in setOf("on-hold", "pending", "low") -> OmbWarn
        else -> Color(0xFF4A6B5D)
    }
    Surface(shape = RoundedCornerShape(50), color = color.copy(alpha = 0.15f)) {
        Text(label ?: status.replace('_', ' ').lowercase(), color = color, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
    }
}

@Composable
fun SectionTitle(text: String) = Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 16.dp, bottom = 8.dp))

@Composable
fun KeyValue(key: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(key, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, fontWeight = FontWeight.Medium)
    }
}

/** Simple bar chart (no chart library), values must be ≥ 0. */
@Composable
fun BarChart(values: List<Float>, labels: List<String>, description: String, modifier: Modifier = Modifier) {
    val max = (values.maxOrNull() ?: 0f).coerceAtLeast(1f)
    Column(modifier) {
        Canvas(Modifier.fillMaxWidth().height(140.dp).semantics { contentDescription = description }) {
            if (values.isEmpty()) return@Canvas
            val slot = size.width / values.size
            val barW = slot * 0.7f
            values.forEachIndexed { i, v ->
                val h = size.height * (v.coerceAtLeast(0f) / max)
                drawRect(OmbGreen, topLeft = Offset(i * slot + (slot - barW) / 2, size.height - h), size = Size(barW, h))
            }
        }
        if (labels.isNotEmpty()) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(labels.first(), style = MaterialTheme.typography.labelSmall)
            Text(labels.last(), style = MaterialTheme.typography.labelSmall)
        }
    }
}
