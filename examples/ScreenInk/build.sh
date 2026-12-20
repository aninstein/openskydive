#!/bin/bash
set -eu
cd "$(dirname "$0")"
out="${1:-../../bin/ScreenInk.app}/Contents"
mkdir -p "$out/MacOS" "$out/Resources"
xcrun swiftc -swift-version 6 -target "$(uname -m)-apple-macosx15.0" main.swift -o "$out/MacOS/ScreenInk"
cp ink.html "$out/Resources/"
cat > "$out/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>ScreenInk</string>
<key>CFBundleName</key><string>ScreenInk</string>
<key>CFBundleIdentifier</key><string>org.openskydive.ScreenInk</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>CFBundleDocumentTypes</key><array><dict>
<key>CFBundleTypeName</key><string>ScreenInk scene</string>
<key>CFBundleTypeExtensions</key><array><string>skyboard</string></array>
<key>CFBundleTypeRole</key><string>Viewer</string>
</dict></array>
</dict></plist>
PLIST
codesign --force --sign - "${out%/Contents}"
