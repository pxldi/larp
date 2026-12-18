package dev.atlasade.mobile.net

import dev.atlasade.mobile.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

class ApiException(val statusCode: Int, message: String) : IOException(message)

class NodeApiClient(
    val baseUrl: String,
    val token: String,
    private val http: OkHttpClient = sharedOkHttpClient()
) {
    private val normalizedBase = PairingUriParser.normalizeTailscaleUrl(baseUrl)
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private fun enc(v: String): String = URLEncoder.encode(v, StandardCharsets.UTF_8.name())

    private fun reqBuilder(path: String): Request.Builder = Request.Builder()
        .url("$normalizedBase$path")
        .header("Authorization", "Bearer $token")
        .header("Accept", "application/json")

    private suspend fun executeJson(request: Request): String = withContext(Dispatchers.IO) {
        http.newCall(request).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                val msg = runCatching {
                    json.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
                }.getOrNull() ?: "HTTP ${res.code}"
                throw ApiException(res.code, msg)
            }
            raw
        }
    }

    private suspend inline fun <reified T> get(path: String): T {
        val raw = executeJson(reqBuilder(path).get().build())
        return json.decodeFromString(raw)
    }

    private suspend inline fun <reified T> post(path: String, bodyJson: String = "{}"): T {
        val raw = executeJson(reqBuilder(path).post(bodyJson.toRequestBody(jsonMedia)).build())
        return json.decodeFromString(raw)
    }

    private suspend fun postUnit(path: String, bodyJson: String = "{}") {
        executeJson(reqBuilder(path).post(bodyJson.toRequestBody(jsonMedia)).build())
    }

    private suspend inline fun <reified T> patch(path: String, bodyJson: String): T {
        val raw = executeJson(reqBuilder(path).patch(bodyJson.toRequestBody(jsonMedia)).build())
        return json.decodeFromString(raw)
    }

    private suspend fun deleteUnit(path: String) {
        executeJson(reqBuilder(path).delete().build())
    }

    suspend fun nodeInfo(): NodeIdentity = get("/node/info")
    suspend fun sessions(): List<Session> = get("/sessions")
    suspend fun projects(): List<Project> = get("/projects")
    suspend fun agents(): List<AgentInfo> = get("/agents")
    suspend fun noFolder(): NoFolderInfo = get("/folders/no-folder")
    suspend fun resources(): Resources = get("/resources")
    suspend fun peers(): List<RemotePeer> = get<PeersResponse>("/remote/peers").peers

    suspend fun accounts(dir: String? = null, key: String? = null): AccountChoice {
        val params = buildList {
            if (!dir.isNullOrBlank()) add("dir=${enc(dir)}")
            if (!key.isNullOrBlank()) add("key=${enc(key)}")
        }
        val qs = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        return get("/accounts$qs")
    }

    suspend fun browseFolder(path: String? = null): BrowseListing {
        val qs = if (path.isNullOrBlank()) "" else "?path=${enc(path)}"
        return get("/folders/browse$qs")
    }

    suspend fun checkBrief(req: StartRequest): CheckResult = post("/sessions/check", json.encodeToString(req))
    suspend fun startSession(req: StartRequest): Session = post("/sessions", json.encodeToString(req))
    suspend fun resumeSession(id: String): Session = post("/sessions/${enc(id)}/resume", "{}")
    suspend fun killSession(id: String) = postUnit("/sessions/${enc(id)}/kill")
    suspend fun restartSession(id: String): Session = post("/sessions/${enc(id)}/restart", "{}")
    suspend fun deleteSession(id: String, worktree: Boolean = false) =
        deleteUnit("/sessions/${enc(id)}${if (worktree) "?worktree=1" else ""}")

    suspend fun archiveSession(id: String, archived: Boolean, helpers: Boolean = false): Session =
        patch("/sessions/${enc(id)}", buildJsonObject { put("archived", archived); put("helpers", helpers) }.toString())

    suspend fun renameSession(id: String, name: String): Session =
        patch("/sessions/${enc(id)}", buildJsonObject { put("name", name) }.toString())

    suspend fun sendMessage(id: String, text: String, images: List<String> = emptyList(), queue: Boolean = false) {
        val payload = buildJsonObject {
            put("text", text)
            if (queue) put("queue", true)
            if (images.isNotEmpty()) {
                put("images", json.parseToJsonElement(json.encodeToString(images)))
            }
        }
        postUnit("/sessions/${enc(id)}/send", payload.toString())
    }

    suspend fun interrupt(id: String) = postUnit("/sessions/${enc(id)}/interrupt")

    /** Answer a waiting Claude Code / agy prompt card cleanly without opening a raw PTY. */
    suspend fun respondPrompt(id: String, choice: Int? = null, text: String? = null, cancel: Boolean = false) {
        val payload = buildJsonObject {
            if (cancel) put("cancel", true)
            if (choice != null) put("choice", choice)
            if (!text.isNullOrBlank()) put("text", text)
        }
        postUnit("/sessions/${enc(id)}/respond", payload.toString())
    }

    suspend fun approveCodex(sessionId: String, approvalId: String, decision: String) {
        val payload = buildJsonObject {
            put("id", approvalId)
            put("decision", decision)
        }
        postUnit("/sessions/${enc(sessionId)}/codex-approval", payload.toString())
    }

    suspend fun answerOmpDialog(sessionId: String, dialogId: String, answer: Any?) {
        val payload = buildJsonObject {
            put("id", dialogId)
            when (answer) {
                null -> put("answer", kotlinx.serialization.json.JsonNull)
                is Boolean -> put("answer", answer)
                is String -> put("answer", answer)
                else -> put("answer", answer.toString())
            }
        }
        postUnit("/sessions/${enc(sessionId)}/omp-dialog", payload.toString())
    }

    suspend fun openGate(sessionId: String, gate: String, words: String = "Approved from Android"): Session =
        post("/sessions/${enc(sessionId)}/open-gate", buildJsonObject { put("gate", gate); put("words", words) }.toString())

    suspend fun holdGate(sessionId: String, gate: String, words: String = "Held from Android"): Session =
        post("/sessions/${enc(sessionId)}/hold-gate", buildJsonObject { put("gate", gate); put("words", words) }.toString())

    suspend fun escalate(sessionId: String, action: String): Session =
        post("/sessions/${enc(sessionId)}/escalate", buildJsonObject { put("action", action) }.toString())

    /** Upload a photo/screenshot to this node's daemon and receive its daemon-local path. */
    suspend fun uploadImage(bytes: ByteArray, mime: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$normalizedBase/media")
            .header("Authorization", "Bearer $token")
            .post(bytes.toRequestBody(mime.toMediaType()))
            .build()
        val raw = executeJson(req)
        val obj = json.decodeFromString<JsonObject>(raw)
        obj["path"]?.jsonPrimitive?.content ?: throw IOException("Daemon did not return image path")
    }

    fun mediaUrl(sessionId: String, ref: String): String =
        "$normalizedBase/sessions/${enc(sessionId)}/media?ref=${enc(ref)}"

    fun openEventsWebSocket(listener: WebSocketListener): WebSocket {
        val wsUrl = normalizedBase.replaceFirst("https://", "wss://") + "/events"
        val req = Request.Builder()
            .url(wsUrl)
            .header("Authorization", "Bearer $token")
            .build()
        return http.newWebSocket(req, listener)
    }

    fun openTranscriptWebSocket(sessionId: String, agentId: String? = null, listener: WebSocketListener): WebSocket {
        val path = if (agentId.isNullOrBlank()) {
            "/sessions/${enc(sessionId)}/transcript"
        } else {
            "/sessions/${enc(sessionId)}/agents/${enc(agentId)}/transcript"
        }
        val wsUrl = normalizedBase.replaceFirst("https://", "wss://") + path
        val req = Request.Builder()
            .url(wsUrl)
            .header("Authorization", "Bearer $token")
            .build()
        return http.newWebSocket(req, listener)
    }

    /** Create an OkHttpClient authenticated for this specific node (used by Coil to load session images). */
    fun authenticatedHttpClient(): OkHttpClient = http.newBuilder()
        .addInterceptor { chain ->
            val req = chain.request().newBuilder()
                .header("Authorization", "Bearer $token")
                .build()
            chain.proceed(req)
        }
        .build()

    companion object {
        val json: Json = Json {
            ignoreUnknownKeys = true
            isLenient = true
            encodeDefaults = false
        }

        private val sharedClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .pingInterval(25, TimeUnit.SECONDS)
                .build()
        }

        fun sharedOkHttpClient(): OkHttpClient = sharedClient

        /** Claim a one-time pairing code over Tailscale Serve HTTPS to obtain a permanent device Bearer token. */
        suspend fun claimPairing(url: String, code: String, deviceName: String): PairClaimResponse =
            withContext(Dispatchers.IO) {
                val normalized = PairingUriParser.normalizeTailscaleUrl(url)
                val body = json.encodeToString(PairClaimRequest(code = code.trim(), deviceName = deviceName.trim().ifBlank { "Android" }))
                val req = Request.Builder()
                    .url("$normalized/remote/pair/claim")
                    .header("Accept", "application/json")
                    .post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()
                sharedClient.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    if (!res.isSuccessful) {
                        val msg = runCatching {
                            json.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
                        }.getOrNull() ?: "HTTP ${res.code}"
                        throw ApiException(res.code, msg)
                    }
                    json.decodeFromString(raw)
                }
            }
    }
}
