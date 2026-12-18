package dev.atlasade.mobile.data

import dev.atlasade.mobile.model.Session

enum class SessionGroup(val label: String, val rank: Int) {
    ATTENTION("Needs you", 0),
    WAITING("Your turn", 1),
    HELD("Waiting on helpers", 2),
    WORKING("Working", 3),
    STOPPED("Stopped", 4)
}

enum class AlertKind {
    ATTENTION,
    WAITING
}

/**
 * Pure Kotlin mirror of `shared/session-mirror.mts` and `shared/held.mts`.
 * Keeps removed sessions from reappearing from stale late events and classifies session urgency.
 */
class SessionMirror {
    private val known = LinkedHashMap<String, Session>()
    private val gone = HashSet<String>()

    fun applySession(session: Session): Pair<Session?, Boolean> {
        if (gone.contains(session.id)) return null to false
        val prev = known.put(session.id, session)
        return prev to true
    }

    fun forget(id: String) {
        gone.add(id)
        known.remove(id)
    }

    fun snapshot(): Map<String, Session> = LinkedHashMap(known)

    fun sync(list: List<Session>, before: Map<String, Session>): List<String> {
        val listed = list.map { it.id }.toHashSet()
        val stale = before.keys.filter { !listed.contains(it) && known.containsKey(it) }
        for (id in stale) forget(id)
        for (s in list) {
            val now = known[s.id]
            if (!gone.contains(s.id) && (now == null || now === before[s.id])) {
                known[s.id] = s
            }
        }
        return stale
    }

    fun all(): List<Session> = known.values.toList()
    fun get(id: String): Session? = known[id]
}

object SessionUrgency {
    fun needsAttention(s: Session): Boolean {
        if (!s.running) return false
        return s.status == "attention" ||
            s.ask != null ||
            s.codexApproval != null ||
            s.ompDialog != null ||
            (s.asking?.gate != null && s.asking.answer == null && s.asking.leadDone)
    }

    fun groupOf(s: Session): SessionGroup {
        if (!s.running) return SessionGroup.STOPPED
        if (needsAttention(s)) return SessionGroup.ATTENTION
        if (s.status == "working") return SessionGroup.WORKING
        val waits = s.waitsOn
        if (s.status == "waiting" && waits != null && (waits.helpers > 0 || waits.agents > 0)) {
            return SessionGroup.HELD
        }
        return SessionGroup.WAITING
    }

    fun statusSummary(s: Session): String {
        val group = groupOf(s)
        return when (group) {
            SessionGroup.ATTENTION -> {
                s.ask?.title
                    ?: s.codexApproval?.title
                    ?: s.ompDialog?.title
                    ?: s.asking?.gate?.let { "Gate: $it" }
                    ?: "Needs you"
            }
            SessionGroup.HELD -> {
                val w = s.waitsOn
                val parts = buildList {
                    if ((w?.helpers ?: 0) > 0) add("${w!!.helpers} helper${if (w.helpers == 1) "" else "s"}")
                    if ((w?.agents ?: 0) > 0) add("${w!!.agents} agent${if (w.agents == 1) "" else "s"}")
                }
                if (parts.isEmpty()) "Waiting on background work" else "Waiting on ${parts.joinToString(" · ")}"
            }
            SessionGroup.WORKING -> {
                val activeTask = s.tasks?.firstOrNull { it.status == "in_progress" }
                activeTask?.activeForm ?: activeTask?.subject ?: "Working"
            }
            SessionGroup.WAITING -> "Your turn"
            SessionGroup.STOPPED -> "Stopped"
        }
    }

    /** Returns an alert kind when a session freshly transitions into ATTENTION or WAITING. */
    fun alertFor(prev: Session?, next: Session): AlertKind? {
        if (next.archived || !next.running) return null
        val prevGroup = prev?.let { groupOf(it) }
        val nextGroup = groupOf(next)
        if (nextGroup == SessionGroup.ATTENTION && prevGroup != SessionGroup.ATTENTION) {
            return AlertKind.ATTENTION
        }
        if (nextGroup == SessionGroup.WAITING && prevGroup != SessionGroup.WAITING && prev != null && !next.wake) {
            return AlertKind.WAITING
        }
        return null
    }
}
