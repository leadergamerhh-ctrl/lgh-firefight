#!/usr/bin/env bash
# Linux/CI twin of fetch-models.ps1: Callout's two speech models into src-tauri/resources/models, SHA-256 checked.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$root/src-tauri/resources/models"
mkdir -p "$dir"
base="https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
fetch() {
  local name="$1" sha="$2" out="$dir/$1"
  if [ -f "$out" ] && [ "$(sha256sum "$out" | cut -d' ' -f1)" = "$sha" ]; then echo "$name: already here"; return; fi
  echo "Downloading $name…"
  curl -sSfL --retry 3 -o "$out.part" "$base/$name"
  if [ "$(sha256sum "$out.part" | cut -d' ' -f1)" != "$sha" ]; then rm -f "$out.part"; echo "$name failed its SHA-256 check" >&2; exit 1; fi
  mv -f "$out.part" "$out"
}
fetch ggml-small.en-q5_1.bin bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30
fetch ggml-base.en.bin a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002
echo "Speech models ready in $dir"
