package dev.atlasade.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.atlasade.mobile.data.MdBlock
import dev.atlasade.mobile.data.ParsedText
import dev.atlasade.mobile.data.mediaIn
import dev.atlasade.mobile.ui.components.Hairline
import dev.atlasade.mobile.ui.media.MediaColumn
import dev.atlasade.mobile.ui.theme.Atlas
import dev.atlasade.mobile.ui.theme.GeistMono

@Composable
fun inlineMarkdown(text: String): AnnotatedString {
    val c = Atlas.colors
    return remember(text, c) {
        buildAnnotatedString {
            for (s in ParsedText.spans(text)) {
                val style = SpanStyle(
                    fontWeight = if (s.bold) FontWeight.SemiBold else null,
                    fontStyle = if (s.italic) FontStyle.Italic else null,
                    fontFamily = if (s.code) GeistMono else null,
                    fontFeatureSettings = if (s.code) "liga 0, calt 0" else null,
                    fontSize = if (s.code) 0.88.em else androidx.compose.ui.unit.TextUnit.Unspecified,
                    background = if (s.code) c.text.copy(alpha = 0.085f) else Color.Unspecified
                )
                // Thin spaces give inline code the small margin a background alone does not have.
                val shown = if (s.code) "\u2009${s.text}\u2009" else s.text
                // Only web links open: a model can write any scheme into a link.
                if (s.link != null && (s.link.startsWith("https://") || s.link.startsWith("http://"))) {
                    withLink(LinkAnnotation.Url(s.link, TextLinkStyles(SpanStyle(color = c.accent)))) { withStyle(style) { append(shown) } }
                } else {
                    withStyle(style) { append(shown) }
                }
            }
        }
    }
}

@Composable
fun MarkdownText(source: String, modifier: Modifier = Modifier, style: TextStyle = Atlas.type.body, color: Color = Atlas.colors.text, owner: String? = null) {
    val blocks = remember(source) { ParsedText.blocks(source) }
    val c = Atlas.colors
    Column(modifier) {
        blocks.forEachIndexed { i, b ->
            val gap = when {
                i == 0 -> 0.dp
                b is MdBlock.Heading -> 18.dp
                b is MdBlock.Item && blocks[i - 1] is MdBlock.Item -> 5.dp
                else -> 11.dp
            }
            Box(Modifier.padding(top = gap)) {
                when (b) {
                    is MdBlock.Paragraph -> inlineMarkdown(b.text).let { if (it.isNotBlank()) Text(it, style = style, color = color) }
                    is MdBlock.Heading -> Text(
                        inlineMarkdown(b.text),
                        style = style.copy(
                            fontSize = when (b.level) { 1 -> 19.sp; 2 -> 17.sp; else -> 15.5.sp },
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.01).em
                        ),
                        color = c.text
                    )
                    is MdBlock.Item -> Row(Modifier.padding(start = (4 + b.depth * 16).dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                        Text(b.marker ?: "•", style = style, color = c.muted)
                        Text(inlineMarkdown(b.text), style = style, color = color)
                    }
                    is MdBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.width(3.dp).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(c.lineStrong))
                        Text(inlineMarkdown(b.text), style = style, color = c.text2)
                    }
                    is MdBlock.Code -> CodeBlock(b.text)
                    is MdBlock.Table -> MarkdownTable(b.rows)
                    MdBlock.Rule -> Hairline()
                }
            }
            if (owner != null) {
                val media = remember(b, owner) {
                    when (b) {
                        is MdBlock.Paragraph -> mediaIn(b.text, owner)
                        is MdBlock.Heading -> mediaIn(b.text, owner)
                        is MdBlock.Item -> mediaIn(b.text, owner)
                        is MdBlock.Quote -> mediaIn(b.text, owner)
                        else -> emptyList()
                    }
                }
                MediaColumn(media, Modifier.padding(top = 10.dp))
            }
        }
    }
}

/** Code keeps its line breaks and scrolls sideways, unless it has to be readable whole ([wrap]). */
@Composable
fun CodeBlock(text: String, modifier: Modifier = Modifier, color: Color = Atlas.colors.text, wrap: Boolean = false) {
    val c = Atlas.colors
    val shape = RoundedCornerShape(14.dp)
    Box(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (c.dark) Color.Black.copy(alpha = 0.24f) else c.text.copy(alpha = 0.045f))
            .border(1.dp, c.line, shape)
            .then(if (wrap) Modifier else Modifier.horizontalScroll(rememberScrollState()))
            .padding(horizontal = 14.dp, vertical = 12.dp)
    ) {
        Text(text, style = Atlas.type.mono, color = color, softWrap = wrap)
    }
}

@Composable
private fun MarkdownTable(rows: List<List<String>>) {
    val c = Atlas.colors
    val shape = RoundedCornerShape(14.dp)
    val columns = rows.maxOf { it.size }
    Row(
        Modifier
            .clip(shape)
            .border(1.dp, c.line, shape)
            .horizontalScroll(rememberScrollState())
    ) {
        // Column by column, so every cell of a column is as wide as its widest one. Cells stay on one line to keep the rows level.
        for (x in 0 until columns) {
            Column(Modifier.width(IntrinsicSize.Max)) {
                rows.forEachIndexed { y, row ->
                    if (y > 0) Hairline()
                    Text(
                        inlineMarkdown(row.getOrElse(x) { "" }),
                        style = Atlas.type.small.copy(fontWeight = if (y == 0) FontWeight.Medium else FontWeight.Normal),
                        color = if (y == 0) c.text2 else c.text,
                        softWrap = false,
                        maxLines = 1,
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(if (y == 0) c.text.copy(alpha = 0.05f) else Color.Transparent)
                            .widthIn(min = 76.dp)
                            .padding(horizontal = 14.dp, vertical = 9.dp)
                    )
                }
            }
        }
    }
}
