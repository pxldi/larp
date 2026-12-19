package dev.atlasade.mobile.ui.media

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.network.HttpException
import dev.atlasade.mobile.data.MediaRef
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.CancellationException
import kotlin.math.roundToInt

private val SHAPE = RoundedCornerShape(18.dp)

/** Pictures and clips under a message, each at its own shape. A tap opens the viewer on the one tapped. */
@Composable
fun MediaColumn(media: List<MediaRef>, modifier: Modifier = Modifier, alignment: Alignment.Horizontal = Alignment.Start) {
    if (media.isEmpty() || LocalSessionMedia.current == null) return
    var open by remember { mutableStateOf<Int?>(null) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = alignment) {
        media.forEachIndexed { i, m -> MediaTile(m, 340.dp) { open = i } }
    }
    open?.let { MediaViewer(media, it) { open = null } }
}

/** Pictures of a run of tool calls: one row of equal height that scrolls sideways. */
@Composable
fun MediaStrip(media: List<MediaRef>, modifier: Modifier = Modifier) {
    if (media.isEmpty() || LocalSessionMedia.current == null) return
    var open by remember { mutableStateOf<Int?>(null) }
    LazyRow(modifier.height(112.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        itemsIndexed(media) { i, m -> MediaTile(m, 112.dp, fixedHeight = true) { open = i } }
    }
    open?.let { MediaViewer(media, it) { open = null } }
}

@Composable
private fun MediaTile(media: MediaRef, maxHeight: Dp, fixedHeight: Boolean = false, onOpen: () -> Unit) {
    val source = LocalSessionMedia.current ?: return
    var gone by remember(media) { mutableStateOf(source.isGone(media)) }
    if (gone) return
    var size by remember(media) { mutableStateOf(source.size(media)) }
    val onSize = { s: IntSize -> source.noteSize(media, s); size = s }
    val onGone = { source.noteGone(media); gone = true }
    val c = Atlas.colors
    Box(
        Modifier
            .fitMedia(size, maxHeight, fixedHeight)
            .clip(SHAPE)
            .background(c.text.copy(alpha = 0.06f))
            .border(1.dp, c.line, SHAPE)
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics { contentDescription = "${if (media.video) "Video" else "Picture"}: ${media.name}" },
        contentAlignment = Alignment.Center
    ) {
        if (media.video) VideoTile(source, media, onSize, onGone) else PictureTile(source, media, onSize, onGone)
    }
}

@Composable
private fun PictureTile(source: SessionMedia, media: MediaRef, onSize: (IntSize) -> Unit, onGone: () -> Unit) {
    val context = LocalContext.current
    var attempt by remember(media) { mutableIntStateOf(0) }
    var failed by remember(media) { mutableStateOf(false) }
    if (failed) {
        Retry { failed = false; attempt++ }
        return
    }
    val request = remember(media, attempt) { source.request(context, media, full = false) }
    AsyncImage(
        model = request,
        contentDescription = null,
        imageLoader = AtlasImages.loader(context),
        contentScale = ContentScale.Crop,
        alignment = Alignment.TopCenter,
        modifier = Modifier.fillMaxSize(),
        onSuccess = { onSize(IntSize(it.result.image.width, it.result.image.height)) },
        onError = {
            val code = (it.result.throwable as? HttpException)?.response?.code
            if (code == 403 || code == 404) onGone() else failed = true
        }
    )
}

@Composable
private fun VideoTile(source: SessionMedia, media: MediaRef, onSize: (IntSize) -> Unit, onGone: () -> Unit) {
    var poster by remember(media) { mutableStateOf<Poster?>(null) }
    LaunchedEffect(media) {
        try {
            val p = source.poster(media)
            p.frame?.let { onSize(IntSize(it.width, it.height)) }
            poster = p
        } catch (e: CancellationException) {
            throw e
        } catch (_: MediaGoneException) {
            onGone()
        } catch (_: Exception) {
            // The tile still opens: the player shows what went wrong.
        }
    }
    poster?.frame?.let { frame ->
        Image(remember(frame) { frame.asImageBitmap() }, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
    Box(Modifier.size(54.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).border(1.dp, Color.White.copy(alpha = 0.28f), CircleShape), contentAlignment = Alignment.Center) {
        Icon(AtlasIcons.Play, null, Modifier.padding(start = 2.dp).size(22.dp), tint = Color.White)
    }
    Box(Modifier.fillMaxSize().padding(9.dp), contentAlignment = Alignment.BottomStart) {
        val ms = poster?.durationMs ?: 0
        Text(
            if (ms > 0) clock(ms) else media.name,
            style = Atlas.type.caption,
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 220.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 9.dp, vertical = 3.dp)
        )
    }
}

@Composable
private fun Retry(onClick: () -> Unit) {
    val c = Atlas.colors
    Row(
        Modifier.fillMaxSize().clickable(role = Role.Button, onClick = onClick).heightIn(min = 44.dp).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)
    ) {
        Icon(AtlasIcons.Refresh, null, Modifier.size(16.dp), tint = c.muted)
        Text("Load again", style = Atlas.type.small, color = c.muted)
    }
}

/** "0:07", "12:40", "1:02:03". */
fun clock(ms: Long): String {
    val s = ms / 1000
    return if (s < 3600) "%d:%02d".format(s / 60, s % 60) else "%d:%02d:%02d".format(s / 3600, s % 3600 / 60, s % 60)
}

/**
 * As wide as the picture, the screen and [maxHeight] allow, in the picture's shape. Very long ones are cut to a shape
 * that still fits a screen. A picture of unknown size gets a 16:10 space until it is there.
 */
private fun Modifier.fitMedia(size: IntSize?, maxHeight: Dp, fixedHeight: Boolean) = layout { measurable, constraints ->
    val ratio = if (size == null) 1.6f else (size.width.toFloat() / size.height).coerceIn(0.55f, 3.4f)
    val limit = maxHeight.toPx()
    val room = if (constraints.hasBoundedWidth) constraints.maxWidth.toFloat() else Float.MAX_VALUE
    val natural = if (fixedHeight) limit * ratio else if (size == null) 260.dp.toPx() else maxOf(size.width.dp.toPx(), 96.dp.toPx())
    val w = minOf(natural, room, limit * ratio).roundToInt().coerceAtLeast(1)
    val h = (w / ratio).roundToInt().coerceAtLeast(1)
    val placeable = measurable.measure(Constraints.fixed(w, h))
    layout(w, h) { placeable.place(0, 0) }
}
