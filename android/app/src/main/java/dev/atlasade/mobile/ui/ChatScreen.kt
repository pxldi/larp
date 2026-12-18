package dev.atlasade.mobile.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.data.SessionUrgency
import dev.atlasade.mobile.model.*
import dev.atlasade.mobile.net.NodeApiClient
import dev.atlasade.mobile.ui.theme.StatusAttention
import dev.atlasade.mobile.ui.theme.StatusWaiting
import dev.atlasade.mobile.ui.theme.StatusWorking
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    mesh: NodeMeshRepository,
    sessionId: String,
    onBack: () -> Unit
) {
    val sessions by mesh.sessions.collectAsState()
    val ns = remember(sessions, sessionId) { sessions.firstOrNull { it.session.id == sessionId } }
    val client = remember(sessionId, ns?.nodeId) { mesh.clientForSession(sessionId) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val snackbar = remember { SnackbarHostState() }

    val items = remember(sessionId) { mutableStateListOf<TranscriptItem>() }
    val listState = rememberLazyListState()
    var composerText by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var selectedSubagent by remember { mutableStateOf<TranscriptItem?>(null) }

    // Stream live transcript over WebSocket from the owning Tailscale node.
    DisposableEffect(sessionId, client) {
        if (client == null) return@DisposableEffect onDispose {}
        items.clear()
        val ws = client.openTranscriptWebSocket(sessionId, null, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val batch = runCatching {
                    NodeApiClient.json.decodeFromString(ListSerializer(TranscriptItem.serializer()), text)
                }.getOrNull() ?: return
                scope.launch(Dispatchers.Main) {
                    for (it in batch) {
                        if (it.k == "agent") {
                            val idx = items.indexOfFirst { old -> old.k == "agent" && old.agentId == it.agentId }
                            if (idx >= 0) items[idx] = it else items.add(it)
                        } else if (it.k in setOf("user", "assistant", "tool", "result", "recap", "compact", "turn")) {
                            if (it.id.isNotEmpty() && items.any { old -> old.id == it.id && old.k == it.k }) continue
                            items.add(it)
                        }
                    }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                // Reconnect happens when session view re-enters or user refreshes.
            }
        })
        onDispose { ws.close(1000, "left chat") }
    }

    LaunchedEffect(items.size) {
        if (items.isNotEmpty()) listState.animateScrollToItem(items.lastIndex)
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri == null || client == null) return@rememberLauncherForActivityResult
        scope.launch {
            sending = true
            runCatching {
                val bytes = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
                }
                val mime = context.contentResolver.getType(uri) ?: "image/png"
                val remotePath = client.uploadImage(bytes, mime)
                val s = ns?.session
                if (s?.agent == "codex" || s?.agent == "omp") {
                    client.sendMessage(sessionId, composerText.trim(), images = listOf(remotePath))
                    composerText = ""
                } else {
                    composerText = if (composerText.isBlank()) remotePath else "$composerText $remotePath"
                }
            }.onFailure { e ->
                snackbar.showSnackbar("Image upload failed: ${e.message}")
            }
            sending = false
        }
    }

    val session = ns?.session
    val visibleItems = remember(items.size) {
        items.filter { it.k in setOf("user", "assistant", "tool", "result", "agent", "recap", "compact") }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                title = {
                    Column {
                        Text(
                            text = ns?.displayTitle ?: "Session",
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (ns != null) {
                            Text(
                                text = "${ns.nodeName} · ${ns.agentLabel} · ${SessionUrgency.statusSummary(ns.session)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                },
                actions = {
                    if (session != null && client != null) {
                        if (!session.running) {
                            IconButton(onClick = {
                                scope.launch {
                                    runCatching { client.resumeSession(sessionId) }
                                        .onFailure { snackbar.showSnackbar(it.message ?: "Resume failed") }
                                }
                            }) {
                                Icon(Icons.Default.PlayArrow, contentDescription = "Resume")
                            }
                        } else if (session.status == "working") {
                            IconButton(onClick = {
                                scope.launch {
                                    runCatching { client.interrupt(sessionId) }
                                        .onFailure { snackbar.showSnackbar(it.message ?: "Interrupt failed") }
                                }
                            }) {
                                Icon(Icons.Default.Stop, contentDescription = "Stop turn", tint = StatusAttention)
                            }
                        }
                        Box {
                            IconButton(onClick = { menuOpen = true }) {
                                Icon(Icons.Default.MoreVert, contentDescription = "Session actions")
                            }
                            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                                if (session.running) {
                                    DropdownMenuItem(
                                        text = { Text("Stop session") },
                                        onClick = {
                                            menuOpen = false
                                            scope.launch { runCatching { client.killSession(sessionId) } }
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Restart CLI") },
                                        onClick = {
                                            menuOpen = false
                                            scope.launch { runCatching { client.restartSession(sessionId) } }
                                        }
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text("Archive") },
                                    onClick = {
                                        menuOpen = false
                                        scope.launch {
                                            runCatching { client.archiveSession(sessionId, archived = true) }
                                                .onSuccess { onBack() }
                                        }
                                    }
                                )
                                DropdownMenuItem(
                                    text = { Text("Delete", color = MaterialTheme.colorScheme.error) },
                                    onClick = {
                                        menuOpen = false
                                        scope.launch {
                                            runCatching { client.deleteSession(sessionId) }
                                                .onSuccess { onBack() }
                                        }
                                    }
                                )
                            }
                        }
                    }
                }
            )
        }
    ) { padding ->
        Column(modifier = Modifier.padding(padding).fillMaxSize().imePadding()) {
            // Transcript list
            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(visibleItems) { item ->
                    TranscriptBubble(item = item, onOpenSubagent = { selectedSubagent = it })
                }
            }

            // Interactive action cards pinned above the composer
            if (session != null && client != null && session.running) {
                // 1. Codex approval card
                session.codexApproval?.let { approval ->
                    ActionCard(
                        title = approval.title,
                        detail = approval.detail.ifBlank { approval.reason.orEmpty() },
                        accent = StatusAttention
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { scope.launch { runCatching { client.approveCodex(sessionId, approval.id, "accept") } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Accept") }
                            OutlinedButton(
                                onClick = { scope.launch { runCatching { client.approveCodex(sessionId, approval.id, "decline") } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Decline") }
                        }
                    }
                }

                // 2. OMP native dialog card
                session.ompDialog?.let { dialog ->
                    ActionCard(
                        title = dialog.title,
                        detail = dialog.message.orEmpty(),
                        accent = StatusAttention
                    ) {
                        if (!dialog.options.isNullOrEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                for (opt in dialog.options) {
                                    OutlinedButton(
                                        onClick = { scope.launch { runCatching { client.answerOmpDialog(sessionId, dialog.id, opt) } } },
                                        modifier = Modifier.fillMaxWidth()
                                    ) { Text(opt) }
                                }
                            }
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { scope.launch { runCatching { client.answerOmpDialog(sessionId, dialog.id, true) } } },
                                    modifier = Modifier.weight(1f)
                                ) { Text("Allow") }
                                OutlinedButton(
                                    onClick = { scope.launch { runCatching { client.answerOmpDialog(sessionId, dialog.id, false) } } },
                                    modifier = Modifier.weight(1f)
                                ) { Text("Cancel") }
                            }
                        }
                    }
                }

                // 3. Claude Code / agy Prompt Card (powered by POST /sessions/:id/respond)
                val ask = session.ask
                if (ask != null && session.codexApproval == null && session.ompDialog == null) {
                    ClaudePromptCard(
                        ask = ask,
                        typed = composerText,
                        onPick = { choice ->
                            scope.launch {
                                runCatching {
                                    client.respondPrompt(
                                        id = sessionId,
                                        choice = choice.i,
                                        text = if (choice.other) composerText.trim() else null
                                    )
                                    if (choice.other) composerText = ""
                                }.onFailure { snackbar.showSnackbar(it.message ?: "Could not respond") }
                            }
                        },
                        onCancel = {
                            scope.launch {
                                runCatching { client.respondPrompt(id = sessionId, cancel = true) }
                            }
                        }
                    )
                }

                // 4. Helper Gate Card
                val asking = session.asking
                if (asking?.gate != null && asking.answer == null) {
                    ActionCard(
                        title = "Gate: ${asking.gate}",
                        detail = asking.question,
                        accent = StatusWorking
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { scope.launch { runCatching { client.openGate(sessionId, asking.gate) } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Go") }
                            OutlinedButton(
                                onClick = { scope.launch { runCatching { client.holdGate(sessionId, asking.gate) } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Hold") }
                        }
                    }
                }

                // 5. Escalation Card
                val esc = session.escalation
                if (esc != null && esc.state == "proposed") {
                    ActionCard(
                        title = "Escalate to ${esc.to ?: "stronger model"}",
                        detail = esc.why.orEmpty(),
                        accent = StatusWaiting
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { scope.launch { runCatching { client.escalate(sessionId, "apply") } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Switch") }
                            OutlinedButton(
                                onClick = { scope.launch { runCatching { client.escalate(sessionId, "dismiss") } } },
                                modifier = Modifier.weight(1f)
                            ) { Text("Dismiss") }
                        }
                    }
                }
            }

            // Composer
            Surface(tonalElevation = 2.dp, modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    IconButton(
                        enabled = client != null && !sending,
                        onClick = {
                            photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        }
                    ) {
                        Icon(Icons.Default.Image, contentDescription = "Attach image")
                    }
                    OutlinedTextField(
                        value = composerText,
                        onValueChange = { composerText = it },
                        placeholder = {
                            Text(if (session?.running == false) "Resume session to message…" else "Message…")
                        },
                        maxLines = 5,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(
                        enabled = client != null && composerText.isNotBlank() && !sending,
                        onClick = {
                            val text = composerText.trim()
                            if (text.isEmpty() || client == null) return@IconButton
                            scope.launch {
                                sending = true
                                runCatching {
                                    if (session?.running == false) client.resumeSession(sessionId)
                                    client.sendMessage(sessionId, text)
                                    composerText = ""
                                }.onFailure { snackbar.showSnackbar(it.message ?: "Send failed") }
                                sending = false
                            }
                        }
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send")
                    }
                }
            }
        }
    }

    // Subagent transcript drill-down sheet
    selectedSubagent?.let { agentItem ->
        if (client != null && !agentItem.agentId.isNullOrBlank()) {
            SubagentTranscriptDialog(
                client = client,
                sessionId = sessionId,
                agentItem = agentItem,
                onDismiss = { selectedSubagent = null }
            )
        }
    }
}

@Composable
private fun ClaudePromptCard(
    ask: PromptAsk,
    typed: String,
    onPick: (PromptChoice) -> Unit,
    onCancel: () -> Unit
) {
    val detailText = ask.call?.command?.takeIf { it.isNotBlank() }
        ?: ask.body?.joinToString("\n")?.takeIf { it.isNotBlank() }
        ?: ask.detail.orEmpty()
    ActionCard(
        title = ask.title ?: "Prompt",
        detail = listOfNotNull(ask.question, detailText.takeIf { it.isNotBlank() }).joinToString("\n\n"),
        accent = StatusAttention
    ) {
        val choices = ask.choices.orEmpty()
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (c in choices) {
                val enabled = !c.other || typed.isNotBlank()
                val label = buildString {
                    if (!c.n.isNullOrBlank()) append("${c.n}. ")
                    append(c.label)
                    if (c.other && typed.isBlank()) append(" (type below)")
                }
                if (c.i == 0 && !c.other) {
                    Button(onClick = { onPick(c) }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                        Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                } else {
                    OutlinedButton(onClick = { onPick(c) }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                        Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            TextButton(onClick = onCancel, modifier = Modifier.align(Alignment.End)) {
                Text("Cancel (Esc)")
            }
        }
    }
}

@Composable
private fun ActionCard(
    title: String,
    detail: String,
    accent: androidx.compose.ui.graphics.Color,
    actions: @Composable () -> Unit
) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        tonalElevation = 3.dp,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = accent)
            if (detail.isNotBlank()) {
                Text(
                    text = detail.take(600),
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = FontFamily.Monospace,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            actions()
        }
    }
}

@Composable
private fun TranscriptBubble(item: TranscriptItem, onOpenSubagent: (TranscriptItem) -> Unit) {
    var expanded by remember(item.id) { mutableStateOf(false) }
    when (item.k) {
        "user" -> {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Surface(
                    color = MaterialTheme.colorScheme.primaryContainer,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.widthIn(max = 320.dp)
                ) {
                    Text(
                        text = item.text.orEmpty(),
                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }
        "assistant", "recap", "compact" -> {
            Surface(
                color = MaterialTheme.colorScheme.surface,
                shape = RoundedCornerShape(14.dp),
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (item.k != "assistant") {
                        Text(item.k.uppercase(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                    Text(text = item.text.orEmpty(), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        "tool", "result" -> {
            val head = if (item.k == "tool") {
                "${item.tool ?: item.name ?: "Tool"}${item.summary?.let { " · $it" }.orEmpty()}"
            } else {
                if (item.ok == false) "Tool error" else "Tool output"
            }
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded }
            ) {
                Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                    Text(head, style = MaterialTheme.typography.labelMedium, fontFamily = FontFamily.Monospace)
                    if (expanded) {
                        val detail = item.text ?: item.args?.toString().orEmpty()
                        if (detail.isNotBlank()) {
                            Text(
                                text = detail.take(2000),
                                style = MaterialTheme.typography.bodySmall,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.padding(top = 6.dp)
                            )
                        }
                    }
                }
            }
        }
        "agent" -> {
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().clickable { onOpenSubagent(item) }
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Icon(Icons.Default.SmartToy, contentDescription = null)
                    Column(modifier = Modifier.weight(1f)) {
                        Text(item.description?.ifBlank { item.type ?: "Subagent" } ?: "Subagent", style = MaterialTheme.typography.titleSmall)
                        Text(
                            text = "${if (item.finished) "Done" else "Running"} · ${item.tools} tools${item.last?.let { " · $it" }.orEmpty()}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SubagentTranscriptDialog(
    client: NodeApiClient,
    sessionId: String,
    agentItem: TranscriptItem,
    onDismiss: () -> Unit
) {
    val subItems = remember(agentItem.agentId) { mutableStateListOf<TranscriptItem>() }
    val scope = rememberCoroutineScope()

    DisposableEffect(agentItem.agentId) {
        val ws = client.openTranscriptWebSocket(sessionId, agentItem.agentId, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val batch = runCatching {
                    NodeApiClient.json.decodeFromString(ListSerializer(TranscriptItem.serializer()), text)
                }.getOrNull() ?: return
                scope.launch(Dispatchers.Main) {
                    subItems.addAll(batch.filter { it.k in setOf("user", "assistant", "tool", "result") })
                }
            }
        })
        onDispose { ws.close(1000, "closed subagent dialog") }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(agentItem.description?.ifBlank { agentItem.type ?: "Subagent" } ?: "Subagent") },
        text = {
            LazyColumn(
                modifier = Modifier.heightIn(max = 420.dp).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(subItems) { it -> TranscriptBubble(item = it, onOpenSubagent = {}) }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}
