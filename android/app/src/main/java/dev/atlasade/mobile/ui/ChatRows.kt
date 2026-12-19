package dev.atlasade.mobile.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.ChatRow
import dev.atlasade.mobile.data.ToolCall
import dev.atlasade.mobile.data.attachedFile
import dev.atlasade.mobile.data.attachedMedia
import dev.atlasade.mobile.data.duration
import dev.atlasade.mobile.data.mediaIn
import dev.atlasade.mobile.data.summarizeCalls
import dev.atlasade.mobile.model.TranscriptItem
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.components.WorkingDots
import dev.atlasade.mobile.ui.glass.panel
import dev.atlasade.mobile.ui.media.MediaColumn
import dev.atlasade.mobile.ui.media.MediaStrip
import dev.atlasade.mobile.ui.theme.Atlas

@Composable
fun ChatRowView(row: ChatRow, onOpenSubagent: ((TranscriptItem) -> Unit)?) {
    when (row) {
        is ChatRow.Tools -> ToolRun(row.calls)
        is ChatRow.Note -> SideNote(row.label, row.text)
        is ChatRow.Message -> when (row.item.k) {
            "user" -> UserMessage(row.item)
            "assistant" -> SelectionContainer { MarkdownText(row.item.text.orEmpty(), Modifier.fillMaxWidth().padding(horizontal = 4.dp), owner = row.item.id) }
            "recap" -> SideNote("Recap", row.item.text)
            "compact" -> SideNote("Conversation compacted", row.item.text)
            "turn" -> TurnEnd(row.item)
            "agent" -> SubagentCard(row.item, onOpenSubagent)
        }
    }
}

@Composable
private fun UserMessage(item: TranscriptItem) {
    val c = Atlas.colors
    val attached = remember(item) { attachedMedia(item.images, item.id) }
    val named = remember(item) { mediaIn(item.text.orEmpty(), item.id) }
    val lost = item.images.orEmpty().size - attached.size
    Column(Modifier.fillMaxWidth().padding(start = 44.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MediaColumn(attached, alignment = Alignment.End)
        if (!item.text.isNullOrBlank() || lost > 0 || item.queued) Column(
            Modifier
                .widthIn(max = 520.dp)
                .panel(22.dp, c.text.copy(alpha = if (c.dark) 0.095f else 0.07f))
                .padding(horizontal = 17.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (!item.text.isNullOrBlank()) SelectionContainer { Text(item.text, style = Atlas.type.body, color = c.text) }
            if (lost > 0) MetaLine(if (lost == 1) "1 image" else "$lost images")
            if (item.queued) MetaLine("Queued")
        }
        MediaColumn(named, alignment = Alignment.End)
    }
}

@Composable
private fun MetaLine(text: String) = Text(text, style = Atlas.type.caption, color = Atlas.colors.muted)

/** Consecutive tool calls as one quiet line; a tap lists them, a tap on one shows its input and output. */
@Composable
private fun ToolRun(calls: List<ToolCall>) {
    val c = Atlas.colors
    var open by rememberSaveable(calls.first().call.id) { mutableStateOf(false) }
    val turn by animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    val failed = calls.count { it.failed }
    val media = remember(calls) { calls.flatMap { attachedMedia(it.result?.images, it.call.id) + listOfNotNull(it.attachedFile()) } }
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        Row(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
                .heightIn(min = 40.dp)
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(summarizeCalls(calls), style = Atlas.type.small, color = c.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (failed > 0) Text("$failed failed", style = Atlas.type.small, color = c.badText)
            Icon(AtlasIcons.ChevronRight, null, Modifier.size(15.dp).rotate(turn), tint = c.muted)
        }
        MediaStrip(media, Modifier.padding(horizontal = 4.dp, vertical = 4.dp))
        if (open) {
            Column(Modifier.padding(top = 4.dp).fillMaxWidth().panel(18.dp)) {
                calls.forEachIndexed { i, call ->
                    if (i > 0) Hairline()
                    ToolRow(call)
                }
            }
        }
    }
}

@Composable
private fun ToolRow(call: ToolCall) {
    val c = Atlas.colors
    var open by rememberSaveable(call.call.id) { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { open = !open }
            .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(call.tool.substringAfterLast("__"), style = Atlas.type.small, color = c.text)
            Text(
                call.call.summary.orEmpty(),
                style = Atlas.type.mono,
                color = c.muted,
                maxLines = if (open) 6 else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            when {
                call.failed -> Icon(AtlasIcons.Close, "Failed", Modifier.size(15.dp), tint = c.badText)
                call.result != null -> Icon(AtlasIcons.Check, "Done", Modifier.size(15.dp), tint = c.okText)
            }
        }
        if (open) {
            val output = call.result?.text?.ifBlank { null } ?: call.call.args?.toString()
            if (output != null) CodeBlock(output.take(4000), color = if (call.failed) c.badText else c.text2)
        }
    }
}

@Composable
private fun SubagentCard(item: TranscriptItem, onOpen: ((TranscriptItem) -> Unit)?) {
    val c = Atlas.colors
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .panel(20.dp)
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button) { onOpen(item) } else Modifier)
            .padding(13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(Modifier.size(38.dp).clip(shape).background(c.text.copy(alpha = 0.06f)).border(1.dp, c.line, shape), contentAlignment = Alignment.Center) {
            if (item.finished) Icon(AtlasIcons.Bot, null, Modifier.size(19.dp), tint = c.text2) else WorkingDots(color = c.warn)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(subagentTitle(item), style = Atlas.type.label, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val state = if (item.stopped) "Stopped" else if (item.finished) "Done" else "Working"
            Text(
                listOfNotNull(state, "${item.tools} call${if (item.tools == 1) "" else "s"}", item.last?.ifBlank { null }).joinToString("  ·  "),
                style = Atlas.type.caption,
                color = c.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (onOpen != null) Icon(AtlasIcons.ChevronRight, null, Modifier.size(17.dp), tint = c.muted)
    }
}

fun subagentTitle(item: TranscriptItem): String =
    item.description?.ifBlank { null } ?: item.type?.ifBlank { null } ?: "Subagent"

@Composable
private fun TurnEnd(item: TranscriptItem) {
    val ms = item.ms ?: return
    val c = Atlas.colors
    Row(Modifier.padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(AtlasIcons.Check, null, Modifier.size(14.dp), tint = c.muted)
        Text("Worked for ${duration(ms)}", style = Atlas.type.small, color = c.muted)
    }
}

/** A divider with a label; the text behind it opens on a tap. */
@Composable
private fun SideNote(label: String, text: String?) {
    val c = Atlas.colors
    var open by remember { mutableStateOf(label == "Recap") }
    val has = !text.isNullOrBlank()
    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .then(if (has) Modifier.clickable(role = Role.Button) { open = !open } else Modifier)
                .heightIn(min = 40.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(Modifier.weight(1f)) { Hairline() }
            Text(label, style = Atlas.type.caption, color = c.muted, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 250.dp))
            Box(Modifier.weight(1f)) { Hairline() }
        }
        if (open && has) MarkdownText(text!!, Modifier.padding(horizontal = 4.dp), Atlas.type.small, c.text2)
    }
}
