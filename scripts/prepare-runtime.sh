#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bin/{payload,node}
dist=node-v24.23.0-darwin-arm64
if ! test -x "bin/node/$dist/bin/node"; then
  curl -q -fSL --proto '=https' "https://nodejs.org/dist/v24.23.0/$dist.tar.gz" -o "bin/node/$dist.tar.gz"
  echo "fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6  bin/node/$dist.tar.gz" | shasum -a 256 -c -
  tar -C bin/node -xzf "bin/node/$dist.tar.gz"
fi
stage=$(mktemp -d ./bin/prepare.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
export COPYFILE_DISABLE=1
if ! test -f bin/payload/ollama.tgz; then
  version=0.40.23
  curl -q -fsSL --proto '=https' "https://github.com/ollama/ollama/releases/download/v$version/ollama-darwin.tgz" -o "$stage/ollama.tgz"
  echo "db9a87f4340ab65a2231d728f15a44cb63532c6882994dc3bdb16469e53093ed  $stage/ollama.tgz" | shasum -a 256 -c -
  mkdir "$stage/ollama-$version"
  tar -C "$stage/ollama-$version" -xzf "$stage/ollama.tgz"
  curl -q -fsSL --proto '=https' "https://raw.githubusercontent.com/ollama/ollama/v$version/LICENSE" -o bin/payload/Ollama-LICENSE
  tar -C "$stage" -czf "$stage/engine.tgz" "ollama-$version"
  mv "$stage/engine.tgz" bin/payload/ollama.tgz
fi
if ! test -f bin/payload/dsh.tgz || test runtime/compat/package-lock.json -nt bin/payload/dsh.tgz; then
  cp runtime/compat/package*.json "$stage/"
  npm ci --prefix "$stage" --ignore-scripts
  tar -C "$stage" -czf "$stage/dsh.tgz" node_modules
  mv "$stage/dsh.tgz" bin/payload/
fi
if ! test -f bin/payload/python.tgz || test runtime/requirements.txt -nt bin/payload/python.tgz; then
  uv python install 3.11.11
  ditto "$(dirname "$(dirname "$(uv python find --managed-python 3.11.11)")")" "$stage/python"
  uv pip install --target "$stage/python/lib/python3.11/site-packages" --python "$stage/python/bin/python3" -r runtime/requirements.txt
  tar -C "$stage" -czf "$stage/python.tgz" python
  mv "$stage/python.tgz" bin/payload/
fi
if [[ "$*" != *--lite* ]] && ! test -d bin/seed/manifests; then
  node scripts/setup-local.mjs qwen3-vl:4b-instruct
  node scripts/seed.mjs bin/seed
fi
