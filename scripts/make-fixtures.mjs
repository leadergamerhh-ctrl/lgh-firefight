#!/usr/bin/env node
// Firefight test fixtures (§11). Everything is synthesised here: a formant "voice" (no real speech, no samples),
// shot-like clicks and explosion rumbles, ambience, and moving / still / static-UI pictures from FFmpeg test
// sources. Nothing comes from a real recording or a game.
//
//   node scripts/make-fixtures.mjs [--out fixtures/media] [--long] [--only name,name]
//
// Writes:
//   ff-h264-4trk.mp4     6:00 1280x720 60 fps H.264, 4 AAC tracks titled Mix / Mic / Game / Party
//   ff-h264-4trk.mkv     the same recording in MKV, tracks untitled (Firefight has to guess roles)
//   ff-hevc-3trk.mp4     2:30 HEVC, 3 tracks (Mic / Game / Party), 59.94 fps
//   ff-mixonly.mp4       6:00, only the mixed track
//   ff-long-60min.mkv    (--long) 60:00 1920x1080 60 fps, 4 tracks: ten varied copies of the session
//   <name>.truth.json    ground truth: blocks with the label they should get, every shot, every spoken line
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync, writeFileSync, existsSync, unlinkSync, openSync, writeSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const OUT = resolve(arg("out", "fixtures/media"));
const LONG = process.argv.includes("--long");
const ONLY = arg("only", "")?.split(",").filter(Boolean) ?? [];
const FFMPEG = process.env.FFMPEG || "ffmpeg";
mkdirSync(OUT, { recursive: true });
const RATE = 24000;
const want = (n) => ONLY.length === 0 || ONLY.includes(n);

// ---------------------------------------------------------------- deterministic noise
const rng = (seed) => {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
};

// ---------------------------------------------------------------- the voice: impulse train through formants
const VOWELS = [
  [730, 1090, 2440],
  [270, 2290, 3010],
  [530, 1840, 2480],
  [570, 840, 2410],
  [300, 870, 2240],
  [660, 1720, 2410],
  [490, 1350, 1690],
];
function resonator(f, bw) {
  const r = Math.exp((-Math.PI * bw) / RATE);
  const a1 = 2 * r * Math.cos((2 * Math.PI * f) / RATE);
  const a2 = -r * r;
  const g = 1 - r;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = g * x + a1 * y1 + a2 * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}
/** Adds a spoken "line" of `dur` seconds at sample `o` into `buf`. Returns the real [start,end] in seconds. */
function speak(buf, o, dur, f0, seed, gain = 0.5) {
  const rnd = rng(seed);
  const n = Math.round(dur * RATE);
  let t = 0;
  let phase = 0;
  let first = -1;
  let last = -1;
  while (t < n) {
    const syl = Math.round((0.14 + 0.12 * Math.abs(rnd())) * RATE);
    const v = VOWELS[Math.floor(Math.abs(rnd()) * VOWELS.length) % VOWELS.length];
    const w = VOWELS[Math.floor(Math.abs(rnd()) * VOWELS.length) % VOWELS.length];
    const fr = [resonator(v[0], 90), resonator(v[1], 110), resonator(v[2], 160)];
    const fric = Math.abs(rnd()) < 0.35 ? Math.round(0.05 * RATE) : 0;
    let hp = 0;
    for (let k = 0; k < fric && t + k < n; k++) {
      const x = rnd();
      const y = x - hp;
      hp = x;
      buf[o + t + k] += 0.05 * gain * y;
    }
    t += fric;
    const pitch = f0 * (1 + 0.12 * rnd()) * (1 - (0.15 * t) / n);
    for (let k = 0; k < syl && t + k < n; k++) {
      const p = k / syl;
      const env = Math.min(1, k / (0.02 * RATE)) * Math.min(1, (syl - k) / (0.04 * RATE));
      phase += (pitch * (1 + 0.03 * Math.sin(k / 400))) / RATE;
      let x = 0;
      if (phase >= 1) {
        phase -= 1;
        x = 1;
      }
      // Glide from one vowel to the next across the syllable.
      const y = fr[0](x) * 1.0 + fr[1](x) * 0.55 + fr[2](x) * 0.3;
      void p;
      void w;
      const i = o + t + k;
      if (i < buf.length) {
        buf[i] += gain * 18 * y * env;
        if (first < 0) first = t + k;
        last = t + k;
      }
    }
    t += syl;
    // Short gaps between syllables, longer between words.
    t += Math.round((Math.abs(rnd()) < 0.3 ? 0.12 : 0.035) * RATE);
  }
  return [(o + Math.max(0, first)) / RATE, (o + last) / RATE];
}

// ---------------------------------------------------------------- one 6-minute "session" scenario
// Blocks and the label Firefight should give them (§5). Times in seconds from the block start.
const SESSION = {
  dur: 360,
  blocks: [
    { label: "DOWNTIME", from: 0, to: 30, note: "lobby: static UI picture, low ambience, nobody talking" },
    { label: "QUIET PLAY", from: 30, to: 90, note: "looting: moving picture, ambience, two short lines" },
    { label: "FIGHT", from: 90, to: 140, note: "three engagements and an explosion at 2:05, no talking" },
    { label: "QUIET PLAY", from: 150, to: 210, note: "rotation" },
    { label: "FIGHT", from: 210, to: 235, note: "fight with talking over it" },
    { label: "DEAD AIR", from: 240, to: 260, note: "every track silent, picture still moving" },
    { label: "DOWNTIME", from: 270, to: 300, note: "spectating: near-still picture, low game sound" },
    { label: "TALK", from: 300, to: 360, note: "chatting over quiet play, mic bleeding into the game track" },
  ],
  mic: [
    [50, 2.2],
    [142, 2.0, "reaction"],
    [212, 2.4],
    [220, 1.6],
    [300, 2.4],
    [306.5, 3.0],
    [318, 2.6],
    [326, 2.2],
    [336, 3.0],
    [345, 1.8],
    [352, 2.5],
  ],
  party: [
    [70, 2.2],
    [228, 1.4],
  ],
  shots: [
    [90, 102, 6],
    [107, 120, 8],
    [125, 140, 5],
    [210, 235, 6],
  ],
  booms: [125],
  silent: [240, 260],
  lowAmb: [
    [0, 30],
    [270, 300],
  ],
};

/** Renders the session audio for one block; `v` varies it (seed, small time shifts) for the long fixture. */
function renderSession(v = 0) {
  const n = SESSION.dur * RATE;
  const mic = new Float32Array(n);
  const party = new Float32Array(n);
  const game = new Float32Array(n);
  const rnd = rng(1000 + v * 77);
  const lines = [];
  const hits = [];
  // Ambience: filtered noise.
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    lp = 0.97 * lp + 0.03 * rnd();
    const low = SESSION.lowAmb.some(([a, b]) => t >= a && t < b);
    game[i] = lp * (low ? 0.14 : 0.24);
  }
  for (const [from, to, rate] of SESSION.shots) {
    for (let t = from; t < to; t += 1 / rate) {
      const at = t + (rnd() * 0.2) / rate;
      if (at >= to) break;
      hits.push(Math.round(at * 1000));
      const o = Math.round(at * RATE);
      for (let k = 0; k < RATE * 0.03 && o + k < n; k++) game[o + k] += 0.55 * rnd() * Math.exp(-k / (RATE * 0.008));
    }
  }
  for (const b of SESSION.booms) {
    for (let k = 0; k < RATE * 1.6; k++) {
      const i = b * RATE + k;
      game[i] += 0.7 * Math.sin((2 * Math.PI * 48 * k) / RATE) * Math.exp(-k / (RATE * 0.7)) + 0.15 * rnd() * Math.exp(-k / (RATE * 0.3));
    }
  }
  SESSION.mic.forEach(([at, d, tag], i) => {
    const [s, e] = speak(mic, Math.round(at * RATE), d, 118 + 6 * (v % 3), 31 + i + v * 101, 0.5);
    lines.push({ track: "mic", startMs: Math.round(s * 1000), endMs: Math.round(e * 1000), ...(tag ? { tag } : {}) });
  });
  SESSION.party.forEach(([at, d], i) => {
    const [s, e] = speak(party, Math.round(at * RATE), d, 205, 501 + i + v * 13, 0.42);
    lines.push({ track: "party", startMs: Math.round(s * 1000), endMs: Math.round(e * 1000) });
  });
  // The mic leaks faintly into the game capture during the last minute.
  for (let i = 300 * RATE; i < n; i++) game[i] += mic[i] * 0.22;
  for (const a of [mic, party, game]) for (let i = SESSION.silent[0] * RATE; i < SESSION.silent[1] * RATE; i++) a[i] = 0;
  // A whisper of noise on the mic outside speech (a real mic is never digital silence), except in dead air.
  const mr = rng(9 + v);
  for (let i = 0; i < n; i++) if (i < SESSION.silent[0] * RATE || i >= SESSION.silent[1] * RATE) mic[i] += 0.0006 * mr();
  const mix = new Float32Array(n);
  for (let i = 0; i < n; i++) mix[i] = Math.max(-1, Math.min(1, 0.8 * (mic[i] + party[i] + game[i])));
  return { mic, party, game, mix, lines, hits };
}

// ---------------------------------------------------------------- WAV streaming
function wavOpen(path, samples) {
  const fd = openSync(path, "w");
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + samples * 2, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(samples * 2, 40);
  writeSync(fd, h);
  return {
    write(f32) {
      const b = Buffer.alloc(f32.length * 2);
      for (let i = 0; i < f32.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767))), i * 2);
      writeSync(fd, b);
    },
    close: () => closeSync(fd),
  };
}

// ---------------------------------------------------------------- pictures
// Per session: 0–30 static lobby UI, 30–270 moving "gameplay", 270–300 near-still, 300–360 moving.
function sessionVideo(prefix, size, rate, v) {
  const [w, h] = size.split("x").map(Number);
  const box = (x, y, bw, bh, c) => `drawbox=x=${Math.round(x * w)}:y=${Math.round(y * h)}:w=${Math.round(bw * w)}:h=${Math.round(bh * h)}:color=${c}:t=fill`;
  return [
    `color=c=0x10131c:s=${size}:r=${rate}:d=30,${box(0.06, 0.1, 0.88, 0.12, "0xff5a1f")},${box(0.06, 0.3, 0.4, 0.56, "0x2a3350")},${box(0.53, 0.3, 0.41, 0.25, "0x2a3350")},${box(0.53, 0.61, 0.41, 0.25, "0x2a3350")},drawgrid=w=40:h=40:t=1:c=0x3a4466,format=yuv420p[${prefix}a]`,
    `testsrc2=s=${size}:r=${rate}:d=240,hue=H=2*PI*t/${7 + v}:s=1+0.3*sin(t),format=yuv420p[${prefix}b]`,
    `testsrc2=s=${size}:r=${rate}:d=0.05,tpad=stop_mode=clone:stop_duration=30,trim=duration=30,noise=alls=10:allf=t,format=yuv420p[${prefix}c]`,
    `testsrc2=s=${size}:r=${rate}:d=60,hue=H=2*PI*t/5,format=yuv420p[${prefix}d]`,
  ];
}

function run(args) {
  execFileSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: "inherit" });
}

function truthFor(sessions, extra) {
  const blocks = [];
  const lines = [];
  const hits = [];
  sessions.forEach((s, i) => {
    const off = i * SESSION.dur * 1000;
    for (const b of SESSION.blocks) blocks.push({ label: b.label, startMs: off + b.from * 1000, endMs: off + b.to * 1000, note: b.note });
    for (const l of s.lines) lines.push({ ...l, startMs: l.startMs + off, endMs: l.endMs + off });
    for (const h of s.hits) hits.push(h + off);
    for (const b of SESSION.booms) extra.booms.push(off + b * 1000);
  });
  return { durationMs: sessions.length * SESSION.dur * 1000, blocks, lines, hits, ...extra };
}

/** Writes the WAVs for `count` sessions and returns the ground truth pieces. */
function writeAudio(base, count) {
  const n = count * SESSION.dur * RATE;
  const files = { mix: wavOpen(`${base}.mix.wav`, n), mic: wavOpen(`${base}.mic.wav`, n), game: wavOpen(`${base}.game.wav`, n), party: wavOpen(`${base}.party.wav`, n) };
  const sessions = [];
  for (let v = 0; v < count; v++) {
    const s = renderSession(v);
    for (const k of Object.keys(files)) files[k].write(s[k]);
    sessions.push({ lines: s.lines, hits: s.hits });
    process.stdout.write(`  audio ${v + 1}/${count}\r`);
  }
  for (const f of Object.values(files)) f.close();
  return sessions;
}

const rm = (p) => existsSync(p) && unlinkSync(p);

// ---------------------------------------------------------------- the fixtures
const tmp = join(OUT, "_session");
const order = (layout) => layout.map((k) => ["-i", `${tmp}.${k}.wav`]).flat();
if (want("ff-h264-4trk") || want("ff-mixonly") || want("ff-hevc-3trk")) {
  console.log("Session audio…");
  const sessions = writeAudio(tmp, 1);
  const truth = truthFor(sessions, { booms: [] });
  const layout = ["mix", "mic", "game", "party"];
  const titles = { mix: "Mix", mic: "Mic", game: "Game", party: "Party" };
  if (want("ff-h264-4trk")) {
    console.log("ff-h264-4trk.mp4…");
    const fc = [...sessionVideo("s", "1280x720", "60", 0), "[sa][sb][sc][sd]concat=n=4:v=1:a=0[v]"].join(";");
    run(["-filter_complex", fc, ...order(layout), "-map", "[v]", ...layout.flatMap((_, i) => ["-map", `${i}:a`]), "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-g", "120", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", ...layout.flatMap((k, i) => [`-metadata:s:a:${i}`, `title=${titles[k]}`, `-metadata:s:a:${i}`, `handler_name=${titles[k]}`]), "-movflags", "+faststart", join(OUT, "ff-h264-4trk.mp4")]);
    writeFileSync(join(OUT, "ff-h264-4trk.truth.json"), JSON.stringify({ ...truth, tracks: layout }, null, 2));
    console.log("ff-h264-4trk.mkv…");
    run(["-i", join(OUT, "ff-h264-4trk.mp4"), "-map", "0", "-c", "copy", ...layout.flatMap((_, i) => [`-metadata:s:a:${i}`, "title=", `-metadata:s:a:${i}`, "handler_name="]), join(OUT, "ff-h264-4trk.mkv")]);
    writeFileSync(join(OUT, "ff-h264-4trk.mkv.truth.json"), JSON.stringify({ ...truth, tracks: layout, titled: false }, null, 2));
  }
  if (want("ff-mixonly")) {
    console.log("ff-mixonly.mp4…");
    const fc = [...sessionVideo("s", "1280x720", "60", 0), "[sa][sb][sc][sd]concat=n=4:v=1:a=0[v]"].join(";");
    run(["-filter_complex", fc, "-i", `${tmp}.mix.wav`, "-map", "[v]", "-map", "0:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-g", "120", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", join(OUT, "ff-mixonly.mp4")]);
    writeFileSync(join(OUT, "ff-mixonly.truth.json"), JSON.stringify({ ...truth, tracks: ["mix"] }, null, 2));
  }
  if (want("ff-hevc-3trk")) {
    console.log("ff-hevc-3trk.mp4…");
    const l3 = ["mic", "game", "party"];
    const fc = [...sessionVideo("s", "1280x720", "60000/1001", 1), "[sa][sb][sc][sd]concat=n=4:v=1:a=0,trim=duration=150[v]"].join(";");
    run(["-filter_complex", fc, ...order(l3), "-map", "[v]", ...l3.flatMap((_, i) => ["-map", `${i}:a`]), "-t", "150", "-c:v", "libx265", "-preset", "ultrafast", "-crf", "30", "-tag:v", "hvc1", "-x265-params", "log-level=error", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", ...l3.flatMap((k, i) => [`-metadata:s:a:${i}`, `title=${titles[k]}`, `-metadata:s:a:${i}`, `handler_name=${titles[k]}`]), "-movflags", "+faststart", join(OUT, "ff-hevc-3trk.mp4")]);
    const t = { ...truth, durationMs: 150000, blocks: truth.blocks.filter((b) => b.endMs <= 150000), lines: truth.lines.filter((l) => l.endMs <= 150000), hits: truth.hits.filter((h) => h < 150000), tracks: l3 };
    writeFileSync(join(OUT, "ff-hevc-3trk.truth.json"), JSON.stringify(t, null, 2));
  }
  for (const k of ["mix", "mic", "game", "party"]) rm(`${tmp}.${k}.wav`);
}

if (LONG && want("ff-long-60min")) {
  console.log("Long fixture audio (60 min)…");
  const lt = join(OUT, "_long");
  const sessions = writeAudio(lt, 10);
  const truth = truthFor(sessions, { booms: [] });
  const layout = ["mix", "mic", "game", "party"];
  console.log("\nff-long-60min.mkv (this takes a while)…");
  const parts = [];
  const labels = [];
  for (let v = 0; v < 10; v++) {
    parts.push(...sessionVideo(`l${v}`, "1920x1080", "60", v % 4));
    labels.push(`[l${v}a][l${v}b][l${v}c][l${v}d]`);
  }
  const fc = [...parts, `${labels.join("")}concat=n=40:v=1:a=0[v]`].join(";");
  run(["-filter_complex", fc, ...layout.map((k) => ["-i", `${lt}.${k}.wav`]).flat(), "-map", "[v]", ...layout.flatMap((_, i) => ["-map", `${i}:a`]), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-g", "120", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", join(OUT, "ff-long-60min.mkv")]);
  writeFileSync(join(OUT, "ff-long-60min.truth.json"), JSON.stringify({ ...truth, tracks: layout }, null, 2));
  for (const k of layout) rm(`${lt}.${k}.wav`);
}
console.log(`\nFixtures written to ${OUT}`);
void spawn;
void createWriteStream;
