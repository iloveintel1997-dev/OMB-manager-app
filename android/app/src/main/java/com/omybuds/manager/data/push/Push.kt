package com.omybuds.manager.data.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.omybuds.manager.BuildConfig
import com.omybuds.manager.MainActivity
import com.omybuds.manager.OmbApp
import com.omybuds.manager.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/** Where a tapped notification should take the user. */
data class PushLink(val orderId: Int? = null, val deliveryJobId: Int? = null)

object Push {
    const val CHANNEL = "omb-operations"
    const val CHANNEL_ORDERS = "omb-orders"
    const val CHANNEL_BIG = "omb-orders-big"

    /** Set when the app is opened from a notification; the navigation reads it once and clears it. */
    val pendingLink = kotlinx.coroutines.flow.MutableStateFlow<PushLink?>(null)

    /** Reads the order / delivery from a launch intent (our own notification or one shown by Firebase). */
    fun openFrom(intent: Intent?) {
        val ex = intent?.extras ?: return
        fun num(key: String) = (ex.getString(key) ?: ex.get(key)?.toString())?.toIntOrNull()
        val link = PushLink(num("orderId"), num("deliveryJobId"))
        if (link.orderId != null || link.deliveryJobId != null) {
            pendingLink.value = link
            intent.removeExtra("orderId")
            intent.removeExtra("deliveryJobId")
        }
    }

    /** Firebase is configured from local.properties at build time. Without it, push is simply off. */
    val configured: Boolean get() = BuildConfig.FCM_PROJECT_ID.isNotBlank() && BuildConfig.FCM_APP_ID.isNotBlank() && BuildConfig.FCM_API_KEY.isNotBlank()

    fun init(context: Context) {
        if (!configured || FirebaseApp.getApps(context).isNotEmpty()) return
        val options = FirebaseOptions.Builder()
            .setProjectId(BuildConfig.FCM_PROJECT_ID)
            .setApplicationId(BuildConfig.FCM_APP_ID)
            .setApiKey(BuildConfig.FCM_API_KEY)
            .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
            .build()
        FirebaseApp.initializeApp(context, options)
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Operations", NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ORDERS, "New orders", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Every new website order, with its value"
            enableVibration(true)
        })
        nm.createNotificationChannel(NotificationChannel(CHANNEL_BIG, "Big orders ($250+)", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Orders of $250 or more: longer vibration and red light"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 500, 200, 500, 200, 800)
            enableLights(true)
            lightColor = android.graphics.Color.RED
        })
    }

    suspend fun currentToken(): String? = if (!configured) null else runCatching { FirebaseMessaging.getInstance().token.await() }.getOrNull()
}

class OmbMessagingService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        val container = (application as OmbApp).container
        if (container.tokens.current() != null) scope.launch { container.session.registerPushToken(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val title = message.notification?.title ?: message.data["title"] ?: return
        val body = message.notification?.body ?: message.data["body"].orEmpty()
        val tier = message.data["tier"]
        val orderId = message.data["orderId"]
        val jobId = message.data["deliveryJobId"]
        val channel = when (tier) { "big", "huge" -> Push.CHANNEL_BIG; "normal" -> Push.CHANNEL_ORDERS; else -> Push.CHANNEL }
        val color = when (tier) { "huge" -> 0xFFD32F2F.toInt(); "big" -> 0xFFF57C00.toInt(); else -> 0xFF2E7D32.toInt() }
        // Tapping opens the app on this order (or delivery for drivers).
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            orderId?.let { putExtra("orderId", it) }
            jobId?.let { putExtra("deliveryJobId", it) }
        }
        val requestCode = (orderId ?: jobId ?: message.messageId ?: title).hashCode()
        val intent = PendingIntent.getActivity(this, requestCode, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        // Lock screen shows only a generic line; details appear after unlock.
        val public = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("Omybuds Manager")
            .setContentText(if (orderId != null && tier != null) "New order" else "New update")
            .setColor(color)
            .build()
        val n = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body).setBigContentTitle(title))
            .setColor(color)
            .setColorized(tier == "huge")
            .setPriority(if (tier == "big" || tier == "huge") NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setContentIntent(intent)
            .setAutoCancel(true)
            .build()
        runCatching { NotificationManagerCompat.from(this).notify(requestCode, n) }
    }
}
