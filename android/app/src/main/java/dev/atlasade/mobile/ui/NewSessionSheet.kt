package dev.atlasade.mobile.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.model.AgentInfo
import dev.atlasade.mobile.model.BrowseListing
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.model.StartRequest
import dev.atlasade.mobile.ui.components.AtlasButton
import dev.atlasade.mobile.ui.components.AtlasChip
import dev.atlasade.mobile.ui.components.AtlasField
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.ButtonKind
import dev.atlasade.mobile.ui.components.FieldLabel
import dev.atlasade.mobile.ui.components.GlassSheet
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.components.Notice
import dev.atlasade.mobile.ui.components.PlainIconButton
import dev.atlasade.mobile.ui.glass.panel
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.launch

@Composable
fun NewSessionSheet(
    mesh: NodeMeshRepository,
    onDismiss: () -> Unit,
    onStarted: (String) -> Unit
) {
    val nodes by mesh.nodes.collectAsState()
    val online = nodes.filter { it.status == NodeStatus.ONLINE }
    var picked by remember { mutableStateOf<String?>(null) }
    // Node states refresh every few seconds; only a lost node may change the choice.
    val nodeId = online.firstOrNull { it.id == picked }?.id ?: online.firstOrNull()?.id

    var agents by remember { mutableStateOf<List<AgentInfo>>(emptyList()) }
    var agent by remember { mutableStateOf("claude") }
    var dir by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var listing by remember { mutableStateOf<BrowseListing?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(nodeId) {
        val client = nodeId?.let { mesh.clientForNode(it) } ?: return@LaunchedEffect
        error = null
        listing = null
        runCatching { client.agents() }.onSuccess { all ->
            agents = all.filter { it.installed }
            if (agents.none { it.kind == agent }) agent = agents.firstOrNull()?.kind ?: "claude"
        }
        runCatching { client.noFolder() }.onSuccess { dir = it.path }
    }

    fun browse(target: String?) {
        val client = nodeId?.let { mesh.clientForNode(it) } ?: return
        scope.launch {
            runCatching { client.browseFolder(target) }
                .onSuccess { listing = it }
                .onFailure { error = it.message ?: "Could not read that folder" }
        }
    }

    GlassSheet("New session", onDismiss) { dismiss ->
        Column(
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(17.dp)
        ) {
            AtlasField(
                value = prompt,
                onValueChange = { prompt = it },
                placeholder = "Describe a task or ask a question",
                minLines = 3,
                maxLines = 8,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
            )
            if (online.size > 1) ChipRow("Node") {
                for (n in online) AtlasChip(n.name, n.id == nodeId, { picked = n.id })
            }
            if (agents.isNotEmpty()) ChipRow("Agent") {
                for (a in agents) AtlasChip(a.name, a.kind == agent, { agent = a.kind })
            }
            Column(Modifier.animateContentSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AtlasField(
                    value = dir,
                    onValueChange = { dir = it },
                    placeholder = "/path/on/the/node",
                    label = "Folder",
                    style = Atlas.type.mono,
                    trailing = {
                        val open = listing != null
                        PlainIconButton(if (open) AtlasIcons.Close else AtlasIcons.Folder, if (open) "Close folder list" else "Browse folders", {
                            if (open) listing = null else browse(dir.ifBlank { null })
                        })
                    }
                )
                listing?.let { l -> FolderList(l, onOpen = ::browse, onUse = { dir = l.path; listing = null }) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AtlasField(name, { name = it }, "Optional", Modifier.weight(1.4f), label = "Name")
                AtlasField(key, { key = it }, "ABC-123", Modifier.weight(1f), label = "Ticket")
            }
        }
        Column(Modifier.padding(start = 18.dp, end = 18.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            error?.let { Notice(it, AtlasIcons.Alert, Atlas.colors.badText) }
            AtlasButton(
                text = if (busy) "Starting" else "Start session",
                busy = busy,
                enabled = nodeId != null && dir.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
                onClick = {
                    val client = nodeId?.let { mesh.clientForNode(it) } ?: return@AtlasButton
                    scope.launch {
                        busy = true
                        error = null
                        runCatching {
                            client.startSession(
                                StartRequest(
                                    dir = dir.trim(),
                                    agent = agent,
                                    prompt = prompt.trim().ifBlank { null },
                                    name = name.trim().ifBlank { null },
                                    key = key.trim().ifBlank { null }
                                )
                            )
                        }.onSuccess { started ->
                            mesh.refreshAll()
                            onStarted(started.id)
                            dismiss()
                        }.onFailure { error = it.message ?: "Could not start the session" }
                        busy = false
                    }
                }
            )
        }
    }
}

@Composable
private fun ChipRow(label: String, chips: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FieldLabel(label)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) { chips() }
    }
}

@Composable
private fun FolderList(listing: BrowseListing, onOpen: (String) -> Unit, onUse: () -> Unit) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().panel(18.dp)) {
        Row(Modifier.padding(start = 15.dp, end = 7.dp, top = 7.dp, bottom = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(listing.path, style = Atlas.type.mono, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            AtlasButton("Use this", onUse, kind = ButtonKind.QUIET)
        }
        Hairline()
        LazyColumn(Modifier.heightIn(max = 220.dp)) {
            listing.parent?.let { parent -> item { FolderRow("Parent folder", AtlasIcons.FolderUp) { onOpen(parent) } } }
            items(listing.entries, key = { it.path }) { e ->
                FolderRow(e.name, if (e.isGit) AtlasIcons.FolderGit else AtlasIcons.Folder, git = e.isGit) { onOpen(e.path) }
            }
        }
    }
}

@Composable
private fun FolderRow(name: String, icon: ImageVector, git: Boolean = false, onClick: () -> Unit) {
    val c = Atlas.colors
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 46.dp).padding(horizontal = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Icon(icon, if (git) "Git repository" else null, Modifier.size(18.dp), tint = if (git) c.accent else c.muted)
        Text(name, style = Atlas.type.label, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Icon(AtlasIcons.ChevronRight, null, Modifier.size(15.dp), tint = c.muted)
    }
}
