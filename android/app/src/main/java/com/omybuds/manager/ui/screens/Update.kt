package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.omybuds.manager.BuildConfig
import com.omybuds.manager.data.api.AppRelease
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.update.AppUpdater
import kotlinx.coroutines.launch

/** Checks for a newer app version once per launch and offers to install it. */
@Composable
fun AppUpdatePrompt(api: OmbApi) {
    var release by remember { mutableStateOf<AppRelease?>(null) }
    var dismissed by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (AppUpdater.enabled) release = runCatching { AppUpdater.check(api) }.getOrNull()
    }
    val r = release
    if (r != null && !dismissed) UpdateDialog(api, r) { dismissed = true }
}

@Composable
fun UpdateDialog(api: OmbApi, release: AppRelease, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var progress by remember { mutableStateOf<Float?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (progress == null) onDismiss() },
        title = { Text(t("Update available")) },
        text = {
            Column {
                Text(tf("Version %s is ready (you have %s).", release.versionName, BuildConfig.VERSION_NAME))
                val notes = if (com.omybuds.manager.ui.i18n.I18n.lang == "vi" && release.notesVi.isNotBlank()) release.notesVi else release.notes
                if (notes.isNotBlank()) Text(notes, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
                progress?.let { LinearProgressIndicator(progress = { it }, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
                if (!AppUpdater.canInstall(context)) Text(t("Android will first ask you to allow this app to install updates. Turn it on, come back and tap Update again."), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
            }
        },
        confirmButton = {
            TextButton(enabled = progress == null, onClick = {
                if (!AppUpdater.canInstall(context)) { AppUpdater.openInstallPermission(context); return@TextButton }
                error = null; progress = 0f
                scope.launch {
                    try {
                        val apk = AppUpdater.download(context, api, release) { progress = it }
                        AppUpdater.install(context, apk)
                    } catch (e: Exception) { error = e.userMessage() }
                    progress = null
                }
            }) { Text(if (progress != null) t("Downloading…") else t("Update")) }
        },
        dismissButton = { TextButton(enabled = progress == null, onClick = onDismiss) { Text(t("Later")) } },
    )
}

/** "App version" row action: checks now and shows the result. */
@Composable
fun CheckForUpdates(api: OmbApi) {
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }
    var release by remember { mutableStateOf<AppRelease?>(null) }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        Text(tf("App version %s (%s)", BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE), style = MaterialTheme.typography.bodyMedium)
        if (AppUpdater.enabled) TextButton(onClick = {
            scope.launch {
                message = try { AppUpdater.check(api).also { release = it }?.let { null } ?: t("You have the latest version.") } catch (e: Exception) { e.userMessage() }
            }
        }) { Text(t("Check for updates")) }
        else Text(t("Test build: updates are installed by file."), style = MaterialTheme.typography.bodySmall)
        message?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
    }
    release?.let { UpdateDialog(api, it) { release = null } }
}

/** Shows once after an update: what changed in the installed version. */
@Composable
fun WhatsNewPrompt() {
    val context = LocalContext.current
    var notes by remember { mutableStateOf<com.omybuds.manager.ui.i18n.ReleaseNotes?>(null) }
    LaunchedEffect(Unit) { notes = com.omybuds.manager.ui.i18n.Changelog.unseen(context, BuildConfig.VERSION_CODE) }
    notes?.let {
        LaunchedEffect(it) { Overlays.blocking++ }
        WhatsNewDialog(listOf(it)) { notes = null; Overlays.blocking-- }
    }
}

@Composable
fun WhatsNewDialog(releases: List<com.omybuds.manager.ui.i18n.ReleaseNotes>, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("What's new")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                releases.forEach { r ->
                    Text(tf("Version %s", r.versionName), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp, bottom = 4.dp))
                    r.lines().forEach { line -> Text("•  $line", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 6.dp)) }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(t("Got it")) } },
    )
}

/** More → What's new: every version's notes. */
@Composable
fun WhatsNewRow() {
    var open by remember { mutableStateOf(false) }
    androidx.compose.material3.ListItem(
        headlineContent = { Text(t("What's new")) },
        supportingContent = { Text(tf("Version %s", BuildConfig.VERSION_NAME)) },
        modifier = Modifier.clickable { open = true },
    )
    androidx.compose.material3.HorizontalDivider()
    if (open) WhatsNewDialog(com.omybuds.manager.ui.i18n.Changelog.releases) { open = false }
}
