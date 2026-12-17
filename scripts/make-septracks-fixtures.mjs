#!/usr/bin/env node
// Test recordings for Premiere Separate Tracks (septracks). FFmpeg only: no downloaded or copyrighted audio.
// Every channel of every audio stream carries its own steady tone, so a test can prove (by FFT) that a separated
// track holds exactly its own stream and nothing from the others. Short pulses at known sample positions let a test
// check sync to the sample at the start and at the end.
//   node scripts/make-septracks-fixtures.mjs [--out fixtures/media/septracks] [--ffmpeg path] [--skip-long]
//
// Files (all 48 kHz, small 160x90 60 fps video so they stay a few MB):
//   st4.mp4          4 stereo streams (Mix, Mic, Game, Party), 8 s
//   st4.mkv          the same in MKV
//   st6.mkv          6 stereo streams, 8 s
//   st4-mixed.mkv    Mix stereo, Mic mono, Game stereo, Party mono, 8 s
//   st4-late.mp4     4 stereo streams, stream 3 (Game) starts 120 ms after the video
//   st4-late.mkv     the same in MKV
//   st4-long.mkv     4 stereo streams, 10 minutes, pulses every 10 s (drift / end-of-file sync check)
// Each file gets <file>.truth.json (e.g. st4.mp4.truth.json): streams, titles, channels, tone per channel, start offsets, pulse times.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const out = resolve(arg("--out", join(root, "fixtures/media/septracks")));
const local = join(
  root,
  "src-tauri/binaries",
  process.platform === "win32" ? "ffmpeg-x86_64-pc-windows-msvc.exe" : "ffmpeg-x86_64-unknown-linux-gnu",
);
const ffmpeg = arg("--ffmpeg", existsSync(local) ? local : "ffmpeg");
const skipLong = process.argv.includes("--skip-long");
mkdirSync(out, { recursive: true });

const RATE = 48000;
const NAMES = ["Mix", "Mic", "Game", "Party", "Music", "Discord"];
// Tones chosen so no tone is a harmonic of another below 6 kHz, and every pair is at least 40 Hz apart.
const TONES = [
  [311, 353],
  [409, 457],
  [503, 557],
  [613, 661],
  [709, 769],
  [823, 877],
];
const PULSE_EVERY_S = 10;
const PULSE_MS = 20;

/** One channel: its tone at -12 dB, plus a 1 kHz pulse (peaks at -3 dBFS together) for PULSE_MS at 0 s and every PULSE_EVERY_S. */
const chan = (hz, pulses) =>
  `0.25*sin(2*PI*${hz}*t)` + (pulses ? `+0.45*sin(2*PI*1000*t)*lt(mod(t,${PULSE_EVERY_S}),${PULSE_MS / 1000})` : "");

function make(name, { container, layout, seconds, late = {}, pulses = false }) {
  const file = join(out, `${name}.${container}`);
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  args.push("-f", "lavfi", "-i", `testsrc2=size=160x90:rate=60:duration=${seconds}`);
  const streams = layout.map((channels, s) => {
    const [l, r] = TONES[s];
    const expr = channels === 1 ? chan(l, pulses) : `${chan(l, pulses)}|${chan(r, pulses)}`;
    const offsetMs = late[s] ?? 0;
    // A late stream really starts late in the container (its first packet's time is the offset), like OBS can.
    if (offsetMs) args.push("-itsoffset", (offsetMs / 1000).toFixed(3));
    args.push("-f", "lavfi", "-i", `aevalsrc='${expr}':s=${RATE}:d=${seconds - offsetMs / 1000}`);
    return { index: s, title: NAMES[s], channels, tonesHz: channels === 1 ? [l] : [l, r], startOffsetMs: offsetMs };
  });
  args.push("-map", "0:v");
  streams.forEach((s) => args.push("-map", `${s.index + 1}:a`));
  args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", "40", "-pix_fmt", "yuv420p");
  args.push("-c:a", "aac", "-b:a", "192k", "-ar", String(RATE));
  streams.forEach((s) => {
    args.push(`-metadata:s:a:${s.index}`, `title=${s.title}`);
    if (container === "mp4") args.push(`-metadata:s:a:${s.index}`, `handler_name=${s.title}`);
  });
  if (container === "mp4") args.push("-movflags", "+faststart");
  args.push(file);
  const r = spawnSync(ffmpeg, args, { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) throw new Error(`FFmpeg failed for ${name}`);
  const truth = {
    file: `${name}.${container}`,
    container,
    durationS: seconds,
    sampleRate: RATE,
    videoFps: 60,
    streams,
    pulses: pulses ? { everyS: PULSE_EVERY_S, lengthMs: PULSE_MS, hz: 1000 } : null,
  };
  writeFileSync(join(out, `${name}.${container}.truth.json`), JSON.stringify(truth, null, 2) + "\n");
  console.log(`  ${name}.${container}  ${streams.length} streams`);
}

console.log(`Septracks fixtures -> ${out}`);
make("st4", { container: "mp4", layout: [2, 2, 2, 2], seconds: 8, pulses: true });
make("st4", { container: "mkv", layout: [2, 2, 2, 2], seconds: 8, pulses: true });
make("st6", { container: "mkv", layout: [2, 2, 2, 2, 2, 2], seconds: 8, pulses: true });
make("st4-mixed", { container: "mkv", layout: [2, 1, 2, 1], seconds: 8, pulses: true });
make("st4-late", { container: "mp4", layout: [2, 2, 2, 2], seconds: 8, late: { 2: 120 }, pulses: true });
make("st4-late", { container: "mkv", layout: [2, 2, 2, 2], seconds: 8, late: { 2: 120 }, pulses: true });
if (!skipLong) make("st4-long", { container: "mkv", layout: [2, 2, 2, 2], seconds: 600, pulses: true });
console.log("Done.");
