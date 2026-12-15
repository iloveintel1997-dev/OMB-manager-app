package com.omybuds.manager.data.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.omybuds.manager.BuildConfig
import com.omybuds.manager.data.api.AppRelease
import com.omybuds.manager.data.api.OmbApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest

/**
 * In-app updates: the backend publishes the signed release APK; the app downloads it, checks the
 * SHA-256 and hands it to the Android installer. Android always asks the person to confirm.
 */
object AppUpdater {
    /** Debug builds are a separate app and never offered release updates. */
    val enabled: Boolean get() = !BuildConfig.DEBUG

    suspend fun check(api: OmbApi): AppRelease? {
        val r = api.appLatest()
        return r.takeIf { it.available && it.versionCode > BuildConfig.VERSION_CODE }
    }

    /** Android 8+: the person must allow this app to install updates once. */
    fun canInstall(context: Context): Boolean = context.packageManager.canRequestPackageInstalls()

    fun openInstallPermission(context: Context) {
        context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    suspend fun download(context: Context, api: OmbApi, release: AppRelease, onProgress: (Float) -> Unit): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, "omybuds-manager-${release.versionCode}.apk")
        val digest = MessageDigest.getInstance("SHA-256")
        api.downloadApk().use { body ->
            val total = body.contentLength().takeIf { it > 0 } ?: release.size
            body.byteStream().use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    var done = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n); digest.update(buf, 0, n); done += n
                        if (total > 0) onProgress(done.toFloat() / total)
                    }
                }
            }
        }
        val sha = digest.digest().joinToString("") { "%02x".format(it) }
        if (sha != release.sha256) { file.delete(); error("Download was corrupted. Please try again.") }
        file
    }

    fun install(context: Context, apk: File) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", apk)
        context.startActivity(
            Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}
