#!/bin/bash
# Opt-in test on macOS. Launches real apps and creates a new iTerm2 session.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "${COMMAND_HUMAN:-}" == 1 ]] || { echo 'Set COMMAND_HUMAN=1 for live microphone input'; exit 2; }
dir=$(mktemp -d)
parent=""
cleanup() {
  if [[ -n "$parent" ]]; then
    kill -INT "$parent" 2>/dev/null || true
    wait "$parent" || true
  fi
  rm -rf "$dir"
}
trap cleanup EXIT
xcrun swiftc scripts/display-test/ContinuousFloat.swift -o "$dir/probe"
bash scripts/display-test/voice-ready.sh '一次开麦四句，依次打开计算器、访达、改口打开 Chrome 和新建 iTerm2 会话进入下载目录。'
mkdir -p "$dir/Library/Caches"
for cache in dsh-spacedive dsh-openskydive; do
  if [[ -d "$HOME/Library/Caches/$cache" ]]; then
    ln -s "$HOME/Library/Caches/$cache" "$dir/Library/Caches/$cache"
  fi
done
echo -1 >"$dir/stage"; ln -s "$HOME/Downloads" "$dir/Downloads"
HOME="$dir" CFFIXED_USER_HOME="$dir" OPENSKYDIVE_NO_MEMORY=1 OPENSKYDIVE_NO_LOG=1 node scripts/display-test/continuous-float.mjs &
parent=$!
for _ in {1..60}; do
  child=$(pgrep -P "$parent" -f 'OpenSkydive --assistant --float' || true)
  if [[ -n "$child" ]];then break;fi
  sleep 0.1
done
[[ "$child" =~ ^[0-9]+$ ]]
sleep 1.4
"$dir/probe" "$child" "$dir/Library/Application Support/dsh-openskydive/tasks.json" "$dir/stage"
