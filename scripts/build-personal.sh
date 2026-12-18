#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/prepare-runtime.sh "$@"
mkdir -p bin/Personal
stage=$(mktemp -d ./bin/Personal/build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/OpenSkydive.app"
contents="$app/Contents"
res="$contents/Resources"
node=bin/node/node-v24.23.0-darwin-arm64/bin/node
license=$(dirname "$(dirname "$node")")/LICENSE
if [[ ! -f "$license" ]]; then echo "Use an official Node.js binary distribution with LICENSE." >&2; exit 1; fi
node -e 'require("node:sqlite"); if(process.arch!=="arm64") throw Error("Use arm64 Node.js")'
mkdir -p "$contents/MacOS" "$res/src" "$contents/Helpers"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O -whole-module-optimization native/*.swift native/Freefall/*.swift -o "$contents/MacOS/OpenSkydive"
cp native/Info.plist "$contents/"
plutil -replace CFBundleIdentifier -string io.github.aninstein.openskydive.personal "$contents/Info.plist"
plutil -replace LSUIElement -bool NO "$contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$contents/Info.plist"
plutil -replace CFBundleVersion -string 101 "$contents/Info.plist"
plutil -insert LSMinimumSystemVersion -string 14.0 "$contents/Info.plist"
plutil -replace NSMicrophoneUsageDescription -string '实时协作持续在本机听写，可暂停或退出。单次听写选用豆包时，停止录音后上传识别。' "$contents/Info.plist"
plutil -insert CFBundleIconFile -string AppIcon "$contents/Info.plist"
bash scripts/build-icons.sh "$res" "$stage"
cp "$node" "$contents/Helpers/node"
cp "$license" "$res/Node-LICENSE"
cp scripts/worker.mjs LICENSE NOTICE.md "$res/"
cp native/Freefall/LICENSE "$res/Freefall-LICENSE"
cp docs/EdgeGlow-LICENSE docs/Spacedive-LICENSE "$res/"
cp src/{actions,assistant,bridge,duplex,tutorial,web-task,intent,local,realtime,models,ollama,personal,routines,tasks,trace,vision,library,model-store,workspace,runtimes}.mjs "$res/src/"
cp src/{model-manager.mjs,catalog-sync.mjs,ollama-store.mjs,ollama-vision.json,model-catalog.mjs,model-catalog.json,weights.mjs,weights.json} "$res/src/"
mkdir "$res/runtime"
cp runtime/execute.py "$res/runtime/"
cp -Rc bin/payload market "$res/"
if [[ "$*" != *--lite* ]]; then cp -Rc bin/seed "$res/"
  node --input-type=module -e "import fs from 'node:fs';const m=JSON.parse(fs.readFileSync('bin/seed/manifests/registry.ollama.ai/library/qwen3-vl/4b-instruct'));fs.copyFileSync('bin/seed/blobs/'+m.layers.find(r=>r.mediaType.endsWith('.license')).digest.replace(':','-'),process.argv[1])" "$res/Qwen-LICENSE"
fi
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
"$contents/MacOS/OpenSkydive" --self-test
if [[ -d bin/OpenSkydive.app ]]; then mv bin/OpenSkydive.app "$stage/previous.app"; fi
if [[ "$*" == *--both* ]]; then
  cp -Rc "$app" "$stage/Lite.app"
  rm -rf "$stage/Lite.app/Contents/Resources/seed" "$stage/Lite.app/Contents/Resources/Qwen-LICENSE"
  codesign --force --deep --sign - "$stage/Lite.app"
  codesign --verify --deep --strict "$stage/Lite.app"
  mkdir -p "$stage/lite"
  mv "$stage/Lite.app" "$stage/lite/OpenSkydive.app"
  (cd "$stage/lite";zip -q -0 -y -r ../OpenSkydive-arm64-lite.zip OpenSkydive.app)
  mv "$stage/OpenSkydive-arm64-lite.zip" bin/
fi
mv "$app" bin/OpenSkydive.app
if [[ "$*" != *--no-zip* ]]; then
  name=OpenSkydive-arm64
  if [[ "$*" == *--lite* ]]; then name=$name-lite; fi
  (cd bin; zip -q -0 -y -r "Personal/$(basename "$stage")/$name.zip" OpenSkydive.app)
  mv "$stage/$name.zip" bin/
fi
