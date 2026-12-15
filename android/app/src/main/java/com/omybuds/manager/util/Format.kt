package com.omybuds.manager.util

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

object Fmt {
    private val cad = NumberFormat.getCurrencyInstance(Locale.CANADA).apply { currency = java.util.Currency.getInstance("CAD") }
    private val dateTime = DateTimeFormatter.ofPattern("MMM d, HH:mm", Locale.CANADA)

    /** Formats a decimal string such as "1234.5" as "$1,234.50". Unknown values show as "—". */
    fun money(v: String?): String = v?.toBigDecimalOrNull()?.let { cad.format(it) } ?: "—"

    fun moneyValue(v: String?): BigDecimal = v?.toBigDecimalOrNull() ?: BigDecimal.ZERO

    fun dateTime(iso: String?, zone: ZoneId = ZoneId.systemDefault()): String =
        iso?.let { runCatching { dateTime.format(Instant.parse(it).atZone(zone)) }.getOrNull() } ?: "—"

    fun statusLabel(s: String): String = s.replace('_', ' ').replace('-', ' ').lowercase().replaceFirstChar { it.uppercase() }

    /** WooCommerce address JSON → one line. */
    fun address(e: JsonElement?): String {
        val o = e as? JsonObject ?: return "—"
        fun f(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        return listOfNotNull(f("address_1"), f("address_2"), f("city"), f("state"), f("postcode")).joinToString(", ").ifBlank { "—" }
    }

    fun field(o: JsonObject, key: String): String? = when (val v = o[key]) {
        is JsonPrimitive -> v.contentOrNull
        is JsonObject -> (v["name"] as? JsonPrimitive)?.contentOrNull ?: (v["code"] as? JsonPrimitive)?.contentOrNull
        else -> null
    }
}

/** Date range presets used by the dashboard and reports; computed in the device time zone. */
enum class RangePreset(val label: String) { TODAY("Today"), YESTERDAY("Yesterday"), WEEK("7 days"), MONTH("This month"), LAST_MONTH("Last month"), YEAR("This year") }

data class DateRange(val from: String, val to: String, val tzOffsetMinutes: Int)

fun RangePreset.toRange(today: LocalDate = LocalDate.now(), zone: ZoneId = ZoneId.systemDefault()): DateRange {
    val (start, endExclusive) = when (this) {
        RangePreset.TODAY -> today to today.plusDays(1)
        RangePreset.YESTERDAY -> today.minusDays(1) to today
        RangePreset.WEEK -> today.minusDays(6) to today.plusDays(1)
        RangePreset.MONTH -> today.withDayOfMonth(1) to today.plusDays(1)
        RangePreset.LAST_MONTH -> today.minusMonths(1).withDayOfMonth(1) to today.withDayOfMonth(1)
        RangePreset.YEAR -> today.withDayOfYear(1) to today.plusDays(1)
    }
    val from = start.atStartOfDay(zone).toInstant()
    // Backend treats `to` as exclusive upper bound; send the last millisecond of the range.
    val to = endExclusive.atStartOfDay(zone).toInstant().minusMillis(1)
    val offset = zone.rules.getOffset(Instant.now()).totalSeconds / 60
    return DateRange(from.toString(), to.toString(), offset)
}
