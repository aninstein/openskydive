#!/bin/bash
# Opt-in macOS integration test. Temporarily brings one test window per display to the front.
set -euo pipefail
cd "$(dirname "$0")/../.."
dir=$(mktemp -d)
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  rm -rf "$dir"
}
trap cleanup EXIT
app="$dir/Fixture.app/Contents"
mkdir -p "$app/MacOS"
cat >"$app/Info.plist" <<'XML'
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Fixture</string>
<key>CFBundleIdentifier</key><string>test.opensky.fixture</string>
<key>CFBundleExecutable</key><string>Fixture</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
XML
xcrun swiftc scripts/display-test/Fixture.swift -o "$app/MacOS/Fixture"
"$app/MacOS/Fixture" >"$dir/hits" &
pid=$!
for _ in {1..50};do
  if grep -q '^ready ' "$dir/hits";then break;fi
  if ! kill -0 "$pid" 2>/dev/null;then cat "$dir/hits";exit 1;fi
  sleep 0.1
done
grep '^ready ' "$dir/hits"
sleep 1
if [[ -n "${NAVIGATION_TEST:-}" ]]; then
  node scripts/display-test/navigation.mjs "$dir/hits"
elif [[ -n "${KEY_TEST_BINARY:-}" ]]; then
  node scripts/display-test/keyboard.mjs "$dir/hits" "$KEY_TEST_BINARY"
else
  node scripts/display-test/verify.mjs "$dir/hits"
fi
