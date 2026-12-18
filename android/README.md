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

## Building
Open `android/` in Android Studio (JDK 17, Android SDK 35), or build from the command line with Gradle:
```sh
cd android
./gradlew assembleDebug testDebugUnitTest
```
