#!/bin/bash
set -euo pipefail
res="$1"
tmp="$2"
mkdir -p "$res" "$tmp/AppIcon.iconset" "$tmp/Dark.iconset"
cp native/ScreenInk.html "$res/ScreenInk.html"
cp docs/EdgeGlow-LICENSE "$res/EdgeGlow-LICENSE"
node scripts/brand.mjs "$res/Brand" --app
xcrun swift scripts/personal-icon.swift "$tmp/AppIcon.iconset" "$res/Brand/light.svg"
xcrun swift scripts/personal-icon.swift "$tmp/Dark.iconset" "$res/Brand/dark.svg" --dark
iconutil -c icns "$tmp/AppIcon.iconset" -o "$res/AppIcon.icns"
iconutil -c icns "$tmp/Dark.iconset" -o "$res/Brand/Dark.icns"
