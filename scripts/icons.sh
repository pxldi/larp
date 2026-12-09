#!/bin/sh
# The brand from its two sources, build/larp.svg (the icon) and build/wordmark.svg (the word, in currentColor).
# Run it after changing either and commit the results. build/larp.png (512 px) is the window's icon; install.sh
# copies build/icons/<n>.png into the hicolor theme. GitHub shows SVGs as images, where currentColor is black,
# so the README gets the wordmark in the app's two text colours.
set -eu
cd "$(dirname "$0")/.."
command -v rsvg-convert >/dev/null || { echo "icons.sh needs rsvg-convert (librsvg)" >&2; exit 1; }
mkdir -p build/icons
for n in 16 24 32 48 64 128 256 512; do
  rsvg-convert -w "$n" -h "$n" build/larp.svg -o "build/icons/$n.png"
done
cp build/icons/512.png build/larp.png
sed 's/currentColor/#ececef/' build/wordmark.svg > build/wordmark-dark.svg
sed 's/currentColor/#16171b/' build/wordmark.svg > build/wordmark-light.svg
