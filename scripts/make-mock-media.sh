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
# Callout: the spoken fixture, with words from the REAL speech engine (reused from the ground-truth run when it
# matches this file, otherwise transcribed here).
[ -f fixtures/media/ff-callout.mp4 ] || node scripts/make-speech-fixture.mjs --out fixtures/media
"$CLI" import fixtures/media/ff-callout.mp4 --no-proxy > fixtures/out/mock-c.json
CKEY=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("fixtures/out/mock-c.json","utf8")).media[0].key)')
if [ -f fixtures/out/ff-callout.transcript.json ] && grep -q "\"mediaId\": \"$CKEY\"" fixtures/out/ff-callout.transcript.json; then
  cp fixtures/out/ff-callout.transcript.json fixtures/out/mock-c.transcript.json
else
  "$CLI" transcribe fixtures/media/ff-callout.mp4 > fixtures/out/mock-c.transcript.json
fi
# Cinematic Open: two generated songs (made here, never shipped), analysed by the REAL music analyser.
FF="${FFMPEG:-ffmpeg}"
mkdir -p fixtures/media/music
# 120 BPM: kick on every beat, accent on each bar, off-beat ticks; quiet for 16 bars, then the drop (bass + loud) at 32 s.
"$FF" -y -hide_banner -loglevel error -f lavfi -i "aevalsrc='if(lt(t,32),0.22,0.85)*(0.9*sin(2*PI*55*t)*exp(-mod(t,0.5)*18)+0.5*sin(2*PI*40*t)*exp(-mod(t,2)*9)+0.25*sin(2*PI*3000*t)*exp(-mod(t+0.25,0.5)*90))+if(gte(t,32),0.22*sin(2*PI*55*t),0)':s=22050:d=64" -ac 1 "fixtures/media/music/Pulse Run 120.wav"
# 90 BPM, steady and calm, no drop.
"$FF" -y -hide_banner -loglevel error -f lavfi -i "aevalsrc='0.6*(0.9*sin(2*PI*60*t)*exp(-mod(t,2/3)*14)+0.4*sin(2*PI*45*t)*exp(-mod(t,8/3)*6)+0.2*sin(2*PI*2400*t)*exp(-mod(t+1/3,2/3)*80))':s=22050:d=48" -ac 1 "fixtures/media/music/Slow Glide 90.wav"
"$CLI" music "fixtures/media/music/Pulse Run 120.wav" > fixtures/out/mock-music-a.json
"$CLI" music "fixtures/media/music/Slow Glide 90.wav" > fixtures/out/mock-music-b.json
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
// Callout's recording: kept out of the default pick so the older UI tests see the same three recordings.
const c = JSON.parse(fs.readFileSync("fixtures/out/mock-c.json", "utf8"));
const cv = c.media[0];
const cdst = path.join(out, cv.key);
fs.mkdirSync(cdst, { recursive: true });
for (const n of fs.readdirSync(path.join(c.cacheDir, cv.key))) if (!n.endsWith(".part") && !n.startsWith("proxy_chunk") && !n.startsWith("transcript")) fs.copyFileSync(path.join(c.cacheDir, cv.key, n), path.join(cdst, n));
if (cv.done.playable === "source") fs.copyFileSync(cv.path, path.join(cdst, "source.mp4"));
fs.copyFileSync("fixtures/out/mock-c.transcript.json", path.join(cdst, "transcript.json"));
cv.done.transcript = "transcript.json";
cv.path = "E:\\VIDEO DIRECTOR\\Recordings\\" + cv.name;
fs.writeFileSync(path.join(out, "callout-index.json"), JSON.stringify([cv], null, 1));
// Cinematic Open's songs, shown as if they were in Hayden's music folder.
fs.mkdirSync(path.join(out, "music"), { recursive: true });
const songs = ["fixtures/out/mock-music-a.json", "fixtures/out/mock-music-b.json"].map((f) => {
  const m = JSON.parse(fs.readFileSync(f, "utf8"));
  fs.copyFileSync(m.path, path.join(out, "music", m.name));
  return { ...m, file: m.name, path: "E:\\VIDEO DIRECTOR\\Music\\" + m.name };
});
fs.writeFileSync(path.join(out, "music", "index.json"), JSON.stringify(songs, null, 1));
console.log(`mock media: ${views.length} recordings + Callout's spoken one → ${out}`);
JS
du -sh "$OUT"
