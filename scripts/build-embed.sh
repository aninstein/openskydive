#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bin/compat
build=$(mktemp -d ./bin/embedding.XXXXXXXX)
trap 'rm -rf "$build"' EXIT
for arch in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -O -target "$arch-apple-macosx14.0" scripts/embed.swift -o "$build/$arch"
done
xcrun lipo -create "$build/arm64" "$build/x86_64" -output "$build/openskydive-embed"
/usr/bin/codesign --force --sign - "$build/openskydive-embed"
mv "$build/openskydive-embed" bin/compat/
