package dev.atlasade.mobile.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.atlasade.mobile.data.NodeMeshRepository
import kotlinx.coroutines.launch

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
    val snackbar = remember { SnackbarHostState() }
    var showNewSession by remember { mutableStateOf(false) }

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
                        snackbar.showSnackbar("Paired ${paired.size} Tailscale node${if (paired.size == 1) "" else "s"}")
                        nav.navigate("nodes") { launchSingleTop = true }
                    }
                    .onFailure { e ->
                        snackbar.showSnackbar("Pairing failed: ${e.message}")
                    }
            }
        }
    }

    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route ?: "inbox"
    val showBottomBar = route == "inbox" || route == "nodes" || route == "settings"

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            if (showBottomBar) {
                NavigationBar {
                    NavigationBarItem(
                        selected = route == "inbox",
                        onClick = { nav.navigate("inbox") { launchSingleTop = true; popUpTo("inbox") } },
                        icon = { Icon(Icons.Default.ChatBubbleOutline, contentDescription = "Sessions") },
                        label = { Text("Sessions") }
                    )
                    NavigationBarItem(
                        selected = route == "nodes",
                        onClick = { nav.navigate("nodes") { launchSingleTop = true; popUpTo("inbox") } },
                        icon = { Icon(Icons.Default.Dns, contentDescription = "Nodes") },
                        label = { Text("Nodes") }
                    )
                    NavigationBarItem(
                        selected = route == "settings",
                        onClick = { nav.navigate("settings") { launchSingleTop = true; popUpTo("inbox") } },
                        icon = { Icon(Icons.Default.Settings, contentDescription = "Settings") },
                        label = { Text("Settings") }
                    )
                }
            }
        }
    ) { padding ->
        NavHost(
            navController = nav,
            startDestination = "inbox",
            modifier = Modifier.padding(padding)
        ) {
            composable("inbox") {
                InboxScreen(
                    mesh = mesh,
                    onOpenSession = { id -> nav.navigate("chat/$id") },
                    onNewSession = { showNewSession = true },
                    onGoToNodes = { nav.navigate("nodes") }
                )
            }
            composable("nodes") {
                NodesScreen(mesh = mesh, snackbar = snackbar)
            }
            composable("settings") {
                SettingsScreen(mesh = mesh)
            }
            composable(
                route = "chat/{sessionId}",
                arguments = listOf(navArgument("sessionId") { type = NavType.StringType })
            ) { entry ->
                val sessionId = entry.arguments?.getString("sessionId") ?: return@composable
                ChatScreen(
                    mesh = mesh,
                    sessionId = sessionId,
                    onBack = { nav.popBackStack() }
                )
            }
        }
    }

    if (showNewSession) {
        NewSessionSheet(
            mesh = mesh,
            onDismiss = { showNewSession = false },
            onStarted = { sessionId ->
                showNewSession = false
                nav.navigate("chat/$sessionId")
            }
        )
    }
}
