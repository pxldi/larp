package dev.atlasade.mobile.ui.media

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException

/** A picture picked for the next message. [path] is where it lies on the node, once it is uploaded. */
@Stable
class Attachment(val uri: Uri) {
    var path by mutableStateOf<String?>(null)
}

private val SENT_AS_IS = setOf("image/png", "image/jpeg", "image/gif", "image/webp")

/** Models refuse pictures above 5 MB, counted in base64. */
private const val MAX_BYTES = 3_600_000
private const val MAX_SIDE = 2400

/** The picture's bytes and type. A camera photo in HEIC, or one that is too large, becomes a smaller JPEG. */
suspend fun readForUpload(context: Context, uri: Uri): Pair<ByteArray, String> = withContext(Dispatchers.IO) {
    val type = context.contentResolver.getType(uri).orEmpty()
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("The picture could not be read")
    if (type in SENT_AS_IS && bytes.size <= MAX_BYTES) return@withContext bytes to type
    val bitmap = if (Build.VERSION.SDK_INT >= 28) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val side = maxOf(info.size.width, info.size.height)
            if (side > MAX_SIDE) decoder.setTargetSize((info.size.width.toLong() * MAX_SIDE / side).toInt().coerceAtLeast(1), (info.size.height.toLong() * MAX_SIDE / side).toInt().coerceAtLeast(1))
        }
    } else {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_SIDE) sample *= 2
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IOException("This kind of picture is not supported")
    }
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, 88, out)
    bitmap.recycle()
    out.toByteArray() to "image/jpeg"
}
