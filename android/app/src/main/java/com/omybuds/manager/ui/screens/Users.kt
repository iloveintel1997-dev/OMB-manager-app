package com.omybuds.manager.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.omybuds.manager.data.api.CreateUserRequest
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.StaffUser
import com.omybuds.manager.data.api.UpdateUserRequest
import com.omybuds.manager.data.api.userMessage
import com.omybuds.manager.ui.components.EmptyBox
import com.omybuds.manager.util.Fmt
import com.omybuds.manager.ui.components.LoadView
import com.omybuds.manager.ui.components.PasswordField
import com.omybuds.manager.ui.components.rememberLoader
import com.omybuds.manager.ui.i18n.t
import com.omybuds.manager.ui.i18n.tf
import com.omybuds.manager.ui.theme.OmbGreen
import kotlinx.coroutines.launch

private val ROLES = listOf("ADMINISTRATOR" to "Administrator (full access)", "MANAGER" to "Manager", "WAREHOUSE" to "Warehouse", "DRIVER" to "Driver")
private fun roleName(code: String) = ROLES.firstOrNull { it.first == code }?.second?.substringBefore(" (") ?: code
private val USERNAME = Regex("^[a-z0-9._-]{3,60}$")

/** App accounts: add staff with a username (email optional), change username, role, or disable. */
@Composable
fun UsersScreen(api: OmbApi, me: Me) {
    val loader = rememberLoader("users") { api.staffUsers().items }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<StaffUser?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Box(Modifier.fillMaxSize()) {
        Column {
            message?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) }
            LoadView(loader) { list ->
                if (list.isEmpty()) EmptyBox(t("No users yet")) else LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                    items(list, key = { it.id }) { u -> UserCard(u, isMe = u.id == me.id) { editing = u } }
                    item { Spacer(Modifier.height(88.dp)) }
                }
            }
        }
        ExtendedFloatingActionButton(
            onClick = { adding = true }, icon = { Icon(Icons.Default.Add, null) }, text = { Text(t("Add user")) },
            containerColor = OmbGreen, contentColor = Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }
    if (adding) AddUserDialog(onDismiss = { adding = false }) { req ->
        adding = false
        scope.launch {
            message = try {
                api.createUser(req); loader.reload()
                tf("%s added. Give them the temporary password in person; they choose their own at first sign-in.", req.displayName)
            } catch (e: Exception) { e.userMessage() }
        }
    }
    editing?.let { u ->
        EditUserDialog(u, isMe = u.id == me.id, onDismiss = { editing = null }) { req ->
            editing = null
            scope.launch { message = try { api.updateUser(u.id, req); loader.reload(); tf("%s saved.", u.displayName) } catch (e: Exception) { e.userMessage() } }
        }
    }
}

@Composable
private fun UserCard(u: StaffUser, isMe: Boolean, onClick: () -> Unit) {
    Card(
        shape = RoundedCornerShape(16.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(1.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).clickable(onClick = onClick),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(u.displayName + if (isMe) " (" + t("you") + ")" else "", fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text(if (u.status == "ACTIVE") t("Active") else t("Disabled"), style = MaterialTheme.typography.labelMedium, color = if (u.status == "ACTIVE") OmbGreen else MaterialTheme.colorScheme.error)
            }
            Text(listOfNotNull(u.username?.let { tf("Username: %s", it) }, u.email.takeUnless { it.endsWith("@no-email.omybuds.local") }).joinToString(" · ").ifBlank { "—" }, style = MaterialTheme.typography.bodySmall)
            Text(u.roles.joinToString { t(roleName(it)) } + (u.lastLoginAt?.let { " · " + tf("last sign-in %s", Fmt.dateTime(it)) } ?: ""), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RolePicker(selected: MutableList<String>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ROLES.forEach { (code, label) ->
            FilterChip(selected = code in selected, onClick = { if (code in selected) selected.remove(code) else selected.add(code) }, label = { Text(t(label)) })
        }
    }
}

@Composable
private fun AddUserDialog(onDismiss: () -> Unit, onSave: (CreateUserRequest) -> Unit) {
    var name by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var temp by remember { mutableStateOf("") }
    val roles = remember { mutableStateListOf("ADMINISTRATOR") }
    val user = username.trim().lowercase()
    val ok = name.isNotBlank() && (user.isEmpty() || USERNAME.matches(user)) && (user.isNotEmpty() || email.contains('@')) && temp.length >= 12 && roles.isNotEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(t("Add user")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text(t("Name")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(username, { username = it.trim() }, label = { Text(t("Username (to sign in)")) }, supportingText = { Text(t("e.g. cat. Letters, digits, . _ -")) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, keyboardType = KeyboardType.Ascii), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(email, { email = it.trim() }, label = { Text(t("Email (optional)")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
                Text(t("Role"), fontWeight = FontWeight.SemiBold)
                RolePicker(roles)
                PasswordField(temp, { temp = it }, t("Temporary password (12+)"), Modifier.fillMaxWidth())
                Text(t("Type it yourself and tell the person in person. They must choose a new password at first sign-in."), style = MaterialTheme.typography.bodySmall)
            }
        },
        confirmButton = {
            TextButton(enabled = ok, onClick = {
                onSave(CreateUserRequest(email.ifBlank { null }, name.trim(), null, temp, roles.toList(), user.ifBlank { null }))
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}

@Composable
private fun EditUserDialog(u: StaffUser, isMe: Boolean, onDismiss: () -> Unit, onSave: (UpdateUserRequest) -> Unit) {
    var name by remember { mutableStateOf(u.displayName) }
    var username by remember { mutableStateOf(u.username ?: "") }
    var active by remember { mutableStateOf(u.status == "ACTIVE") }
    val roles = remember { mutableStateListOf<String>().apply { addAll(u.roles) } }
    val user = username.trim().lowercase()
    val ok = name.isNotBlank() && (user.isEmpty() || USERNAME.matches(user)) && roles.isNotEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tf("Edit %s", u.displayName)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text(t("Name")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(username, { username = it.trim() }, label = { Text(t("Username (to sign in)")) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, keyboardType = KeyboardType.Ascii), modifier = Modifier.fillMaxWidth())
                if (!isMe) {
                    Text(t("Role"), fontWeight = FontWeight.SemiBold)
                    RolePicker(roles)
                    Row(verticalAlignment = Alignment.CenterVertically) { Switch(active, { active = it }); Text("  " + t("Active (can sign in)")) }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = ok, onClick = {
                onSave(
                    UpdateUserRequest(
                        displayName = name.trim().takeIf { it != u.displayName },
                        username = user.ifBlank { null }?.takeIf { it != u.username },
                        status = if (isMe) null else (if (active) "ACTIVE" else "DISABLED").takeIf { it != u.status },
                        roles = if (isMe) null else roles.toList().takeIf { it.toSet() != u.roles.toSet() },
                    ),
                )
            }) { Text(t("Save")) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(t("Cancel")) } },
    )
}
