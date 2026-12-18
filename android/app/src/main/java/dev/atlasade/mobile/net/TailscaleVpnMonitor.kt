package dev.atlasade.mobile.net

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

/**
 * Watches Android's ConnectivityManager for an active VPN interface (Tailscale).
 * Lets the mesh pause reconnect loops when Tailscale is disconnected and show a clear banner in the UI.
 */
class TailscaleVpnMonitor(context: Context) {
    private val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val activeVpnNetworks = ConcurrentHashMap.newKeySet<Network>()
    private val _vpnActive = MutableStateFlow(checkNow())
    val vpnActive: StateFlow<Boolean> = _vpnActive.asStateFlow()

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            activeVpnNetworks.add(network)
            _vpnActive.value = true
        }

        override fun onLost(network: Network) {
            activeVpnNetworks.remove(network)
            _vpnActive.value = activeVpnNetworks.isNotEmpty() || checkNow()
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                activeVpnNetworks.add(network)
            } else {
                activeVpnNetworks.remove(network)
            }
            _vpnActive.value = activeVpnNetworks.isNotEmpty() || checkNow()
        }
    }

    fun start() {
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_VPN)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        runCatching { cm.registerNetworkCallback(request, callback) }
        _vpnActive.value = checkNow()
    }

    fun stop() {
        runCatching { cm.unregisterNetworkCallback(callback) }
    }

    fun checkNow(): Boolean {
        if (activeVpnNetworks.isNotEmpty()) return true
        val active = cm.activeNetwork ?: return false
        return cm.getNetworkCapabilities(active)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
    }
}
