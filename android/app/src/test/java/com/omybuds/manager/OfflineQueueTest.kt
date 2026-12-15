package com.omybuds.manager

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.omybuds.manager.data.api.ApiFactory
import com.omybuds.manager.data.api.DriverDelivery
import com.omybuds.manager.data.auth.InMemoryTokenStore
import com.omybuds.manager.data.auth.Tokens
import com.omybuds.manager.data.local.LocalDb
import com.omybuds.manager.data.sync.DeliveryRepository
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Protocol
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class OfflineQueueTest {
    private val server = MockWebServer()
    private lateinit var db: LocalDb
    private lateinit var repo: DeliveryRepository
    private var scheduled = 0

    private val delivery = DriverDelivery(id = 7, version = 1, status = "PICKED_UP", orderNumber = "1234", amountToCollect = "50.00")

    @Before fun setUp() {
        server.start()
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), LocalDb::class.java).allowMainThreadQueries().build()
        val api = ApiFactory.create(server.url("/").toString(), InMemoryTokenStore(Tokens("a", "r"))) {}
        repo = DeliveryRepository(api, db, scheduleFlush = { scheduled++ })
    }

    @After fun tearDown() { db.close(); server.close() }

    @Test
    fun `status change is kept while offline and replayed with the same operationId`() = runTest {
        // Server unreachable: the connection is dropped.
        server.enqueue(MockResponse.Builder().onResponseStart(mockwebserver3.SocketEffect.ShutdownConnection).build())

        val opId = repo.changeStatus(delivery, "OUT_FOR_DELIVERY")

        assertEquals(1, repo.pending().first().size)
        assertEquals(1, scheduled)

        // Back online: the queued operation is sent and removed.
        server.enqueue(MockResponse.Builder().code(200).body("""{"id":7,"status":"OUT_FOR_DELIVERY"}""").build())
        assertEquals(DeliveryRepository.FlushResult.DONE, repo.flushPending())
        assertEquals(0, repo.pending().first().size)

        server.takeRequest() // dropped attempt
        val sent = server.takeRequest()
        assertEquals("/driver/deliveries/7/status", sent.url.encodedPath)
        val body = Json.parseToJsonElement(sent.body!!.utf8()).jsonObject
        assertEquals(opId, body["operationId"]!!.jsonPrimitive.content)
        assertEquals("OUT_FOR_DELIVERY", body["toStatus"]!!.jsonPrimitive.content)
    }

    @Test
    fun `server rejection is not retried forever and is reported`() = runTest {
        server.enqueue(MockResponse.Builder().code(409).body("""{"statusCode":409,"message":"Delivery was reassigned"}""").build())

        repo.changeStatus(delivery, "OUT_FOR_DELIVERY")

        assertEquals(0, repo.pending().first().size)
        assertEquals(1, repo.rejected.size)
        assertEquals(409, repo.rejected.first().httpCode)
    }

    @Test
    fun `server error keeps the operation for retry`() = runTest {
        server.enqueue(MockResponse.Builder().code(503).build())
        repo.changeStatus(delivery, "OUT_FOR_DELIVERY")
        val pending = repo.pending().first()
        assertEquals(1, pending.size)
        assertTrue(pending.first().attempts >= 1)
    }

    @Test
    fun `refresh caches driver deliveries for offline viewing`() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"items":[{"id":7,"version":1,"status":"ASSIGNED","orderNumber":"1234","customerFirstName":"Sam","items":[{"name":"Runtz 1/4 OZ","quantity":1}],"amountToCollect":null,"idVerified":false}]}""").build())
        assertEquals(null, repo.refresh("active"))
        val cached = repo.observe("active").first()
        assertEquals(1, cached.size)
        assertEquals("Sam", cached.first().customerFirstName)
        assertEquals("ASSIGNED", repo.cached(7)!!.status)
    }
}
