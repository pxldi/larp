package dev.atlasade.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.VpnKeyOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.data.SessionGroup
import dev.atlasade.mobile.data.SessionUrgency
import dev.atlasade.mobile.model.NodeSession
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.ui.theme.StatusAttention
import dev.atlasade.mobile.ui.theme.StatusStopped
import dev.atlasade.mobile.ui.theme.StatusWaiting
import dev.atlasade.mobile.ui.theme.StatusWorking

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    mesh: NodeMeshRepository,
    onOpenSession: (String) -> Unit,
    onNewSession: () -> Unit,
    onGoToNodes: () -> Unit
) {
    val nodes by mesh.nodes.collectAsState()
    val sessions by mesh.sessions.collectAsState()
    val vpnActive by mesh.vpnActive.collectAsState()

    var selectedNodeId by remember { mutableStateOf<String?>(null) }
    var search by remember { mutableStateOf("") }

    val filtered = remember(sessions, selectedNodeId, search) {
        val q = search.trim().lowercase()
        sessions.filter { ns ->
            (selectedNodeId == null || ns.nodeId == selectedNodeId) &&
                (q.isEmpty() ||
                    ns.displayTitle.lowercase().contains(q) ||
                    ns.nodeName.lowercase().contains(q) ||
                    ns.session.dir.lowercase().contains(q))
        }
    }
    val grouped = remember(filtered) {
        SessionGroup.entries.mapNotNull { group ->
            val list = filtered.filter { SessionUrgency.groupOf(it.session) == group }
            if (list.isEmpty()) null else group to list
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Atlas ADE", fontWeight = FontWeight.SemiBold) },
                actions = {
                    IconButton(onClick = { mesh.refreshAll() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                }
            )
        },
        floatingActionButton = {
            if (nodes.any { it.status == NodeStatus.ONLINE }) {
                FloatingActionButton(onClick = onNewSession) {
                    Icon(Icons.Default.Add, contentDescription = "New session")
                }
            }
        }
    ) { padding ->
        Column(modifier = Modifier.padding(padding).fillMaxSize()) {
            if (!vpnActive) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(Icons.Default.VpnKeyOff, contentDescription = null, tint = MaterialTheme.colorScheme.onErrorContainer)
                        Text(
                            "Tailscale VPN is disconnected. Connect Tailscale to reach your nodes.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onErrorContainer
                        )
                    }
                }
            }

            if (nodes.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("No Tailscale nodes paired", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Enable remote access on a desktop or server (`larp remote enable && larp remote pair`), then pair it here over Tailscale.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Button(onClick = onGoToNodes) {
                            Text("Pair a node")
                        }
                    }
                }
                return@Column
            }

            // Search bar
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                placeholder = { Text("Search sessions or nodes…") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
            )

            // Node filter chips
            if (nodes.size > 1) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    FilterChip(
                        selected = selectedNodeId == null,
                        onClick = { selectedNodeId = null },
                        label = { Text("All (${sessions.size})") }
                    )
                    for (node in nodes) {
                        FilterChip(
                            selected = selectedNodeId == node.id,
                            onClick = { selectedNodeId = if (selectedNodeId == node.id) null else node.id },
                            label = {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(if (node.status == NodeStatus.ONLINE) StatusWaiting else StatusStopped)
                                    )
                                    Text("${node.name} (${node.sessionCount})")
                                }
                            }
                        )
                    }
                }
            }

            if (grouped.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("No sessions yet. Tap + to start one on any online node.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    for ((group, list) in grouped) {
                        item(key = "header_${group.name}") {
                            Text(
                                text = "${group.label.uppercase()} · ${list.size}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 8.dp, bottom = 2.dp, start = 4.dp)
                            )
                        }
                        items(list, key = { it.session.id }) { ns ->
                            SessionCardRow(ns = ns, showNodePill = nodes.size > 1, onClick = { onOpenSession(ns.session.id) })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SessionCardRow(ns: NodeSession, showNodePill: Boolean, onClick: () -> Unit) {
    val group = SessionUrgency.groupOf(ns.session)
    val dotColor: Color = when (group) {
        SessionGroup.ATTENTION -> StatusAttention
        SessionGroup.WAITING -> StatusWaiting
        SessionGroup.HELD, SessionGroup.WORKING -> StatusWorking
        SessionGroup.STOPPED -> StatusStopped
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        tonalElevation = 1.dp,
        color = MaterialTheme.colorScheme.surface,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(modifier = Modifier.size(9.dp).clip(CircleShape).background(dotColor))
                Text(
                    text = ns.displayTitle,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (showNodePill) {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Text(
                            text = ns.nodeName,
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(start = 17.dp)
            ) {
                Text(
                    text = SessionUrgency.statusSummary(ns.session),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (group == SessionGroup.ATTENTION) StatusAttention else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = ns.agentLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            ns.session.last?.text?.takeIf { it.isNotBlank() && group != SessionGroup.ATTENTION }?.let { preview ->
                Text(
                    text = preview.replace('\n', ' '),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 17.dp)
                )
            }
        }
    }
}
