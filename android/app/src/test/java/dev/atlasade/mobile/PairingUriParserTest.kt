package dev.atlasade.mobile

import dev.atlasade.mobile.model.PairingUriParser
import dev.atlasade.mobile.model.ParsedPairingInput
import org.junit.Assert.*
import org.junit.Test
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

class PairingUriParserTest {
    @Test
    fun validatesTailscaleHttpsUrlsOnly() {
        assertTrue(PairingUriParser.isTailscaleUrl("https://devbox.tail1234.ts.net:8443"))
        assertTrue(PairingUriParser.isTailscaleUrl("https://devbox.tail1234.ts.net"))
        assertFalse(PairingUriParser.isTailscaleUrl("http://devbox.tail1234.ts.net:8443"))
        assertFalse(PairingUriParser.isTailscaleUrl("https://100.64.0.1:8443"))
        assertFalse(PairingUriParser.isTailscaleUrl("https://example.com:8443"))
        assertEquals(
            "https://devbox.tail1234.ts.net",
            PairingUriParser.normalizeTailscaleUrl("https://DevBox.Tail1234.ts.net:443/")
        )
    }

    @Test
    fun parsesSinglePairUriAndRejectsNonTailscale() {
        val url = URLEncoder.encode("https://box.tail1234.ts.net:8443", StandardCharsets.UTF_8.name())
        val uri = "atlas://pair?v=1&url=$url&code=abc123&nodeId=node-1&name=Workstation"
        val parsed = PairingUriParser.parse(uri)
        assertTrue(parsed is ParsedPairingInput.Single)
        val single = parsed as ParsedPairingInput.Single
        assertEquals("https://box.tail1234.ts.net:8443", single.url)
        assertEquals("abc123", single.code)
        assertEquals("node-1", single.nodeId)
        assertEquals("Workstation", single.name)

        val evilUrl = URLEncoder.encode("https://evil.example.com", StandardCharsets.UTF_8.name())
        assertNull(PairingUriParser.parse("atlas://pair?v=1&url=$evilUrl&code=abc123&nodeId=node-1&name=Bad"))
    }

    @Test
    fun parsesMultiNodeBundleUri() {
        val nodesJson = """[{"url":"https://a.tail1234.ts.net:8443","code":"c1","nodeId":"id1","name":"Node A"},{"url":"https://b.tail1234.ts.net:8443","code":"c2","nodeId":"id2","name":"Node B"}]"""
        val enc = URLEncoder.encode(nodesJson, StandardCharsets.UTF_8.name())
        val parsed = PairingUriParser.parse("atlas://bundle?v=1&nodes=$enc")
        assertTrue(parsed is ParsedPairingInput.Bundle)
        assertEquals(2, (parsed as ParsedPairingInput.Bundle).nodes.size)
    }
}
