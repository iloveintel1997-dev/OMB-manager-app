package com.omybuds.manager

import android.content.Context
import com.omybuds.manager.data.api.ApiFactory
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.auth.DataStoreTokenStore
import com.omybuds.manager.data.auth.KeystoreCipher
import com.omybuds.manager.data.auth.Session
import com.omybuds.manager.data.auth.TokenStore
import com.omybuds.manager.data.local.LocalDb
import com.omybuds.manager.data.push.Push
import com.omybuds.manager.data.sync.DeliveryRepository
import com.omybuds.manager.data.sync.FlushWorker

/** Manual dependency wiring (small app; no DI framework needed). */
class AppContainer(context: Context) {
    private val app = context.applicationContext
    val tokens: TokenStore = DataStoreTokenStore(app, KeystoreCipher())
    val db: LocalDb = LocalDb.create(app)
    val api: OmbApi = ApiFactory.create(BuildConfig.API_BASE_URL, tokens) { session.expired() }
    val deliveries = DeliveryRepository(api, db, scheduleFlush = { FlushWorker.schedule(app) })
    val session: Session = Session(api, tokens, onSignedOut = { deliveries.clear() }, pushToken = { Push.currentToken() })
}
