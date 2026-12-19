package dev.atlasade.mobile.ui.glass

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RenderEffect
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.ui.theme.Atlas
import dev.atlasade.mobile.ui.theme.AtlasColors
import kotlin.math.ceil
import kotlin.math.min

/**
 * What a piece of glass sees behind it. The content under the glass records itself here ([backdropSource]); the glass
 * ([glass]) draws that recording again, blurred and bent. Glass must never sit inside its own source.
 */
@Stable
class Backdrop internal constructor(internal val layer: GraphicsLayer) {
    internal var coords: LayoutCoordinates? by mutableStateOf(null, neverEqualPolicy())
}

@Composable
fun rememberBackdrop(): Backdrop {
    val layer = rememberGraphicsLayer()
    return remember(layer) { Backdrop(layer) }
}

fun Modifier.backdropSource(backdrop: Backdrop): Modifier = this
    .onGloballyPositioned { backdrop.coords = it }
    .drawWithContent {
        backdrop.layer.record { this@drawWithContent.drawContent() }
        drawLayer(backdrop.layer)
    }

/** Floating glass: blurs and refracts [backdrop], then adds tint, a lit rim and a soft shadow. */
@Composable
fun Modifier.glass(
    backdrop: Backdrop,
    radius: Dp,
    tint: Color = Color.Unspecified,
    blur: Dp = 9.dp,
    elevation: Dp = 14.dp
): Modifier {
    val colors = Atlas.colors
    val layer = rememberGraphicsLayer()
    var self by remember { mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy()) }
    val optics = remember { GlassOptics() }
    val shape = RoundedCornerShape(radius)
    return this
        .shadow(elevation, shape, clip = false, ambientColor = colors.shadow, spotColor = colors.shadow)
        .clip(shape)
        .onGloballyPositioned { self = it }
        .drawWithContent {
            val from = backdrop.coords
            val here = self
            val r = min(radius.toPx(), size.minDimension / 2)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && from?.isAttached == true && here?.isAttached == true) {
                val at = from.localPositionOf(here, Offset.Zero)
                // The blur reads past the edge, so the copy is larger than the glass on every side.
                val pad = blur.toPx() * 2
                layer.renderEffect = optics.effect(size, r, pad, blur.toPx(), density, colors.dark)
                layer.record(size = IntSize(ceil(size.width + pad * 2).toInt(), ceil(size.height + pad * 2).toInt())) {
                    drawRect(colors.bg)
                    translate(pad - at.x, pad - at.y) { drawLayer(backdrop.layer) }
                }
                translate(-pad, -pad) { drawLayer(layer) }
                drawRect(if (tint == Color.Unspecified) colors.glassTint else tint)
                // The lens evens out the brightness behind the text; without it the tint has to.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) drawRect(colors.glassTint)
            } else {
                drawRect(colors.glassSolid)
                if (tint != Color.Unspecified) drawRect(tint)
            }
            // A coloured button would look washed out under the full light.
            drawSheen(if (colors.dark || tint.isSpecified && tint.alpha > 0.8f) 0.08f else 0.35f, r)
            drawContent()
            drawRim(colors, r)
        }
}

/** A translucent panel that scrolls with the content. It has the rim of the glass and no blur, so lists stay cheap. */
@Composable
fun Modifier.panel(radius: Dp = 22.dp, fill: Color = Color.Unspecified): Modifier {
    val colors = Atlas.colors
    return this
        .clip(RoundedCornerShape(radius))
        .drawWithContent { drawPanel(colors, radius.toPx(), fill, top = true, bottom = true) }
}

/** One row of a [panel] that is split over several lazy list items. */
@Composable
fun Modifier.panelSlice(first: Boolean, last: Boolean, radius: Dp = 22.dp, fill: Color = Color.Unspecified): Modifier {
    val colors = Atlas.colors
    val t = if (first) radius else 0.dp
    val b = if (last) radius else 0.dp
    return this
        .clip(RoundedCornerShape(t, t, b, b))
        .drawWithContent { drawPanel(colors, radius.toPx(), fill, first, last) }
}

private fun ContentDrawScope.drawPanel(colors: AtlasColors, r: Float, fill: Color, top: Boolean, bottom: Boolean) {
    drawRect(if (fill == Color.Unspecified) colors.panel else fill)
    drawContent()
    // An open side runs past the clip, so neighbouring slices join without a seam.
    val over = r * 2
    val y = if (top) 0f else -over
    val h = size.height + (if (top) 0f else over) + (if (bottom) 0f else over)
    val w = 1.dp.toPx()
    drawRoundRect(
        brush = if (top) {
            Brush.verticalGradient(listOf(colors.rimBright.copy(alpha = colors.rimBright.alpha * 0.55f), colors.rimDim), 0f, min(size.height, r * 2))
        } else {
            Brush.verticalGradient(listOf(colors.rimDim, colors.rimDim))
        },
        topLeft = Offset(w / 2, y + w / 2),
        size = Size(size.width - w, h - w),
        cornerRadius = CornerRadius(r - w / 2),
        style = Stroke(w)
    )
}

/** Light that falls on the upper part of the glass. */
private fun DrawScope.drawSheen(strength: Float, r: Float) {
    drawRect(
        Brush.verticalGradient(
            listOf(Color.White.copy(alpha = strength), Color.Transparent),
            endY = min(size.height, r * 2.2f)
        )
    )
}

private fun DrawScope.drawRim(colors: AtlasColors, r: Float) {
    val w = 1.dp.toPx()
    drawRoundRect(
        brush = Brush.linearGradient(
            0f to colors.rimBright,
            0.35f to colors.rimDim,
            0.7f to colors.rimDim,
            1f to colors.rimBright.copy(alpha = colors.rimBright.alpha * 0.6f),
            start = Offset.Zero,
            end = Offset(size.width, size.height)
        ),
        topLeft = Offset(w / 2, w / 2),
        size = Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(r - w / 2),
        style = Stroke(w)
    )
}

/** Keeps the render effect between frames; it changes only with the size of the glass. */
private class GlassOptics {
    private var key: List<Float>? = null
    private var made: RenderEffect? = null

    @RequiresApi(Build.VERSION_CODES.S)
    fun effect(size: Size, radius: Float, pad: Float, blur: Float, density: Float, dark: Boolean): RenderEffect? {
        val now = listOf(size.width, size.height, radius, pad, blur, if (dark) 1f else 0f)
        if (now == key) return made
        key = now
        val blurred = android.graphics.RenderEffect.createBlurEffect(blur, blur, android.graphics.Shader.TileMode.CLAMP)
        val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) lens(size, radius, pad, density, dark, blurred) else blurred
        return effect.asComposeRenderEffect().also { made = it }
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun lens(
        size: Size,
        radius: Float,
        pad: Float,
        density: Float,
        dark: Boolean,
        inner: android.graphics.RenderEffect
    ): android.graphics.RenderEffect {
        val shader = RuntimeShader(LENS)
        shader.setFloatUniform("size", size.width, size.height)
        shader.setFloatUniform("radius", radius)
        shader.setFloatUniform("pad", pad)
        shader.setFloatUniform("bevel", min(20f * density, size.minDimension / 2))
        shader.setFloatUniform("bend", 34f * density)
        shader.setFloatUniform("dark", if (dark) 1f else 0f)
        return android.graphics.RenderEffect.createChainEffect(
            android.graphics.RenderEffect.createRuntimeShaderEffect(shader, "content"),
            inner
        )
    }
}

/**
 * Bends the backdrop inside a band along the edge, as a rounded glass rim does, splits the colours a little there and
 * raises the saturation the blur takes away. A bright picture behind dark glass is dimmed, and a dark one behind light
 * glass lifted, so the text on the glass stays readable.
 */
private const val LENS = """
uniform shader content;
uniform float2 size;
uniform float radius;
uniform float pad;
uniform float bevel;
uniform float bend;
uniform float dark;

float edge(float2 p) {
    float2 q = abs(p) - size * 0.5 + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

half4 main(float2 xy) {
    float2 p = xy - pad - size * 0.5;
    float t = clamp(1.0 + edge(p) / bevel, 0.0, 1.0);
    float2 e = float2(1.0, 0.0);
    float2 n = float2(edge(p + e.xy) - edge(p - e.xy), edge(p + e.yx) - edge(p - e.yx));
    n = n / max(length(n), 0.001);
    float2 d = n * bend * (1.0 - sqrt(1.0 - t * t * 0.98));
    half4 c = content.eval(xy - d);
    c.r = content.eval(xy - d * 1.12).r;
    c.b = content.eval(xy - d * 0.88).b;
    half l = dot(c.rgb, half3(0.2126, 0.7152, 0.0722));
    c.rgb = clamp(mix(half3(l), c.rgb, 1.5), 0.0, 1.0);
    c.rgb = dark > 0.5 ? c.rgb * (1.0 - 0.75 * l) : mix(c.rgb, half3(1.0), 0.6 * (1.0 - l));
    return c;
}
"""
