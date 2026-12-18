#!/usr/bin/env bash
# Install Atlas ADE for the current user.
#
# It also takes over an install from when LARP was called wusel (until 09.12.2026): it stops and disables the
# wusel unit and removes its CLI link, desktop entry and icon. `wusel-app` stays for one release, as a link to
# `larp-app`. The larp daemon moves wusel's folders on its first start (shared/migrate.mts) and resumes the
# sessions that were running when the wusel daemon stopped.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
repo=$PWD
bin=$HOME/.local/bin
apps=$HOME/.local/share/applications
icons=$HOME/.local/share/icons/hicolor
units=$HOME/.config/systemd/user

# The old app keeps its folders open, so they can only move once it has quit.
lock=${XDG_CONFIG_HOME:-$HOME/.config}/wusel/SingletonLock
if [ -L "$lock" ]; then
  owner=$(readlink "$lock")
  if [ "${owner%-*}" = "$(uname -n)" ] && kill -0 "${owner##*-}" 2>/dev/null; then
    echo "wusel is still running. Quit it, then run install.sh again." >&2
    exit 1
  fi
fi

npm install
npm run build

mkdir -p "$bin" "$apps" "$units"
ln -sf "$repo/bin/larp" "$bin/larp"
cat > "$bin/larp-app" <<LAUNCH
#!/bin/sh
exec "$repo/node_modules/.bin/electron" "$repo" "\$@"
LAUNCH
chmod +x "$bin/larp-app"
for n in 16 24 32 48 64 128 256 512; do
  mkdir -p "$icons/${n}x$n/apps"
  cp "build/icons/$n.png" "$icons/${n}x$n/apps/atlas-ade.png"
done
install -Dm644 build/larp.svg "$icons/scalable/apps/atlas-ade.svg"
# Keep the desktop ID so existing pins still match the running window.
cat > "$apps/larp.desktop" <<DESKTOP
[Desktop Entry]
Name=Atlas ADE
GenericName=Agentic Development Environment
Comment=Agent sessions that keep running
Exec=$bin/larp-app %U
Icon=atlas-ade
Type=Application
Categories=Development;
StartupWMClass=larp
DESKTOP
cp larp.service "$units/larp.service"

# From wusel. Stopping its daemon leaves its running sessions marked as running; the larp daemon resumes them.
if [ -e "$units/wusel.service" ] || systemctl --user cat wusel.service > /dev/null 2>&1; then
  systemctl --user stop wusel.service 2> /dev/null || true
  systemctl --user disable wusel.service 2> /dev/null || true
  rm -f "$units/wusel.service"
fi
# The CLI link pointed at bin/wusel, which is bin/larp now.
[ "$(readlink "$bin/wusel" 2> /dev/null)" = "$repo/bin/wusel" ] && rm -f "$bin/wusel"
if [ -e "$bin/wusel-app" ] || [ -L "$bin/wusel-app" ]; then
  rm -f "$bin/wusel-app"
  ln -s larp-app "$bin/wusel-app"
fi
rm -f "$apps/wusel.desktop" "$icons/512x512/apps/wusel.png"

systemctl --user daemon-reload
systemctl --user enable --now larp.service
command -v gtk-update-icon-cache > /dev/null && gtk-update-icon-cache -f -t "$icons" || true
command -v update-desktop-database > /dev/null && update-desktop-database "$apps" || true
echo "Atlas ADE installed: CLI 'larp', app 'larp-app', service larp.service"
