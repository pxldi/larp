package dev.atlasade.mobile.data

import android.os.Build
import dev.atlasade.mobile.model.*
import dev.atlasade.mobile.net.NodeApiClient
import dev.atlasade.mobile.net.TailscaleVpnMonitor
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.decodeFromJsonElement
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.min

data class SessionAlertEvent(
    val nodeId: String,
    val nodeName: String,
    val session: Session,
    val kind: AlertKind,
    val body: String
)

/**
 * Direct client-to-nodes mesh manager for Android.
 * Holds independent HTTPS/WSS connections to every paired Tailscale node with zero single point of failure.
 */
class NodeMeshRepository(
    private val store: EncryptedNodeStore,
    private val vpnMonitor: TailscaleVpnMonitor
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val connections = ConcurrentHashMap<String, ManagedNode>()
    private val sessionToNode = ConcurrentHashMap<String, String>()

    private val _nodes = MutableStateFlow<List<NodeUiState>>(emptyList())
    val nodes: StateFlow<List<NodeUiState>> = _nodes.asStateFlow()

    private val _sessions = MutableStateFlow<List<NodeSession>>(emptyList())
    val sessions: StateFlow<List<NodeSession>> = _sessions.asStateFlow()

    private val _prefs = MutableStateFlow(store.loadPrefs())
    val prefs: StateFlow<AppPrefs> = _prefs.asStateFlow()

    private val _alerts = MutableSharedFlow<SessionAlertEvent>(extraBufferCapacity = 32)
    val alerts: SharedFlow<SessionAlertEvent> = _alerts.asSharedFlow()

    val vpnActive: StateFlow<Boolean> = vpnMonitor.vpnActive

    private var started = false

    private class ManagedNode(
        var stored: StoredNode,
        val client: NodeApiClient,
        val mirror: SessionMirror = SessionMirror(),
        var uiState: NodeUiState = NodeUiState(id = stored.id, name = stored.name, url = stored.url),
        var ws: WebSocket? = null,
        var reconnectJob: Job? = null,
        var resourceJob: Job? = null,
        var backoffMs: Long = 1_500L,
        var authRejected: Boolean = false
    )

    fun start() {
        if (started) return
        started = true
        vpnMonitor.start()
        for (saved in store.loadNodes()) {
            connectNode(saved)
        }
        publishState()

        // Reconnect immediately whenever Tailscale VPN comes back online.
        scope.launch {
            vpnMonitor.vpnActive.collect { active ->
                if (active) {
                    for (node in connections.values) {
                        if (node.uiState.status == NodeStatus.OFFLINE && !node.authRejected) {
                            node.backoffMs = 1_500L
                            openEvents(node)
                        }
                    }
                }
            }
        }
    }

    fun stop() {
        started = false
        vpnMonitor.stop()
        for (node in connections.values) {
            closeNode(node)
        }
        connections.clear()
        sessionToNode.clear()
        publishState()
    }

    fun updatePrefs(next: AppPrefs) {
        store.savePrefs(next)
        _prefs.value = next
    }

    fun clientForNode(nodeId: String): NodeApiClient? = connections[nodeId]?.client

    fun clientForSession(sessionId: String): NodeApiClient? {
        val nodeId = sessionToNode[sessionId] ?: return null
        return connections[nodeId]?.client
    }

    fun nodeSession(sessionId: String): NodeSession? = _sessions.value.firstOrNull { it.session.id == sessionId }

    /** Pair one node (atlas://pair) or an entire mesh (atlas://bundle) exported from Desktop. */
    suspend fun pairFromUri(rawUri: String, deviceName: String = defaultDeviceName()): List<NodeUiState> {
        return when (val parsed = PairingUriParser.parse(rawUri)) {
            null -> throw IllegalArgumentException("Invalid Atlas pairing URI (expected atlas://pair or atlas://bundle with a *.ts.net URL)")
            is ParsedPairingInput.Single -> listOf(pairSingle(parsed.url, parsed.code, deviceName))
            is ParsedPairingInput.Bundle -> {
                val added = mutableListOf<NodeUiState>()
                for (entry in parsed.nodes) {
                    added.add(pairSingle(entry.url, entry.code, deviceName))
                }
                added
            }
        }
    }

    suspend fun pairSingle(url: String, code: String, deviceName: String = defaultDeviceName()): NodeUiState {
        val claimed = NodeApiClient.claimPairing(url, code, deviceName)
        val stored = StoredNode(
            id = claimed.node.id,
            name = claimed.node.name,
            url = PairingUriParser.normalizeTailscaleUrl(url),
            token = claimed.token,
            addedAt = Instant.now().toString()
        )
        store.upsertNode(stored)
        val managed = connectNode(stored)
        managed.uiState = managed.uiState.copy(identity = claimed.node)
        publishState()
        return managed.uiState
    }

    fun removeNode(nodeId: String) {
        connections.remove(nodeId)?.let { closeNode(it) }
        sessionToNode.entries.removeIf { it.value == nodeId }
        store.removeNode(nodeId)
        publishState()
    }

    fun refreshAll() {
        for (node in connections.values) {
            scope.launch { resyncNode(node) }
        }
    }

    private fun connectNode(saved: StoredNode): ManagedNode {
        connections.remove(saved.id)?.let { closeNode(it) }
        val managed = ManagedNode(
            stored = saved,
            client = NodeApiClient(saved.url, saved.token)
        )
        connections[saved.id] = managed
        openEvents(managed)
        return managed
    }

    private fun closeNode(node: ManagedNode) {
        node.reconnectJob?.cancel()
        node.resourceJob?.cancel()
        node.ws?.close(1000, "closed")
        node.ws = null
    }

    private fun openEvents(node: ManagedNode) {
        node.reconnectJob?.cancel()
        node.ws?.cancel()
        if (node.authRejected) return
        if (!vpnMonitor.checkNow()) {
            node.uiState = node.uiState.copy(status = NodeStatus.OFFLINE, error = "Tailscale VPN disconnected")
            publishState()
            return
        }

        node.uiState = node.uiState.copy(status = NodeStatus.CONNECTING, error = null)
        publishState()

        node.ws = node.client.openEventsWebSocket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                node.backoffMs = 1_500L
                node.uiState = node.uiState.copy(status = NodeStatus.ONLINE, error = null)
                publishState()
                scope.launch {
                    resyncNode(node)
                    startResourcePolling(node)
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handleEvent(node, text)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                node.resourceJob?.cancel()
                if (code == 4001) {
                    node.authRejected = true
                    node.uiState = node.uiState.copy(status = NodeStatus.AUTH_ERROR, error = "Token revoked — re-pair this node")
                    publishState()
                    return
                }
                scheduleReconnect(node, reason.ifBlank { null })
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                node.resourceJob?.cancel()
                val code = response?.code
                if (code == 401 || code == 403) {
                    node.authRejected = true
                    val msg = if (code == 401) "Token rejected or revoked — re-pair this node" else "Blocked by Tailscale user policy"
                    node.uiState = node.uiState.copy(status = NodeStatus.AUTH_ERROR, error = msg)
                    publishState()
                    return
                }
                scheduleReconnect(node, t.message ?: "Disconnected")
            }
        })
    }

    private fun scheduleReconnect(node: ManagedNode, error: String?) {
        if (!connections.containsKey(node.stored.id) || node.authRejected) return
        node.uiState = node.uiState.copy(status = NodeStatus.OFFLINE, error = error)
        publishState()
        if (!vpnMonitor.checkNow()) return
        val delayMs = node.backoffMs
        node.backoffMs = min(node.backoffMs * 2, 20_000L)
        node.reconnectJob?.cancel()
        node.reconnectJob = scope.launch {
            delay(delayMs)
            openEvents(node)
        }
    }

    private suspend fun resyncNode(node: ManagedNode) {
        runCatching {
            val info = node.client.nodeInfo()
            node.uiState = node.uiState.copy(identity = info)
        }
        runCatching {
            val before = node.mirror.snapshot()
            val list = node.client.sessions()
            val stale = node.mirror.sync(list, before)
            for (id in stale) sessionToNode.remove(id)
            for (s in list) sessionToNode[s.id] = node.stored.id
            publishState()
        }
    }

    private fun startResourcePolling(node: ManagedNode) {
        node.resourceJob?.cancel()
        node.resourceJob = scope.launch {
            while (isActive && node.uiState.status == NodeStatus.ONLINE) {
                runCatching { node.client.resources() }.onSuccess { res ->
                    node.uiState = node.uiState.copy(resources = res)
                    publishState()
                }
                delay(15_000L)
            }
        }
    }

    private fun handleEvent(node: ManagedNode, raw: String) {
        val ev = runCatching { NodeApiClient.json.decodeFromString<DaemonEventRaw>(raw) }.getOrNull() ?: return
        when (ev.type) {
            "session" -> {
                val elem = ev.session ?: return
                val next = runCatching { NodeApiClient.json.decodeFromJsonElement<Session>(elem) }.getOrNull() ?: return
                val (prev, applied) = node.mirror.applySession(next)
                if (!applied) return
                sessionToNode[next.id] = node.stored.id
                publishState()

                val alertKind = SessionUrgency.alertFor(prev, next)
                if (alertKind != null) {
                    val body = when (alertKind) {
                        AlertKind.ATTENTION -> next.ask?.question ?: next.ask?.detail ?: next.codexApproval?.detail ?: next.asking?.question ?: SessionUrgency.statusSummary(next)
                        AlertKind.WAITING -> next.last?.text?.take(180) ?: "Finished its turn"
                    }
                    _alerts.tryEmit(SessionAlertEvent(node.stored.id, node.stored.name, next, alertKind, body))
                }
            }
            "removed" -> {
                val id = ev.id ?: return
                node.mirror.forget(id)
                sessionToNode.remove(id)
                publishState()
            }
        }
    }

    private fun publishState() {
        val nodeStates = connections.values.map { managed ->
            val all = managed.mirror.all().filterNot { it.archived }
            managed.uiState.copy(
                sessionCount = all.size,
                runningCount = all.count { it.running }
            )
        }.sortedBy { it.name.lowercase() }
        _nodes.value = nodeStates

        val allSessions = connections.values.flatMap { managed ->
            managed.mirror.all().filterNot { it.archived }.map { s ->
                NodeSession(nodeId = managed.stored.id, nodeName = managed.stored.name, session = s)
            }
        }.sortedWith(
            compareBy<NodeSession> { SessionUrgency.groupOf(it.session).rank }
                .thenByDescending { it.session.activeAt ?: it.session.statusAt ?: it.session.createdAt }
        )
        _sessions.value = allSessions
    }

    companion object {
        fun defaultDeviceName(): String = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android" }
    }
}
