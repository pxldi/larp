package dev.atlasade.mobile.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.atlasade.mobile.R

/** The desktop's tokens (src/renderer/src/styles.css) plus the few the glass needs. */
@Immutable
data class AtlasColors(
    val dark: Boolean,
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val line: Color,
    val lineStrong: Color,
    val text: Color,
    val text2: Color,
    val muted: Color,
    val accent: Color,
    val onAccent: Color,
    val accentSoft: Color,
    val ok: Color,
    val warn: Color,
    val bad: Color,
    val okText: Color,
    val warnText: Color,
    val badText: Color,
    /** Laid over the blurred backdrop of floating glass. */
    val glassTint: Color,
    /** Stands in for the blur on Android 11 and older. */
    val glassSolid: Color,
    /** Fill of panels that scroll with the content. */
    val panel: Color,
    /** Fill of text fields. */
    val field: Color,
    val rimBright: Color,
    val rimDim: Color,
    val glowA: Color,
    val glowB: Color,
    val shadow: Color,
    val scrim: Color
)

private val Dark = AtlasColors(
    dark = true,
    bg = Color(0xFF131416),
    surface = Color(0xFF191A1D),
    surface2 = Color(0xFF242529),
    line = Color.White.copy(alpha = 0.06f),
    lineStrong = Color.White.copy(alpha = 0.12f),
    text = Color(0xFFECECEF),
    text2 = Color(0xFFB2B4BB),
    muted = Color(0xFF92949E),
    accent = Color(0xFF96A5F8),
    onAccent = Color(0xFF12142A),
    accentSoft = Color(0xFF96A5F8).copy(alpha = 0.15f),
    ok = Color(0xFF3FAE78),
    warn = Color(0xFFE9B02C),
    bad = Color(0xFFE5484D),
    okText = Color(0xFF3FAE78),
    warnText = Color(0xFFE0A526),
    badText = Color(0xFFF0686C),
    glassTint = Color(0xFF26272E).copy(alpha = 0.50f),
    glassSolid = Color(0xFF202126).copy(alpha = 0.96f),
    panel = Color.White.copy(alpha = 0.045f),
    field = Color.White.copy(alpha = 0.055f),
    rimBright = Color.White.copy(alpha = 0.38f),
    rimDim = Color.White.copy(alpha = 0.05f),
    glowA = Color(0xFF5563D6).copy(alpha = 0.30f),
    glowB = Color(0xFF3D7C9E).copy(alpha = 0.16f),
    shadow = Color.Black,
    scrim = Color.Black.copy(alpha = 0.45f)
)

private val Light = AtlasColors(
    dark = false,
    bg = Color(0xFFF6F6F7),
    surface = Color(0xFFFFFFFF),
    surface2 = Color(0xFFEBEBEF),
    line = Color(0xFF0F1014).copy(alpha = 0.075f),
    lineStrong = Color(0xFF0F1014).copy(alpha = 0.14f),
    text = Color(0xFF16171B),
    text2 = Color(0xFF4C4F57),
    muted = Color(0xFF6A6D76),
    accent = Color(0xFF515DBE),
    onAccent = Color.White,
    accentSoft = Color(0xFF515DBE).copy(alpha = 0.12f),
    ok = Color(0xFF3FAE78),
    warn = Color(0xFFE9B02C),
    bad = Color(0xFFE5484D),
    okText = Color(0xFF1F7A4F),
    warnText = Color(0xFF8A5A00),
    badText = Color(0xFFD13438),
    glassTint = Color.White.copy(alpha = 0.52f),
    glassSolid = Color.White.copy(alpha = 0.97f),
    panel = Color.White.copy(alpha = 0.66f),
    field = Color.White.copy(alpha = 0.7f),
    rimBright = Color.White,
    rimDim = Color(0xFF0F1014).copy(alpha = 0.07f),
    glowA = Color(0xFF7C8AF0).copy(alpha = 0.30f),
    glowB = Color(0xFF7CC0DC).copy(alpha = 0.24f),
    shadow = Color(0xFF101114).copy(alpha = 0.45f),
    scrim = Color(0xFF14151A).copy(alpha = 0.24f)
)

@OptIn(ExperimentalTextApi::class)
private fun variable(res: Int, weight: FontWeight) =
    Font(res, weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))

val Geist = FontFamily(
    variable(R.font.geist, FontWeight.Normal),
    variable(R.font.geist, FontWeight.Medium),
    variable(R.font.geist, FontWeight.SemiBold)
)
val GeistMono = FontFamily(
    variable(R.font.geist_mono, FontWeight.Normal),
    variable(R.font.geist_mono, FontWeight.Medium)
)

private fun style(size: Double, line: Double, weight: FontWeight = FontWeight.Normal, tracking: Double = 0.0) = TextStyle(
    fontFamily = Geist,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontWeight = weight,
    letterSpacing = tracking.em
)

@Immutable
object AtlasType {
    val screenTitle = style(30.0, 36.0, FontWeight.SemiBold, -0.035)
    val sheetTitle = style(20.0, 26.0, FontWeight.SemiBold, -0.02)
    val title = style(15.5, 21.0, FontWeight.Medium, -0.01)
    val body = style(15.0, 24.0)
    val label = style(14.0, 20.0, FontWeight.Medium)
    val small = style(13.0, 18.5)
    val caption = style(12.0, 16.0)
    // Geist Mono's ligatures pull "-- --seed" together, and a command has to read exactly as it runs.
    val mono = style(12.5, 19.0).copy(fontFamily = GeistMono, fontFeatureSettings = "liga 0, calt 0")
}

val LocalAtlasColors = staticCompositionLocalOf { Dark }

object Atlas {
    val colors: AtlasColors
        @Composable get() = LocalAtlasColors.current
    val type = AtlasType
}

@Composable
fun isAtlasDark(themeMode: String): Boolean = when (themeMode) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}

@Composable
fun AtlasTheme(themeMode: String = "system", content: @Composable () -> Unit) {
    val c = if (isAtlasDark(themeMode)) Dark else Light
    val base = if (c.dark) darkColorScheme() else lightColorScheme()
    MaterialTheme(
        colorScheme = base.copy(
            primary = c.accent,
            onPrimary = c.onAccent,
            background = c.bg,
            onBackground = c.text,
            surface = c.surface,
            onSurface = c.text,
            surfaceVariant = c.surface2,
            onSurfaceVariant = c.muted,
            outline = c.lineStrong,
            error = c.bad
        ),
        typography = Typography(bodyLarge = AtlasType.body, bodyMedium = AtlasType.body, labelLarge = AtlasType.label)
    ) {
        CompositionLocalProvider(
            LocalAtlasColors provides c,
            LocalContentColor provides c.text,
            LocalTextStyle provides AtlasType.body,
            LocalTextSelectionColors provides TextSelectionColors(c.accent, c.accent.copy(alpha = 0.3f)),
            content = content
        )
    }
}
