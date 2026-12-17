#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bin/Personal
stage=$(mktemp -d ./bin/Personal/build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/OpenSkydive.app"
contents="$app/Contents"
res="$contents/Resources"
node=$(node -p 'process.execPath')
license=$(dirname "$(dirname "$node")")/LICENSE
if [[ ! -f "$license" ]]; then echo "Use an official Node.js binary distribution with LICENSE." >&2; exit 1; fi
node -e 'require("node:sqlite"); if(process.arch!=="arm64") throw Error("Use arm64 Node.js")'
mkdir -p "$contents/MacOS" "$res/src" "$contents/Helpers" "$stage/AppIcon.iconset"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O -whole-module-optimization native/*.swift native/Freefall/*.swift -o "$contents/MacOS/OpenSkydive"
cp native/Info.plist "$contents/"
plutil -replace CFBundleIdentifier -string io.github.aninstein.openskydive.personal "$contents/Info.plist"
plutil -replace NSMicrophoneUsageDescription -string '只在主动点击时收音。选用豆包时，停止录音后上传识别。' "$contents/Info.plist"
plutil -insert CFBundleIconFile -string AppIcon "$contents/Info.plist"
xcrun swift scripts/personal-icon.swift "$stage/AppIcon.iconset"
iconutil -c icns "$stage/AppIcon.iconset" -o "$res/AppIcon.icns"
cp "$node" "$contents/Helpers/node"
cp "$license" "$res/Node-LICENSE"
cp scripts/worker.mjs LICENSE NOTICE.md "$res/"
cp native/Freefall/LICENSE "$res/Freefall-LICENSE"
cp docs/Spacedive-LICENSE "$res/"
cp src/{actions,assistant,bridge,intent,local,models,ollama,personal,routines,tasks,trace,vision}.mjs "$res/src/"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
if [[ -d bin/Personal/OpenSkydive.app ]]; then mv bin/Personal/OpenSkydive.app "$stage/previous.app"; fi
ditto "$app" bin/Personal/OpenSkydive.app
codesign --verify --deep --strict bin/Personal/OpenSkydive.app
ditto -c -k --keepParent "$app" bin/OpenSkydive-mac-arm64.zip
