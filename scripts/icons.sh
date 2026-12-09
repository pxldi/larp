#!/bin/sh
# The app icon in every size, from its one source: build/larp.svg. Run it after changing the SVG and commit the
# PNGs. build/larp.png (512 px) is the window's icon; install.sh copies build/icons/<n>.png into the hicolor theme.
set -eu
cd "$(dirname "$0")/.."
command -v rsvg-convert >/dev/null || { echo "icons.sh needs rsvg-convert (librsvg)" >&2; exit 1; }
mkdir -p build/icons
for n in 16 24 32 48 64 128 256 512; do
  rsvg-convert -w "$n" -h "$n" build/larp.svg -o "build/icons/$n.png"
done
cp build/icons/512.png build/larp.png
