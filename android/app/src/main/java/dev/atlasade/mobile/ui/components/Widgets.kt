package dev.atlasade.mobile.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.SessionGroup
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.ui.glass.Backdrop
import dev.atlasade.mobile.ui.glass.glass
import dev.atlasade.mobile.ui.glass.panel
import dev.atlasade.mobile.ui.theme.Atlas
import kotlin.math.sin

/** The desktop's window background: the base colour under two soft glows. The glass needs them to have something to bend. */
@Composable
fun Modifier.atlasBackground(): Modifier {
    val c = Atlas.colors
    return drawBehind {
        drawRect(c.bg)
        drawRect(Brush.radialGradient(listOf(c.glowA, Color.Transparent), Offset(size.width * 0.1f, -size.width * 0.15f), size.width * 1.15f))
        drawRect(Brush.radialGradient(listOf(c.glowB, Color.Transparent), Offset(size.width * 1.1f, size.height * 0.95f), size.width * 1.1f))
    }
}

/** Fades what scrolls under the status bar or behind the bottom controls. */
@Composable
fun EdgeFade(height: Dp, top: Boolean, modifier: Modifier = Modifier) {
    val bg = Atlas.colors.bg
    val stops = listOf(bg.copy(alpha = 0.98f), bg.copy(alpha = 0.95f), bg.copy(alpha = 0.6f), Color.Transparent)
    Box(
        modifier
            .fillMaxWidth()
            .heightIn(min = height, max = height)
            .background(Brush.verticalGradient(if (top) stops else stops.reversed()))
    )
}

private enum class DotMotion { BREATHE, PING, NONE }

/** The desktop's status dots (src/renderer/src/lib/status.mts): colour, shape and motion mean the same here. */
@Composable
fun StatusDot(group: SessionGroup, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    when (group) {
        SessionGroup.ATTENTION -> Dot(c.warn, DotMotion.PING, hollow = false, dashed = false, modifier)
        SessionGroup.WORKING -> Dot(c.ok, DotMotion.BREATHE, hollow = false, dashed = false, modifier)
        SessionGroup.HELD -> Dot(c.ok, DotMotion.BREATHE, hollow = true, dashed = false, modifier)
        SessionGroup.WAITING -> Dot(c.muted, DotMotion.NONE, hollow = false, dashed = false, modifier)
        SessionGroup.STOPPED -> Dot(c.muted, DotMotion.NONE, hollow = true, dashed = true, modifier)
    }
}

@Composable
fun NodeDot(status: NodeStatus, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    when (status) {
        NodeStatus.ONLINE -> Dot(c.ok, DotMotion.NONE, hollow = false, dashed = false, modifier)
        NodeStatus.CONNECTING -> Dot(c.warn, DotMotion.BREATHE, hollow = false, dashed = false, modifier)
        NodeStatus.AUTH_ERROR -> Dot(c.bad, DotMotion.NONE, hollow = false, dashed = false, modifier)
        NodeStatus.OFFLINE -> Dot(c.muted, DotMotion.NONE, hollow = true, dashed = true, modifier)
    }
}

@Composable
private fun Dot(color: Color, motion: DotMotion, hollow: Boolean, dashed: Boolean, modifier: Modifier) {
    val phase = if (motion == DotMotion.NONE) null else {
        rememberInfiniteTransition(label = "dot").animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                tween(if (motion == DotMotion.PING) 1800 else 1400, easing = if (motion == DotMotion.PING) LinearEasing else FastOutSlowInEasing),
                if (motion == DotMotion.PING) RepeatMode.Restart else RepeatMode.Reverse
            ),
            label = "dot"
        )
    }
    Canvas(modifier.size(16.dp)) {
        val r = 4.dp.toPx()
        val p = phase?.value ?: 0f
        if (motion == DotMotion.PING) drawCircle(color.copy(alpha = 0.45f * (1 - p)), r + 4.dp.toPx() * p)
        val shown = color.copy(alpha = if (motion == DotMotion.BREATHE) 1f - 0.55f * p else 1f)
        if (hollow) {
            val w = 1.5.dp.toPx()
            val dash = if (dashed) PathEffect.dashPathEffect(floatArrayOf(2.2.dp.toPx(), 1.8.dp.toPx())) else null
            drawCircle(shown, r - w / 2, style = Stroke(w, pathEffect = dash))
        } else {
            drawCircle(shown, r)
        }
    }
}

/** A 3×3 grid whose light runs along the diagonal: the agent is at work. */
@Composable
fun WorkingDots(modifier: Modifier = Modifier, color: Color = Atlas.colors.accent) {
    val t = rememberInfiniteTransition(label = "work").animateFloat(
        0f, (Math.PI * 2).toFloat(), infiniteRepeatable(tween(1300, easing = LinearEasing)), label = "work"
    )
    Canvas(modifier.size(16.dp)) {
        val step = size.width / 3
        for (i in 0 until 9) {
            val x = i % 3
            val y = i / 3
            val light = ((sin(t.value - (x + y) * 0.9f) + 1) / 2).let { 0.16f + 0.84f * it * it }
            drawCircle(color.copy(alpha = light), step * 0.34f, Offset(step * (x + 0.5f), step * (y + 0.5f)))
        }
    }
}

/** Shrinks a control a little while a finger is on it. */
@Composable
private fun Modifier.pressScale(source: MutableInteractionSource, to: Float = 0.95f): Modifier {
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) to else 1f, spring(stiffness = Spring.StiffnessMediumLow, dampingRatio = 0.6f), label = "press")
    return graphicsLayer { scaleX = scale; scaleY = scale }
}

@Composable
fun GlassIconButton(
    icon: ImageVector,
    label: String,
    backdrop: Backdrop,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 46.dp,
    accent: Boolean = false,
    enabled: Boolean = true
) {
    val c = Atlas.colors
    val source = remember { MutableInteractionSource() }
    Box(
        modifier
            .pressScale(source, 0.9f)
            .size(size)
            .glass(backdrop, size / 2, tint = if (accent) c.accent.copy(alpha = 0.82f) else Color.Unspecified)
            .clickable(source, ripple(), enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, null, Modifier.size(21.dp), tint = if (accent) c.onAccent else c.text.copy(alpha = if (enabled) 1f else 0.4f))
    }
}

/** An icon button without a surface, for use on glass or a panel. */
@Composable
fun PlainIconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Atlas.colors.text2,
    enabled: Boolean = true
) {
    Box(
        modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = tint.copy(alpha = if (enabled) 1f else 0.4f))
    }
}

enum class ButtonKind { PRIMARY, QUIET, DANGER }

@Composable
fun AtlasButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.PRIMARY,
    enabled: Boolean = true,
    busy: Boolean = false,
    icon: ImageVector? = null
) {
    val c = Atlas.colors
    val source = remember { MutableInteractionSource() }
    val fill = when (kind) {
        ButtonKind.PRIMARY -> c.accent
        ButtonKind.QUIET -> c.text.copy(alpha = 0.08f)
        ButtonKind.DANGER -> c.bad.copy(alpha = 0.16f)
    }
    val ink = when (kind) {
        ButtonKind.PRIMARY -> c.onAccent
        ButtonKind.QUIET -> c.text
        ButtonKind.DANGER -> c.badText
    }
    val shape = RoundedCornerShape(16.dp)
    val live = enabled && !busy
    Row(
        modifier
            .pressScale(source, 0.97f)
            .graphicsLayer { alpha = if (enabled) 1f else 0.42f }
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(fill)
            .border(1.dp, if (kind == ButtonKind.PRIMARY) Color.White.copy(alpha = 0.22f) else c.line, shape)
            .clickable(source, ripple(), enabled = live, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (busy) WorkingDots(color = ink) else if (icon != null) Icon(icon, null, Modifier.size(18.dp), tint = ink)
        Text(text, style = Atlas.type.label, color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun AtlasChip(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, count: Int? = null, leading: (@Composable () -> Unit)? = null) {
    val c = Atlas.colors
    val fill by animateColorAsState(if (selected) c.accentSoft else c.panel, label = "chip")
    val ink by animateColorAsState(if (selected) c.accent else c.text2, label = "chip")
    val shape = RoundedCornerShape(50)
    Row(
        modifier
            .heightIn(min = 38.dp)
            .clip(shape)
            .background(fill)
            .border(1.dp, if (selected) c.accent.copy(alpha = 0.35f) else c.line, shape)
            .selectable(selected, role = Role.Tab, onClick = onClick)
            .padding(start = if (leading != null) 9.dp else 15.dp, end = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        leading?.invoke()
        Text(text, style = Atlas.type.label.copy(fontSize = Atlas.type.small.fontSize), color = ink, maxLines = 1)
        if (count != null) Text("$count", style = Atlas.type.caption, color = if (selected) ink else c.muted)
    }
}

/** Two to four options in one track; the marker slides to the chosen one. */
@Composable
fun Segmented(options: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .heightIn(min = 46.dp, max = 46.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(c.text.copy(alpha = 0.06f))
            .padding(4.dp)
    ) {
        val w = maxWidth / options.size
        val x by animateDpAsState(w * selected, spring(dampingRatio = 0.78f, stiffness = 420f), label = "segment")
        Box(
            Modifier
                .offset(x = x)
                .width(w)
                .fillMaxHeight()
                .shadow(if (c.dark) 0.dp else 3.dp, RoundedCornerShape(12.dp), ambientColor = c.shadow, spotColor = c.shadow)
                .clip(RoundedCornerShape(12.dp))
                .background(if (c.dark) Color.White.copy(alpha = 0.13f) else Color.White)
                .border(1.dp, c.line, RoundedCornerShape(12.dp))
        )
        Row(Modifier.fillMaxSize()) {
            options.forEachIndexed { i, o ->
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(12.dp))
                        .selectable(i == selected, role = Role.RadioButton) { onSelect(i) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(o, style = Atlas.type.label, color = if (i == selected) c.text else c.muted)
                }
            }
        }
    }
}

@Composable
fun SwitchRow(title: String, subtitle: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val c = Atlas.colors
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(checked, role = Role.Switch, onValueChange = onChange)
            .padding(horizontal = 18.dp, vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = Atlas.type.title, color = c.text)
            Text(subtitle, style = Atlas.type.small, color = c.muted)
        }
        val x by animateDpAsState(if (checked) 21.dp else 3.dp, spring(dampingRatio = 0.7f, stiffness = 500f), label = "switch")
        val track by animateColorAsState(if (checked) c.accent else c.text.copy(alpha = 0.16f), label = "switch")
        Box(Modifier.size(48.dp, 30.dp).clip(CircleShape).background(track), contentAlignment = Alignment.CenterStart) {
            Box(Modifier.offset(x = x).size(24.dp).shadow(3.dp, CircleShape).background(Color.White, CircleShape))
        }
    }
}

@Composable
fun AtlasField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    label: String? = null,
    minLines: Int = 1,
    maxLines: Int = 1,
    style: TextStyle = Atlas.type.body,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    val c = Atlas.colors
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val ring by animateColorAsState(if (focused) c.accent.copy(alpha = 0.6f) else if (c.dark) c.line else c.lineStrong, label = "field")
    val shape = RoundedCornerShape(16.dp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        if (label != null) FieldLabel(label)
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = maxLines == 1,
            minLines = minLines,
            maxLines = maxLines,
            textStyle = style.copy(color = c.text),
            cursorBrush = SolidColor(c.accent),
            interactionSource = source,
            keyboardOptions = keyboardOptions,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label ?: placeholder },
            decorationBox = { inner ->
                Row(
                    Modifier
                        .heightIn(min = 48.dp)
                        .clip(shape)
                        .background(c.field)
                        .border(1.dp, ring, shape)
                        .padding(start = 15.dp, end = if (trailing != null) 3.dp else 15.dp),
                    verticalAlignment = if (minLines > 1) Alignment.Top else Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    leading?.invoke()
                    Box(Modifier.weight(1f).padding(vertical = 11.dp)) {
                        if (value.isEmpty()) Text(placeholder, style = style, color = c.muted, maxLines = if (minLines > 1) 3 else 1, overflow = TextOverflow.Ellipsis)
                        inner()
                    }
                    trailing?.invoke()
                }
            }
        )
    }
}

@Composable
fun FieldLabel(text: String) = Text(text, style = Atlas.type.small, color = Atlas.colors.text2, modifier = Modifier.padding(start = 4.dp))

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier, count: Int? = null, color: Color = Atlas.colors.text2) {
    Row(modifier.padding(start = 18.dp, end = 18.dp, top = 22.dp, bottom = 9.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(text, style = Atlas.type.label, color = color)
        if (count != null) Text("$count", style = Atlas.type.label, color = Atlas.colors.muted)
    }
}

@Composable
fun Hairline(inset: Dp = 0.dp) {
    Box(Modifier.fillMaxWidth().padding(start = inset).heightIn(min = 1.dp, max = 1.dp).background(Atlas.colors.line))
}

/** A thin load bar, like the desktop's usage meters: it turns amber from 75 % and red from 90 %. */
@Composable
fun Meter(label: String, percent: Int, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val p = percent.coerceIn(0, 100)
    val width by animateFloatAsState(p / 100f, tween(500), label = "meter")
    val fill = if (p >= 90) c.bad else if (p >= 75) c.warn else c.accent
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Row {
            Text(label, style = Atlas.type.caption, color = c.muted, modifier = Modifier.weight(1f))
            Text("$p%", style = Atlas.type.caption, color = if (p >= 90) c.badText else if (p >= 75) c.warnText else c.text2)
        }
        Box(Modifier.fillMaxWidth().heightIn(min = 4.dp, max = 4.dp).clip(CircleShape).background(c.text.copy(alpha = 0.09f))) {
            Box(Modifier.fillMaxWidth(width).fillMaxHeight().clip(CircleShape).background(fill))
        }
    }
}

@Composable
fun PanelColumn(modifier: Modifier = Modifier, fill: Color = Color.Unspecified, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().panel(fill = fill), content = content)
}

/** A coloured note with an icon: no VPN, an error in a sheet. */
@Composable
fun Notice(text: String, icon: ImageVector, color: Color, modifier: Modifier = Modifier, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(
        modifier
            .fillMaxWidth()
            .panel(18.dp, color.copy(alpha = 0.12f))
            .padding(horizontal = 15.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Icon(icon, null, Modifier.size(19.dp), tint = color)
        Text(text, style = Atlas.type.small, color = Atlas.colors.text, modifier = Modifier.weight(1f))
        trailing()
    }
}
