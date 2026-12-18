package dev.atlasade.mobile

import android.app.Application
import dev.atlasade.mobile.data.EncryptedNodeStore
import dev.atlasade.mobile.data.NodeMeshRepository
import dev.atlasade.mobile.net.TailscaleVpnMonitor
import dev.atlasade.mobile.service.AtlasMonitorService

class AtlasApp : Application() {
    lateinit var store: EncryptedNodeStore
        private set
    lateinit var vpnMonitor: TailscaleVpnMonitor
        private set
    lateinit var mesh: NodeMeshRepository
        private set

    override fun onCreate() {
        super.onCreate()
        AtlasMonitorService.ensureChannels(this)
        store = EncryptedNodeStore(this)
        vpnMonitor = TailscaleVpnMonitor(this)
        mesh = NodeMeshRepository(store, vpnMonitor)
        mesh.start()
        if (store.loadPrefs().backgroundService) {
            runCatching { AtlasMonitorService.start(this) }
        }
    }
}
