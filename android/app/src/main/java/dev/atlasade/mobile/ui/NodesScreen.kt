package dev.atlasade.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Radar
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.model.NodeUiState
import dev.atlasade.mobile.model.RemotePeer
import dev.atlasade.mobile.ui.theme.StatusAttention
import dev.atlasade.mobile.ui.theme.StatusStopped
import dev.atlasade.mobile.ui.theme.StatusWaiting
import dev.atlasade.mobile.ui.theme.StatusWorking
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NodesScreen(
    mesh: NodeMeshRepository,
    snackbar: SnackbarHostState
) {
    val nodes by mesh.nodes.collectAsState()
    val scope = rememberCoroutineScope()
    var showPairDialog by remember { mutableStateOf(false) }
    var discoveredPeers by remember { mutableStateOf<List<RemotePeer>>(emptyList()) }
    var discovering by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Tailscale Nodes", fontWeight = FontWeight.SemiBold) },
                actions = {
                    if (nodes.any { it.status == NodeStatus.ONLINE }) {
                        IconButton(
                            enabled = !discovering,
                            onClick = {
                                val firstOnline = nodes.firstOrNull { it.status == NodeStatus.ONLINE } ?: return@IconButton
                                val client = mesh.clientForNode(firstOnline.id) ?: return@IconButton
                                scope.launch {
                                    discovering = true
                                    runCatching { client.peers() }
                                        .onSuccess { discoveredPeers = it }
                                        .onFailure { snackbar.showSnackbar("Peer lookup failed: ${it.message}") }
                                    discovering = false
                                }
                            }
                        ) {
                            Icon(Icons.Default.Radar, contentDescription = "Discover Tailscale peers")
                        }
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { showPairDialog = true }) {
                Icon(Icons.Default.Add, contentDescription = "Pair node")
            }
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier.padding(padding).fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (nodes.isEmpty()) {
                item {
                    Surface(shape = RoundedCornerShape(14.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Connect your first node", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "On any desktop or server running Atlas ADE over Tailscale, run `larp remote enable && larp remote pair` (or open Settings → Remote & Nodes) and paste the `atlas://pair` or `atlas://bundle` URI here.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Button(onClick = { showPairDialog = true }) { Text("Pair node") }
                        }
                    }
                }
            }

            items(nodes, key = { it.id }) { node ->
                NodeCard(node = node, onRemove = { mesh.removeNode(node.id) })
            }

            if (discoveredPeers.isNotEmpty()) {
                item {
                    Text(
                        "TAILNET PEERS",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 8.dp)
                    )
                }
                items(discoveredPeers.filter { !it.self }) { peer ->
                    Surface(shape = RoundedCornerShape(12.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(if (peer.online) StatusWaiting else StatusStopped)
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(peer.hostName, style = MaterialTheme.typography.titleSmall)
                                Text(
                                    "${peer.dnsName.ifBlank { peer.ips.firstOrNull().orEmpty() }} · ${peer.os}",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showPairDialog) {
        PairNodeDialog(
            onDismiss = { showPairDialog = false },
            onPairUri = { uri ->
                scope.launch {
                    runCatching { mesh.pairFromUri(uri) }
                        .onSuccess { paired ->
                            showPairDialog = false
                            snackbar.showSnackbar("Paired ${paired.size} node${if (paired.size == 1) "" else "s"}")
                        }
                        .onFailure { snackbar.showSnackbar(it.message ?: "Pairing failed") }
                }
            },
            onPairManual = { url, code ->
                scope.launch {
                    runCatching { mesh.pairSingle(url, code) }
                        .onSuccess {
                            showPairDialog = false
                            snackbar.showSnackbar("Paired ${it.name}")
                        }
                        .onFailure { snackbar.showSnackbar(it.message ?: "Pairing failed") }
                }
            }
        )
    }
}

@Composable
private fun NodeCard(node: NodeUiState, onRemove: () -> Unit) {
    val statusColor = when (node.status) {
        NodeStatus.ONLINE -> StatusWaiting
        NodeStatus.CONNECTING -> StatusWorking
        NodeStatus.AUTH_ERROR -> StatusAttention
        NodeStatus.OFFLINE -> StatusStopped
    }

    Surface(shape = RoundedCornerShape(14.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(statusColor))
                Text(node.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                IconButton(onClick = onRemove) {
                    Icon(Icons.Default.Delete, contentDescription = "Remove node")
                }
            }
            Text(node.url, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val meta = buildString {
                append(node.status.name.lowercase())
                node.identity?.let { append(" · v${it.version} · ${it.platform}") }
                append(" · ${node.runningCount}/${node.sessionCount} running")
            }
            Text(meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (node.error != null) {
                Text(node.error, style = MaterialTheme.typography.bodySmall, color = StatusAttention)
            }
            node.resources?.let { res ->
                val parts = buildList {
                    res.cpu?.let { add("CPU ${it.roundToInt()}%") }
                    res.ram?.let { add("RAM ${(it.used * 100 / it.total.coerceAtLeast(1))}%") }
                    res.gpu?.let { add("GPU ${it.roundToInt()}%") }
                }
                if (parts.isNotEmpty()) {
                    Text(parts.joinToString("  ·  "), style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace)
                }
            }
        }
    }
}

@Composable
private fun PairNodeDialog(
    onDismiss: () -> Unit,
    onPairUri: (String) -> Unit,
    onPairManual: (String, String) -> Unit
) {
    var mode by remember { mutableStateOf(0) } // 0 = URI/Bundle, 1 = Manual URL + code
    var uriText by remember { mutableStateOf("") }
    var urlText by remember { mutableStateOf("https://") }
    var codeText by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Pair Tailscale Node") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = mode == 0, onClick = { mode = 0 }, label = { Text("Pairing URI") })
                    FilterChip(selected = mode == 1, onClick = { mode = 1 }, label = { Text("Manual") })
                }
                if (mode == 0) {
                    OutlinedTextField(
                        value = uriText,
                        onValueChange = { uriText = it },
                        label = { Text("atlas://pair or atlas://bundle URI") },
                        minLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )
                } else {
                    OutlinedTextField(
                        value = urlText,
                        onValueChange = { urlText = it },
                        label = { Text("Tailscale HTTPS URL (*.ts.net:8443)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = codeText,
                        onValueChange = { codeText = it },
                        label = { Text("One-time pairing code") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    if (mode == 0) onPairUri(uriText.trim())
                    else onPairManual(urlText.trim(), codeText.trim())
                }
            ) { Text("Pair") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}
