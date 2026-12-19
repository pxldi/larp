package dev.atlasade.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.atlasade.mobile.R
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.data.SessionGroup
import dev.atlasade.mobile.data.SessionUrgency
import dev.atlasade.mobile.data.since
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.model.NodeSession
import dev.atlasade.mobile.ui.components.AtlasButton
import dev.atlasade.mobile.ui.components.AtlasChip
import dev.atlasade.mobile.ui.components.AtlasField
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.GlassIconButton
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.components.NodeDot
import dev.atlasade.mobile.ui.components.Notice
import dev.atlasade.mobile.ui.components.PlainIconButton
import dev.atlasade.mobile.ui.components.SectionLabel
import dev.atlasade.mobile.ui.components.StatusDot
import dev.atlasade.mobile.ui.components.TabScreen
import dev.atlasade.mobile.ui.glass.panelSlice
import dev.atlasade.mobile.ui.theme.Atlas

@Composable
fun InboxScreen(
    mesh: NodeMeshRepository,
    bottomSpace: Dp,
    onOpenSession: (String) -> Unit,
    onPairNode: () -> Unit
) {
    val nodes by mesh.nodes.collectAsState()
    val sessions by mesh.sessions.collectAsState()
    val vpnActive by mesh.vpnActive.collectAsState()

    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    // A removed node must not keep filtering the list.
    val nodeId = picked?.takeIf { id -> nodes.any { it.id == id } }

    val filtered = remember(sessions, nodeId, search) {
        val q = search.trim().lowercase()
        sessions.filter { ns ->
            (nodeId == null || ns.nodeId == nodeId) &&
                (q.isEmpty() ||
                    ns.displayTitle.lowercase().contains(q) ||
                    ns.session.name.lowercase().contains(q) ||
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
    val c = Atlas.colors

    TabScreen(
        bottomSpace = bottomSpace,
        title = { Wordmark() },
        actions = { backdrop ->
            if (nodes.isNotEmpty()) GlassIconButton(AtlasIcons.Refresh, "Refresh", backdrop, onClick = { mesh.refreshAll() })
        }
    ) {
        if (!vpnActive) item(key = "vpn") {
            Notice("Tailscale is disconnected. Connect it to reach your nodes.", AtlasIcons.ShieldOff, c.warnText, Modifier.padding(bottom = 12.dp))
        }

        if (nodes.isEmpty()) {
            item(key = "welcome") {
                EmptyState(
                    title = "No nodes yet",
                    text = "Run `larp remote enable`, then `larp remote pair` on a desktop or server, and pair it here over Tailscale.",
                    action = "Pair a node",
                    onAction = onPairNode
                )
            }
            return@TabScreen
        }

        item(key = "search") {
            AtlasField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Search sessions",
                leading = { Icon(AtlasIcons.Search, null, Modifier.size(18.dp), tint = c.muted) },
                trailing = if (search.isEmpty()) null else {
                    { PlainIconButton(AtlasIcons.Close, "Clear search", { search = "" }) }
                }
            )
        }
        if (nodes.size > 1) item(key = "nodes") {
            Row(
                Modifier.fillMaxWidth().padding(top = 12.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                AtlasChip("All", nodeId == null, { picked = null }, count = sessions.size)
                for (node in nodes) {
                    AtlasChip(
                        node.name,
                        nodeId == node.id,
                        { picked = if (nodeId == node.id) null else node.id },
                        count = node.sessionCount,
                        leading = { NodeDot(node.status) }
                    )
                }
            }
        }

        if (grouped.isEmpty()) item(key = "none") {
            if (sessions.isEmpty() && nodes.none { it.status == NodeStatus.ONLINE }) EmptyState("No node reachable", "Your sessions show up here once a node answers.")
            else if (sessions.isEmpty()) EmptyState("No sessions yet", "Start one with the plus button. It runs on the node you pick.")
            else EmptyState("Nothing found", "No session matches this search.", "Show all") { search = ""; picked = null }
        }
        for ((group, list) in grouped) {
            item(key = "header_${group.name}") {
                SectionLabel(
                    group.label,
                    Modifier.animateItem().semantics { heading() },
                    count = list.size,
                    color = if (group == SessionGroup.ATTENTION) c.warnText else c.text2
                )
            }
            itemsIndexed(list, key = { _, ns -> ns.session.id }) { i, ns ->
                Column(
                    Modifier
                        .animateItem()
                        .fillMaxWidth()
                        .panelSlice(
                            first = i == 0,
                            last = i == list.lastIndex,
                            fill = if (group == SessionGroup.ATTENTION) c.warn.copy(alpha = if (c.dark) 0.075f else 0.13f) else Color.Unspecified
                        )
                        .clickable(role = Role.Button) { onOpenSession(ns.session.id) }
                ) {
                    if (i > 0) Hairline(inset = 42.dp)
                    SessionRow(ns, group, showNode = nodes.size > 1 && nodeId == null)
                }
            }
        }
    }
}

@Composable
private fun Wordmark() {
    val c = Atlas.colors
    Row(
        Modifier.semantics(mergeDescendants = true) { contentDescription = "Atlas ADE"; heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp)
    ) {
        Image(painterResource(R.drawable.ic_atlas), null, Modifier.size(36.dp))
        Text(
            buildAnnotatedString {
                append("Atlas")
                withStyle(SpanStyle(color = c.muted, fontSize = 13.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.12.em)) { append("  ADE") }
            },
            style = Atlas.type.screenTitle.copy(fontSize = 26.sp, letterSpacing = (-0.045).em),
            color = c.text
        )
    }
}

@Composable
private fun SessionRow(ns: NodeSession, group: SessionGroup, showNode: Boolean) {
    val c = Atlas.colors
    val s = ns.session
    val line = when (group) {
        SessionGroup.ATTENTION -> listOfNotNull(
            SessionUrgency.statusSummary(s),
            (s.ask?.call?.command?.ifBlank { null } ?: s.ask?.question ?: s.codexApproval?.detail ?: s.ompDialog?.message ?: s.asking?.question)?.ifBlank { null }
        ).distinct().joinToString(": ")
        SessionGroup.WORKING, SessionGroup.HELD -> SessionUrgency.statusSummary(s)
        else -> s.last?.text?.ifBlank { null }
    }?.replace('\n', ' ')

    Row(Modifier.padding(start = 14.dp, end = 16.dp, top = 13.dp, bottom = 13.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.padding(top = 2.5.dp)) { StatusDot(group) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    if (s.key != null && s.name.isNotBlank() && s.name != s.key) "${s.key}  ${s.name}" else ns.displayTitle,
                    style = Atlas.type.title,
                    color = if (group == SessionGroup.STOPPED) c.text2 else c.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).alignByBaseline()
                )
                Text(since(s.activeAt ?: s.statusAt ?: s.createdAt), style = Atlas.type.caption, color = c.muted, modifier = Modifier.alignByBaseline())
            }
            if (line != null) {
                Text(
                    line,
                    style = Atlas.type.small,
                    color = if (group == SessionGroup.ATTENTION) c.warnText else c.text2,
                    maxLines = if (group == SessionGroup.ATTENTION) 2 else 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Text(
                listOfNotNull(s.dir.trimEnd('/').substringAfterLast('/').ifBlank { null }, ns.nodeName.takeIf { showNode }, ns.agentLabel).joinToString("  ·  "),
                style = Atlas.type.caption,
                color = c.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
fun EmptyState(title: String, text: String, action: String? = null, onAction: () -> Unit = {}) {
    val c = Atlas.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 26.dp, vertical = 84.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(title, style = Atlas.type.sheetTitle, color = c.text)
        Text(inlineMarkdown(text), style = Atlas.type.body, color = c.text2, textAlign = TextAlign.Center)
        if (action != null) AtlasButton(action, onAction, Modifier.padding(top = 12.dp))
    }
}
