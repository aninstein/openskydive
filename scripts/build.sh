#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bin
bash scripts/build-embed.sh
bash scripts/build-audio.sh
build=$(mktemp -d ./bin/build.XXXXXXXX)
trap 'rm -rf "$build"' EXIT
for arch in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -O -whole-module-optimization -target "$arch-apple-macosx14.0" native/*.swift native/Freefall/*.swift -o "$build/$arch"
done
app=bin/compat/OpenSkydive.app
mkdir -p "$app/Contents/MacOS"
cp native/Info.plist "$app/Contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$app/Contents/Info.plist"
plutil -insert CFBundleIconFile -string AppIcon "$app/Contents/Info.plist"
bash scripts/build-icons.sh "$app/Contents/Resources" "$build"
xcrun lipo -create "$build/arm64" "$build/x86_64" -output "$build/OpenSkydive"
mv "$build/OpenSkydive" "$app/Contents/MacOS/OpenSkydive"
/usr/bin/codesign --force --sign - "$app"
