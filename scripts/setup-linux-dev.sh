#!/usr/bin/env bash
# Linux/CI development setup: links the system FFmpeg as the sidecars (the Windows build fetches the pinned
# gyan.dev build with scripts/fetch-ffmpeg.ps1 instead).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
triple="$(rustc -vV | sed -n 's/^host: //p')"
bin="$root/src-tauri/binaries"
mkdir -p "$bin"
ln -sf "$(command -v ffmpeg)" "$bin/ffmpeg-$triple"
ln -sf "$(command -v ffprobe)" "$bin/ffprobe-$triple"
echo "Linked FFmpeg sidecars for $triple"
# Callout: the speech engine (built from the pinned whisper.cpp source) and the two bundled speech models.
bash "$root/scripts/build-whisper.sh"
bash "$root/scripts/fetch-models.sh"
