#!/usr/bin/env bash
# Install wusel for this user: CLI, app launcher, desktop entry, systemd user service.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
repo=$PWD

npm install
npm run build

mkdir -p ~/.local/bin ~/.local/share/applications ~/.local/share/icons/hicolor/512x512/apps ~/.config/systemd/user
ln -sf "$repo/bin/wusel" ~/.local/bin/wusel
cat > ~/.local/bin/wusel-app <<LAUNCH
#!/bin/sh
exec "$repo/node_modules/.bin/electron" "$repo" "\$@"
LAUNCH
chmod +x ~/.local/bin/wusel-app
cp build/icon.png ~/.local/share/icons/hicolor/512x512/apps/wusel.png
cat > ~/.local/share/applications/wusel.desktop <<DESKTOP
[Desktop Entry]
Name=wusel
Comment=Claude Code sessions that keep running
Exec=$HOME/.local/bin/wusel-app %U
Icon=wusel
Type=Application
Categories=Development;
StartupWMClass=wusel
DESKTOP
cp wusel.service ~/.config/systemd/user/wusel.service
systemctl --user daemon-reload
systemctl --user enable --now wusel.service
echo "wusel installed: CLI 'wusel', app 'wusel-app', service wusel.service"
