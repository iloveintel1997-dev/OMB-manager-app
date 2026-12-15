package com.omybuds.manager.ui.screens

import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf

import com.omybuds.manager.ui.components.PasswordField
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.data.auth.Session
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(session: Session) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var busy by rememberSaveable { mutableStateOf(false) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(t("Omybuds Manager"), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Text(t("Staff sign in"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 24.dp))
        OutlinedTextField(email, { email = it.trim() }, label = { Text(t("Email or username")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.None), modifier = Modifier.fillMaxWidth())
        PasswordField(password, { password = it }, "Password", Modifier.fillMaxWidth().padding(top = 8.dp))
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
        Button(
            onClick = {
                busy = true; error = null
                scope.launch {
                    try { session.login(email, password, "${Build.MANUFACTURER} ${Build.MODEL}".take(80)) }
                    catch (e: Exception) { error = e.userMessage() }
                    finally { busy = false; password = "" }
                }
            },
            enabled = !busy && email.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
        ) { if (busy) CircularProgressIndicator(Modifier.padding(2.dp), strokeWidth = 2.dp) else Text(t("Sign in")) }
    }
}
