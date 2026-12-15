package com.omybuds.manager.data.api

import com.omybuds.manager.data.auth.TokenStore
import com.omybuds.manager.data.auth.Tokens
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit

val ombJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
    isLenient = true
}

/** Adds the bearer token to every request except the public auth endpoints. */
class AuthInterceptor(private val tokens: TokenStore) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val req = chain.request()
        val path = req.url.encodedPath
        if (path.endsWith("/auth/login") || path.endsWith("/auth/refresh")) return chain.proceed(req)
        val t = tokens.current() ?: return chain.proceed(req)
        return chain.proceed(req.newBuilder().header("Authorization", "Bearer ${t.access}").build())
    }
}

/**
 * On 401, rotates the refresh token once (synchronized so parallel requests do not reuse a token,
 * which the server treats as theft and revokes the whole session family).
 */
class TokenRefreshAuthenticator(
    private val baseUrl: String,
    private val tokens: TokenStore,
    private val plainClient: OkHttpClient,
    private val onSessionExpired: () -> Unit,
) : Authenticator {
    private val lock = Any()

    override fun authenticate(route: Route?, response: Response): Request? {
        val path = response.request.url.encodedPath
        if (path.endsWith("/auth/login") || path.endsWith("/auth/refresh") || path.endsWith("/auth/logout")) return null
        if (responseCount(response) >= 2) return null
        val sentToken = response.request.header("Authorization")?.removePrefix("Bearer ")
        synchronized(lock) {
            val current = tokens.current() ?: return null
            // Another thread already refreshed: retry with the new access token.
            if (sentToken != null && sentToken != current.access) {
                return response.request.newBuilder().header("Authorization", "Bearer ${current.access}").build()
            }
            val body = ombJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(current.refresh))
                .toRequestBody("application/json".toMediaType())
            val refreshed = runCatching {
                plainClient.newCall(Request.Builder().url(baseUrl.trimEnd('/') + "/auth/refresh").post(body).build()).execute().use { r ->
                    if (!r.isSuccessful) null else ombJson.decodeFromString(TokenPair.serializer(), r.body.string())
                }
            }.getOrNull()
            if (refreshed == null) {
                runBlocking { tokens.clear() }
                onSessionExpired()
                return null
            }
            runBlocking { tokens.save(Tokens(refreshed.accessToken, refreshed.refreshToken)) }
            return response.request.newBuilder().header("Authorization", "Bearer ${refreshed.accessToken}").build()
        }
    }

    private fun responseCount(r: Response): Int {
        var n = 1
        var p = r.priorResponse
        while (p != null) { n++; p = p.priorResponse }
        return n
    }
}

object ApiFactory {
    fun create(baseUrl: String, tokens: TokenStore, onSessionExpired: () -> Unit): OmbApi {
        val plain = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        val client = plain.newBuilder()
            .addInterceptor(AuthInterceptor(tokens))
            .authenticator(TokenRefreshAuthenticator(baseUrl, tokens, plain, onSessionExpired))
            .build()
        return Retrofit.Builder()
            .baseUrl(if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/")
            .client(client)
            .addConverterFactory(ombJson.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(OmbApi::class.java)
    }
}

/** Human-readable error text from an HTTP or network failure (no stack traces shown to users). */
fun Throwable.userMessage(): String = when (this) {
    is retrofit2.HttpException -> {
        val body = runCatching { response()?.errorBody()?.string() }.getOrNull()
        val msg = body?.let { runCatching { ombJson.parseToJsonElement(it).let { e -> (e as? kotlinx.serialization.json.JsonObject)?.get("message")?.toString()?.trim('"') } }.getOrNull() }
        when (code()) {
            401 -> "Session expired or wrong credentials."
            403 -> msg ?: "You do not have permission for this action."
            409 -> msg ?: "The data changed. Refresh and try again."
            429 -> "Too many requests. Try again in a minute."
            else -> msg ?: "Server error (${code()})."
        }
    }
    is java.io.IOException -> "Cannot reach the server. Check the connection."
    else -> message ?: "Something went wrong."
}
