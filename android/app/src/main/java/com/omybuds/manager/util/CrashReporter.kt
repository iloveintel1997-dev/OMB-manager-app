package com.omybuds.manager.util

import android.content.Context
import android.os.Build
import com.omybuds.manager.BuildConfig
import com.omybuds.manager.data.api.CrashReport
import com.omybuds.manager.data.api.OmbApi
import java.io.File
import java.time.Instant

/**
 * When the app closes with an error, the error is saved on the phone and sent to the server the next time the app
 * is opened and signed in (it appears in the server's runtime log as "[app crash]"), so it can be found and fixed.
 */
object CrashReporter {
    /** The screen on show (navigation route), sent with the report. */
    @Volatile var screen: String = ""
    private lateinit var file: File

    fun install(context: Context) {
        file = File(context.filesDir, "last-crash.txt")
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching {
                file.writeText(listOf(BuildConfig.VERSION_NAME, "${Build.MANUFACTURER} ${Build.MODEL} Android ${Build.VERSION.RELEASE}", screen, Instant.now().toString()).joinToString("\n") + "\n" + error.stackTraceToString().take(12000))
            }
            previous?.uncaughtException(thread, error)
        }
    }

    /** Sends a saved report, once. */
    suspend fun sendPending(api: OmbApi) {
        if (!::file.isInitialized || !file.exists()) return
        val lines = runCatching { file.readText() }.getOrNull()?.split("\n") ?: return
        if (lines.size < 5) { file.delete(); return }
        runCatching {
            api.reportCrash(CrashReport(version = lines[0], device = lines[1].take(200), screen = lines[2].take(200), at = lines[3], trace = lines.drop(4).joinToString("\n").take(12000)))
            file.delete()
        }
    }
}
