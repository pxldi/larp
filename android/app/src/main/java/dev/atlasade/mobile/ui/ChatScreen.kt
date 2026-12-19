package dev.atlasade.mobile.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.atlasade.mobile.data.ChatRow
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.data.SessionGroup
import dev.atlasade.mobile.data.SessionUrgency
import dev.atlasade.mobile.model.NodeSession
import dev.atlasade.mobile.model.PromptAsk
import dev.atlasade.mobile.model.PromptChoice
import dev.atlasade.mobile.model.Session
import dev.atlasade.mobile.model.SessionLive
import dev.atlasade.mobile.model.TranscriptItem
import dev.atlasade.mobile.net.NodeApiClient
import dev.atlasade.mobile.ui.components.AtlasButton
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.ButtonKind
import dev.atlasade.mobile.ui.components.ConfirmSheet
import dev.atlasade.mobile.ui.components.EdgeFade
import dev.atlasade.mobile.ui.components.GlassIconButton
import dev.atlasade.mobile.ui.components.GlassMenu
import dev.atlasade.mobile.ui.components.GlassSheet
import dev.atlasade.mobile.ui.components.MenuItem
import dev.atlasade.mobile.ui.components.PlainIconButton
import dev.atlasade.mobile.ui.components.StatusDot
import dev.atlasade.mobile.ui.components.WorkingDots
import dev.atlasade.mobile.ui.components.atlasBackground
import dev.atlasade.mobile.ui.glass.Backdrop
import dev.atlasade.mobile.ui.glass.backdropSource
import dev.atlasade.mobile.ui.glass.glass
import dev.atlasade.mobile.ui.glass.rememberBackdrop
import dev.atlasade.mobile.ui.media.AtlasImages
import dev.atlasade.mobile.ui.media.Attachment
import dev.atlasade.mobile.ui.media.LocalSessionMedia
import dev.atlasade.mobile.ui.media.SessionMedia
import dev.atlasade.mobile.ui.media.readForUpload
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

@Composable
fun ChatScreen(
    mesh: NodeMeshRepository,
    toasts: SnackbarHostState,
    sessionId: String,
    onBack: () -> Unit
) {
    val sessions by mesh.sessions.collectAsState()
    val ns = remember(sessions, sessionId) { sessions.firstOrNull { it.session.id == sessionId } }
    val session = ns?.session
    val client = remember(sessionId, ns?.nodeId) { mesh.clientForSession(sessionId) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val c = Atlas.colors

    val transcript = rememberTranscript(client, sessionId, null)
    val rows = transcript?.rows.orEmpty()
    val media = remember(client, sessionId) { client?.let { SessionMedia(it, sessionId) } }
    val attachments = remember(sessionId) { mutableStateListOf<Attachment>() }
    var draft by rememberSaveable(sessionId) { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var subagent by remember { mutableStateOf<TranscriptItem?>(null) }

    /** Runs a call to the node and says so when it fails. */
    fun act(failure: String, then: () -> Unit = {}, call: suspend (NodeApiClient) -> Unit) {
        val node = client ?: return
        scope.launch {
            runCatching { call(node) }
                .onSuccess { then() }
                .onFailure { toasts.showSnackbar(it.message ?: failure) }
        }
    }

    // The list runs bottom to top, so index 0 is the newest row and a growing composer keeps it in view.
    val list = rememberLazyListState()
    var follow by remember(sessionId) { mutableStateOf(true) }
    LaunchedEffect(list) {
        snapshotFlow { Triple(list.isScrollInProgress, list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset) }
            .collect { (moving, index, offset) -> if (moving) follow = index == 0 && offset < 120 }
    }
    val working = session != null && SessionUrgency.groupOf(session) == SessionGroup.WORKING
    // Before the new row is laid out, so the list never shows a frame at the old place.
    val newest = rows.firstOrNull()?.key
    val drawn = remember(list) { arrayOfNulls<Any>(1) }
    SideEffect {
        val now = newest to working
        if (drawn[0] != now) {
            drawn[0] = now
            if (follow) list.requestScrollToItem(0)
        }
    }
    LoadOlderWhileScrolling(list, transcript)

    val pickPhotos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(8)) { uris: List<Uri> ->
        val node = client ?: return@rememberLauncherForActivityResult
        for (uri in uris) {
            val picture = Attachment(uri)
            attachments += picture
            scope.launch {
                runCatching {
                    val (bytes, type) = readForUpload(context, uri)
                    val path = node.uploadImage(bytes, type)
                    if (session?.agent == "agy") {
                        // Antigravity takes no attachments, only a path in the text.
                        draft = if (draft.isBlank()) path else "$draft $path"
                        attachments -= picture
                    } else picture.path = path
                }.onFailure {
                    attachments -= picture
                    if (it is CancellationException) throw it
                    toasts.showSnackbar("Upload failed: ${it.message}")
                }
            }
        }
    }

    fun send() {
        val text = draft.trim()
        val node = client ?: return
        val images = attachments.map { it.path ?: return }
        if ((text.isEmpty() && images.isEmpty()) || sending) return
        scope.launch {
            sending = true
            follow = true
            runCatching {
                if (session?.running == false) node.resumeSession(sessionId)
                node.sendMessage(sessionId, text, images)
                draft = ""
                attachments.clear()
            }.onFailure { toasts.showSnackbar(it.message ?: "Send failed") }
            sending = false
        }
    }

    val backdrop = rememberBackdrop()
    val statusBar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val density = LocalDensity.current
    var controlsHeight by remember { mutableIntStateOf(0) }

    CompositionLocalProvider(LocalSessionMedia provides media) { BoxWithConstraints(Modifier.fillMaxSize()) {
        val screenHeight = maxHeight
        Box(Modifier.fillMaxSize().backdropSource(backdrop).atlasBackground()) {
            LazyColumn(
                state = list,
                reverseLayout = true,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    start = 18.dp,
                    end = 18.dp,
                    top = statusBar + 74.dp,
                    bottom = with(density) { controlsHeight.toDp() } + 14.dp
                ),
                verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.Bottom)
            ) {
                if (working && session != null) item(key = "working") {
                    Row(Modifier.padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
                        WorkingDots()
                        Text(SessionUrgency.statusSummary(session), style = Atlas.type.small, color = c.text2)
                    }
                }
                transcriptRows(transcript) { subagent = it }
            }
            if (rows.isEmpty()) Box(Modifier.fillMaxSize().padding(40.dp), contentAlignment = Alignment.Center) {
                when {
                    transcript == null -> Text("This session is not reachable right now.", style = Atlas.type.small, color = c.muted)
                    transcript.loaded && !transcript.more -> Text("No messages yet", style = Atlas.type.small, color = c.muted)
                    else -> WorkingDots(color = c.muted)
                }
            }
        }

        EdgeFade(statusBar + 62.dp, top = true)
        Row(
            Modifier.statusBarsPadding().padding(horizontal = 14.dp, vertical = 8.dp).fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            GlassIconButton(AtlasIcons.ArrowLeft, "Back", backdrop, onBack)
            SessionPill(ns, backdrop, Modifier.weight(1f))
            GlassIconButton(AtlasIcons.More, "Session actions", backdrop, { menuOpen = true }, enabled = session != null && client != null)
        }

        EdgeFade(with(density) { controlsHeight.toDp() }, top = false, modifier = Modifier.align(Alignment.BottomCenter))
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .onSizeChanged { controlsHeight = it.height }
                .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
                .padding(horizontal = 12.dp)
                .padding(bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (session != null && client != null && session.running) {
                ActionCards(
                    session = session,
                    draft = draft,
                    backdrop = backdrop,
                    maxHeight = screenHeight * 0.5f,
                    onPick = { choice ->
                        act("Could not respond", then = { if (choice.other) draft = "" }) {
                            it.respondPrompt(id = sessionId, choice = choice.i, text = if (choice.other) draft.trim() else null)
                        }
                    },
                    act = { failure, call -> act(failure, call = call) }
                )
            }
            Composer(
                draft = draft,
                onDraft = { draft = it },
                session = session,
                backdrop = backdrop,
                reachable = client != null,
                sending = sending,
                attachments = attachments,
                onAttach = { pickPhotos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                onSend = ::send,
                onInterrupt = { act("Interrupt failed") { it.interrupt(sessionId) } },
                onResume = { act("Resume failed") { it.resumeSession(sessionId) } }
            )
        }

        val away by remember { derivedStateOf { list.firstVisibleItemIndex > 1 } }
        AnimatedVisibility(
            away,
            Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = with(density) { controlsHeight.toDp() } + 12.dp),
            enter = fadeIn() + scaleIn(initialScale = 0.7f),
            exit = fadeOut() + scaleOut(targetScale = 0.7f)
        ) {
            GlassIconButton(AtlasIcons.ArrowDown, "Jump to latest", backdrop, {
                follow = true
                scope.launch {
                    // From far up, the animation would draw every row in between.
                    if (list.firstVisibleItemIndex > 12) list.scrollToItem(12)
                    list.animateScrollToItem(0)
                }
            }, size = 44.dp)
        }
    } }

    if (menuOpen && session != null) {
        GlassMenu(
            items = buildList {
                if (session.running) {
                    add(MenuItem("Stop session", AtlasIcons.CircleStop) { act("Stop failed") { it.killSession(sessionId) } })
                    add(MenuItem("Restart CLI", AtlasIcons.Restart) { act("Restart failed") { it.restartSession(sessionId) } })
                } else {
                    add(MenuItem("Resume", AtlasIcons.Play) { act("Resume failed") { it.resumeSession(sessionId) } })
                }
                add(MenuItem("Archive", AtlasIcons.Archive) { act("Archive failed", then = onBack) { it.archiveSession(sessionId, archived = true) } })
                add(MenuItem("Delete", AtlasIcons.Trash, danger = true) { confirmDelete = true })
            },
            onDismiss = { menuOpen = false }
        )
    }
    if (confirmDelete) {
        ConfirmSheet(
            title = "Delete this session?",
            text = "${ns?.displayTitle ?: "The session"} is removed from ${ns?.nodeName ?: "its node"}. This cannot be undone.",
            action = "Delete",
            onDismiss = { confirmDelete = false },
            onConfirm = { act("Delete failed", then = onBack) { it.deleteSession(sessionId) } }
        )
    }
    subagent?.let { item ->
        if (client != null && !item.agentId.isNullOrBlank()) SubagentSheet(client, sessionId, item, media) { subagent = null }
    }
}

/** The rows of a conversation, newest at the bottom. Older pages load before the person reaches the top. */
private fun LazyListScope.transcriptRows(state: TranscriptState?, onOpenSubagent: ((TranscriptItem) -> Unit)?) {
    if (state == null) return
    items(state.rows, key = { it.key }, contentType = ::rowType) { row ->
        Box(Modifier.animateItem(fadeInSpec = tween(200), placementSpec = null, fadeOutSpec = null)) { ChatRowView(row, onOpenSubagent) }
    }
    if (state.more) item(key = "older") {
        Box(Modifier.fillMaxWidth().padding(vertical = 10.dp), contentAlignment = Alignment.Center) { WorkingDots(color = Atlas.colors.muted) }
    }
}

private fun rowType(row: ChatRow): String = when (row) {
    is ChatRow.Message -> row.item.k
    is ChatRow.Tools -> "tools"
    is ChatRow.Note -> "note"
}

/** Asks for the next older page while fewer than [AHEAD] rows are left above the screen. */
@Composable
private fun LoadOlderWhileScrolling(list: LazyListState, state: TranscriptState?) {
    LaunchedEffect(list, state) {
        if (state == null) return@LaunchedEffect
        snapshotFlow {
            val info = list.layoutInfo
            val last = info.visibleItemsInfo.lastOrNull()?.index ?: 0
            state.more && !state.loadingOlder && info.totalItemsCount > 0 && last >= info.totalItemsCount - AHEAD
        }.distinctUntilChanged().collect { if (it) state.loadOlder() }
    }
}

private const val AHEAD = 14

@Composable
private fun SessionPill(ns: NodeSession?, backdrop: Backdrop, modifier: Modifier) {
    val c = Atlas.colors
    Row(
        modifier.heightIn(min = 46.dp).glass(backdrop, 23.dp).padding(start = 13.dp, end = 18.dp, top = 5.dp, bottom = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        if (ns != null) StatusDot(SessionUrgency.groupOf(ns.session))
        Column(Modifier.weight(1f)) {
            Text(
                ns?.displayTitle ?: "Session",
                style = Atlas.type.label,
                color = c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() }
            )
            if (ns != null) Text(
                listOfNotNull(ns.nodeName, ns.agentLabel, ns.session.branch?.ifBlank { null }).joinToString("  ·  "),
                style = Atlas.type.caption,
                color = c.text2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun Composer(
    draft: String,
    onDraft: (String) -> Unit,
    session: Session?,
    backdrop: Backdrop,
    reachable: Boolean,
    sending: Boolean,
    attachments: SnapshotStateList<Attachment>,
    onAttach: () -> Unit,
    onSend: () -> Unit,
    onInterrupt: () -> Unit,
    onResume: () -> Unit
) {
    val c = Atlas.colors
    val uploading = attachments.any { it.path == null }
    Column(Modifier.fillMaxWidth().glass(backdrop, 28.dp, blur = 14.dp, elevation = 20.dp)) {
        if (attachments.isNotEmpty()) LazyRow(
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(attachments, key = { System.identityHashCode(it) }) { AttachmentTile(it, sending) { attachments -= it } }
        }
        BasicTextField(
            value = draft,
            onValueChange = onDraft,
            maxLines = 6,
            textStyle = Atlas.type.body.copy(color = c.text),
            cursorBrush = SolidColor(c.accent),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Message" },
            decorationBox = { inner ->
                Box(Modifier.padding(start = 20.dp, end = 20.dp, top = 15.dp, bottom = 4.dp)) {
                    if (draft.isEmpty()) Text(if (session?.running == false) "Message to resume this session" else "Message…", style = Atlas.type.body, color = c.muted)
                    inner()
                }
            }
        )
        Row(Modifier.padding(start = 7.dp, end = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            PlainIconButton(AtlasIcons.Image, "Attach image", onAttach, enabled = reachable && !sending)
            val live = session?.live
            Text(
                listOfNotNull(live?.modelName?.ifBlank { null }, live?.effort?.ifBlank { null }).joinToString("  ·  "),
                style = Atlas.type.small,
                color = c.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(start = 4.dp)
            )
            if (live != null && live.window > 0) ContextRing(live)
            Spacer(Modifier.size(10.dp))
            when {
                sending -> RoundAction(null, "Sending", enabled = false, filled = false) {}
                uploading -> RoundAction(null, "Uploading", enabled = false, filled = false) {}
                draft.isNotBlank() || attachments.isNotEmpty() -> RoundAction(AtlasIcons.ArrowUp, "Send", reachable, filled = true, onSend)
                session?.running == false -> RoundAction(AtlasIcons.Play, "Resume", reachable, filled = true, onResume)
                session?.status == "working" -> RoundAction(AtlasIcons.Stop, "Stop turn", reachable, filled = false, onInterrupt)
                else -> RoundAction(AtlasIcons.ArrowUp, "Send", enabled = false, filled = false, onSend)
            }
        }
    }
}

/** A picked picture above the text, dimmed until it is uploaded. */
@Composable
private fun AttachmentTile(item: Attachment, sending: Boolean, onRemove: () -> Unit) {
    val c = Atlas.colors
    val context = LocalContext.current
    val shape = RoundedCornerShape(16.dp)
    Box(Modifier.size(84.dp).clip(shape).background(c.text.copy(alpha = 0.07f)).border(1.dp, c.line, shape), contentAlignment = Alignment.Center) {
        AsyncImage(
            model = item.uri,
            contentDescription = "Attached picture",
            imageLoader = AtlasImages.loader(context),
            contentScale = ContentScale.Crop,
            alpha = if (item.path == null) 0.45f else 1f,
            modifier = Modifier.fillMaxSize()
        )
        if (item.path == null) WorkingDots(color = Color.White)
        if (!sending) Box(
            Modifier.align(Alignment.TopEnd).size(40.dp).clickable(role = Role.Button, onClick = onRemove).semantics { contentDescription = "Remove picture" },
            contentAlignment = Alignment.Center
        ) {
            Box(Modifier.size(24.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)), contentAlignment = Alignment.Center) {
                Icon(AtlasIcons.Close, null, Modifier.size(14.dp), tint = Color.White)
            }
        }
    }
}

@Composable
private fun RoundAction(icon: androidx.compose.ui.graphics.vector.ImageVector?, label: String, enabled: Boolean, filled: Boolean, onClick: () -> Unit) {
    val c = Atlas.colors
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(if (filled) c.accent else c.text.copy(alpha = 0.09f))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center
    ) {
        if (icon == null) WorkingDots()
        else Icon(icon, null, Modifier.size(19.dp), tint = if (filled) c.onAccent else if (enabled) c.text else c.muted)
    }
}

/** How full the model's context is, as on the desktop. */
@Composable
private fun ContextRing(live: SessionLive) {
    val c = Atlas.colors
    val part = (live.context.toFloat() / live.window).coerceIn(0f, 1f)
    val ink = if (part >= 0.9f) c.bad else if (part >= 0.75f) c.warn else c.text2
    Row(
        Modifier.semantics(mergeDescendants = true) { contentDescription = "Context ${(part * 100).toInt()} percent full" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp)
    ) {
        Canvas(Modifier.size(14.dp)) {
            val w = 2.dp.toPx()
            val box = Size(size.width - w, size.height - w)
            drawArc(c.text.copy(alpha = 0.14f), 0f, 360f, false, Offset(w / 2, w / 2), box, style = Stroke(w))
            drawArc(ink, -90f, 360f * part, false, Offset(w / 2, w / 2), box, style = Stroke(w, cap = StrokeCap.Round))
        }
        Text("${live.context / 1000}k", style = Atlas.type.small, color = c.muted)
    }
}

/** What the session waits for, above the composer. */
@Composable
private fun ActionCards(
    session: Session,
    draft: String,
    backdrop: Backdrop,
    maxHeight: Dp,
    onPick: (PromptChoice) -> Unit,
    act: (String, suspend (NodeApiClient) -> Unit) -> Unit
) {
    val id = session.id
    val c = Atlas.colors
    session.codexApproval?.let { approval ->
        ActionCard(approval.title, approval.reason, approval.detail, c.warnText, backdrop, maxHeight) {
            ButtonPair(
                "Accept", { act("Could not respond") { it.approveCodex(id, approval.id, "accept") } },
                "Decline", { act("Could not respond") { it.approveCodex(id, approval.id, "decline") } }
            )
        }
    }
    session.ompDialog?.let { dialog ->
        ActionCard(dialog.title, dialog.message, null, c.warnText, backdrop, maxHeight) {
            if (dialog.options.isNullOrEmpty()) {
                ButtonPair(
                    "Allow", { act("Could not respond") { it.answerOmpDialog(id, dialog.id, true) } },
                    "Cancel", { act("Could not respond") { it.answerOmpDialog(id, dialog.id, false) } }
                )
            } else {
                dialog.options.forEachIndexed { i, option ->
                    ChoiceRow(option, null, "${i + 1}", null, primary = i == 0, enabled = true) {
                        act("Could not respond") { it.answerOmpDialog(id, dialog.id, option) }
                    }
                }
            }
        }
    }
    val ask = session.ask
    if (ask != null && session.codexApproval == null && session.ompDialog == null) {
        PromptCard(ask, draft, backdrop, maxHeight, onPick) { act("Could not cancel") { it.respondPrompt(id = id, cancel = true) } }
    }
    val asking = session.asking
    val gate = asking?.gate
    if (asking != null && gate != null && asking.answer == null) {
        ActionCard("Gate: $gate", asking.question, null, c.warnText, backdrop, maxHeight) {
            ButtonPair(
                "Go", { act("Could not open the gate") { it.openGate(id, gate) } },
                "Hold", { act("Could not hold the gate") { it.holdGate(id, gate) } }
            )
        }
    }
    val esc = session.escalation
    if (esc != null && esc.state == "proposed") {
        ActionCard("Switch to ${esc.to ?: "a stronger model"}?", esc.why, null, c.accent, backdrop, maxHeight) {
            ButtonPair(
                "Switch", { act("Could not switch") { it.escalate(id, "apply") } },
                "Dismiss", { act("Could not dismiss") { it.escalate(id, "dismiss") } }
            )
        }
    }
}

@Composable
private fun ButtonPair(yes: String, onYes: () -> Unit, no: String, onNo: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        AtlasButton(no, onNo, Modifier.weight(1f), ButtonKind.QUIET)
        AtlasButton(yes, onYes, Modifier.weight(1f))
    }
}

@Composable
private fun PromptCard(ask: PromptAsk, draft: String, backdrop: Backdrop, maxHeight: Dp, onPick: (PromptChoice) -> Unit, onCancel: () -> Unit) {
    val command = ask.call?.command?.ifBlank { null }
    val body = ask.body?.joinToString("\n")?.ifBlank { null } ?: ask.detail?.ifBlank { null }
    ActionCard(
        title = ask.title ?: "Claude asks",
        text = listOfNotNull(ask.call?.description, ask.question).joinToString("\n").ifBlank { null },
        code = command ?: body,
        accent = Atlas.colors.warnText,
        backdrop = backdrop,
        maxHeight = maxHeight,
        onCancel = onCancel
    ) {
        for (choice in ask.choices.orEmpty()) {
            val needsText = choice.other && draft.isBlank()
            ChoiceRow(
                label = choice.label,
                hint = if (needsText) "Type your answer below first" else choice.desc?.ifBlank { null },
                number = choice.n?.ifBlank { null },
                checked = choice.checked,
                primary = choice.submit || (choice.i == 0 && !choice.other && choice.checked == null),
                enabled = !needsText
            ) { onPick(choice) }
        }
    }
}

@Composable
private fun ChoiceRow(label: String, hint: String?, number: String?, checked: Boolean?, primary: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val c = Atlas.colors
    val shape = RoundedCornerShape(16.dp)
    val ink = if (primary) c.onAccent else if (enabled) c.text else c.muted
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(if (primary) c.accent else c.text.copy(alpha = 0.07f))
            .border(1.dp, if (primary) Color.White.copy(alpha = 0.22f) else c.line, shape)
            .clickable(enabled = enabled, role = if (checked != null) Role.Checkbox else Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (checked != null) {
            val box = RoundedCornerShape(6.dp)
            Box(
                Modifier.size(20.dp).clip(box).background(if (checked) c.accent else Color.Transparent).border(1.dp, if (checked) c.accent else c.lineStrong, box),
                contentAlignment = Alignment.Center
            ) { if (checked) Icon(AtlasIcons.Check, "Selected", Modifier.size(14.dp), tint = c.onAccent) }
        } else if (number != null) {
            Text(number, style = Atlas.type.mono, color = ink.copy(alpha = 0.65f))
        }
        Column(Modifier.weight(1f)) {
            Text(label, style = Atlas.type.label, color = ink)
            if (hint != null) Text(hint, style = Atlas.type.caption, color = if (primary) ink.copy(alpha = 0.75f) else c.muted)
        }
    }
}

@Composable
private fun ActionCard(
    title: String,
    text: String?,
    code: String?,
    accent: Color,
    backdrop: Backdrop,
    maxHeight: Dp,
    onCancel: (() -> Unit)? = null,
    actions: @Composable ColumnScope.() -> Unit
) {
    val c = Atlas.colors
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .glass(backdrop, 28.dp, tint = c.surface.copy(alpha = 0.68f), blur = 22.dp, elevation = 20.dp)
            .verticalScroll(rememberScrollState())
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        Row(Modifier.padding(start = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            Icon(AtlasIcons.Alert, null, Modifier.size(17.dp), tint = accent)
            Text(title, style = Atlas.type.label, color = accent, modifier = Modifier.weight(1f))
            if (onCancel != null) PlainIconButton(AtlasIcons.Close, "Cancel this prompt", onCancel, Modifier.size(36.dp))
        }
        if (!text.isNullOrBlank()) Text(text.take(1200), style = Atlas.type.small, color = c.text, modifier = Modifier.padding(horizontal = 5.dp))
        if (!code.isNullOrBlank()) CodeBlock(code.take(2000), wrap = true)
        actions()
    }
}

@Composable
private fun SubagentSheet(client: NodeApiClient, sessionId: String, item: TranscriptItem, media: SessionMedia?, onDismiss: () -> Unit) {
    val transcript = rememberTranscript(client, sessionId, item.agentId)
    val list = rememberLazyListState()
    LoadOlderWhileScrolling(list, transcript)
    GlassSheet(subagentTitle(item), onDismiss) {
        // A sheet is composed at the overlay host, outside the chat screen's own provider.
        CompositionLocalProvider(LocalSessionMedia provides media) { LazyColumn(
            Modifier.fillMaxWidth().weight(1f, fill = false),
            state = list,
            reverseLayout = true,
            contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 10.dp, bottom = 22.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (transcript?.rows.isNullOrEmpty()) item {
                if (transcript?.loaded == true) Text("No messages yet", style = Atlas.type.small, color = Atlas.colors.muted, modifier = Modifier.padding(4.dp))
                else WorkingDots(color = Atlas.colors.muted)
            }
            transcriptRows(transcript, null)
        } }
    }
}
