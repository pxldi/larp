package dev.atlasade.mobile

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import dev.atlasade.mobile.ui.AtlasNavHost
import dev.atlasade.mobile.ui.theme.AtlasTheme
import dev.atlasade.mobile.ui.theme.isAtlasDark
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    private val pendingSessionId = MutableStateFlow<String?>(null)
    private val pendingPairUri = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        consumeIntent(intent)

        val app = application as AtlasApp
        setContent {
            val prefs by app.mesh.prefs.collectAsState()
            val openSession by pendingSessionId.collectAsState()
            val pairUri by pendingPairUri.collectAsState()
            // The status bar icons follow the theme picked in the app, which can differ from the system's.
            val dark = isAtlasDark(prefs.themeMode)
            DisposableEffect(dark) {
                val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }
                enableEdgeToEdge(bars, bars)
                onDispose {}
            }
            AtlasTheme(themeMode = prefs.themeMode) {
                AtlasNavHost(
                    mesh = app.mesh,
                    pendingSessionId = openSession,
                    onSessionConsumed = { pendingSessionId.value = null },
                    pendingPairUri = pairUri,
                    onPairUriConsumed = { pendingPairUri.value = null }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        consumeIntent(intent)
    }

    private fun consumeIntent(intent: Intent?) {
        if (intent == null) return
        intent.getStringExtra(EXTRA_SESSION_ID)?.takeIf { it.isNotBlank() }?.let {
            pendingSessionId.value = it
        }
        val data = intent.dataString
        if (!data.isNullOrBlank() && data.startsWith("atlas://")) {
            pendingPairUri.value = data
        }
    }

    companion object {
        const val EXTRA_SESSION_ID = "atlas_session_id"
    }
}
