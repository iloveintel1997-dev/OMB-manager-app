package com.omybuds.manager.ui.i18n

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * App language (English or Vietnamese). Screens call [t] with the English text; reading [lang] in
 * composition makes every screen redraw when the language changes. Text with no translation stays English.
 */
object I18n {
    private const val PREFS = "omb_prefs"
    private const val KEY = "lang"
    var lang by mutableStateOf("en")
        private set

    fun init(context: Context) {
        lang = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "en") ?: "en"
    }

    fun set(context: Context, value: String) {
        lang = if (value == "vi") "vi" else "en"
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, lang).apply()
    }
}

/** Translates fixed UI text. */
fun t(en: String): String = if (I18n.lang == "vi") Vi.map[en] ?: en else en

/** Translates a template such as "On hand: %s" and fills it in order. */
fun tf(en: String, vararg args: Any?): String {
    var out = t(en)
    args.forEach { out = out.replaceFirst("%s", it?.toString() ?: "—") }
    return out
}
