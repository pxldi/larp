# Atlas ADE Android (Tailscale-Only)

Native Android client (Kotlin + Jetpack Compose + Material 3) connecting directly to your Atlas ADE daemons over **Tailscale Serve** (`https://<node>.<tailnet>.ts.net:8443`).

## Security & Networking
- **Strictly Tailscale-only**: `network_security_config.xml` disables cleartext HTTP completely, and `PairingUriParser` accepts only `https://*.ts.net` endpoints.
- **No cloud relay / no Firebase**: Connections go directly from your phone over Tailscale WireGuard to each paired node's daemon, authenticated with hardware-backed Android Keystore AES-256-GCM encrypted Bearer tokens + Tailscale Serve identity headers (`Tailscale-User-Login`).
- **Real-time alerts**: Enable **Settings → Background alerts service** to run a lightweight Foreground Service holding `/events` WebSockets across all paired nodes.

## Setup & Pairing
1. On each Linux/macOS/Windows machine running Atlas ADE over Tailscale:
   ```sh
   larp remote enable
   larp remote pair
   ```
   Or open **Settings → Remote & Nodes** in the Atlas ADE desktop app (and click **Android bundle** to pair all your connected nodes at once).
2. Connect Tailscale on your Android phone.
3. Open **Atlas ADE** on Android → **Nodes** → **+** → paste the `atlas://pair?...` or `atlas://bundle?...` URI (or tap/scan the link directly — `MainActivity` handles `atlas://` deep links).

## Look
The app follows the desktop's design tokens (`src/renderer/src/styles.css`), with Geist and Lucide icons. Bars, sheets and the composer are glass: `ui/glass/Glass.kt` redraws the content under them with a blur and a lens shader on Android 13+, with the blur alone on Android 12, and as solid surfaces below that. Content that scrolls uses `Modifier.panel`, which has no blur.

## Chat
- A chat opens with the newest page (`/sessions/:id/transcript?page=120`) and asks for older pages while you scroll up. A node from before paging sends everything at once, and the app shows that too.
- Pictures, GIFs and clips that a message names or carries load from the node over `GET /sessions/:id/media`. Clips stream in byte ranges. Pictures from the web stay links.

## Building
Open `android/` in Android Studio (JDK 17, Android SDK 35), or build from the command line with Gradle:
```sh
cd android
./gradlew assembleDebug testDebugUnitTest
```

For a phone, install the release build. It is minified and scrolls better than a debug build:
```sh
./gradlew assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```
It is signed with this computer's debug key (`~/.android/debug.keystore`), so it updates an installed debug build from the same computer and keeps the paired nodes. A build from another computer has another key, and Android then asks you to uninstall first.
