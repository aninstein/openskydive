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
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleName</key><string>Fixture</string>
<key>CFBundleIdentifier</key><string>test.opensky.fixture</string>
<key>CFBundleExecutable</key><string>Fixture</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
XML
xcrun swiftc scripts/display-test/Fixture.swift -o "$app/MacOS/Fixture"
if [[ "${COMMAND_HUMAN:-}" == 1 && -n "${COMMAND_SPEECH_BINARY:-}" ]]; then
  if [[ "${COMMAND_STOP_ONLY:-}" == 1 ]]; then
    bash scripts/display-test/voice-ready.sh '任务运行时请先移动鼠标、按几下 Shift，再等绿色提示说「停止」。'
  elif [[ "${COMMAND_CHAIN_ONLY:-}" == 1 ]]; then
    bash scripts/display-test/voice-ready.sh '点击保存，然后点击设置，最后打开下载页。'
  else
    bash scripts/display-test/voice-ready.sh $'第一句  取消当前任务。\n第二句  先点击保存，然后点击设置，最后打开下载内容。'
  fi
fi
if [[ "${HOST_PLAN_TEST:-}" == 1 ]]; then export TEACH_TEST=1; fi
FIXTURE_SIGNAL="$dir/input" "$app/MacOS/Fixture" >"$dir/hits" &
pid=$!
attempts=50
if [[ -n "${COMMAND_SPEECH_BINARY:-}" ]];then attempts=450;fi
for ((n=0;n<attempts;n++));do
  if grep -q '^ready ' "$dir/hits";then break;fi
  if ! kill -0 "$pid" 2>/dev/null;then cat "$dir/hits";exit 1;fi
  sleep 0.1
done
if ! grep '^ready ' "$dir/hits";then
  echo 'Test fixture did not acquire focus. No microphone opened.' >&2
  exit 1
fi
if [[ "${DELAY_FOCUS_TEST:-}" == 1 ]];then grep '^restored fixture focus' "$dir/hits";fi
sleep 1
if [[ "${HOST_PLAN_TEST:-}" == 1 ]]; then
  node scripts/display-test/host-plan.mjs "$dir/hits"
  exit
fi
if [[ "${MEDIA_TEST:-}" == 1 ]]; then
  node scripts/display-test/live-media.mjs "$dir/hits"
elif [[ "${SESSION_TEST:-}" == cli || "${SESSION_TEST:-}" == mcp ]]; then
  node scripts/display-test/session.mjs "$dir/hits"
elif [[ -n "${NAVIGATION_TEST:-}" ]]; then
  node scripts/display-test/navigation.mjs "$dir/hits"
elif [[ "${PAGE_TEST:-}" == 1 && -n "${KEY_TEST_BINARY:-}" ]]; then
  node scripts/display-test/page.mjs "$dir/hits" "$KEY_TEST_BINARY"
elif [[ -n "${KEY_TEST_BINARY:-}" ]]; then
  node scripts/display-test/keyboard.mjs "$dir/hits" "$KEY_TEST_BINARY"
else
  node scripts/display-test/verify.mjs "$dir/hits"
fi
