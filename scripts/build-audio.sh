#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bin/compat
build=$(mktemp -d ./bin/audio.XXXXXXXX)
trap 'rm -rf "$build"' EXIT
for arch in arm64 x86_64; do
  xcrun swiftc -parse-as-library -swift-version 5 -O -target "$arch-apple-macosx14.0" scripts/audio.swift -o "$build/$arch"
done
xcrun lipo -create "$build/arm64" "$build/x86_64" -output "$build/openskydive-audio"
/usr/bin/codesign --force --sign - "$build/openskydive-audio"
mv "$build/openskydive-audio" bin/compat/
