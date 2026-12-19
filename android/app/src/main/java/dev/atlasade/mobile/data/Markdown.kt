package dev.atlasade.mobile.data

/** The blocks of Markdown that agents write in a chat. */
sealed interface MdBlock {
    data class Paragraph(val text: String) : MdBlock
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Item(val depth: Int, val marker: String?, val text: String) : MdBlock
    data class Quote(val text: String) : MdBlock
    data class Code(val lang: String, val text: String) : MdBlock
    data class Table(val rows: List<List<String>>) : MdBlock
    data object Rule : MdBlock
}

/** A stretch of text inside a block and how it looks. */
data class MdSpan(val text: String, val bold: Boolean = false, val italic: Boolean = false, val code: Boolean = false, val link: String? = null)

private val HEADING = Regex("^(#{1,6})\\s+(.*)$")
private val BULLET = Regex("^(\\s*)[-*+]\\s+(.*)$")
private val NUMBER = Regex("^(\\s*)(\\d{1,3})[.)]\\s+(.*)$")
private val RULE = Regex("^\\s*([-*_])(\\s*\\1){2,}\\s*$")
private val FENCE = Regex("^\\s*(```+|~~~+)\\s*([^\\s`]*).*$")
private val TABLE_LINE = Regex("^\\s*\\|?\\s*:?-{2,}:?\\s*(\\|\\s*:?-{2,}:?\\s*)*\\|?\\s*$")

fun parseMarkdown(source: String): List<MdBlock> {
    val lines = source.replace("\r\n", "\n").split('\n')
    val out = mutableListOf<MdBlock>()
    val para = mutableListOf<String>()
    fun flush() {
        if (para.isNotEmpty()) out += MdBlock.Paragraph(para.joinToString("\n"))
        para.clear()
    }
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val fence = FENCE.matchEntire(line)
        val heading = HEADING.matchEntire(line)
        val bullet = BULLET.matchEntire(line)
        val number = NUMBER.matchEntire(line)
        when {
            fence != null -> {
                flush()
                val close = fence.groupValues[1]
                val code = mutableListOf<String>()
                i++
                // A fence that is still open runs to the end: the message may be streaming.
                while (i < lines.size && !(lines[i].trim().startsWith(close) && lines[i].trim().all { it == close[0] })) code += lines[i++]
                out += MdBlock.Code(fence.groupValues[2], code.joinToString("\n"))
            }
            line.isBlank() -> flush()
            heading != null -> {
                flush()
                out += MdBlock.Heading(heading.groupValues[1].length, heading.groupValues[2].trimEnd('#', ' '))
            }
            RULE.matches(line) -> {
                flush()
                out += MdBlock.Rule
            }
            '|' in line && i + 1 < lines.size && '|' in lines[i + 1] && TABLE_LINE.matches(lines[i + 1]) -> {
                flush()
                val rows = mutableListOf(cells(line))
                i += 2
                while (i < lines.size && '|' in lines[i]) rows += cells(lines[i++])
                out += MdBlock.Table(rows)
                continue
            }
            bullet != null -> {
                flush()
                out += MdBlock.Item(depth(bullet.groupValues[1]), null, bullet.groupValues[2])
            }
            number != null -> {
                flush()
                out += MdBlock.Item(depth(number.groupValues[1]), "${number.groupValues[2]}.", number.groupValues[3])
            }
            line.trimStart().startsWith(">") -> {
                flush()
                val quote = mutableListOf<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) quote += lines[i++].trimStart().removePrefix(">").removePrefix(" ")
                out += MdBlock.Quote(quote.joinToString("\n"))
                continue
            }
            // An indented line under a list item belongs to that item.
            para.isEmpty() && line.startsWith("  ") && i > 0 && lines[i - 1].isNotBlank() && out.lastOrNull() is MdBlock.Item -> {
                val item = out.removeAt(out.lastIndex) as MdBlock.Item
                out += item.copy(text = item.text + "\n" + line.trim())
            }
            else -> para += line
        }
        i++
    }
    flush()
    return out
}

private fun depth(indent: String): Int = (indent.replace("\t", "  ").length / 2).coerceAtMost(4)

private fun cells(line: String): List<String> =
    line.trim().removePrefix("|").removeSuffix("|").split(Regex("(?<!\\\\)\\|")).map { it.trim().replace("\\|", "|") }

private val INLINE = Regex(
    "(`+)(.+?)\\1" +
        "|!\\[([^\\]\\n]*)]\\(([^)\\s]+)\\)" +
        "|\\[([^\\]\\n]+)]\\(([^)\\s]+)\\)" +
        "|\\*\\*(?=\\S)(.+?)(?<=\\S)\\*\\*" +
        "|(?<![\\w*])\\*(?=[^\\s*])([^*\\n]+?)(?<=\\S)\\*(?![\\w*])" +
        "|(?<!\\w)_(?=[^\\s_])([^_\\n]+?)(?<=\\S)_(?!\\w)" +
        "|(https?://[^\\s<>()]+[^\\s<>().,;:!?'\"])",
    RegexOption.DOT_MATCHES_ALL
)

fun parseInline(text: String, base: MdSpan = MdSpan("")): List<MdSpan> {
    val out = mutableListOf<MdSpan>()
    var at = 0
    for (m in INLINE.findAll(text)) {
        if (m.range.first > at) out += base.copy(text = text.substring(at, m.range.first))
        val g = m.groups
        when {
            g[2] != null -> out += base.copy(text = g[2]!!.value.trim(), code = true)
            // A picture of the session is drawn under the text. One from the web stays a link: loading it would tell
            // whoever runs that server that the chat was opened.
            g[4] != null -> if (!isMediaPath(g[4]!!.value.removePrefix("file://"))) {
                out += base.copy(text = g[3]!!.value.ifBlank { g[4]!!.value }, link = g[4]!!.value)
            }
            g[5] != null -> out += parseInline(g[5]!!.value, base.copy(link = g[6]!!.value))
            g[7] != null -> out += parseInline(g[7]!!.value, base.copy(bold = true))
            g[8] != null -> out += parseInline(g[8]!!.value, base.copy(italic = true))
            g[9] != null -> out += parseInline(g[9]!!.value, base.copy(italic = true))
            else -> out += base.copy(text = m.value, link = base.link ?: m.value)
        }
        at = m.range.last + 1
    }
    if (at < text.length) out += base.copy(text = text.substring(at))
    return out
}
