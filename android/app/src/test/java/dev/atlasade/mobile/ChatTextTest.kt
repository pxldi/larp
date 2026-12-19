package dev.atlasade.mobile

import dev.atlasade.mobile.data.ChatRow
import dev.atlasade.mobile.data.MdBlock
import dev.atlasade.mobile.data.MdSpan
import dev.atlasade.mobile.data.attachedFile
import dev.atlasade.mobile.data.chatRows
import dev.atlasade.mobile.data.mediaIn
import dev.atlasade.mobile.data.parseInline
import dev.atlasade.mobile.data.parseMarkdown
import dev.atlasade.mobile.data.summarizeCalls
import dev.atlasade.mobile.model.TranscriptItem
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatTextTest {
    private fun refs(text: String) = mediaIn(text, "m").map { it.ref to it.video }

    @Test
    fun blocks() {
        val md = "# Title\nText\nmore\n\n- one\n  still one\n- two\n\n```ts\nconst a = 1\n```\n| A | B |\n|---|---|\n| 1 | 2 |\n> quote"
        assertEquals(
            listOf(
                MdBlock.Heading(1, "Title"),
                MdBlock.Paragraph("Text\nmore"),
                MdBlock.Item(0, null, "one\nstill one"),
                MdBlock.Item(0, null, "two"),
                MdBlock.Code("ts", "const a = 1"),
                MdBlock.Table(listOf(listOf("A", "B"), listOf("1", "2"))),
                MdBlock.Quote("quote")
            ),
            parseMarkdown(md)
        )
        assertEquals(listOf(MdBlock.Code("", "still open")), parseMarkdown("```\nstill open"))
    }

    @Test
    fun spans() {
        assertEquals(
            listOf(MdSpan("a "), MdSpan("b", bold = true), MdSpan(" "), MdSpan("c_d", code = true), MdSpan(" "), MdSpan("e", link = "https://x.y")),
            parseInline("a **b** `c_d` [e](https://x.y)")
        )
        assertEquals(listOf(MdSpan("snake_case_name 2 * 3 * 4")), parseInline("snake_case_name 2 * 3 * 4"))
        // A picture of the session is drawn as one; a picture from the web is only a link.
        assertEquals(emptyList<MdSpan>(), parseInline("![Arena](/tmp/a.png)"))
        assertEquals(listOf(MdSpan("Arena", link = "https://x.y/a.png")), parseInline("![Arena](https://x.y/a.png)"))
    }

    @Test
    fun mediaPaths() {
        assertEquals(listOf("/tmp/a.png" to false), refs("See ![x](/tmp/a.png) and `/tmp/a.png`."))
        assertEquals(listOf("out/clip.mp4" to true, "~/b.GIF" to false), refs("[clip](out/clip.mp4) or ~/b.GIF"))
        assertEquals(listOf("/tmp/a.webp" to false), refs("file:///tmp/a.webp"))
        assertEquals(emptyList<Any>(), refs("https://x.y/a.png a.png.txt icon.pngs"))
    }

    @Test
    fun attachedFiles() {
        fun call(tool: String, path: String) = dev.atlasade.mobile.data.ToolCall(TranscriptItem("tool", "t", tool = tool, args = buildJsonObject { put("path", path) }), null)
        assertEquals("/tmp/a.mp4", call("mcp__larp__attach_result", "/tmp/a.mp4").attachedFile()?.ref)
        assertNull(call("mcp__larp__attach_result", "/tmp/a.pdf").attachedFile())
        assertNull(call("Read", "/tmp/a.png").attachedFile())
    }

    @Test
    fun runsAndNotes() {
        fun tool(id: String, name: String, file: String? = null) =
            TranscriptItem("tool", id, tool = name, args = buildJsonObject { if (file != null) put("file_path", file) })
        val rows = chatRows(
            listOf(
                tool("1", "Read", "src/a.ts"), TranscriptItem("result", "1", ok = true), tool("2", "Bash"), tool("3", "Bash"),
                TranscriptItem("user", "u1", text = "<task-notification><summary>Bench finished</summary><result>ok</result></task-notification>"),
                TranscriptItem("user", "u2", text = "/model opus"),
                TranscriptItem("user", "u3", text = "Go on")
            )
        )
        assertEquals("Read a.ts, ran 2 commands", summarizeCalls((rows[0] as ChatRow.Tools).calls))
        assertEquals(ChatRow.Note("Bench finished", "ok", "user:u1"), rows[1])
        assertEquals("Model → opus", (rows[2] as ChatRow.Note).label)
        assertEquals("Go on", (rows[3] as ChatRow.Message).item.text)
    }
}
