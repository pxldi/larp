package dev.atlasade.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.model.NodeUiState
import dev.atlasade.mobile.model.RemotePeer
import dev.atlasade.mobile.model.ResourceMemory
import dev.atlasade.mobile.ui.components.AtlasButton
import dev.atlasade.mobile.ui.components.AtlasField
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.ConfirmSheet
import dev.atlasade.mobile.ui.components.GlassIconButton
import dev.atlasade.mobile.ui.components.GlassSheet
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.components.Meter
import dev.atlasade.mobile.ui.components.NodeDot
import dev.atlasade.mobile.ui.components.Notice
import dev.atlasade.mobile.ui.components.PlainIconButton
import dev.atlasade.mobile.ui.components.ScreenTitle
import dev.atlasade.mobile.ui.components.SectionLabel
import dev.atlasade.mobile.ui.components.Segmented
import dev.atlasade.mobile.ui.components.TabScreen
import dev.atlasade.mobile.ui.glass.panel
import dev.atlasade.mobile.ui.glass.panelSlice
import dev.atlasade.mobile.ui.media.AtlasImages
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

@Composable
fun NodesScreen(mesh: NodeMeshRepository, toasts: SnackbarHostState, bottomSpace: Dp, onPairNode: () -> Unit) {
    val nodes by mesh.nodes.collectAsState()
    val scope = rememberCoroutineScope()
    var peers by remember { mutableStateOf<List<RemotePeer>>(emptyList()) }
    var discovering by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<NodeUiState?>(null) }

    TabScreen(
        bottomSpace = bottomSpace,
        title = { ScreenTitle("Nodes") },
        actions = { backdrop ->
            val online = nodes.firstOrNull { it.status == NodeStatus.ONLINE }
            if (online != null) GlassIconButton(
                AtlasIcons.Radar,
                "Find Tailscale peers",
                backdrop,
                enabled = !discovering,
                onClick = {
                    val client = mesh.clientForNode(online.id) ?: return@GlassIconButton
                    scope.launch {
                        discovering = true
                        runCatching { client.peers() }
                            .onSuccess { found ->
                                peers = found.filter { !it.self }
                                if (peers.isEmpty()) toasts.showSnackbar("No other devices in your tailnet")
                            }
                            .onFailure { toasts.showSnackbar("Peer lookup failed: ${it.message}") }
                        discovering = false
                    }
                }
            )
        }
    ) {
        if (nodes.isEmpty()) item(key = "welcome") {
            EmptyState(
                title = "Connect your first node",
                text = "Run `larp remote enable`, then `larp remote pair` on a machine with Atlas, or open Settings → Remote & Nodes there. Then paste the pairing link here.",
                action = "Pair a node",
                onAction = onPairNode
            )
        }
        items(nodes, key = { it.id }) { node ->
            NodeCard(node, onRemove = { removing = node }, modifier = Modifier.animateItem().padding(bottom = 12.dp))
        }
        if (peers.isNotEmpty()) {
            item(key = "peers") { SectionLabel("In your tailnet", count = peers.size) }
            itemsIndexed(peers) { i, peer ->
                Column(Modifier.fillMaxWidth().panelSlice(i == 0, i == peers.lastIndex)) {
                    if (i > 0) Hairline(inset = 42.dp)
                    Row(Modifier.padding(start = 14.dp, end = 16.dp, top = 12.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        NodeDot(if (peer.online) NodeStatus.ONLINE else NodeStatus.OFFLINE, Modifier.padding(top = 2.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(peer.hostName, style = Atlas.type.title, color = Atlas.colors.text)
                            Text(peer.dnsName.ifBlank { peer.ips.firstOrNull().orEmpty() }, style = Atlas.type.mono, color = Atlas.colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Text(peer.os, style = Atlas.type.caption, color = Atlas.colors.muted, modifier = Modifier.align(Alignment.CenterVertically))
                    }
                }
            }
        }
    }

    val context = LocalContext.current
    removing?.let { node ->
        ConfirmSheet(
            title = "Remove ${node.name}?",
            text = "This phone forgets the node and its token. Sessions on ${node.name} keep running. You need a new pairing link to add it again.",
            action = "Remove",
            onDismiss = { removing = null },
            onConfirm = { mesh.removeNode(node.id); AtlasImages.clear(context) }
        )
    }
}

@Composable
private fun NodeCard(node: NodeUiState, onRemove: () -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    Column(
        modifier.fillMaxWidth().panel(24.dp).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 17.dp),
        verticalArrangement = Arrangement.spacedBy(13.dp)
    ) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                NodeDot(node.status)
                Text(node.name, style = Atlas.type.sheetTitle, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                PlainIconButton(AtlasIcons.Trash, "Remove ${node.name}", onRemove, tint = c.muted)
            }
            Column(Modifier.padding(start = 26.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                val state = when (node.status) {
                    NodeStatus.ONLINE -> "Online"
                    NodeStatus.CONNECTING -> "Connecting"
                    NodeStatus.OFFLINE -> "Offline"
                    NodeStatus.AUTH_ERROR -> "Not authorised"
                }
                Text(
                    listOfNotNull(state, "${node.runningCount} of ${node.sessionCount} sessions running".takeIf { node.sessionCount > 0 }).joinToString("  ·  "),
                    style = Atlas.type.small,
                    color = c.text2
                )
                Text(node.url.removePrefix("https://"), style = Atlas.type.mono, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                node.identity?.let { Text("Atlas ${it.version}  ·  ${it.platform}", style = Atlas.type.caption, color = c.muted) }
            }
        }
        if (node.error != null) Notice(node.error, AtlasIcons.Alert, if (node.status == NodeStatus.AUTH_ERROR) c.badText else c.warnText)
        val res = node.resources
        if (res != null && node.status == NodeStatus.ONLINE) {
            fun share(m: ResourceMemory) = (m.used * 100 / m.total.coerceAtLeast(1)).toInt()
            val loads = listOfNotNull(
                res.cpu?.let { "CPU" to it.roundToInt() },
                res.gpu?.let { "GPU" to it.roundToInt() },
                res.ram?.let { "RAM" to share(it) },
                res.vram?.let { "VRAM" to share(it) }
            )
            Row(Modifier.padding(start = 26.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                for ((label, percent) in loads) Meter(label, percent, Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun PairNodeSheet(mesh: NodeMeshRepository, toasts: SnackbarHostState, onDismiss: () -> Unit) {
    var mode by remember { mutableIntStateOf(0) } // 0 = link, 1 = address and code
    var link by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    GlassSheet("Pair a node", onDismiss) { dismiss ->
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Segmented(listOf("Pairing link", "Address and code"), mode, { mode = it; error = null })
            val uri = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false)
            if (mode == 0) {
                AtlasField(link, { link = it }, "atlas://pair?… or atlas://bundle?…", minLines = 3, maxLines = 5, style = Atlas.type.mono, keyboardOptions = uri)
                Text(inlineMarkdown("`larp remote pair` prints the link. The desktop shows it under Settings → Remote & Nodes."), style = Atlas.type.small, color = Atlas.colors.muted, modifier = Modifier.padding(horizontal = 4.dp))
            } else {
                AtlasField(url, { url = it }, "https://node.tailnet.ts.net:8443", label = "Tailscale address", style = Atlas.type.mono, keyboardOptions = uri)
                AtlasField(code, { code = it }, "One-time code", label = "Pairing code", style = Atlas.type.mono, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false))
            }
            error?.let { Notice(it, AtlasIcons.Alert, Atlas.colors.badText) }
            AtlasButton(
                text = if (busy) "Pairing" else "Pair",
                busy = busy,
                enabled = if (mode == 0) link.isNotBlank() else url.isNotBlank() && code.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
                onClick = {
                    scope.launch {
                        busy = true
                        error = null
                        runCatching { if (mode == 0) mesh.pairFromUri(link.trim()) else listOf(mesh.pairSingle(url.trim(), code.trim())) }
                            .onSuccess { paired ->
                                dismiss()
                                toasts.showSnackbar(if (paired.size == 1) "Paired ${paired[0].name}" else "Paired ${paired.size} nodes")
                            }
                            .onFailure { error = it.message ?: "Pairing failed" }
                        busy = false
                    }
                }
            )
        }
    }
}
