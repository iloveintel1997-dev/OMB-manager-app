package com.omybuds.manager

import com.omybuds.manager.data.api.Dashboard
import com.omybuds.manager.data.api.Driver
import com.omybuds.manager.data.api.FinancialSummary
import com.omybuds.manager.data.api.Items
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OrderSummary
import com.omybuds.manager.data.api.Page
import com.omybuds.manager.data.api.SettlementRow
import com.omybuds.manager.data.api.StaffDelivery
import com.omybuds.manager.data.api.TokenPair
import com.omybuds.manager.data.api.ZoneList
import com.omybuds.manager.data.api.ZoneMatch
import com.omybuds.manager.data.api.ombJson
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Decodes responses captured from the real backend (backend/dist, empty database + seed) with the
 * app's own Json settings, so a field whose type differs between server and app fails here
 * instead of on a phone.
 */
class ApiContractTest {
    private fun <T> decode(name: String, s: KSerializer<T>): T {
        val text = javaClass.classLoader!!.getResource("api/$name.json")!!.readText()
        return ombJson.decodeFromString(s, text)
    }

    @Test fun login() { assertTrue(decode("login", TokenPair.serializer()).accessTokenExpiresIn > 0) }
    @Test fun me() { assertTrue("ADMINISTRATOR" in decode("me", Me.serializer()).roles) }
    @Test fun dashboard() { decode("dashboard", Dashboard.serializer()) }
    @Test fun financial() { assertTrue(decode("financial", FinancialSummary.serializer()).method.isNotEmpty()) }
    @Test fun orders() { decode("orders", Page.serializer(OrderSummary.serializer())) }
    @Test fun deliveries() { decode("deliveries", Page.serializer(StaffDelivery.serializer())) }
    @Test fun drivers() { assertTrue(decode("drivers", Items.serializer(Driver.serializer())).items.isNotEmpty()) }
    @Test fun zones() { decode("zones", ZoneList.serializer()) }
    @Test fun settlements() { decode("settlements", Page.serializer(SettlementRow.serializer())) }
    @Test fun match() { assertEquals(null, decode("match", ZoneMatch.serializer()).zoneId) }
    @Test fun sync() { decode("sync", JsonObject.serializer()) }
}
