package dev.atlasade.mobile.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** The Lucide icons (ISC, licence in assets/licenses) the app draws, the same set the desktop uses. */
object AtlasIcons {
    val ArrowLeft: ImageVector by lazy {
        lucide(
            "ArrowLeft",
            "m12 19-7-7 7-7",
            "M19 12H5"
        )
    }
    val ArrowUp: ImageVector by lazy {
        lucide(
            "ArrowUp",
            "m5 12 7-7 7 7",
            "M12 19V5"
        )
    }
    val ArrowDown: ImageVector by lazy {
        lucide(
            "ArrowDown",
            "M12 5v14",
            "m19 12-7 7-7-7"
        )
    }
    val Plus: ImageVector by lazy {
        lucide(
            "Plus",
            "M5 12h14",
            "M12 5v14"
        )
    }
    val Search: ImageVector by lazy {
        lucide(
            "Search",
            "m21 21-4.34-4.34",
            "M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0"
        )
    }
    val Refresh: ImageVector by lazy {
        lucide(
            "Refresh",
            "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
            "M21 3v5h-5",
            "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
            "M8 16H3v5"
        )
    }
    val Settings: ImageVector by lazy {
        lucide(
            "Settings",
            "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
            "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"
        )
    }
    val Server: ImageVector by lazy {
        lucide(
            "Server",
            "M4 2h16a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-4a2 2 0 0 1 2 -2z",
            "M4 14h16a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-4a2 2 0 0 1 2 -2z",
            "M6 6L6.01 6",
            "M6 18L6.01 18"
        )
    }
    val Sessions: ImageVector by lazy {
        lucide(
            "Sessions",
            "M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
            "M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"
        )
    }
    val Stop: ImageVector by lazy {
        lucide(
            "Stop",
            "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z"
        )
    }
    val Play: ImageVector by lazy {
        lucide(
            "Play",
            "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"
        )
    }
    val More: ImageVector by lazy {
        lucide(
            "More",
            "M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
            "M11 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0",
            "M11 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"
        )
    }
    val Image: ImageVector by lazy {
        lucide(
            "Image",
            "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z",
            "M7 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
            "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"
        )
    }
    val Folder: ImageVector by lazy {
        lucide(
            "Folder",
            "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
        )
    }
    val FolderGit: ImageVector by lazy {
        lucide(
            "FolderGit",
            "M18 19a5 5 0 0 1-5-5v8",
            "M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5",
            "M11 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
            "M18 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"
        )
    }
    val ChevronRight: ImageVector by lazy {
        lucide(
            "ChevronRight",
            "m9 18 6-6-6-6"
        )
    }
    val ChevronDown: ImageVector by lazy {
        lucide(
            "ChevronDown",
            "m6 9 6 6 6-6"
        )
    }
    val FolderUp: ImageVector by lazy {
        lucide(
            "FolderUp",
            "M14 9 9 4 4 9",
            "M20 20h-7a4 4 0 0 1-4-4V4"
        )
    }
    val Bot: ImageVector by lazy {
        lucide(
            "Bot",
            "M12 8V4H8",
            "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-8a2 2 0 0 1 2 -2z",
            "M2 14h2",
            "M20 14h2",
            "M15 13v2",
            "M9 13v2"
        )
    }
    val Check: ImageVector by lazy {
        lucide(
            "Check",
            "M20 6 9 17l-5-5"
        )
    }
    val Close: ImageVector by lazy {
        lucide(
            "Close",
            "M18 6 6 18",
            "m6 6 12 12"
        )
    }
    val Trash: ImageVector by lazy {
        lucide(
            "Trash",
            "M10 11v6",
            "M14 11v6",
            "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
            "M3 6h18",
            "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
        )
    }
    val Radar: ImageVector by lazy {
        lucide(
            "Radar",
            "M19.07 4.93A10 10 0 0 0 6.99 3.34",
            "M4 6h.01",
            "M2.29 9.62a10 10 0 1 0 19.02-1.27",
            "M16.24 7.76a6 6 0 1 0-8.01 8.91",
            "M12 18h.01",
            "M17.99 11.66a6 6 0 0 1-2.22 5.01",
            "M10 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0",
            "m13.41 10.59 5.66-5.66"
        )
    }
    val ShieldOff: ImageVector by lazy {
        lucide(
            "ShieldOff",
            "m2 2 20 20",
            "M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71",
            "M9.309 3.652A12.3 12.3 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a10 10 0 0 1-.08 1.264"
        )
    }
    val Alert: ImageVector by lazy {
        lucide(
            "Alert",
            "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0",
            "M12 8L12 12",
            "M12 16L12.01 16"
        )
    }
    val Archive: ImageVector by lazy {
        lucide(
            "Archive",
            "M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1 -1 1h-18a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1z",
            "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8",
            "M10 12h4"
        )
    }
    val Restart: ImageVector by lazy {
        lucide(
            "Restart",
            "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8",
            "M21 3v5h-5"
        )
    }
    val CircleStop: ImageVector by lazy {
        lucide(
            "CircleStop",
            "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0",
            "M10 9h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z"
        )
    }
    val Pause: ImageVector by lazy {
        lucide(
            "Pause",
            "M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z",
            "M6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z"
        )
    }

    private fun lucide(name: String, vararg paths: String): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            for (d in paths) {
                addPath(
                    pathData = addPathNodes(d),
                    stroke = SolidColor(Color.Black),
                    strokeLineWidth = 1.75f,
                    strokeLineCap = StrokeCap.Round,
                    strokeLineJoin = StrokeJoin.Round
                )
            }
        }.build()
}
