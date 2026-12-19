package dev.atlasade.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.model.NodeStatus
import dev.atlasade.mobile.ui.components.AtlasIcons
import dev.atlasade.mobile.ui.components.EdgeFade
import dev.atlasade.mobile.ui.components.GlassIconButton
import dev.atlasade.mobile.ui.components.GlassToasts
import dev.atlasade.mobile.ui.components.LocalOverlay
import dev.atlasade.mobile.ui.components.OverlayHost
import dev.atlasade.mobile.ui.components.OverlayState
import dev.atlasade.mobile.ui.components.atlasBackground
import dev.atlasade.mobile.ui.glass.Backdrop
import dev.atlasade.mobile.ui.glass.backdropSource
import dev.atlasade.mobile.ui.glass.glass
import dev.atlasade.mobile.ui.glass.rememberBackdrop
import dev.atlasade.mobile.ui.theme.Atlas
import kotlinx.coroutines.launch

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val TABS = listOf(
    Tab("inbox", "Sessions", AtlasIcons.Sessions),
    Tab("nodes", "Nodes", AtlasIcons.Server),
    Tab("settings", "Settings", AtlasIcons.Settings)
)
private val BAR_HEIGHT = 62.dp

@Composable
fun AtlasNavHost(
    mesh: NodeMeshRepository,
    pendingSessionId: String?,
    onSessionConsumed: () -> Unit,
    pendingPairUri: String?,
    onPairUriConsumed: () -> Unit
) {
    val nav = rememberNavController()
    val scope = rememberCoroutineScope()
    val toasts = remember { SnackbarHostState() }
    var showNewSession by remember { mutableStateOf(false) }
    var showPair by remember { mutableStateOf(false) }
    val nodes by mesh.nodes.collectAsState()

    fun openTab(route: String) = nav.navigate(route) {
        launchSingleTop = true
        popUpTo("inbox")
    }

    LaunchedEffect(pendingSessionId) {
        if (!pendingSessionId.isNullOrBlank()) {
            nav.navigate("chat/$pendingSessionId") { launchSingleTop = true }
            onSessionConsumed()
        }
    }

    LaunchedEffect(pendingPairUri) {
        if (!pendingPairUri.isNullOrBlank()) {
            val uri = pendingPairUri
            onPairUriConsumed()
            scope.launch {
                runCatching { mesh.pairFromUri(uri) }
                    .onSuccess { paired ->
                        openTab("nodes")
                        toasts.showSnackbar("Paired ${paired.size} Tailscale node${if (paired.size == 1) "" else "s"}")
                    }
                    .onFailure { e -> toasts.showSnackbar("Pairing failed: ${e.message}") }
            }
        }
    }

    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route ?: "inbox"
    val onTab = TABS.any { it.route == route }
    val navInset = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val bottomSpace = navInset + BAR_HEIGHT + 34.dp

    val screens = rememberBackdrop()
    val everything = rememberBackdrop()
    val overlay = remember(everything) { OverlayState(everything) }

    CompositionLocalProvider(LocalOverlay provides overlay) {
        Box(Modifier.fillMaxSize().atlasBackground()) {
            Box(
                Modifier
                    .fillMaxSize()
                    .backdropSource(everything)
                    // A screen reader must stay inside an open sheet.
                    .then(if (overlay.open) Modifier.clearAndSetSemantics {} else Modifier)
            ) {
                NavHost(
                    navController = nav,
                    startDestination = "inbox",
                    modifier = Modifier.fillMaxSize().backdropSource(screens),
                    enterTransition = { fadeIn(tween(220)) },
                    exitTransition = { fadeOut(tween(160)) },
                    popEnterTransition = { fadeIn(tween(220)) },
                    popExitTransition = { fadeOut(tween(160)) }
                ) {
                    composable("inbox") {
                        InboxScreen(
                            mesh = mesh,
                            bottomSpace = bottomSpace,
                            onOpenSession = { id -> nav.navigate("chat/$id") { launchSingleTop = true } },
                            onPairNode = { openTab("nodes"); showPair = true }
                        )
                    }
                    composable("nodes") {
                        NodesScreen(mesh = mesh, toasts = toasts, bottomSpace = bottomSpace, onPairNode = { showPair = true })
                    }
                    composable("settings") { SettingsScreen(mesh = mesh, bottomSpace = bottomSpace) }
                    composable(
                        route = "chat/{sessionId}",
                        arguments = listOf(navArgument("sessionId") { type = NavType.StringType }),
                        enterTransition = { slideInHorizontally(tween(300, easing = FastOutSlowInEasing)) { it / 3 } + fadeIn(tween(220)) },
                        popExitTransition = { slideOutHorizontally(tween(240, easing = FastOutSlowInEasing)) { it / 3 } + fadeOut(tween(180)) }
                    ) { entry ->
                        val sessionId = entry.arguments?.getString("sessionId") ?: return@composable
                        ChatScreen(mesh = mesh, toasts = toasts, sessionId = sessionId, onBack = { nav.popBackStack() })
                    }
                }

                AnimatedVisibility(
                    onTab,
                    Modifier.align(Alignment.BottomCenter),
                    enter = fadeIn(tween(220)) + slideInVertically { it / 2 },
                    exit = fadeOut(tween(140)) + slideOutVertically { it / 2 }
                ) {
                    Box(contentAlignment = Alignment.BottomCenter) {
                        EdgeFade(navInset + BAR_HEIGHT + 18.dp, top = false)
                        Row(
                            Modifier.navigationBarsPadding().padding(horizontal = 18.dp).padding(bottom = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            TabBar(route, screens, Modifier.weight(1f, fill = false), ::openTab)
                            val canStart = route == "inbox" && nodes.any { it.status == NodeStatus.ONLINE }
                            AnimatedVisibility(
                                canStart || route == "nodes",
                                enter = fadeIn() + scaleIn(initialScale = 0.6f),
                                exit = fadeOut(tween(90)) + scaleOut(targetScale = 0.6f)
                            ) {
                                GlassIconButton(
                                    icon = AtlasIcons.Plus,
                                    label = if (route == "nodes") "Pair node" else "New session",
                                    backdrop = screens,
                                    onClick = { if (route == "nodes") showPair = true else showNewSession = true },
                                    size = BAR_HEIGHT,
                                    accent = true
                                )
                            }
                        }
                    }
                }
            }

            OverlayHost(overlay)
            GlassToasts(
                toasts,
                everything,
                Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = if (onTab) BAR_HEIGHT + 16.dp else 120.dp)
            )
        }

        if (showNewSession) {
            NewSessionSheet(
                mesh = mesh,
                onDismiss = { showNewSession = false },
                onStarted = { sessionId -> nav.navigate("chat/$sessionId") }
            )
        }
        if (showPair) PairNodeSheet(mesh = mesh, toasts = toasts, onDismiss = { showPair = false })
    }
}

@Composable
private fun TabBar(route: String, backdrop: Backdrop, modifier: Modifier, onOpen: (String) -> Unit) {
    val c = Atlas.colors
    BoxWithConstraints(
        modifier
            .widthIn(max = 360.dp)
            .fillMaxWidth()
            .height(BAR_HEIGHT)
            .glass(backdrop, BAR_HEIGHT / 2, elevation = 18.dp)
            .padding(5.dp)
    ) {
        val w = maxWidth / TABS.size
        val index = TABS.indexOfFirst { it.route == route }.coerceAtLeast(0)
        val x by animateDpAsState(w * index, spring(dampingRatio = 0.74f, stiffness = 380f), label = "tab")
        Box(
            Modifier
                .offset(x = x)
                .width(w)
                .fillMaxHeight()
                .clip(CircleShape)
                .background(c.text.copy(alpha = if (c.dark) 0.11f else 0.07f))
                .border(1.dp, c.line, CircleShape)
        )
        Row(Modifier.fillMaxSize()) {
            for (tab in TABS) {
                val on = tab.route == route
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clip(CircleShape)
                        .selectable(on, role = Role.Tab) { if (!on) onOpen(tab.route) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)
                ) {
                    Icon(tab.icon, null, Modifier.size(21.dp), tint = if (on) c.accent else c.text2)
                    Text(tab.label, style = Atlas.type.caption.copy(fontSize = Atlas.type.caption.fontSize * 0.92f), color = if (on) c.text else c.text2, maxLines = 1)
                }
            }
        }
    }
}
