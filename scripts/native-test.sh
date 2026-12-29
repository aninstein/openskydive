#!/bin/bash
# Isolated test executable. Never write a test build to bin/compat.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
xcrun swiftc -swift-version 5 -D OPENSKY_TESTS -whole-module-optimization \
    -target "$(uname -m)-apple-macosx14.0" native/*.swift native/Freefall/*.swift tests/NativeSelfTest.swift \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/Info.plist -o "$work/validation"
"$work/validation" --self-test "$@"
