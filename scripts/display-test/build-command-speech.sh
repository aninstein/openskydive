#!/bin/bash
# Compile the native CLI sources with a test entry point in a temporary directory.
set -euo pipefail
cd "$(dirname "$0")/../.."
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
sed '/^@main$/d' native/Service.swift >"$build/Service.swift"
sources=()
for file in native/*.swift;do
  if [[ "$file" != native/Service.swift ]];then sources+=("$file");fi
done
xcrun swiftc -swift-version 5 -whole-module-optimization "${sources[@]}" native/Freefall/*.swift \
  "$build/Service.swift" scripts/display-test/"${2:-CommandSpeech}".swift \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info.plist -o "$1"
