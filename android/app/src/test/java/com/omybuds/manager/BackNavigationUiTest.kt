package com.omybuds.manager

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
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

/** Paul (0.4.4): pressing Back on a driver's stock page closed the app. Opens screens and goes back. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h900dp")
class BackNavigationUiTest {
    @get:Rule val compose = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val server = MockWebServer()
    private lateinit var db: LocalDb

    @Before fun start() {
        server.start()
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), LocalDb::class.java).allowMainThreadQueries().build()
        val perms = listOf("dashboard.view", "orders.read", "customers.read", "drivers.read", "drivers.manage", "inventory.read", "inventory.adjust", "inventory.approve").joinToString(",") { "\"$it\"" }
        val sheet = """{"driver":{"id":3,"name":"JOSH"},"holder":{"id":3,"name":"JOSH"},"team":[{"id":3,"name":"JOSH"}],"totals":{"packs":5,"products":2,"low":1},
            "sections":[{"title":"Flowers","columns":["1/4 oz","1/2 oz"],"rows":[{"wcProductId":10,"name":"Pink Kush","cells":[{"wcVariationId":11,"option":"1/4 oz","onSheet":true,"qty":2}]}]},
            {"title":"Other items","columns":["Qty"],"rows":[{"wcProductId":-5,"name":"Rolling Papers","cells":[{"wcVariationId":-5,"option":"Qty","onSheet":true,"qty":4}]}]}],"recent":[]}"""
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val ok = { b: String -> MockResponse.Builder().code(200).body(b).build() }
                return when (request.url.encodedPath) {
                    "/auth/login" -> ok("""{"accessToken":"a","accessTokenExpiresIn":900,"refreshToken":"r","refreshTokenExpiresAt":"2027-01-01T00:00:00Z"}""")
                    "/auth/me" -> ok("""{"id":1,"email":"x@omybuds.com","displayName":"Test","roles":[],"permissions":[$perms],"driverId":null,"mustChangePassword":false}""")
                    "/drivers" -> ok("""{"items":[{"id":3,"name":"JOSH"}]}""")
                    "/drivers/inventory/overview" -> ok("""{"holders":[{"holderId":3,"team":[{"id":3,"name":"JOSH"}],"totals":{"packs":5},"lines":[{"name":"Pink Kush","size":"1/4 oz","qty":2},{"name":"Rolling Papers","size":"Qty","qty":4}]}]}""")
                    "/drivers/3/inventory" -> ok(sheet)
                    else -> MockResponse.Builder().code(404).body("""{"message":"not here"}""").build()
                }
            }
        }
    }
    @After fun stop() { db.close(); server.close() }

    private fun deps(): AppDeps {
        val tokens = InMemoryTokenStore()
        val api = ApiFactory.create(server.url("/").toString(), tokens) {}
        val session = Session(api, tokens, onSignedOut = {})
        runBlocking { session.restore() }
        return AppDeps(api, session, DeliveryRepository(api, db, scheduleFlush = {}))
    }

    private fun waitText(t: String) = try { compose.waitUntil(5_000) { compose.onAllNodes(hasText(t)).fetchSemanticsNodes().isNotEmpty() } } catch (e: Throwable) {
        println("TREE:\n" + compose.onAllNodes(androidx.compose.ui.test.isRoot()).printToString(maxDepth = 60)); throw e
    }
    /** A predictive back swipe, as Android 16 sends it: start, move, then release. */
    private fun back() {
        val d = compose.activity.onBackPressedDispatcher
        compose.runOnUiThread { d.dispatchOnBackStarted(androidx.activity.BackEventCompat(10f, 400f, 0f, androidx.activity.BackEventCompat.EDGE_LEFT)) }
        compose.mainClock.advanceTimeBy(50)
        for (p in listOf(0.2f, 0.5f, 0.8f)) {
            compose.runOnUiThread { d.dispatchOnBackProgressed(androidx.activity.BackEventCompat(10f + p * 300, 400f, p, androidx.activity.BackEventCompat.EDGE_LEFT)) }
            compose.mainClock.advanceTimeBy(50)
        }
        compose.runOnUiThread { d.onBackPressed() }
    }

    @Test fun `back from a driver's stock page returns to the inventory`() {
        val d = deps()
        compose.setContent { OmbTheme { OmbRoot(d) } }
        compose.onAllNodesWithText("Email or username").onFirst().performTextInput("admin")
        compose.onAllNodesWithText("Password").onFirst().performTextInput("correct horse battery")
        compose.onAllNodesWithText("Sign in").onFirst().performClick()
        waitText("Inventory")
        repeat(3) {
            compose.onAllNodesWithText("Inventory").onFirst().performClick()
            waitText("Drivers' stock")
            compose.onAllNodesWithText("Drivers' stock").onFirst().performClick()
            waitText("JOSH")
            compose.onAllNodesWithText("JOSH").onFirst().performClick()
            waitText("Packs on hand")
            compose.waitForIdle()
            back()
            compose.waitForIdle()
            waitText("Drivers' stock")
            // Back again from the Drivers tab's driver page.
            compose.onAllNodesWithText("Drivers").onFirst().performClick()
            compose.waitForIdle()
            back()
            compose.waitForIdle()
        }
        // The top bar arrow tapped several times quickly (before the screen changes).
        compose.onAllNodesWithText("Inventory").onFirst().performClick()
        waitText("Drivers' stock")
        compose.onAllNodesWithText("Drivers' stock").onFirst().performClick()
        waitText("JOSH")
        compose.onAllNodesWithText("JOSH").onFirst().performClick()
        waitText("Packs on hand")
        compose.mainClock.autoAdvance = false
        val arrow = compose.onAllNodes(androidx.compose.ui.test.hasContentDescription("Back")).onFirst()
        repeat(3) { runCatching { arrow.performClick() } }
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()
        back(); compose.waitForIdle()
        back(); compose.waitForIdle()
    }
}
