package dev.atlasade.mobile.data

import dev.atlasade.mobile.model.TranscriptItem
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

private val SHOWN = setOf("user", "assistant", "tool", "result", "recap", "compact", "turn")

/**
 * The loaded end of a conversation. It grows at the bottom with what the node sends live and at the top with older
 * pages. A node from before paging sends the whole conversation as one batch, which lands here the same way.
 * Not thread safe: one coroutine owns it.
 */
class Transcript(private val json: Json) {
    private val items = ArrayDeque<TranscriptItem>()
    private val seen = HashSet<String>()
    private val agents = LinkedHashMap<String, TranscriptItem>()

    /** The cursor for the page before the oldest loaded one; null when there is none. */
    var before: Long? = null
        private set

    /** Applies one message of the socket. Returns true when it was the answer to a request for an older page. */
    fun apply(message: String): Boolean {
        val root = json.parseToJsonElement(message)
        if (root is JsonArray) {
            append(decode(root))
            return false
        }
        val page = root as? JsonObject ?: return false
        if (page["t"]?.jsonPrimitive?.content != "page") return false
        val list = (page["items"] as? JsonArray)?.let(::decode).orEmpty().filter { it.k in SHOWN }
        val cursor = page["before"]?.jsonPrimitive?.longOrNull
        val older = page["older"]?.jsonPrimitive?.booleanOrNull == true
        if (older) {
            prepend(list)
            before = cursor
        } else {
            newest(list, cursor)
        }
        return older
    }

    /** The newest page, also after a reconnect: it joins what is loaded, or replaces it when messages lie between. */
    private fun newest(list: List<TranscriptItem>, cursor: Long?) {
        val known = list.indexOfFirst { key(it) in seen }
        when {
            known < 0 -> {
                items.clear()
                seen.clear()
                before = cursor
                append(list)
            }
            known > 0 -> {
                prepend(list.subList(0, known))
                before = cursor
                append(list.subList(known, list.size))
            }
            else -> append(list)
        }
    }

    private fun append(list: List<TranscriptItem>) {
        for (it in list) {
            if (it.k == "agent") it.agentId?.let { id -> agents[id] = it }
            else if (it.k in SHOWN && seen.add(key(it))) items.addLast(it)
        }
    }

    private fun prepend(list: List<TranscriptItem>) {
        for (it in list.asReversed()) if (seen.add(key(it))) items.addFirst(it)
    }

    private fun key(it: TranscriptItem) = "${it.k}:${it.id}"

    private fun decode(array: JsonArray) = json.decodeFromJsonElement(ListSerializer(TranscriptItem.serializer()), array)

    fun rows(): List<ChatRow> = chatRows(items, agents.values, complete = before == null)
}
