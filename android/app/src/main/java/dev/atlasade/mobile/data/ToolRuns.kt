package dev.atlasade.mobile.data

import androidx.compose.runtime.Immutable
import dev.atlasade.mobile.model.TranscriptItem
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** One tool call with its output, once that has arrived. */
data class ToolCall(val call: TranscriptItem, val result: TranscriptItem?) {
    val tool: String get() = call.tool ?: call.name ?: "Tool"
    val failed: Boolean get() = result?.ok == false
    fun arg(name: String): String? = (call.args?.get(name) as? JsonPrimitive)?.contentOrNull
}

/** Immutable, so a row that did not change is not drawn again when a new message arrives. */
@Immutable
sealed interface ChatRow {
    val key: String

    data class Message(val item: TranscriptItem, override val key: String) : ChatRow
    data class Tools(val calls: List<ToolCall>, override val key: String) : ChatRow

    /** A line nobody typed: a background task that reported back, a changed setting. [text] opens on a tap. */
    data class Note(val label: String, val text: String?, override val key: String) : ChatRow
}

/**
 * Folds a transcript into chat rows: calls that follow each other become one row, each output joins its call, and the
 * call that started a subagent becomes that subagent's card. [complete] is false while older pages are not loaded.
 */
fun chatRows(items: Collection<TranscriptItem>, agents: Collection<TranscriptItem> = emptyList(), complete: Boolean = true): List<ChatRow> {
    val results = items.filter { it.k == "result" }.associateBy { it.id }
    val callIds = items.filter { it.k == "tool" }.mapTo(HashSet()) { it.id }
    val agentOf = agents.filter { !it.toolUseId.isNullOrEmpty() }.associateBy { it.toolUseId }
    val rows = ArrayList<ChatRow>()
    var run = mutableListOf<ToolCall>()
    val used = HashMap<String, Int>()
    fun key(base: String): String {
        val n = used.merge(base, 1, Int::plus)!!
        return if (n == 1) base else "$base#$n"
    }
    fun flush() {
        if (run.isEmpty()) return
        rows += ChatRow.Tools(run, key("tools:${run.first().call.id}"))
        run = mutableListOf()
    }
    for (it in items) {
        when (it.k) {
            "tool" -> {
                val agent = agentOf[it.id]
                if (agent == null) run += ToolCall(it, results[it.id])
                else {
                    flush()
                    rows += ChatRow.Message(agent, key("agent:${agent.agentId}"))
                }
            }
            // An output without its call shows as a call of its own, unless the call is on a page that is not loaded.
            "result" -> if (complete && it.id !in callIds) run += ToolCall(it.copy(tool = it.tool ?: "Output"), it)
            "user" -> {
                flush()
                val k = key("user:${it.id}")
                rows += note(it, k) ?: ChatRow.Message(it, k)
            }
            "assistant", "recap", "compact", "turn" -> {
                flush()
                rows += ChatRow.Message(it, key("${it.k}:${it.id}"))
            }
        }
    }
    flush()
    return rows
}

private val TASK_SUMMARY = Regex("<summary>([\\s\\S]*?)</summary>")
private val TASK_RESULT = Regex("<result>([\\s\\S]*?)</result>")
private val SETTING = Regex("^/(model|effort|fast|autocompact)\\b\\s*(\\S*)")

/** Messages in the person's name that they did not write, as `shared/chat.mts` tells them apart. */
private fun note(item: TranscriptItem, key: String): ChatRow.Note? {
    val text = item.text?.trimStart() ?: return null
    if (text.startsWith("<task-notification>")) {
        val label = TASK_SUMMARY.find(text)?.groupValues?.get(1)?.trim()?.ifEmpty { null } ?: "A background task reported back"
        return ChatRow.Note(label, TASK_RESULT.find(text)?.groupValues?.get(1)?.trim()?.ifEmpty { null }, key)
    }
    if (text.startsWith("[larp] ")) {
        val head = text.substringBefore('\n').removePrefix("[larp] ")
        return ChatRow.Note(head.substringBefore(". ").take(90), text.removePrefix("[larp] "), key)
    }
    val (what, value) = SETTING.find(text)?.destructured ?: return null
    val name = when (what) { "model" -> "Model"; "effort" -> "Effort"; "fast" -> "Fast mode"; else -> "Auto-compact" }
    return ChatRow.Note(if (value.isEmpty()) name else "$name → $value", null, key)
}

/** What a run of calls did: "Read arena.ts, ran 2 commands". The wording follows `summarize` in shared/chat.mts. */
fun summarizeCalls(calls: List<ToolCall>): String {
    val groups = LinkedHashMap<String, MutableList<ToolCall>>()
    for (c in calls) {
        val kind = when (c.tool) {
            "Bash", "BashOutput", "KillShell", "Monitor" -> "command"
            "Read", "NotebookRead" -> "read"
            "Grep", "Glob", "LS" -> "search"
            "Edit", "MultiEdit", "Write", "NotebookEdit" -> "edit"
            "WebSearch" -> "websearch"
            "WebFetch" -> "fetch"
            else -> "other:${c.tool}"
        }
        groups.getOrPut(kind) { mutableListOf() } += c
    }
    val phrases = groups.map { (kind, list) ->
        val n = list.size
        when (kind) {
            "command" -> "ran ${plural(n, "command")}"
            "read" -> "read ${files(list)}"
            "search" -> "searched the code${times(n)}"
            "edit" -> "${if (list.all { it.tool == "Write" }) "wrote" else "edited"} ${files(list)}"
            "websearch" -> "searched the web${times(n)}"
            "fetch" -> if (n == 1) "read a web page" else "read $n web pages"
            else -> "used ${kind.removePrefix("other:").substringAfterLast("__")}${times(n)}"
        }
    }
    val shown = if (phrases.size > 4) phrases.take(3) + "${phrases.size - 3} more" else phrases
    return shown.joinToString(", ").replaceFirstChar { it.uppercase() }
}

private fun files(list: List<ToolCall>): String {
    val names = list.mapNotNull { it.arg("file_path") ?: it.arg("notebook_path") }.toSet()
    return when (names.size) {
        0 -> "a file"
        1 -> names.first().substringAfterLast('/')
        else -> plural(names.size, "file")
    }
}

private fun times(n: Int) = if (n == 1) "" else if (n == 2) " twice" else " $n times"
private fun plural(n: Int, one: String) = "$n $one${if (n == 1) "" else "s"}"

/** "41s", "4m 12s", "1h 3m". */
fun duration(ms: Long): String {
    val s = ms / 1000
    return when {
        s < 60 -> "${s}s"
        s < 3600 -> "${s / 60}m ${s % 60}s"
        else -> "${s / 3600}h ${s % 3600 / 60}m"
    }
}

/** "now", "6m", "3h", "2d" since an ISO time; empty when the time cannot be read. */
fun since(iso: String?, now: Long = System.currentTimeMillis()): String {
    val at = runCatching { java.time.Instant.parse(iso).toEpochMilli() }.getOrNull() ?: return ""
    val min = (now - at).coerceAtLeast(0) / 60_000
    return when {
        min < 1 -> "now"
        min < 60 -> "${min}m"
        min < 60 * 24 -> "${min / 60}h"
        else -> "${min / (60 * 24)}d"
    }
}
