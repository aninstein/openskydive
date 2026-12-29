#!/bin/bash
# Default test requires Accessibility only. FLOAT_MODEL_TEST=1 uses installed
# weights. Adding FLOAT_CONTROL_TEST=1 also brings Calculator to the front.
set -euo pipefail
cd "$(dirname "$0")/../.."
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
xcrun swiftc scripts/display-test/FloatingQuestion.swift -o "$dir/probe"
if [[ "${FLOAT_MODEL_TEST:-}" == 1 ]]; then
  mkdir -p "$dir/Library/Caches"
  for cache in dsh-spacedive dsh-openskydive; do
    if [[ -d "$HOME/Library/Caches/$cache" ]]; then
      ln -s "$HOME/Library/Caches/$cache" "$dir/Library/Caches/$cache"
    fi
  done
fi
HOME="$dir" CFFIXED_USER_HOME="$dir" node src/cli.mjs float &
parent=$!
for _ in {1..60}; do
  child=$(pgrep -P "$parent" -f 'OpenSkydive --assistant --float' || true)
  if [[ -n "$child" ]];then break;fi
  sleep 0.1
done
[[ "$child" =~ ^[0-9]+$ ]]
"$dir/probe" "$child" "$dir/Library/Application Support/dsh-openskydive/tasks.json"
node --input-type=module - "$dir/Library/Application Support/dsh-openskydive/tasks.json" <<'JS'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const tasks=JSON.parse(readFileSync(process.argv[2]))
const control=process.env.FLOAT_MODEL_TEST==='1' && process.env.FLOAT_CONTROL_TEST==='1'
assert.equal(tasks.length,control?4:3)
if(control){
  const app=tasks.find(x=>x.goal==='打开计算器')
  assert.equal(app?.mode,'control')
  assert.equal(app?.result,'opened')
  assert.equal(app?.completed,1)
  assert.equal(app.trace.filter(e=>e.phase==='act').length,1)
  console.log('Verified one Calculator activation')
}
for(const task of tasks){
  if(control && task.goal==='打开计算器')continue
  const host=process.env.FLOAT_MODEL_TEST==='1' && task.goal==='什么是二分查找？'
  assert.equal(task.result,host?'needs-host':'answered')
  assert.equal(task.textOnly,true)
  assert.equal(task.completed,0)
  assert.deepEqual(task.trace.map(x=>x.phase),['queued','start',host?'review':'done'])
}
console.log('Verified three native responses without desktop actions')
JS
