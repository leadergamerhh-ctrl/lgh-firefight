// Music Board test songs: writes the synthetic songs in src/musicboard/songs.fixture.ts as WAV files, plus truth.json
// (where their beats, hits, cut-outs and drop really are), for the Rust tests of the real analyser and library.
// Everything is generated here; no real music, nothing downloaded.
//   node scripts/make-musicboard-fixtures.mjs --out <folder> [--only "part of a name,another"]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { analysisOf, pcmOf, SONG_SPECS } from "../src/musicboard/songs.fixture.ts";

const out = process.argv[process.argv.indexOf("--out") + 1];
if (!process.argv.includes("--out") || !out) {
  console.error("Use: node scripts/make-musicboard-fixtures.mjs --out <folder>");
  process.exit(1);
}
const RATE = 48_000;
const wav = (pcm, channels = 2) => {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
};
const truth = [];
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
for (const s of SONG_SPECS) {
  if (only && !only.some((o) => s.name.includes(o))) continue;
  const file = join(out, "songs", s.dir, `${s.name}.wav`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, wav(pcmOf(s, 0, s.secs * RATE)));
  const a = analysisOf(s);
  truth.push({ file: `${s.dir}/${s.name}.wav`, bpm: s.bpm, first: s.first, dropMs: a.dropMs, stopsMs: a.stopsMs, beats: a.beatsMs.length, hitsMs: a.hitsMs.filter((h) => h.kind !== "downbeat").map((h) => h.ms) });
}
writeFileSync(join(out, "truth.json"), JSON.stringify(truth, null, 1));
console.log(`${truth.length} songs in ${out}`);
