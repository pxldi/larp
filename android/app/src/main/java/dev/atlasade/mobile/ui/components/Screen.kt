package dev.atlasade.mobile.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.atlasade.mobile.ui.glass.Backdrop
import dev.atlasade.mobile.ui.glass.backdropSource
import dev.atlasade.mobile.ui.glass.rememberBackdrop
import dev.atlasade.mobile.ui.theme.Atlas

/** A tab: a list that runs under the status bar and the tab bar, a large title that scrolls away, pinned glass actions. */
@Composable
fun TabScreen(
    bottomSpace: Dp,
    title: @Composable () -> Unit,
    actions: @Composable RowScope.(Backdrop) -> Unit = {},
    content: LazyListScope.() -> Unit
) {
    val backdrop = rememberBackdrop()
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val cutout = WindowInsets.displayCutout.asPaddingValues()
    val dir = LocalLayoutDirection.current
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().backdropSource(backdrop).atlasBackground()) {
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    start = 14.dp + cutout.calculateStartPadding(dir),
                    end = 14.dp + cutout.calculateEndPadding(dir),
                    top = status + 8.dp,
                    bottom = bottomSpace
                )
            ) {
                item(key = "title") {
                    Box(Modifier.heightIn(min = 56.dp).padding(start = 8.dp, end = 110.dp, bottom = 10.dp), contentAlignment = Alignment.CenterStart) { title() }
                }
                content()
            }
        }
        EdgeFade(status + 36.dp, top = true)
        Row(
            Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 8.dp, end = 14.dp + cutout.calculateEndPadding(dir)),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) { actions(backdrop) }
    }
}

@Composable
fun ScreenTitle(text: String) {
    Text(text, style = Atlas.type.screenTitle, color = Atlas.colors.text, modifier = Modifier.semantics { heading() })
}
