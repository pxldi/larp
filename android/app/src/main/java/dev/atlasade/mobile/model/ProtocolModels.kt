package dev.atlasade.mobile.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

@Serializable
data class PromptChoice(
    val i: Int,
    val label: String,
    val n: String? = null,
    val desc: String? = null,
    val checked: Boolean? = null,
    val other: Boolean = false,
    val submit: Boolean = false
)

@Serializable
data class PromptCall(
    val description: String? = null,
    val command: String = "",
    val agent: String? = null
)

@Serializable
data class PromptDeadline(
    val at: Long,
    val about: Boolean = false
)

@Serializable
data class PromptAsk(
    val title: String? = null,
    val question: String? = null,
    val detail: String? = null,
    val from: String? = null,
    val blocks: PromptDeadline? = null,
    val call: PromptCall? = null,
    val kind: String? = null,
    val options: List<String>? = null,
    val multi: Boolean = false,
    val choices: List<PromptChoice>? = null,
    val body: List<String>? = null
)

@Serializable
data class CodexApproval(
    val id: String,
    val title: String,
    val detail: String = "",
    val cwd: String? = null,
    val reason: String? = null
)

@Serializable
data class OmpDialogOption(
    val value: String,
    val label: String,
    val description: String? = null
)

@Serializable
data class OmpDialog(
    val id: String,
    val method: String = "confirm",
    val title: String = "Dialog",
    val message: String? = null,
    val options: List<String>? = null,
    val placeholder: String? = null,
    val approval: Boolean = false
)

@Serializable
data class AskingGate(
    val id: String,
    val question: String,
    val gate: String? = null,
    val at: String = "",
    val answer: String? = null,
    val leadDone: Boolean = false
)

@Serializable
data class TaskItem(
    val id: String = "",
    val subject: String = "",
    val activeForm: String? = null,
    val status: String = "pending"
)

@Serializable
data class WaitsOn(
    val helpers: Int = 0,
    val agents: Int = 0,
    val needs: List<String>? = null
)

@Serializable
data class SessionLive(
    val model: String = "",
    val modelName: String = "",
    val effort: String? = null,
    val context: Int = 0,
    val window: Int = 0
)

@Serializable
data class SessionLast(
    val text: String = "",
    val at: String = "",
    val recap: Boolean = false
)

@Serializable
data class Worktree(
    val path: String,
    val branch: String,
    val repo: String,
    val created: Boolean = false
)

@Serializable
data class Escalation(
    val state: String = "proposed",
    val to: String? = null,
    val why: String? = null
)

@Serializable
data class Session(
    val id: String,
    val key: String? = null,
    val name: String = "",
    val dir: String = "",
    val prompt: String? = null,
    val createdAt: String = "",
    val activeAt: String? = null,
    val status: String = "new",
    val statusAt: String? = null,
    val running: Boolean = false,
    val remote: String? = null,
    val worktree: Worktree? = null,
    val ask: PromptAsk? = null,
    val codexApproval: CodexApproval? = null,
    val ompDialog: OmpDialog? = null,
    val archived: Boolean = false,
    val live: SessionLive? = null,
    val agents: Int = 0,
    val waitsOn: WaitsOn? = null,
    val bgCommands: Int = 0,
    val wake: Boolean = false,
    val parent: String? = null,
    val last: SessionLast? = null,
    val tasks: List<TaskItem>? = null,
    val account: String? = null,
    val cwd: String? = null,
    val branch: String? = null,
    val project: String? = null,
    val agent: String? = null,
    val asking: AskingGate? = null,
    val escalation: Escalation? = null
)

/** A session paired with its owning Tailscale node in the Android UI. */
data class NodeSession(
    val nodeId: String,
    val nodeName: String,
    val session: Session
) {
    val displayTitle: String get() = session.key ?: session.name.ifBlank { session.dir.substringAfterLast('/') }
    val agentLabel: String get() = when (session.agent) {
        "codex" -> "Codex"
        "agy" -> "Antigravity"
        "omp" -> "Oh My Pi"
        else -> "Claude"
    }
}

@Serializable
data class TranscriptItem(
    val k: String,
    val id: String = "",
    val at: String = "",
    val text: String? = null,
    val images: List<String>? = null,
    val queued: Boolean = false,
    val model: String? = null,
    val name: String? = null,
    val tool: String? = null,
    val summary: String? = null,
    val args: JsonObject? = null,
    val ok: Boolean? = null,
    val ms: Long? = null,
    val agentId: String? = null,
    val toolUseId: String? = null,
    val type: String? = null,
    val description: String? = null,
    val background: Boolean = false,
    val finished: Boolean = false,
    val stopped: Boolean = false,
    val tools: Int = 0,
    val last: String? = null
)

@Serializable
data class Project(
    val id: String,
    val name: String,
    val color: String = "blue",
    val folders: List<String> = emptyList(),
    val order: Int = 0
)

@Serializable
data class AgentModelInfo(
    val id: String,
    val name: String,
    val efforts: List<String>? = null,
    val defaultEffort: String? = null,
    val isDefault: Boolean = false
)

@Serializable
data class AgentInfo(
    val kind: String,
    val name: String,
    val installed: Boolean = false,
    val models: List<AgentModelInfo> = emptyList()
)

@Serializable
data class Account(
    val id: String,
    val name: String,
    val provider: String = "claude"
)

@Serializable
data class AccountChoice(
    val accounts: List<Account> = emptyList(),
    val suggested: String = "default"
)

@Serializable
data class NoFolderInfo(
    val path: String = ""
)

@Serializable
data class BrowseEntry(
    val name: String,
    val path: String,
    val isGit: Boolean = false
)

@Serializable
data class BrowseListing(
    val path: String,
    val parent: String? = null,
    val home: String = "",
    val entries: List<BrowseEntry> = emptyList()
)

@Serializable
data class ResourceMemory(
    val used: Long,
    val total: Long
)

@Serializable
data class Resources(
    val cpu: Double? = null,
    val ram: ResourceMemory? = null,
    val gpu: Double? = null,
    val vram: ResourceMemory? = null
)

@Serializable
data class ClarifyQuestion(
    val question: String,
    val options: List<String> = emptyList()
)

@Serializable
data class CheckResult(
    val id: String,
    val questions: List<ClarifyQuestion> = emptyList(),
    val notes: List<String> = emptyList()
)

@Serializable
data class StartRequest(
    val dir: String,
    val agent: String? = null,
    val model: String? = null,
    val effort: String? = null,
    val account: String? = null,
    val key: String? = null,
    val name: String? = null,
    val prompt: String? = null,
    val worktree: Boolean? = null,
    val checked: String? = null
)

@Serializable
data class DaemonEventRaw(
    val type: String,
    val session: JsonElement? = null,
    val id: String? = null,
    val projects: List<Project>? = null,
    val event: JsonObject? = null
)
