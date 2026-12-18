package dev.atlasade.mobile

import dev.atlasade.mobile.data.AlertKind
import dev.atlasade.mobile.data.SessionGroup
import dev.atlasade.mobile.data.SessionMirror
import dev.atlasade.mobile.data.SessionUrgency
import dev.atlasade.mobile.model.PromptAsk
import dev.atlasade.mobile.model.Session
import org.junit.Assert.*
import org.junit.Test

class SessionMirrorTest {
    private fun session(
        id: String = "s1",
        status: String = "working",
        running: Boolean = true,
        ask: PromptAsk? = null,
        wake: Boolean = false
    ) = Session(id = id, name = "Test", dir = "/srv/repo", status = status, running = running, ask = ask, wake = wake)

    @Test
    fun forgottenSessionNeverReappearsFromStaleEvents() {
        val mirror = SessionMirror()
        val s1 = session("s1")
        assertTrue(mirror.applySession(s1).second)
        mirror.forget("s1")
        assertFalse(mirror.applySession(s1).second)
        assertTrue(mirror.all().isEmpty())
    }

    @Test
    fun classifiesUrgencyAndFiresTransitionAlerts() {
        val working = session(status = "working")
        val attention = session(status = "attention", ask = PromptAsk(title = "Bash command", question = "Allow?"))
        val waiting = session(status = "waiting")
        val wakeWaiting = session(status = "waiting", wake = true)

        assertEquals(SessionGroup.WORKING, SessionUrgency.groupOf(working))
        assertEquals(SessionGroup.ATTENTION, SessionUrgency.groupOf(attention))
        assertEquals(SessionGroup.WAITING, SessionUrgency.groupOf(waiting))

        assertEquals(AlertKind.ATTENTION, SessionUrgency.alertFor(working, attention))
        assertNull(SessionUrgency.alertFor(attention, attention))
        assertEquals(AlertKind.WAITING, SessionUrgency.alertFor(working, waiting))
        assertNull(SessionUrgency.alertFor(working, wakeWaiting))
    }
}
