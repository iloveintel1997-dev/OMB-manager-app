package com.omybuds.manager.data.auth

import com.omybuds.manager.data.api.ChangePasswordRequest
import com.omybuds.manager.data.api.DeviceTokenRequest
import com.omybuds.manager.data.api.LoginRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.RefreshRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface SessionState {
    data object Loading : SessionState
    data object SignedOut : SessionState
    data class SignedIn(val me: Me) : SessionState
}

object Perm {
    const val DASHBOARD_VIEW = "dashboard.view"
    const val FINANCIALS_VIEW = "financials.view"
    const val ORDERS_READ = "orders.read"
    const val ORDERS_UPDATE_STATUS = "orders.update_status"
    const val ORDERS_NOTE = "orders.note"
    const val CUSTOMERS_READ = "customers.read"
    const val CUSTOMERS_NOTE = "customers.note"
    const val DRIVERS_READ = "drivers.read"
    const val DRIVERS_MANAGE = "drivers.manage"
    const val DELIVERIES_ASSIGN = "deliveries.assign"
    const val DELIVERIES_OWN = "deliveries.own"
    const val INVENTORY_READ = "inventory.read"
    const val INVENTORY_ADJUST = "inventory.adjust"
    const val INVENTORY_APPROVE = "inventory.approve"
    const val EXPENSES_READ = "expenses.read"
    const val SUPPLIERS_READ = "suppliers.read"
    const val REPORTS_VIEW = "reports.view"
    const val REPORTS_EXPORT = "reports.export"
    const val USERS_MANAGE = "users.manage"
    const val SYNC_VIEW = "sync.view"
}

fun Me.can(p: String) = p in permissions

/** Driver mode: the account can only see its own deliveries. */
val Me.isDriverOnly: Boolean get() = can(Perm.DELIVERIES_OWN) && !can(Perm.ORDERS_READ)

class Session(
    private val api: OmbApi,
    private val tokens: TokenStore,
    private val onSignedOut: suspend () -> Unit,
    private val pushToken: suspend () -> String? = { null },
) {
    private val _state = MutableStateFlow<SessionState>(SessionState.Loading)
    val state: StateFlow<SessionState> = _state.asStateFlow()

    suspend fun restore() {
        if (tokens.current() == null) { _state.value = SessionState.SignedOut; return }
        _state.value = try {
            SessionState.SignedIn(api.me()).also { registerPushToken() }
        } catch (e: retrofit2.HttpException) {
            if (e.code() == 401) { tokens.clear(); SessionState.SignedOut } else throw e
        }
    }

    suspend fun login(email: String, password: String, deviceName: String) {
        val pair = api.login(LoginRequest(email.trim(), password, deviceName))
        tokens.save(Tokens(pair.accessToken, pair.refreshToken))
        _state.value = SessionState.SignedIn(api.me())
        registerPushToken()
    }

    suspend fun changePassword(current: String, next: String) {
        val r = api.changePassword(ChangePasswordRequest(current, next))
        if (!r.isSuccessful) throw retrofit2.HttpException(r)
        // The server revokes every session after a password change.
        tokens.clear(); onSignedOut(); _state.value = SessionState.SignedOut
    }

    suspend fun logout() {
        tokens.current()?.let { runCatching { api.logout(RefreshRequest(it.refresh)) } }
        tokens.clear()
        com.omybuds.manager.ui.components.LoadCache.clear()
        onSignedOut()
        _state.value = SessionState.SignedOut
    }

    /** Called by the HTTP layer when the refresh token is rejected. */
    fun expired() { _state.value = SessionState.SignedOut }

    suspend fun registerPushToken(token: String? = null) {
        val t = token ?: pushToken() ?: return
        runCatching { api.registerDevice(DeviceTokenRequest(t)) }
    }
}
