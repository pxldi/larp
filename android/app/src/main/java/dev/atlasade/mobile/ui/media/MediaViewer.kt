package dev.atlasade.mobile.ui.media

import android.app.Activity
import android.view.TextureView
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.common.AudioAttributes
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import coil3.compose.AsyncImage
import dev.atlasade.mobile.data.MediaRef
import dev.atlasade.mobile.net.NodeApiClient
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.Overlay
import dev.atlasade.mobile.ui.components.PlainIconButton
import dev.atlasade.mobile.ui.components.WorkingDots
import dev.atlasade.mobile.ui.theme.Atlas
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Pictures and clips over the whole screen: swipe between them, pinch or double tap to zoom, pull down to close. */
@Composable
fun MediaViewer(media: List<MediaRef>, start: Int, onDismiss: () -> Unit) {
    val source = LocalSessionMedia.current ?: return
    Overlay {
        val scope = rememberCoroutineScope()
        val shown = remember { Animatable(0f) }
        val pull = remember { Animatable(0f) }
        val pager = rememberPagerState(start.coerceIn(media.indices)) { media.size }
        var zoomed by remember { mutableStateOf(false) }
        var controls by remember { mutableStateOf(true) }
        val close: () -> Unit = { scope.launch { shown.animateTo(0f, tween(140)); onDismiss() } }
        LaunchedEffect(Unit) { shown.animateTo(1f, tween(180)) }
        LaunchedEffect(pager.currentPage) { zoomed = false; controls = true }
        BackHandler(onBack = close)
        LightStatusIcons()

        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = shown.value }
                .background(Color.Black)
                .semantics { paneTitle = "Viewer" }
        ) {
            HorizontalPager(pager, Modifier.fillMaxSize(), userScrollEnabled = !zoomed, beyondViewportPageCount = 0, pageSpacing = 16.dp) { page ->
                val item = media[page]
                Box(
                    Modifier.fillMaxSize().graphicsLayer {
                        translationY = pull.value
                        val s = 1f - abs(pull.value) / size.height.coerceAtLeast(1f) * 0.35f
                        scaleX = s
                        scaleY = s
                    }
                ) {
                    ZoomBox(
                        zoomable = !item.video,
                        onZoomed = { zoomed = it },
                        onTap = { controls = !controls },
                        onPull = { scope.launch { pull.snapTo(pull.value + it) } },
                        onRelease = { v ->
                            if (abs(pull.value) > 260 || abs(v) > 1800) close()
                            else scope.launch { pull.animateTo(0f, spring(stiffness = 500f)) }
                        }
                    ) {
                        if (item.video) VideoPage(source, item, active = pager.settledPage == page, controls = controls)
                        else PicturePage(source, item)
                    }
                }
            }
            AnimatedVisibility(controls, Modifier.align(Alignment.TopCenter), enter = fadeIn(), exit = fadeOut()) {
                Row(
                    Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    PlainIconButton(AtlasIcons.Close, "Close", close, Modifier.clip(CircleShape).background(Color.White.copy(alpha = 0.14f)), tint = Color.White)
                    Text(media[pager.currentPage].name, style = Atlas.type.label, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (media.size > 1) Text("${pager.currentPage + 1} / ${media.size}", style = Atlas.type.small, color = Color.White.copy(alpha = 0.7f), modifier = Modifier.padding(end = 8.dp))
                }
            }
        }
    }
}

/** The viewer is black in both themes, so the status bar needs light icons while it is open. */
@Composable
private fun LightStatusIcons() {
    val view = LocalView.current
    DisposableEffect(view) {
        val window = (view.context as? Activity)?.window ?: return@DisposableEffect onDispose {}
        val bars = WindowCompat.getInsetsController(window, view)
        val before = bars.isAppearanceLightStatusBars
        bars.isAppearanceLightStatusBars = false
        onDispose { bars.isAppearanceLightStatusBars = before }
    }
}

@Composable
private fun PicturePage(source: SessionMedia, media: MediaRef) {
    val context = LocalContext.current
    var loading by remember(media) { mutableStateOf(source.size(media) == null) }
    var failed by remember(media) { mutableStateOf(false) }
    AsyncImage(
        model = remember(media) { source.request(context, media, full = true) },
        contentDescription = media.name,
        imageLoader = AtlasImages.loader(context),
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize(),
        onSuccess = { loading = false },
        onError = { loading = false; failed = true }
    )
    if (loading) WorkingDots(color = Color.White)
    if (failed) Text("This picture could not be loaded.", style = Atlas.type.small, color = Color.White.copy(alpha = 0.7f))
}

/** Pinch, double tap and pan. At normal size one finger is left to the pager, or pulls the page away. */
@Composable
private fun ZoomBox(
    zoomable: Boolean,
    onZoomed: (Boolean) -> Unit,
    onTap: () -> Unit,
    onPull: (Float) -> Unit,
    onRelease: (Float) -> Unit,
    content: @Composable BoxScope.() -> Unit
) {
    val scope = rememberCoroutineScope()
    val scale = remember { Animatable(1f) }
    val shift = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    fun bound(o: Offset, s: Float): Offset {
        val x = area.width * (s - 1f) / 2f
        val y = area.height * (s - 1f) / 2f
        return Offset(o.x.coerceIn(-x, x), o.y.coerceIn(-y, y))
    }
    Box(
        Modifier
            .fillMaxSize()
            .onSizeChanged { area = it }
            .pointerInput(zoomable) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = if (!zoomable) null else { at ->
                        val to = if (scale.value > 1.05f) 1f else 2.6f
                        val center = Offset(size.width / 2f, size.height / 2f)
                        onZoomed(to > 1f)
                        scope.launch { scale.animateTo(to, spring(stiffness = 420f)) }
                        scope.launch { shift.animateTo(if (to == 1f) Offset.Zero else bound((center - at) * (to - 1f), to), spring(stiffness = 420f)) }
                    }
                )
            }
            .pointerInput(zoomable) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val speed = VelocityTracker().apply { addPosition(down.uptimeMillis, down.position) }
                    var moved = Offset.Zero
                    var pulling = false
                    var decided = false
                    while (true) {
                        val event = awaitPointerEvent()
                        val fingers = event.changes.count { it.pressed }
                        if (fingers == 0) break
                        if (zoomable && (fingers > 1 || scale.value > 1f) && !pulling) {
                            decided = true
                            val s = (scale.value * event.calculateZoom()).coerceIn(1f, 6f)
                            val center = event.calculateCentroid() - Offset(size.width / 2f, size.height / 2f)
                            val grown = s / scale.value
                            val to = bound((shift.value - center) * grown + center + event.calculatePan(), s)
                            scope.launch { scale.snapTo(s); shift.snapTo(to) }
                            onZoomed(s > 1f)
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                            continue
                        }
                        val change = event.changes.first()
                        if (change.isConsumed && !pulling) break
                        speed.addPosition(change.uptimeMillis, change.position)
                        val step = change.positionChange()
                        moved += step
                        if (!decided && moved.getDistance() > viewConfiguration.touchSlop) {
                            decided = true
                            pulling = abs(moved.y) > abs(moved.x) * 1.4f
                        }
                        if (pulling) {
                            onPull(step.y)
                            change.consume()
                        }
                    }
                    if (pulling) onRelease(speed.calculateVelocity().y)
                }
            }
            .graphicsLayer {
                scaleX = scale.value
                scaleY = scale.value
                translationX = shift.value.x
                translationY = shift.value.y
            },
        contentAlignment = Alignment.Center,
        content = content
    )
}

@OptIn(UnstableApi::class)
@Composable
private fun VideoPage(source: SessionMedia, media: MediaRef, active: Boolean, controls: Boolean) {
    val context = LocalContext.current
    val view = LocalView.current
    val player = remember(media) {
        val net = OkHttpDataSource.Factory(NodeApiClient.sharedOkHttpClient()).setDefaultRequestProperties(source.headers)
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(net)).build().apply {
            // Sound stops other apps' sound, and a pulled headphone plug pauses.
            setAudioAttributes(AudioAttributes.DEFAULT, true)
            setHandleAudioBecomingNoisy(true)
            setMediaItem(MediaItem.fromUri(source.url(media)))
            prepare()
        }
    }
    var ratio by remember(media) { mutableFloatStateOf(source.size(media)?.let { it.width.toFloat() / it.height } ?: (16f / 9f)) }
    var playing by remember(media) { mutableStateOf(false) }
    var buffering by remember(media) { mutableStateOf(true) }
    var failed by remember(media) { mutableStateOf(false) }
    var at by remember(media) { mutableLongStateOf(0L) }
    var length by remember(media) { mutableLongStateOf(0L) }
    var scrub by remember(media) { mutableStateOf<Float?>(null) }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying; view.keepScreenOn = isPlaying }
            override fun onPlaybackStateChanged(state: Int) {
                buffering = state == Player.STATE_BUFFERING
                length = player.duration.coerceAtLeast(0)
            }
            override fun onVideoSizeChanged(size: VideoSize) {
                if (size.width > 0 && size.height > 0) ratio = size.width * size.pixelWidthHeightRatio / size.height
            }
            override fun onPlayerError(error: PlaybackException) { failed = true; buffering = false }
        }
        player.addListener(listener)
        onDispose { view.keepScreenOn = false; player.release() }
    }
    LaunchedEffect(player, active) { player.playWhenReady = active }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { player.pause() }
    LaunchedEffect(player, playing) {
        while (true) {
            at = player.currentPosition
            if (!playing) break
            delay(200)
        }
    }

    AndroidView({ TextureView(it).also(player::setVideoTextureView) }, Modifier.aspectRatio(ratio, matchHeightConstraintsFirst = false).semantics { contentDescription = media.name })
    if (failed) {
        Text("This phone cannot play the clip.", style = Atlas.type.small, color = Color.White, modifier = Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).padding(14.dp))
        return
    }
    if (buffering) WorkingDots(color = Color.White)
    Box(Modifier.fillMaxSize()) {
        AnimatedVisibility(controls, Modifier.align(Alignment.BottomCenter), enter = fadeIn(), exit = fadeOut()) {
            Row(
                Modifier.navigationBarsPadding().padding(16.dp).fillMaxWidth().clip(CircleShape).background(Color(0xCC1B1B1B)).padding(start = 6.dp, end = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                PlainIconButton(
                    if (playing) AtlasIcons.Pause else AtlasIcons.Play,
                    if (playing) "Pause" else "Play",
                    {
                        if (playing) player.pause() else {
                            if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
                            player.play()
                        }
                    },
                    tint = Color.White
                )
                val total = length.coerceAtLeast(1)
                Slider(
                    value = scrub ?: (at.toFloat() / total).coerceIn(0f, 1f),
                    onValueChange = { scrub = it },
                    onValueChangeFinished = { scrub?.let { player.seekTo((it * total).toLong()); at = (it * total).toLong() }; scrub = null },
                    modifier = Modifier.weight(1f).semantics { contentDescription = "Position" },
                    colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White, inactiveTrackColor = Color.White.copy(alpha = 0.25f))
                )
                Text("${clock(scrub?.let { (it * total).toLong() } ?: at)} / ${clock(length)}", style = Atlas.type.caption, color = Color.White)
            }
        }
    }
}
