package com.omybuds.manager

import com.omybuds.manager.data.api.ApiFactory
import com.omybuds.manager.data.auth.InMemoryTokenStore
import com.omybuds.manager.data.auth.Tokens
import kotlinx.coroutines.test.runTest
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class AuthRefreshTest {
    private val server = MockWebServer()
    private val refreshCalls = AtomicInteger()

    @Before fun start() = server.start()
    @After fun stop() = server.close()

    private val me = """{"id":1,"email":"a@b.c","displayName":"A","roles":["MANAGER"],"permissions":["orders.read"],"driverId":null,"mustChangePassword":false}"""

    @Test
    fun `expired access token is refreshed once and request retried`() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                "/auth/refresh" -> {
                    refreshCalls.incrementAndGet()
                    MockResponse.Builder().code(200).body("""{"accessToken":"new-access","accessTokenExpiresIn":900,"refreshToken":"new-refresh","refreshTokenExpiresAt":"2027-01-01T00:00:00Z"}""").build()
                }
                "/auth/me" -> if (request.headers["Authorization"] == "Bearer new-access") MockResponse.Builder().code(200).body(me).build() else MockResponse.Builder().code(401).build()
                else -> MockResponse.Builder().code(404).build()
            }
        }
        val store = InMemoryTokenStore(Tokens("old-access", "old-refresh"))
        var expired = false
        val api = ApiFactory.create(server.url("/").toString(), store) { expired = true }

        val result = api.me()

        assertEquals("A", result.displayName)
        assertEquals(1, refreshCalls.get())
        assertEquals(Tokens("new-access", "new-refresh"), store.current())
        assertTrue(!expired)
    }

    @Test
    fun `rejected refresh clears tokens and signals expiry`() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = MockResponse.Builder().code(401).build()
        }
        val store = InMemoryTokenStore(Tokens("old-access", "old-refresh"))
        var expired = false
        val api = ApiFactory.create(server.url("/").toString(), store) { expired = true }

        val error = runCatching { api.me() }.exceptionOrNull()

        assertTrue(error is retrofit2.HttpException)
        assertNull(store.current())
        assertTrue(expired)
    }

    @Test
    fun `login request carries no bearer token`() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                assertNull(request.headers["Authorization"])
                return MockResponse.Builder().code(200).body("""{"accessToken":"a","accessTokenExpiresIn":900,"refreshToken":"r","refreshTokenExpiresAt":"2027-01-01T00:00:00Z"}""").build()
            }
        }
        val api = ApiFactory.create(server.url("/").toString(), InMemoryTokenStore(Tokens("x", "y"))) {}
        assertEquals("a", api.login(com.omybuds.manager.data.api.LoginRequest("a@b.c", "pw")).accessToken)
    }
}
