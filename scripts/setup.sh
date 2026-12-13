#!/bin/sh
# 拡張を組み立てる。ネットを使うのはここだけ (GitHub・npm・Hugging Face)。できた拡張はネットを使わない。
#   1. transformers.js の Cohere Transcribe 2 対応 (PR #1995) を、コミットを固定して取る
#   2. npm の依存を lockfile どおりに入れる (インストール時のスクリプトは動かさない)
#   3. サイドパネルの JS を esbuild でまとめ、onnxruntime-web の WASM を写す
#   4. モデル (書き起こし: Cohere Transcribe 2 Nano の ONNX、q4f16、約 370 MB。話者分け: pyannote と WeSpeaker、約 33 MB) を取って SHA-256 を確かめる
set -eu
cd "$(dirname "$0")/.."

TJS_REPO=https://github.com/huggingface/transformers.js.git
TJS_COMMIT=a1b5a3de8519e4a447d5202de10f8e8bd6afcfbb   # PR #1995 (2026-12-11 時点の head)

if [ ! -d .cache/transformers.js/.git ]; then
  mkdir -p .cache/transformers.js
  git -C .cache/transformers.js init -q
  git -C .cache/transformers.js remote add origin "$TJS_REPO"
fi
git -C .cache/transformers.js fetch -q --depth 1 origin "$TJS_COMMIT"
git -C .cache/transformers.js checkout -q --detach "$TJS_COMMIT"
echo "transformers.js: $(git -C .cache/transformers.js rev-parse HEAD)"

npm ci --ignore-scripts --no-audit
npm audit signatures

node scripts/build.mjs .cache/transformers.js/packages/transformers node_modules

mkdir -p extension/ort
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs \
   node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm extension/ort/

sh scripts/fetch-model.sh
echo "できました。chrome://extensions で「パッケージ化されていない拡張機能を読み込む」から extension/ を選んでください。"
