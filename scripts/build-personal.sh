#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/prepare-runtime.sh "$@"
mkdir -p bin/Personal
stage=$(mktemp -d ./bin/Personal/build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/MySkydive.app"
contents="$app/Contents"
res="$contents/Resources"
node=bin/node/node-v24.23.0-darwin-arm64/bin/node
license=$(dirname "$(dirname "$node")")/LICENSE
if [[ ! -f "$license" ]]; then echo "Use an official Node.js binary distribution with LICENSE." >&2; exit 1; fi
node -e 'require("node:sqlite"); if(process.arch!=="arm64") throw Error("Use arm64 Node.js")'
mkdir -p "$contents/MacOS" "$res/src" "$contents/Helpers" "$stage/AppIcon.iconset"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O -whole-module-optimization native/*.swift native/Freefall/*.swift -o "$contents/MacOS/MySkydive"
cp native/Info.plist "$contents/"
plutil -replace CFBundleIdentifier -string io.github.aninstein.myskydive "$contents/Info.plist"
for key in CFBundleExecutable CFBundleName; do plutil -replace "$key" -string MySkydive "$contents/Info.plist"; done
plutil -replace LSUIElement -bool NO "$contents/Info.plist"
plutil -replace CFBundleShortVersionString -string 1.0.0 "$contents/Info.plist"
plutil -replace CFBundleVersion -string 100 "$contents/Info.plist"
plutil -insert LSMinimumSystemVersion -string 14.0 "$contents/Info.plist"
plutil -replace NSMicrophoneUsageDescription -string '只在主动点击时收音。选用豆包时，停止录音后上传识别。' "$contents/Info.plist"
plutil -insert CFBundleIconFile -string AppIcon "$contents/Info.plist"
xcrun swift scripts/personal-icon.swift "$stage/AppIcon.iconset"
iconutil -c icns "$stage/AppIcon.iconset" -o "$res/AppIcon.icns"
cp "$node" "$contents/Helpers/node"
cp "$license" "$res/Node-LICENSE"
cp scripts/worker.mjs LICENSE NOTICE.md "$res/"
cp native/Freefall/LICENSE "$res/Freefall-LICENSE"
cp docs/Spacedive-LICENSE "$res/"
cp src/{actions,assistant,bridge,intent,local,models,ollama,personal,routines,tasks,trace,vision,library,model-store,workspace,runtimes}.mjs "$res/src/"
mkdir "$res/runtime"
cp runtime/execute.py "$res/runtime/"
cp -Rc bin/payload market "$res/"
if [[ "$*" != *--lite* ]]; then cp -Rc bin/seed "$res/"
  node --input-type=module -e "import fs from 'node:fs';const m=JSON.parse(fs.readFileSync('bin/seed/manifests/registry.ollama.ai/library/qwen3-vl/4b-instruct'));fs.copyFileSync('bin/seed/blobs/'+m.layers.find(r=>r.mediaType.endsWith('.license')).digest.replace(':','-'),process.argv[1])" "$res/Qwen-LICENSE"
fi
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
"$contents/MacOS/MySkydive" --self-test
if [[ -d bin/MySkydive.app ]]; then mv bin/MySkydive.app "$stage/previous.app"; fi
if [[ "$*" == *--both* ]]; then
  cp -Rc "$app" "$stage/Lite.app"
  rm -rf "$stage/Lite.app/Contents/Resources/seed" "$stage/Lite.app/Contents/Resources/Qwen-LICENSE"
  codesign --force --deep --sign - "$stage/Lite.app"
  codesign --verify --deep --strict "$stage/Lite.app"
  mkdir -p "$stage/lite"
  mv "$stage/Lite.app" "$stage/lite/MySkydive.app"
  (cd "$stage/lite";zip -q -0 -y -r ../MySkydive-arm64-lite.zip MySkydive.app)
  mv "$stage/MySkydive-arm64-lite.zip" bin/
fi
mv "$app" bin/MySkydive.app
if [[ "$*" != *--no-zip* ]]; then
  name=MySkydive-arm64
  if [[ "$*" == *--lite* ]]; then name=$name-lite; fi
  (cd bin; zip -q -0 -y -r "Personal/$(basename "$stage")/$name.zip" MySkydive.app)
  mv "$stage/$name.zip" bin/
fi
