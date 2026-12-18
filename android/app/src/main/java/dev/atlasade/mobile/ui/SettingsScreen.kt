package dev.atlasade.mobile.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.service.AtlasMonitorService

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(mesh: NodeMeshRepository) {
    val prefs by mesh.prefs.collectAsState()
    val context = LocalContext.current

    val notifPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            mesh.updatePrefs(prefs.copy(backgroundService = true))
            AtlasMonitorService.start(context)
        }
    }

    Scaffold(
        topBar = { TopAppBar(title = { Text("Settings", fontWeight = FontWeight.SemiBold) }) }
    ) { padding ->
        Column(
            modifier = Modifier.padding(padding).fillMaxSize().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("ALERTS (TAILSCALE-ONLY)", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            SettingSwitchRow(
                title = "Background alerts service",
                subtitle = "Keeps lightweight WebSockets to your Tailscale nodes so approvals and turns notify immediately without any cloud server.",
                checked = prefs.backgroundService,
                onCheckedChange = { enabled ->
                    if (enabled) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        } else {
                            mesh.updatePrefs(prefs.copy(backgroundService = true))
                            AtlasMonitorService.start(context)
                        }
                    } else {
                        mesh.updatePrefs(prefs.copy(backgroundService = false))
                        AtlasMonitorService.stop(context)
                    }
                }
            )

            SettingSwitchRow(
                title = "Needs you alerts",
                subtitle = "Permission prompts, questions, Codex approvals, OMP dialogs, and helper gates.",
                checked = prefs.notifyAttention,
                onCheckedChange = { mesh.updatePrefs(prefs.copy(notifyAttention = it)) }
            )

            SettingSwitchRow(
                title = "Your turn alerts",
                subtitle = "Notify when an agent finishes its turn.",
                checked = prefs.notifyWaiting,
                onCheckedChange = { mesh.updatePrefs(prefs.copy(notifyWaiting = it)) }
            )

            HorizontalDivider()
            Text("APPEARANCE", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (mode in listOf("system", "light", "dark")) {
                    FilterChip(
                        selected = prefs.themeMode == mode,
                        onClick = { mesh.updatePrefs(prefs.copy(themeMode = mode)) },
                        label = { Text(mode.replaceFirstChar { it.uppercase() }) }
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
