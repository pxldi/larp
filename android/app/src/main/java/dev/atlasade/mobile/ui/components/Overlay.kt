package dev.atlasade.mobile.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.ui.glass.Backdrop
import dev.atlasade.mobile.ui.glass.glass
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.launch

/**
 * Sheets and menus are drawn inside the app's own window, over everything else. A dialog window could not see the
 * screen under it, and the glass has to.
 */
@Stable
class OverlayState(val backdrop: Backdrop) {
    internal val layers = mutableStateListOf<@Composable BoxScope.() -> Unit>()
    val open: Boolean get() = layers.isNotEmpty()
}

val LocalOverlay = staticCompositionLocalOf<OverlayState> { error("No overlay host") }

@Composable
fun BoxScope.OverlayHost(state: OverlayState) {
    for (layer in state.layers) layer()
}

/** Draws [content] over everything else in the window while it is composed. */
@Composable
fun Overlay(content: @Composable BoxScope.() -> Unit) {
    val host = LocalOverlay.current
    val current by rememberUpdatedState(content)
    DisposableEffect(host) {
        val layer: @Composable BoxScope.() -> Unit = { current() }
        host.layers.add(layer)
        onDispose { host.layers.remove(layer) }
    }
}

/** A glass sheet from the bottom edge. [content] gets a function that slides it out and then calls [onDismiss]. */
@Composable
fun GlassSheet(title: String, onDismiss: () -> Unit, content: @Composable ColumnScope.(dismiss: () -> Unit) -> Unit) {
    val backdrop = LocalOverlay.current.backdrop
    Overlay {
        val c = Atlas.colors
        val scope = rememberCoroutineScope()
        // 0 = open, 1 = below the screen.
        val shift = remember { Animatable(1f) }
        var height by remember { mutableIntStateOf(1) }
        val close: () -> Unit = {
            scope.launch {
                shift.animateTo(1f, tween(200))
                onDismiss()
            }
        }
        LaunchedEffect(Unit) { shift.animateTo(0f, spring(dampingRatio = 0.86f, stiffness = 380f)) }
        BackHandler(onBack = close)

        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = 1f - shift.value.coerceIn(0f, 1f) }
                .background(c.scrim)
                .clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Close", onClick = close)
        )
        BoxWithConstraints(
            Modifier
                .align(Alignment.BottomCenter)
                .statusBarsPadding()
                .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
        ) {
            Column(
                Modifier
                    .padding(horizontal = 8.dp, vertical = 8.dp)
                    .widthIn(max = 620.dp)
                    .fillMaxWidth()
                    .heightIn(max = maxHeight * 0.94f)
                    .onSizeChanged { height = it.height.coerceAtLeast(1) }
                    .graphicsLayer { translationY = shift.value * height * 1.25f }
                    .glass(backdrop, 32.dp, tint = c.surface.copy(alpha = if (c.dark) 0.72f else 0.74f), blur = 26.dp, elevation = 24.dp)
                    .clickable(remember { MutableInteractionSource() }, null, enabled = false) {}
                    .semantics { paneTitle = title }
            ) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .draggable(
                            rememberDraggableState { dy -> scope.launch { shift.snapTo((shift.value + dy / height).coerceAtLeast(0f)) } },
                            Orientation.Vertical,
                            onDragStopped = { v ->
                                if (shift.value > 0.28f || v > 1400f) close()
                                else shift.animateTo(0f, spring(dampingRatio = 0.86f, stiffness = 380f))
                            }
                        )
                        .padding(top = 9.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(Modifier.size(36.dp, 4.dp).background(c.text.copy(alpha = 0.22f), CircleShape))
                    Row(Modifier.fillMaxWidth().padding(start = 22.dp, end = 10.dp, top = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(title, style = Atlas.type.sheetTitle, color = c.text, maxLines = 2, modifier = Modifier.weight(1f))
                        PlainIconButton(AtlasIcons.Close, "Close", close)
                    }
                }
                content(close)
            }
        }
    }
}

/** Asks before something that cannot be taken back. */
@Composable
fun ConfirmSheet(title: String, text: String, action: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    GlassSheet(title, onDismiss) { dismiss ->
        Text(text, style = Atlas.type.body, color = Atlas.colors.text2, modifier = Modifier.padding(horizontal = 22.dp, vertical = 6.dp))
        Row(Modifier.fillMaxWidth().padding(20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AtlasButton("Cancel", dismiss, Modifier.weight(1f), ButtonKind.QUIET)
            AtlasButton(action, { onConfirm(); dismiss() }, Modifier.weight(1f), ButtonKind.DANGER)
        }
    }
}

data class MenuItem(val label: String, val icon: ImageVector, val danger: Boolean = false, val onClick: () -> Unit)

/** A glass menu that grows out of the top right corner, under the button that opened it. */
@Composable
fun GlassMenu(items: List<MenuItem>, onDismiss: () -> Unit) {
    val backdrop = LocalOverlay.current.backdrop
    Overlay {
        val c = Atlas.colors
        val scope = rememberCoroutineScope()
        val shown = remember { Animatable(0f) }
        val close: () -> Unit = {
            scope.launch {
                shown.animateTo(0f, tween(120))
                onDismiss()
            }
        }
        LaunchedEffect(Unit) { shown.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = 520f)) }
        BackHandler(onBack = close)
        Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClickLabel = "Close menu", onClick = close))
        Column(
            Modifier
                .align(Alignment.TopEnd)
                .statusBarsPadding()
                .padding(top = 62.dp, end = 14.dp)
                .graphicsLayer {
                    alpha = shown.value.coerceIn(0f, 1f)
                    scaleX = 0.8f + 0.2f * shown.value
                    scaleY = 0.8f + 0.2f * shown.value
                    transformOrigin = TransformOrigin(0.92f, 0f)
                }
                .widthIn(min = 210.dp, max = 260.dp)
                .glass(backdrop, 24.dp, tint = c.surface.copy(alpha = 0.66f), blur = 22.dp, elevation = 22.dp)
                .padding(vertical = 7.dp)
        ) {
            for (item in items) {
                val ink = if (item.danger) c.badText else c.text
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { close(); item.onClick() }
                        .heightIn(min = 48.dp)
                        .padding(horizontal = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(13.dp)
                ) {
                    Icon(item.icon, null, Modifier.size(19.dp), tint = if (item.danger) ink else c.text2)
                    Text(item.label, style = Atlas.type.label, color = ink)
                }
            }
        }
    }
}

@Composable
fun GlassToasts(state: SnackbarHostState, backdrop: Backdrop, modifier: Modifier = Modifier) {
    SnackbarHost(state, modifier) { data ->
        Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
            Text(
                data.visuals.message,
                style = Atlas.type.label,
                color = Atlas.colors.text,
                modifier = Modifier
                    .widthIn(max = 480.dp)
                    .glass(backdrop, 22.dp, tint = Color.Unspecified, blur = 20.dp)
                    .clickable(onClickLabel = "Dismiss") { data.dismiss() }
                    .padding(horizontal = 20.dp, vertical = 13.dp)
                    .semantics { contentDescription = data.visuals.message }
            )
        }
    }
}
