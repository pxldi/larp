package dev.atlasade.mobile.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.service.AtlasMonitorService
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.components.PanelColumn
import dev.atlasade.mobile.ui.components.ScreenTitle
import dev.atlasade.mobile.ui.components.SectionLabel
import dev.atlasade.mobile.ui.components.Segmented
import dev.atlasade.mobile.ui.components.SwitchRow
import dev.atlasade.mobile.ui.components.TabScreen
import dev.atlasade.mobile.ui.theme.Atlas

private val THEMES = listOf("system", "light", "dark")

@Composable
fun SettingsScreen(mesh: NodeMeshRepository, bottomSpace: Dp) {
    val prefs by mesh.prefs.collectAsState()
    val context = LocalContext.current
    val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName

    fun startService() {
        mesh.updatePrefs(prefs.copy(backgroundService = true))
        AtlasMonitorService.start(context)
    }
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startService()
    }

    TabScreen(bottomSpace = bottomSpace, title = { ScreenTitle("Settings") }) {
        item {
            SectionLabel("Appearance", Modifier.padding(top = 0.dp))
            PanelColumn {
                Column(Modifier.padding(12.dp)) {
                    Segmented(
                        THEMES.map { it.replaceFirstChar(Char::uppercase) },
                        THEMES.indexOf(prefs.themeMode).coerceAtLeast(0),
                        { mesh.updatePrefs(prefs.copy(themeMode = THEMES[it])) }
                    )
                }
            }
        }
        item {
            SectionLabel("Notifications")
            PanelColumn {
                SwitchRow(
                    "Alerts in the background",
                    "Keeps a connection to your nodes open while the app is closed. Nothing goes through a cloud server.",
                    prefs.backgroundService
                ) { on ->
                    when {
                        !on -> {
                            mesh.updatePrefs(prefs.copy(backgroundService = false))
                            AtlasMonitorService.stop(context)
                        }
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                        else -> startService()
                    }
                }
                Hairline(inset = 18.dp)
                SwitchRow("Needs you", "Permission prompts, questions, approvals and helper gates.", prefs.notifyAttention) {
                    mesh.updatePrefs(prefs.copy(notifyAttention = it))
                }
                Hairline(inset = 18.dp)
                SwitchRow("Your turn", "An agent has finished its turn.", prefs.notifyWaiting) {
                    mesh.updatePrefs(prefs.copy(notifyWaiting = it))
                }
            }
        }
        item {
            Text(
                "Atlas ADE $version",
                style = Atlas.type.caption,
                color = Atlas.colors.muted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 26.dp)
            )
        }
    }
}
