#!/usr/bin/env bash
# Linux/CI twin of fetch-models.ps1: Callout's two speech models and Cinematic Open's segmentation model into src-tauri/resources/models, SHA-256 checked.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$root/src-tauri/resources/models"
mkdir -p "$dir"
base="https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
fetch() {
  local name="$1" sha="$2" out="$dir/$1" url="${3:-$base/$1}"
  if [ -f "$out" ] && [ "$(sha256sum "$out" | cut -d' ' -f1)" = "$sha" ]; then echo "$name: already here"; return; fi
  echo "Downloading $name…"
  curl -sSfL --retry 3 -o "$out.part" "$url"
  if [ "$(sha256sum "$out.part" | cut -d' ' -f1)" != "$sha" ]; then rm -f "$out.part"; echo "$name failed its SHA-256 check" >&2; exit 1; fi
  mv -f "$out.part" "$out"
}
fetch ggml-small.en-q5_1.bin bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30
fetch ggml-base.en.bin a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002
# Cinematic Open's text behind the subject (Experimental): U-2-Net-p (weights Apache-2.0), ~4.6 MB.
fetch u2netp.onnx 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8 https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx
echo "Models ready in $dir"
