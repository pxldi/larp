package dev.atlasade.mobile.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val StatusAttention = Color(0xFFEF4444)
val StatusWaiting = Color(0xFF22C55E)
val StatusWorking = Color(0xFFF59E0B)
val StatusStopped = Color(0xFF71717A)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF0A192F),
    primaryContainer = Color(0xFF1E3A5F),
    onPrimaryContainer = Color(0xFFDBEAFE),
    background = Color(0xFF0C0D0F),
    onBackground = Color(0xFFF4F4F5),
    surface = Color(0xFF14161A),
    onSurface = Color(0xFFF4F4F5),
    surfaceVariant = Color(0xFF1E2128),
    onSurfaceVariant = Color(0xFFA1A1AA),
    outline = Color(0xFF2E323C),
    error = Color(0xFFF87171)
)

private val LightColors = lightColorScheme(
    primary = Color(0xFF2563EB),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDBEAFE),
    onPrimaryContainer = Color(0xFF1E3A8A),
    background = Color(0xFFF6F6F7),
    onBackground = Color(0xFF111318),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF111318),
    surfaceVariant = Color(0xFFECEEF2),
    onSurfaceVariant = Color(0xFF525866),
    outline = Color(0xFFD6DAE2),
    error = Color(0xFFDC2626)
)

@Composable
fun AtlasTheme(themeMode: String = "system", content: @Composable () -> Unit) {
    val dark = when (themeMode) {
        "dark" -> true
        "light" -> false
        else -> isSystemInDarkTheme()
    }
    MaterialTheme(
        colorScheme = if (dark) DarkColors else LightColors,
        content = content
    )
}
