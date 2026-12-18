package dev.atlasade.mobile.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

@Serializable
data class NodeCapabilities(
    val files: Boolean = false,
    val vcs: Boolean = false,
    val media: Boolean = false,
    val reviews: Boolean = false,
    val resources: Boolean = false,
    val respond: Boolean = false
)

@Serializable
data class NodeIdentity(
    val id: String,
    val name: String,
    val platform: String = "linux",
    val hostname: String = "",
    val tailscaleDns: String? = null,
    val tailscaleUser: String? = null,
    val version: String = "unknown",
    val startedAt: String = "",
    val capabilities: NodeCapabilities = NodeCapabilities()
)

@Serializable
data class RemotePeer(
    val dnsName: String = "",
    val hostName: String = "",
    val os: String = "unknown",
    val online: Boolean = false,
    val ips: List<String> = emptyList(),
    val self: Boolean = false,
    val userLogin: String? = null
)

@Serializable
data class PeersResponse(
    val peers: List<RemotePeer> = emptyList()
)

@Serializable
data class PairedClient(
    val id: String,
    val name: String,
    val createdAt: String = "",
    val lastSeenAt: String? = null,
    val userLogin: String? = null
)

@Serializable
data class PairClaimRequest(
    val code: String,
    val deviceName: String
)

@Serializable
data class PairClaimResponse(
    val token: String,
    val client: PairedClient,
    val node: NodeIdentity
)

@Serializable
data class StoredNode(
    val id: String,
    val name: String,
    val url: String,
    val token: String,
    val addedAt: String
)

enum class NodeStatus {
    ONLINE,
    CONNECTING,
    OFFLINE,
    AUTH_ERROR
}

data class NodeUiState(
    val id: String,
    val name: String,
    val url: String,
    val status: NodeStatus = NodeStatus.CONNECTING,
    val error: String? = null,
    val identity: NodeIdentity? = null,
    val resources: Resources? = null,
    val sessionCount: Int = 0,
    val runningCount: Int = 0
)

@Serializable
data class BundleNode(
    val url: String,
    val code: String,
    val nodeId: String,
    val name: String
)

sealed interface ParsedPairingInput {
    data class Single(val url: String, val code: String, val nodeId: String, val name: String) : ParsedPairingInput
    data class Bundle(val nodes: List<BundleNode>) : ParsedPairingInput
}

/**
 * Pure JVM validator & parser for Tailscale Serve URLs (*.ts.net over HTTPS)
 * and `atlas://pair` / `atlas://bundle` pairing URIs.
 */
object PairingUriParser {
    private val json = Json { ignoreUnknownKeys = true }

    fun isTailscaleUrl(raw: String): Boolean {
        val uri = runCatching { URI(raw.trim()) }.getOrNull() ?: return false
        if (uri.scheme?.lowercase() != "https") return false
        val host = uri.host?.trim()?.trimEnd('.')?.lowercase() ?: return false
        return host.endsWith(".ts.net") && host.split('.').size >= 3
    }

    fun normalizeTailscaleUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        require(isTailscaleUrl(trimmed)) {
            "Only Tailscale HTTPS URLs (https://<node>.<tailnet>.ts.net[:port]) are supported"
        }
        val uri = URI(trimmed)
        val host = uri.host.trim().trimEnd('.').lowercase()
        val port = if (uri.port > 0 && uri.port != 443) ":${uri.port}" else ""
        return "https://$host$port"
    }

    private fun parseQuery(query: String?): Map<String, String> {
        if (query.isNullOrBlank()) return emptyMap()
        return query.split('&').mapNotNull { part ->
            val idx = part.indexOf('=')
            if (idx <= 0) return@mapNotNull null
            val k = URLDecoder.decode(part.substring(0, idx), StandardCharsets.UTF_8.name())
            val v = URLDecoder.decode(part.substring(idx + 1), StandardCharsets.UTF_8.name())
            k to v
        }.toMap()
    }

    fun parse(rawInput: String): ParsedPairingInput? {
        val uri = runCatching { URI(rawInput.trim()) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() != "atlas") return null
        val params = parseQuery(uri.rawQuery)
        if (params["v"] != "1") return null

        return when (uri.host?.lowercase()) {
            "pair" -> {
                val url = params["url"]?.takeIf { isTailscaleUrl(it) }?.let { normalizeTailscaleUrl(it) } ?: return null
                val code = params["code"]?.trim()?.takeIf { it.isNotEmpty() } ?: return null
                val nodeId = params["nodeId"]?.trim()?.takeIf { it.isNotEmpty() } ?: return null
                val name = params["name"]?.trim()?.takeIf { it.isNotEmpty() } ?: return null
                ParsedPairingInput.Single(url = url, code = code, nodeId = nodeId, name = name)
            }
            "bundle" -> {
                val rawNodes = params["nodes"] ?: return null
                val decoded = runCatching { json.decodeFromString<List<BundleNode>>(rawNodes) }.getOrNull() ?: return null
                if (decoded.isEmpty()) return null
                val normalized = decoded.map { n ->
                    if (!isTailscaleUrl(n.url) || n.code.isBlank() || n.nodeId.isBlank() || n.name.isBlank()) return null
                    n.copy(url = normalizeTailscaleUrl(n.url), code = n.code.trim(), nodeId = n.nodeId.trim(), name = n.name.trim())
                }
                ParsedPairingInput.Bundle(normalized)
            }
            else -> null
        }
    }
}
