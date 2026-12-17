package com.omybuds.manager.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Each driver keeps one colour everywhere in the app (driver list, orders, assign lists), so they are told apart at
 * a glance. Picked by driver id; distinct, darkish colours that carry white text.
 */
private val Palette = listOf(
    Color(0xFF1565C0), // blue
    Color(0xFF6A1B9A), // purple
    Color(0xFFC62828), // red
    Color(0xFF00838F), // teal
    Color(0xFFEF6C00), // orange
    Color(0xFF2E7D32), // green
    Color(0xFFAD1457), // pink
    Color(0xFF4E342E), // brown
    Color(0xFF283593), // indigo
    Color(0xFF9E7700), // mustard
    Color(0xFF00695C), // dark teal
    Color(0xFF5D4037), // coffee
)

fun driverColor(id: Int?): Color = if (id == null || id <= 0) Color.Gray else Palette[(id - 1).mod(Palette.size)]

/** "Van Le" → "VL", "KARMA" → "KA". */
fun driverInitials(name: String): String {
    val parts = name.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
    return when {
        parts.size >= 2 -> (parts[0].take(1) + parts[1].take(1)).uppercase()
        parts.size == 1 -> parts[0].take(2).uppercase()
        else -> "?"
    }
}

@Composable
fun DriverAvatar(id: Int?, name: String, size: Dp = 40.dp, dimmed: Boolean = false) {
    Box(Modifier.size(size).clip(CircleShape).background(if (dimmed) Color.Gray else driverColor(id)), contentAlignment = Alignment.Center) {
        Text(
            driverInitials(name), color = Color.White, fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.labelLarge.copy(fontSize = (size.value * 0.36f).sp),
        )
    }
}
