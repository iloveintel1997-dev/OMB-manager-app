package com.omybuds.manager

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.omybuds.manager.data.api.ApiFactory
import com.omybuds.manager.data.auth.InMemoryTokenStore
import com.omybuds.manager.data.auth.Session
import com.omybuds.manager.data.local.LocalDb
import com.omybuds.manager.data.sync.DeliveryRepository
import com.omybuds.manager.ui.AppDeps
import com.omybuds.manager.ui.OmbRoot
import com.omybuds.manager.ui.theme.OmbTheme
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class LoginFlowUiTest {
    @get:Rule val compose = createComposeRule()
    private val server = MockWebServer()
    private lateinit var db: LocalDb

    @Before fun start() {
        server.start()
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), LocalDb::class.java).allowMainThreadQueries().build()
    }
    @After fun stop() { db.close(); server.close() }

    private fun serve(permissions: String, driverId: String = "null") {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val ok = { b: String -> MockResponse.Builder().code(200).body(b).build() }
                return when (request.url.encodedPath) {
                    "/auth/login" -> ok("""{"accessToken":"a","accessTokenExpiresIn":900,"refreshToken":"r","refreshTokenExpiresAt":"2027-01-01T00:00:00Z"}""")
                    "/auth/me" -> ok("""{"id":1,"email":"x@omybuds.com","displayName":"Test","roles":[],"permissions":[$permissions],"driverId":$driverId,"mustChangePassword":false}""")
                    "/dashboard" -> ok("""{"operations":{"ordersTotal":4,"pendingOrders":1,"completedOrders":3,"cancelledOrders":0,"ordersBeingDelivered":1,"lowStockItems":0,"outOfStockItems":0,"driverPerformance":[]}}""")
                    "/driver/deliveries" -> ok("""{"items":[{"id":3,"version":0,"status":"ASSIGNED","orderNumber":"5555","customerFirstName":"Sam","items":[],"idVerified":false}]}""")
                    else -> MockResponse.Builder().code(404).build()
                }
            }
        }
    }

    private fun deps(): AppDeps {
        val tokens = InMemoryTokenStore()
        val api = ApiFactory.create(server.url("/").toString(), tokens) {}
        val repo = DeliveryRepository(api, db, scheduleFlush = {})
        val session = Session(api, tokens, onSignedOut = {})
        runBlocking { session.restore() } // no tokens → signed out
        return AppDeps(api, session, repo)
    }

    private fun signIn() {
        compose.onNodeWithText("Email or username").performTextInput("x@omybuds.com")
        compose.onNodeWithText("Password").performTextInput("correct horse battery")
        compose.onNodeWithText("Sign in").performClick()
        compose.waitUntil(5_000) { compose.onAllNodes(androidx.compose.ui.test.hasText("Sign in")).fetchSemanticsNodes().isEmpty() }
    }

    @Test fun `manager signs in and sees the staff dashboard`() {
        serve(""""dashboard.view","orders.read","inventory.read"""")
        val d = deps()
        compose.setContent { OmbTheme { OmbRoot(d) } }
        signIn()
        compose.waitUntil(5_000) { compose.onAllNodes(androidx.compose.ui.test.hasText("Orders")).fetchSemanticsNodes().isNotEmpty() }
        // Bottom bar tabs come from permissions: Orders and Inventory, but no Drivers tab.
        assert(compose.onAllNodes(androidx.compose.ui.test.hasText("Inventory")).fetchSemanticsNodes().isNotEmpty())
        assert(compose.onAllNodes(androidx.compose.ui.test.hasText("Drivers")).fetchSemanticsNodes().isEmpty())
    }

    @Test fun `driver signs in and only sees own deliveries`() {
        serve(""""deliveries.own"""", driverId = "9")
        val d = deps()
        compose.setContent { OmbTheme { OmbRoot(d) } }
        signIn()
        compose.waitUntil(5_000) { compose.onAllNodes(androidx.compose.ui.test.hasText("#5555 · Sam")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Active").assertIsDisplayed()
        assert(compose.onAllNodes(androidx.compose.ui.test.hasText("Inventory")).fetchSemanticsNodes().isEmpty())
    }
}
