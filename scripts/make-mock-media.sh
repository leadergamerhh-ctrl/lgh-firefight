#!/usr/bin/env bash
# Builds fixtures/mock-public/mock-media/ for the browser UI tests: the generated fixtures are run through the REAL
# Rust pipeline (firefight-cli), and each recording's cache folder is copied next to an index.json of MediaViews.
# MP4/MKV skip the proxy (they play from the original / a remux); the HEVC file gets a proxy (browsers can't play HEVC).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f fixtures/media/ff-h264-4trk.mp4 ] || bash scripts/make-fixtures.sh
cargo build --manifest-path src-tauri/Cargo.toml --profile bench-cli --bin firefight-cli
CLI=src-tauri/target/bench-cli/firefight-cli
export FIREFIGHT_HOME="$PWD/fixtures/out/mock-home"
OUT=fixtures/mock-public/mock-media
rm -rf "$OUT" && mkdir -p "$OUT"
"$CLI" import fixtures/media/ff-h264-4trk.mp4 fixtures/media/ff-h264-4trk.mkv --no-proxy > fixtures/out/mock-a.json
"$CLI" import fixtures/media/ff-hevc-3trk.mp4 > fixtures/out/mock-b.json
node - "$OUT" <<'JS'
const fs = require("fs"), path = require("path");
const out = process.argv[2];
const views = [];
for (const f of ["fixtures/out/mock-a.json", "fixtures/out/mock-b.json"]) {
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const v of r.media) {
    const src = path.join(r.cacheDir, v.key);
    const dst = path.join(out, v.key);
    fs.mkdirSync(dst, { recursive: true });
    for (const n of fs.readdirSync(src)) if (!n.endsWith(".part") && !n.startsWith("proxy_chunk")) fs.copyFileSync(path.join(src, n), path.join(dst, n));
    if (v.done.playable === "source") fs.copyFileSync(v.path, path.join(dst, "source.mp4"));
    // Show Hayden-like Windows paths in the UI.
    v.path = "E:\\VIDEO DIRECTOR\\Recordings\\" + v.name;
    views.push(v);
  }
}
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(views, null, 1));
console.log(`mock media: ${views.length} recordings → ${out}`);
JS
du -sh "$OUT"
