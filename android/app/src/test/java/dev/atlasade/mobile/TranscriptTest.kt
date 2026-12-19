package dev.atlasade.mobile

import dev.atlasade.mobile.data.ChatRow
import dev.atlasade.mobile.data.Transcript
import dev.atlasade.mobile.net.NodeApiClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TranscriptTest {
    private fun say(vararg n: Int) = n.joinToString(",") { """{"k":"assistant","id":"m$it","at":"","text":"$it"}""" }
    private fun page(items: String, before: Long?, older: Boolean = false) = """{"t":"page","items":[$items],"before":$before,"older":$older}"""
    private fun Transcript.ids() = rows().map { (it as ChatRow.Message).item.id.removePrefix("m").toInt() }
    private fun transcript() = Transcript(NodeApiClient.json)

    @Test
    fun olderPagesGoOnTopAndLiveItemsBelow() {
        val t = transcript()
        assertEquals(false, t.apply(page(say(5, 6), 500)))
        t.apply("[${say(7)}]")
        assertEquals(true, t.apply(page(say(3, 4), 300, older = true)))
        assertEquals(listOf(3, 4, 5, 6, 7), t.ids())
        assertEquals(300L, t.before)
        t.apply(page(say(1, 2), null, older = true))
        assertNull(t.before)
        assertEquals((1..7).toList(), t.ids())
    }

    @Test
    fun aReconnectKeepsWhatIsLoadedWhenThePagesMeet() {
        val t = transcript()
        t.apply(page(say(5, 6), 500))
        t.apply(page(say(3, 4), 300, older = true))
        t.apply(page(say(6, 7, 8), 600))
        assertEquals((3..8).toList(), t.ids())
        assertEquals(300L, t.before)
        // This page reaches further back than what is loaded.
        t.apply(page(say(2, 3, 8, 9), 200))
        assertEquals((2..9).toList(), t.ids())
        assertEquals(200L, t.before)
    }

    @Test
    fun aReconnectAfterAGapStartsOver() {
        val t = transcript()
        t.apply(page(say(1, 2), null))
        t.apply(page(say(50, 51), 900))
        assertEquals(listOf(50, 51), t.ids())
        assertEquals(900L, t.before)
    }

    @Test
    fun aNodeWithoutPagingSendsEverythingAtOnce() {
        val t = transcript()
        t.apply("[${say(1, 2, 3)}]")
        t.apply("[${say(1, 2, 3, 4)}]")
        assertEquals((1..4).toList(), t.ids())
        assertNull(t.before)
    }

    @Test
    fun aSubagentShowsWhereItWasStarted() {
        val t = transcript()
        t.apply("""[{"k":"agent","id":"agent:a","agentId":"a","toolUseId":"c1","description":"Look","finished":false}]""")
        t.apply(page("""${say(1)},{"k":"tool","id":"c1","tool":"Agent"},{"k":"result","id":"c1","ok":true},${say(2)}""", null))
        t.apply("""[{"k":"agent","id":"agent:a","agentId":"a","toolUseId":"c1","description":"Look","finished":true}]""")
        val rows = t.rows()
        assertEquals(listOf("assistant:m1", "agent:a", "assistant:m2"), rows.map { it.key })
        assertTrue((rows[1] as ChatRow.Message).item.finished)
    }

    @Test
    fun anOutputWaitsForThePageWithItsCall() {
        val t = transcript()
        t.apply(page("""{"k":"result","id":"c1","ok":true,"text":"done"},${say(1)}""", 100))
        assertEquals(listOf("assistant:m1"), t.rows().map { it.key })
        t.apply(page("""{"k":"tool","id":"c1","tool":"Bash"}""", null, older = true))
        val run = t.rows().first() as ChatRow.Tools
        assertEquals("done", run.calls.single().result?.text)
    }
}
