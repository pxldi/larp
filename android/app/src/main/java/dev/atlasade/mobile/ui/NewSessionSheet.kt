package dev.atlasade.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.model.*
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewSessionSheet(
    mesh: NodeMeshRepository,
    onDismiss: () -> Unit,
    onStarted: (String) -> Unit
) {
    val nodes by mesh.nodes.collectAsState()
    val onlineNodes = remember(nodes) { nodes.filter { it.status == NodeStatus.ONLINE } }
    var selectedNodeId by remember(onlineNodes) { mutableStateOf(onlineNodes.firstOrNull()?.id) }

    var agents by remember { mutableStateOf<List<AgentInfo>>(emptyList()) }
    var selectedAgent by remember { mutableStateOf("claude") }
    var selectedDir by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var browseListing by remember { mutableStateOf<BrowseListing?>(null) }
    var showBrowser by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(selectedNodeId) {
        val nid = selectedNodeId ?: return@LaunchedEffect
        val client = mesh.clientForNode(nid) ?: return@LaunchedEffect
        error = null
        showBrowser = false
        browseListing = null
        runCatching { client.agents() }.onSuccess { list ->
            agents = list.filter { it.installed }
            if (agents.none { it.kind == selectedAgent }) {
                selectedAgent = agents.firstOrNull()?.kind ?: "claude"
            }
        }
        runCatching { client.noFolder() }.onSuccess { nf ->
            selectedDir = nf.path
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("Start session", style = MaterialTheme.typography.titleLarge)

            if (error != null) {
                Text(error!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }

            // Target Node picker
            Text("Node", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                for (node in onlineNodes) {
                    FilterChip(
                        selected = node.id == selectedNodeId,
                        onClick = { selectedNodeId = node.id },
                        label = { Text(node.name) }
                    )
                }
            }

            // Agent picker
            if (agents.isNotEmpty()) {
                Text("Agent", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    for (a in agents) {
                        FilterChip(
                            selected = a.kind == selectedAgent,
                            onClick = { selectedAgent = a.kind },
                            label = { Text(a.name) }
                        )
                    }
                }
            }

            // Remote folder picker
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = selectedDir,
                    onValueChange = { selectedDir = it },
                    label = { Text("Folder on node") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedButton(
                    onClick = {
                        val client = selectedNodeId?.let { mesh.clientForNode(it) } ?: return@OutlinedButton
                        scope.launch {
                            runCatching { client.browseFolder(selectedDir.ifBlank { null }) }
                                .onSuccess {
                                    browseListing = it
                                    showBrowser = true
                                }
                                .onFailure { error = it.message }
                        }
                    }
                ) {
                    Icon(Icons.Default.FolderOpen, contentDescription = "Browse")
                }
            }

            if (showBrowser && browseListing != null) {
                val listing = browseListing!!
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                            Text(listing.path, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            TextButton(onClick = { selectedDir = listing.path; showBrowser = false }) {
                                Text("Use this")
                            }
                        }
                        LazyColumn(modifier = Modifier.heightIn(max = 180.dp)) {
                            if (listing.parent != null) {
                                item {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().clickable {
                                            val client = selectedNodeId?.let { mesh.clientForNode(it) } ?: return@clickable
                                            scope.launch { runCatching { client.browseFolder(listing.parent) }.onSuccess { browseListing = it } }
                                        }.padding(vertical = 6.dp),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Icon(Icons.Default.Folder, contentDescription = null)
                                        Text("..")
                                    }
                                }
                            }
                            items(listing.entries) { entry ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().clickable {
                                        val client = selectedNodeId?.let { mesh.clientForNode(it) } ?: return@clickable
                                        scope.launch { runCatching { client.browseFolder(entry.path) }.onSuccess { browseListing = it } }
                                    }.padding(vertical = 6.dp),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(Icons.Default.Folder, contentDescription = null)
                                    Text(entry.name + if (entry.isGit) " (git)" else "", maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            }

            OutlinedTextField(
                value = prompt,
                onValueChange = { prompt = it },
                label = { Text("Prompt") },
                minLines = 3,
                maxLines = 6,
                modifier = Modifier.fillMaxWidth()
            )

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Name (optional)") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = key,
                    onValueChange = { key = it },
                    label = { Text("Ticket (optional)") },
                    singleLine = true,
                    modifier = Modifier.weight(0.7f)
                )
            }

            Button(
                enabled = !busy && selectedNodeId != null && selectedDir.isNotBlank(),
                onClick = {
                    val client = selectedNodeId?.let { mesh.clientForNode(it) } ?: return@Button
                    scope.launch {
                        busy = true
                        error = null
                        runCatching {
                            client.startSession(
                                StartRequest(
                                    dir = selectedDir.trim(),
                                    agent = selectedAgent,
                                    prompt = prompt.trim().ifBlank { null },
                                    name = name.trim().ifBlank { null },
                                    key = key.trim().ifBlank { null }
                                )
                            )
                        }.onSuccess { started ->
                            mesh.refreshAll()
                            onStarted(started.id)
                        }.onFailure { e ->
                            error = e.message ?: "Could not start session"
                        }
                        busy = false
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (busy) "Starting…" else "Start session")
            }
        }
    }
}
