package com.omybuds.manager.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val OmbGreen = Color(0xFF0F3D2E)
val OmbAccent = Color(0xFF5BD17A)
val OmbBackground = Color(0xFFF3F4F2)
val OmbWarn = Color(0xFFB7791F)
val OmbError = Color(0xFFB3261E)

private val scheme = lightColorScheme(
    primary = OmbGreen,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD7F2DF),
    onPrimaryContainer = OmbGreen,
    secondary = OmbAccent,
    onSecondary = OmbGreen,
    background = OmbBackground,
    surface = Color.White,
    surfaceVariant = Color(0xFFE7E9E5),
    error = OmbError,
)

@Composable
fun OmbTheme(content: @Composable () -> Unit) = MaterialTheme(colorScheme = scheme, content = content)
