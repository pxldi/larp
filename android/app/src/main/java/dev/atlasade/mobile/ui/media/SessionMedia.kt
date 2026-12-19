package dev.atlasade.mobile.ui.media

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.os.Build
import android.util.Base64
import androidx.compose.runtime.Stable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.IntSize
import coil3.ImageLoader
import coil3.disk.DiskCache
import coil3.gif.AnimatedImageDecoder
import coil3.gif.GifDecoder
import coil3.memory.MemoryCache
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.request.crossfade
import coil3.size.Precision
import coil3.size.Size
import coil3.svg.SvgDecoder
import dev.atlasade.mobile.data.MediaRef
import dev.atlasade.mobile.net.NodeApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.Request
import okio.Path.Companion.toOkioPath
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/** The one image loader of the app. GIF, animated WebP and SVG need their own decoders. */
object AtlasImages {
    @Volatile private var loader: ImageLoader? = null

    fun loader(context: Context): ImageLoader = loader ?: synchronized(this) {
        loader ?: build(context.applicationContext).also { loader = it }
    }

    /** Forgets every picture, so none of a removed node stay on the phone. */
    fun clear(context: Context) {
        loader(context).memoryCache?.clear()
        loader(context).diskCache?.clear()
        posters.clear()
    }

    private fun build(context: Context): ImageLoader = ImageLoader.Builder(context)
        .components {
            add(OkHttpNetworkFetcherFactory(callFactory = { NodeApiClient.sharedOkHttpClient() }))
            add(if (Build.VERSION.SDK_INT >= 28) AnimatedImageDecoder.Factory() else GifDecoder.Factory())
            add(SvgDecoder.Factory())
        }
        .memoryCache { MemoryCache.Builder().maxSizePercent(context, 0.22).build() }
        .diskCache { DiskCache.Builder().directory(context.cacheDir.resolve("media").toOkioPath()).maxSizeBytes(200L * 1024 * 1024).build() }
        .build()
}

/** The first frame of a clip and how long it runs. */
class Poster(val frame: Bitmap?, val durationMs: Long)

private val posters = ConcurrentHashMap<String, Poster>()

/** Reading a frame holds a decoder, and a phone has few of them. */
private val posterSlots = Semaphore(2)

/** Loads the pictures and clips of one session from its node. */
@Stable
class SessionMedia(private val client: NodeApiClient, private val sessionId: String) {
    /** Sizes seen so far: a row that scrolls back in takes its final height at once. */
    private val sizes = ConcurrentHashMap<String, IntSize>()
    private val gone = ConcurrentHashMap.newKeySet<String>()

    fun size(media: MediaRef): IntSize? = sizes[key(media)]
    fun noteSize(media: MediaRef, size: IntSize) { if (size.width > 0 && size.height > 0) sizes[key(media)] = size }

    /** The node said there is no such file, or that this session may not read it. */
    fun isGone(media: MediaRef): Boolean = key(media) in gone
    fun noteGone(media: MediaRef) { gone += key(media) }

    fun url(media: MediaRef): String = client.mediaUrl(sessionId, media.ref)
    val headers: Map<String, String> get() = mapOf("Authorization" to client.authorization)

    /**
     * A file is cached per message that names it: an agent writes a new screenshot to the same path, and the message
     * after that has to show the new one.
     */
    private fun key(media: MediaRef): String =
        if (media.ref.startsWith("inline:")) media.ref else "${url(media)}#${media.owner}"

    fun request(context: Context, media: MediaRef, full: Boolean): ImageRequest {
        val pasted = media.ref.takeIf { it.startsWith("data:") }
        val key = if (pasted != null) "data:${pasted.length}:${pasted.hashCode()}" else key(media)
        return ImageRequest.Builder(context)
            .data(if (pasted != null) Base64.decode(pasted.substringAfter(','), Base64.DEFAULT) else url(media))
            .httpHeaders(NetworkHeaders.Builder().apply { headers.forEach { (k, v) -> set(k, v) } }.build())
            .memoryCacheKey(if (full) "$key@full" else key)
            .placeholderMemoryCacheKey(key)
            .diskCacheKey(key)
            .size(if (full) Size.ORIGINAL else Size(1200, 1800))
            .precision(Precision.INEXACT)
            .crossfade(if (full) 0 else 160)
            .build()
    }

    /** The clip's first frame. Throws when the node cannot be reached or has no such file. */
    suspend fun poster(media: MediaRef): Poster = withContext(Dispatchers.IO) {
        val key = key(media)
        posters[key] ?: posterSlots.withPermit {
            posters[key] ?: readPoster(media).also {
                if (posters.size > 40) posters.clear()
                posters[key] = it
            }
        }
    }

    private fun readPoster(media: MediaRef): Poster {
        val source = RangeSource(url(media), headers)
        // Asks for the size first, so a missing file is told apart from one the phone cannot decode.
        source.size
        val reader = MediaMetadataRetriever()
        return try {
            reader.setDataSource(source)
            val frame = if (Build.VERSION.SDK_INT >= 27) reader.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 960, 960) else reader.getFrameAtTime(0)
            val ms = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0
            Poster(frame, ms)
        } catch (_: RuntimeException) {
            Poster(null, 0)
        } finally {
            reader.release()
            source.close()
        }
    }
}

class MediaGoneException(code: Int) : IOException("HTTP $code")

/** A file on the node, read in blocks on demand, so a frame of a long clip does not download all of it. */
private class RangeSource(private val url: String, private val headers: Map<String, String>) : MediaDataSource() {
    private val blocks = object : LinkedHashMap<Long, ByteArray>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, ByteArray>) = size > 12
    }
    private val length: Long by lazy {
        get(0).first
    }

    override fun getSize(): Long = length

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        if (position >= length) return -1
        val block = synchronized(blocks) { blocks[position / BLOCK] } ?: get(position / BLOCK).second
        val from = (position % BLOCK).toInt()
        val n = minOf(size, block.size - from)
        if (n <= 0) return -1
        System.arraycopy(block, from, buffer, offset, n)
        return n
    }

    private fun get(index: Long): Pair<Long, ByteArray> {
        val start = index * BLOCK
        val request = Request.Builder().url(url).header("Range", "bytes=$start-${start + BLOCK - 1}")
            .apply { headers.forEach { (k, v) -> header(k, v) } }.build()
        NodeApiClient.sharedOkHttpClient().newCall(request).execute().use { res ->
            if (res.code == 403 || res.code == 404) throw MediaGoneException(res.code)
            if (res.code != 206) throw IOException("HTTP ${res.code}")
            val total = res.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull() ?: throw IOException("no length")
            val bytes = res.body?.bytes() ?: ByteArray(0)
            synchronized(blocks) { blocks[index] = bytes }
            return total to bytes
        }
    }

    override fun close() = Unit

    private companion object { const val BLOCK = 256 * 1024 }
}

val LocalSessionMedia = staticCompositionLocalOf<SessionMedia?> { null }
