package dev.atlasade.mobile.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.atlasade.mobile.data.ChatRow
import dev.atlasade.mobile.data.ParsedText
import dev.atlasade.mobile.data.Transcript
import dev.atlasade.mobile.net.NodeApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

private const val PAGE = 120

/** Updates closer together than this are drawn once: an agent at work can write many lines a second. */
private const val BATCH_MS = 60L

/** The conversation of a session or of one of its subagents, newest row first, as far back as it has been read. */
@Stable
class TranscriptState(private val client: NodeApiClient, private val sessionId: String, private val agentId: String?) {
    var rows by mutableStateOf(emptyList<ChatRow>())
        private set

    /** Whether older messages exist that are not loaded. */
    var more by mutableStateOf(false)
        private set
    var loadingOlder by mutableStateOf(false)
        private set
    var loaded by mutableStateOf(false)
        private set

    private val transcript = Transcript(NodeApiClient.json)
    @Volatile private var before: Long? = null
    @Volatile private var socket: WebSocket? = null

    fun loadOlder() {
        val cursor = before ?: return
        if (loadingOlder) return
        loadingOlder = socket?.send("{\"t\":\"older\",\"before\":$cursor}") == true
    }

    /** Follows the conversation until cancelled and connects again after a lost connection. */
    suspend fun follow() = withContext(Dispatchers.Default) {
        var wait = 500L
        while (currentCoroutineContext().isActive) {
            val inbox = Channel<String>(Channel.UNLIMITED)
            val ws = client.openTranscriptWebSocket(sessionId, agentId, PAGE, object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) { inbox.trySend(text) }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { inbox.close() }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { inbox.close() }
            })
            socket = ws
            try {
                for (first in inbox) {
                    var older = read(first)
                    while (true) older = read(inbox.tryReceive().getOrNull() ?: break) || older
                    publish(older)
                    wait = 500L
                    delay(BATCH_MS)
                }
            } finally {
                socket = null
                ws.close(1000, "left transcript")
            }
            withContext(Dispatchers.Main.immediate) { loadingOlder = false }
            delay(wait)
            wait = (wait * 2).coerceAtMost(15_000)
        }
    }

    /** A message that cannot be read is skipped; the rest of the conversation still shows. */
    private fun read(message: String): Boolean = runCatching { transcript.apply(message) }.getOrDefault(false)

    private suspend fun publish(older: Boolean) {
        val next = transcript.rows().asReversed()
        for (row in next) when (row) {
            is ChatRow.Message -> if (row.item.k != "user") row.item.text?.let(ParsedText::warm)
            is ChatRow.Note -> row.text?.let(ParsedText::warm)
            is ChatRow.Tools -> Unit
        }
        before = transcript.before
        withContext(Dispatchers.Main.immediate) {
            rows = next
            more = before != null
            loaded = true
            if (older) loadingOlder = false
        }
    }
}

/** The connection is open only while the app is on screen. What was loaded stays, and the next start adds to it. */
@Composable
fun rememberTranscript(client: NodeApiClient?, sessionId: String, agentId: String?): TranscriptState? {
    val state = remember(client, sessionId, agentId) { client?.let { TranscriptState(it, sessionId, agentId) } }
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(state, owner) {
        if (state != null) owner.repeatOnLifecycle(Lifecycle.State.STARTED) { state.follow() }
    }
    return state
}
