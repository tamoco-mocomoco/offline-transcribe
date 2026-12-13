#!/bin/sh
# モデルを、版を固定して extension/models/ に取り、SHA-256 を確かめる
#   - Cohere Transcribe 2 Nano の ONNX (onnx-community が変換したもの) の q4f16 (約 370 MB): 書き起こし
#   - pyannote segmentation-3.0 (約 6 MB, MIT) と WeSpeaker ResNet34 (約 26 MB, CC-BY-4.0): 話者分け
set -eu
cd "$(dirname "$0")/.."
fetch() { # <リポジトリ> <コミット> <SHA-256 の一覧>
  DIR="extension/models/$1"
  while read -r sum file; do
    if [ -f "$DIR/$file" ] && echo "$sum  $DIR/$file" | shasum -a 256 -c -s; then continue; fi
    echo "取得: $1/$file"
    mkdir -p "$(dirname "$DIR/$file")"
    curl -fL --retry 3 -o "$DIR/$file" "https://huggingface.co/$1/resolve/$2/$file"
    echo "$sum  $DIR/$file" | shasum -a 256 -c -s || { echo "SHA-256 が合いません: $1/$file"; exit 1; }
  done < "$3"
  echo "モデル: $(du -sh "$DIR" | cut -f1) ($DIR)"
}
fetch onnx-community/cohere-transcribe-2.0-nano-ONNX 772ddbc4c50b683b944afd58dc48e1bbc9040797 scripts/model.sha256
fetch onnx-community/pyannote-segmentation-3.0 733a93b6473d019a773298e08cefa686894b1854 scripts/pyannote.sha256
fetch onnx-community/wespeaker-voxceleb-resnet34-LM 6a61a1833ff2583aabeba044f5c8221f00b67ceb scripts/wespeaker.sha256
