package dev.atlasade.mobile.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.atlasade.mobile.model.StoredNode
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class AppPrefs(
    val notifyAttention: Boolean = true,
    val notifyWaiting: Boolean = true,
    val backgroundService: Boolean = false,
    val themeMode: String = "system" // system | light | dark
)

/**
 * Stores paired Tailscale node tokens encrypted with a hardware-backed Android Keystore AES-256-GCM key.
 * Tokens never sit on disk in plaintext.
 */
class EncryptedNodeStore(context: Context) {
    private val prefs = context.getSharedPreferences("atlas_remote_vault", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        gen.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(1 + iv.size + ciphertext.size)
        combined[0] = iv.size.toByte()
        System.arraycopy(iv, 0, combined, 1, iv.size)
        System.arraycopy(ciphertext, 0, combined, 1 + iv.size, ciphertext.size)
        return Base64.encodeToString(combined, Base64.NO_WRAP)
    }

    private fun decrypt(encoded: String): String {
        val combined = Base64.decode(encoded, Base64.NO_WRAP)
        val ivLen = combined[0].toInt() and 0xFF
        val iv = combined.copyOfRange(1, 1 + ivLen)
        val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }

    fun loadNodes(): List<StoredNode> {
        val blob = prefs.getString(KEY_NODES, null) ?: return emptyList()
        return runCatching {
            json.decodeFromString<List<StoredNode>>(decrypt(blob))
        }.getOrDefault(emptyList())
    }

    fun saveNodes(nodes: List<StoredNode>) {
        val payload = json.encodeToString(nodes)
        prefs.edit().putString(KEY_NODES, encrypt(payload)).apply()
    }

    fun upsertNode(node: StoredNode): List<StoredNode> {
        val current = loadNodes().toMutableList()
        val idx = current.indexOfFirst { it.id == node.id || it.url == node.url }
        if (idx >= 0) current[idx] = node else current.add(node)
        saveNodes(current)
        return current
    }

    fun removeNode(id: String): List<StoredNode> {
        val next = loadNodes().filterNot { it.id == id }
        saveNodes(next)
        return next
    }

    fun loadPrefs(): AppPrefs = AppPrefs(
        notifyAttention = prefs.getBoolean("pref_notify_attention", true),
        notifyWaiting = prefs.getBoolean("pref_notify_waiting", true),
        backgroundService = prefs.getBoolean("pref_bg_service", false),
        themeMode = prefs.getString("pref_theme", "system") ?: "system"
    )

    fun savePrefs(next: AppPrefs) {
        prefs.edit()
            .putBoolean("pref_notify_attention", next.notifyAttention)
            .putBoolean("pref_notify_waiting", next.notifyWaiting)
            .putBoolean("pref_bg_service", next.backgroundService)
            .putString("pref_theme", next.themeMode)
            .apply()
    }

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "atlas_ade_node_tokens_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_NODES = "encrypted_nodes_v1"
    }
}
