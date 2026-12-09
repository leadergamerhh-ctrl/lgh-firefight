#!/usr/bin/env bash
# Runs the real Rust pipeline (analysis only) on every fixture and copies each lanes.bin to fixtures/out/<name>.lanes.bin
# (and the import result to <name>.import.json, for the browser edition's parity test),
# checking that the recordings are byte-identical afterwards. Then: npm run test:truth
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p fixtures/out
export FIREFIGHT_HOME="$PWD/fixtures/out/home"
CLI=src-tauri/target/bench-cli/firefight-cli
[ -x "$CLI" ] || cargo build --manifest-path src-tauri/Cargo.toml --profile bench-cli --bin firefight-cli
( cd fixtures/media && sha256sum *.mp4 *.mkv ) > fixtures/out/before.sha256
for f in ff-h264-4trk.mp4 ff-h264-4trk.mkv ff-hevc-3trk.mp4 ff-mixonly.mp4; do
  json=$("$CLI" import "fixtures/media/$f" --no-proxy 2>/dev/null)
  key=$(printf '%s' "$json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).media[0].key))')
  name="${f%.mp4}"
  cp "$FIREFIGHT_HOME/cache/$key/lanes.bin" "fixtures/out/$name.lanes.bin"
  printf '%s' "$json" > "fixtures/out/$name.import.json"
  echo "$f → $key"
done
( cd fixtures/media && sha256sum -c ../out/before.sha256 --quiet ) && echo "Recordings unchanged (SHA-256)."
