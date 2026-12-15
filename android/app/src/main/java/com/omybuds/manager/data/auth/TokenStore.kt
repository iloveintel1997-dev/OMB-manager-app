package com.omybuds.manager.data.auth

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking

private val Context.authStore by preferencesDataStore(name = "auth")

data class Tokens(val access: String, val refresh: String)

/** Token persistence. Tokens are encrypted before they touch disk; an in-memory copy avoids disk reads per request. */
interface TokenStore {
    fun current(): Tokens?
    suspend fun save(tokens: Tokens)
    suspend fun clear()
}

class DataStoreTokenStore(private val context: Context, private val cipher: SecretCipher) : TokenStore {
    private val keyAccess = stringPreferencesKey("access")
    private val keyRefresh = stringPreferencesKey("refresh")

    @Volatile private var cached: Tokens? = null
    @Volatile private var loaded = false

    override fun current(): Tokens? {
        if (!loaded) runBlocking { load() }
        return cached
    }

    private suspend fun load() {
        val prefs = context.authStore.data.first()
        val a = prefs[keyAccess]?.let(cipher::decrypt)
        val r = prefs[keyRefresh]?.let(cipher::decrypt)
        cached = if (a != null && r != null) Tokens(a, r) else null
        loaded = true
    }

    override suspend fun save(tokens: Tokens) {
        context.authStore.edit {
            it[keyAccess] = cipher.encrypt(tokens.access)
            it[keyRefresh] = cipher.encrypt(tokens.refresh)
        }
        cached = tokens
        loaded = true
    }

    override suspend fun clear() {
        context.authStore.edit { it.clear() }
        cached = null
        loaded = true
    }
}

class InMemoryTokenStore(initial: Tokens? = null) : TokenStore {
    @Volatile private var t: Tokens? = initial
    override fun current() = t
    override suspend fun save(tokens: Tokens) { t = tokens }
    override suspend fun clear() { t = null }
}
