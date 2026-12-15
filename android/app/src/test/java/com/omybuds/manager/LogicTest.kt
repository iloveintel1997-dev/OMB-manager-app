package com.omybuds.manager

import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.auth.isDriverOnly
import com.omybuds.manager.ui.screens.driverNextSteps
import com.omybuds.manager.ui.visibleTabs
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.util.RangePreset
import com.omybuds.manager.util.toRange
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class LogicTest {
    private fun me(vararg perms: String) = Me(1, "a@b.c", "A", permissions = perms.toList())

    @Test fun `driver-only accounts get driver mode`() {
        assertTrue(me("deliveries.own").isDriverOnly)
        assertFalse(me("deliveries.own", "orders.read").isDriverOnly)
    }

    @Test fun `tabs follow permissions`() {
        assertEquals(listOf("orders", "more"), visibleTabs(me("orders.read")).map { it.route })
        assertEquals(5, visibleTabs(me("dashboard.view", "orders.read", "drivers.read", "inventory.read")).size)
    }

    @Test fun `driver workflow steps`() {
        assertEquals(listOf("PICKED_UP"), driverNextSteps("ASSIGNED"))
        assertEquals(listOf("DELIVERED", "FAILED"), driverNextSteps("OUT_FOR_DELIVERY"))
        assertTrue(driverNextSteps("DELIVERED").isEmpty())
    }

    @Test fun `money formatting uses CAD and tolerates bad values`() {
        assertEquals("$1,234.50", Fmt.money("1234.5"))
        assertEquals("—", Fmt.money(null))
        assertEquals("—", Fmt.money("abc"))
    }

    @Test fun `address is joined from woo fields`() {
        val a = Json.parseToJsonElement("""{"address_1":"1 Main St","address_2":"","city":"Toronto","state":"ON","postcode":"M5V 1A1"}""")
        assertEquals("1 Main St, Toronto, ON, M5V 1A1", Fmt.address(a))
    }

    @Test fun `date presets are computed in the store time zone`() {
        val zone = ZoneId.of("America/Toronto")
        val r = RangePreset.TODAY.toRange(LocalDate.of(2026, 12, 15), zone)
        assertEquals("2026-12-15T05:00:00Z", r.from)
        assertEquals("2026-12-16T04:59:59.999Z", r.to)
        val m = RangePreset.LAST_MONTH.toRange(LocalDate.of(2026, 12, 15), zone)
        assertEquals("2026-11-01T04:00:00Z", m.from)
    }

    @Test fun `zone input splits commas and new lines`() {
        assertEquals(listOf("V8W", "V8V", "Victoria"), com.omybuds.manager.ui.screens.splitList(" V8W, V8V;\nVictoria , "))
    }

    @Test fun `settlement and delivery suggestion payloads decode`() {
        val s = com.omybuds.manager.data.api.ombJson.decodeFromString(com.omybuds.manager.data.api.Settlement.serializer(), """
            {"deliveryJobId":5,"orderId":9,"orderNumber":"3001","status":"DELIVERED","deliveredAt":"2026-12-15T20:00:00.000Z",
             "driver":{"id":2,"name":"Driver Two"},"zone":"Downtown","paymentMethod":"Cash","payment":{"status":"UNPAID","expected":"70","received":"0"},
             "orderTotal":"70","profit":{"netProductRevenue":"60","deliveryRevenue":"10","taxCollected":"0","cogs":"20","grossProfit":"40","driverCost":"8.00","contribution":"42.00","missingCostLines":0,"frozenAt":"2026-12-15T20:00:00.000Z"},
             "stock":[{"name":"Runtz - 1/4 OZ","quantitySold":2,"onHandNow":-6,"alert":"OUT"}]}
        """)
        assertEquals("42.00", s.profit!!.contribution)
        assertEquals(-6, s.stock.first().onHandNow)
        val d = com.omybuds.manager.data.api.ombJson.decodeFromString(com.omybuds.manager.data.api.StaffDelivery.serializer(), """
            {"id":1,"status":"READY","driver":null,"zone":{"id":3,"name":"Downtown"},"suggestedDriver":{"id":2,"name":"Driver Two"},"suggestionReason":"postal code M5V 2T6 matches Downtown",
             "order":{"wcOrderNumber":"3001","customerName":"A B","total":"70","status":"processing","dateCreated":"2026-12-15T15:00:00.000Z"}}
        """)
        assertEquals("Driver Two", d.suggestedDriver!!.name)
        assertEquals("Downtown", d.zone!!.name)
    }
}
