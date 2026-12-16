package com.omybuds.manager

import android.app.Application
import androidx.work.Configuration
import com.omybuds.manager.data.push.Push

class OmbApp : Application(), Configuration.Provider {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        com.omybuds.manager.util.CrashReporter.install(this)
        container = AppContainer(this)
        Push.init(this)
    }

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().setMinimumLoggingLevel(android.util.Log.WARN).build()
}
