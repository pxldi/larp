package dev.atlasade.mobile.data

/**
 * Parsed Markdown by its source. The transcript's coroutine fills it before a row is drawn, so scrolling does not
 * parse anything on the main thread.
 */
object ParsedText {
    private class Cache<T>(private val max: Int, private val parse: (String) -> T) {
        private val map = object : LinkedHashMap<String, T>(64, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, T>) = size > max
        }

        fun get(key: String): T {
            synchronized(map) { map[key] }?.let { return it }
            val value = parse(key)
            synchronized(map) { map[key] = value }
            return value
        }
    }

    private val blockCache = Cache(800, ::parseMarkdown)
    private val spanCache = Cache(6000) { parseInline(it) }

    fun blocks(source: String): List<MdBlock> = blockCache.get(source)
    fun spans(text: String): List<MdSpan> = spanCache.get(text)

    fun warm(source: String) {
        for (b in blocks(source)) when (b) {
            is MdBlock.Paragraph -> spans(b.text)
            is MdBlock.Heading -> spans(b.text)
            is MdBlock.Item -> spans(b.text)
            is MdBlock.Quote -> spans(b.text)
            is MdBlock.Table -> b.rows.forEach { row -> row.forEach(::spans) }
            is MdBlock.Code, MdBlock.Rule -> Unit
        }
    }
}
