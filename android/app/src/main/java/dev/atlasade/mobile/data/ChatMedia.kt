package dev.atlasade.mobile.data

/** A picture or clip in a chat. [ref] is what the node's media route takes: a path, or the id of a pasted picture. */
data class MediaRef(val ref: String, val video: Boolean, val owner: String) {
    val name: String get() = if (ref.startsWith("inline:") || ref.startsWith("data:")) "Picture" else ref.substringAfterLast('/')
}

private const val IMAGES = "png|jpe?g|gif|webp|svg|bmp|avif"
private const val VIDEOS = "mp4|webm|mov|m4v|ogv"
private val VIDEO = Regex("\\.(?:$VIDEOS)$", RegexOption.IGNORE_CASE)

/** A path to a picture or clip, written the way `findRefs` in shared/files.mts reads paths. Never a web address. */
private val PATH = Regex(
    "(?<![\\w/:.@~-])(?:file://)?((?:~/|\\.{1,2}/|/)?(?:[\\w+.-]+/)*[\\w+-][\\w+.-]*\\.(?:$IMAGES|$VIDEOS))(?![\\w/-]|\\.\\w)",
    RegexOption.IGNORE_CASE
)

fun isMediaPath(path: String): Boolean = PATH.matchEntire(path) != null

/** The pictures and clips a text names, each once. */
fun mediaIn(text: String, owner: String): List<MediaRef> =
    if ('.' !in text) emptyList()
    else PATH.findAll(text).map { it.groupValues[1] }.distinct().take(8).map { MediaRef(it, VIDEO.containsMatchIn(it), owner) }.toList()

/** The pictures attached to a message or printed by a tool. A node leaves an empty entry for one it cannot serve. */
fun attachedMedia(images: List<String>?, owner: String): List<MediaRef> =
    images.orEmpty().filter { it.isNotEmpty() }.map { MediaRef(it.removePrefix("file://"), false, owner) }

/** A file that a tool call handed to the person. */
fun ToolCall.attachedFile(): MediaRef? {
    if (tool.substringAfterLast("__") != "attach_result" || failed) return null
    return arg("path")?.takeIf(::isMediaPath)?.let { MediaRef(it, VIDEO.containsMatchIn(it), call.id) }
}
