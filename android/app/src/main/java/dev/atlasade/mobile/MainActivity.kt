package dev.atlasade.mobile

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import dev.atlasade.mobile.ui.AtlasNavHost
import dev.atlasade.mobile.ui.theme.AtlasTheme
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
