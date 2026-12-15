package com.omybuds.manager

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.omybuds.manager.data.push.Push
import com.omybuds.manager.ui.OmbRoot
import com.omybuds.manager.ui.theme.OmbTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as OmbApp).container
        lifecycleScope.launch { runCatching { container.session.restore() }.onFailure { container.session.expired() } }
        if (Push.configured && Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        com.omybuds.manager.ui.i18n.I18n.init(applicationContext)
        Push.openFrom(intent)
        setContent { OmbTheme { OmbRoot(container) } }
    }

    /** A notification tapped while the app is open: go to its order / delivery. */
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        Push.openFrom(intent)
    }
}
