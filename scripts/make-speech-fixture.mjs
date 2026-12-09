#!/usr/bin/env node
// Callout's test recording: real (synthesised) speech with fillers, pauses and a fight, plus exact ground truth.
//
//   node scripts/make-speech-fixture.mjs [--out fixtures/media]
//
// Speech comes from text-to-speech on this machine (Windows: the built-in voices via scripts/tts-windows.ps1;
// elsewhere: Piper via scripts/tts-piper.py). Every word is spoken on its own and placed on the timeline here, so
// the ground truth knows exactly where each word starts and ends. Nothing comes from a real recording or a game.
//
// Writes:
//   ff-callout.mp4         ~2:50 1280x720 60 fps H.264, 4 AAC tracks titled Mix / Mic / Game / Party
//   ff-callout-mix.mp4     the same session with only the mixed track (Callout labels it VOICE)
//   ff-callout.truth.json  every word (track, text, start, end, filler type), the pauses, the fight, the bursts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, openSync, writeSync, closeSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const OUT = resolve(arg("out", "fixtures/media"));
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const RATE = 24000;
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- the script
// Fillers are in [brackets] (the type is what's inside). `gap`: seconds of silence (on every voice track) before the line. Voice 0 = mic (YOU), voice 1 = party.
// A `fight` entry is 40 s with nobody talking and gunfire on the game track. `burst` puts a short burst of gunfire
// inside the gap before a line (a gameplay silence, which Clean up must leave alone); `burstOnFirst` puts one
// under the line's first word (a filler during gameplay, also left alone).
const SCRIPT = [
  { gap: 1.0, who: "mic", text: "Okay, [um], we're dropping at the big warehouse this time." },
  { gap: 0.6, who: "mic", text: "[Uh], I think there's a squad on the roof." },
  { gap: 2.5, who: "mic", text: "[Like], honestly, the loot here is pretty good." },
  { gap: 0.8, who: "mic", text: "[I mean], let's just grab the shields and go." },
  { gap: 3.5, who: "mic", text: "[So], [um], where are you guys right now?" },
  { gap: 0.7, who: "party", text: "We're by the river, coming to you now." },
  { gap: 1.2, who: "mic", text: "Alright, alright, I'm heading over to the bridge." },
  { gap: 0.5, who: "mic", text: "[Uh], wait, I hear footsteps behind me." },
  { fight: 40 },
  { gap: 0.6, who: "mic", text: "Oh my god, that was so close, I was one shot." },
  { gap: 1.5, who: "mic", text: "[Um], did anyone see where the last guy went?" },
  { gap: 0.8, who: "party", text: "He ran toward the hill, I think." },
  { gap: 2.0, who: "mic", text: "Okay, [you know], let's rotate up there." },
  { gap: 3.5, who: "mic", text: "[Basically] the storm is closing in on the left side.", burst: true },
  { gap: 1.0, who: "mic", text: "[Uh], I need more ammo, does anyone have some?", burstOnFirst: true },
  { gap: 0.7, who: "party", text: "Yeah, I can drop you some right now." },
  { gap: 4.0, who: "mic", text: "[Hmm], there's a team camping in the house." },
  { gap: 1.2, who: "mic", text: "[Er], should we push them or wait for the storm?" },
  { gap: 2.2, who: "party", text: "Let's wait, they have to move soon." },
  { gap: 1.8, who: "mic", text: "[Ah], fine, I'll watch the door then." },
  { gap: 3.0, who: "mic", text: "[Um], that was a really good game, guys." },
  { gap: 1.0, who: "party", text: "Good game, see you next time." },
];
const TAIL = 2.0;

// ---------------------------------------------------------------- text-to-speech (cached)
const clean = (w) => w.replace(/[^A-Za-z']/g, "");
const words = [];
SCRIPT.forEach((l, li) => {
  if (!l.text) return;
  let filler = null;
  l.text.split(/\s+/).forEach((raw, wi) => {
    if (raw.startsWith("[")) filler = l.text.slice(l.text.indexOf(raw) + 1).split("]")[0].toLowerCase();
    const plain = raw.replace(/[[\]]/g, "");
    words.push({ li, wi, raw: plain, say: clean(plain), voice: l.who === "mic" ? 0 : 1, filler });
    if (raw.includes("]")) filler = null;
  });
});
const engine = process.env.FIREFIGHT_TTS || (process.platform === "win32" ? "windows" : "piper");
const cacheDir = join(root, "build-cache", "tts", engine);
mkdirSync(cacheDir, { recursive: true });
const idOf = (w) => createHash("sha1").update(`${engine}|${w.voice}|${w.say.toLowerCase()}`).digest("hex").slice(0, 16);
const todo = [];
const seen = new Set();
for (const w of words) {
  w.id = idOf(w);
  if (!seen.has(w.id) && !existsSync(join(cacheDir, `${w.id}.wav`))) todo.push({ id: w.id, text: w.say, voice: w.voice });
  seen.add(w.id);
}
if (todo.length) {
  console.log(`Speaking ${todo.length} words with ${engine}…`);
  const list = join(cacheDir, "_list.json");
  writeFileSync(list, JSON.stringify(todo));
  if (engine === "windows") execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "tts-windows.ps1"), list, cacheDir], { stdio: "inherit" });
  else {
    const py = process.env.FIREFIGHT_PIPER_PY || join(root, "build-cache", "ttsenv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    if (!existsSync(py)) throw new Error(`Piper isn't set up (${py}). Run scripts/setup-linux-dev.sh first.`);
    execFileSync(py, ["-W", "ignore", join(here, "tts-piper.py"), list, cacheDir], { stdio: "inherit", env: { ...process.env, FIREFIGHT_PIPER_VOICES: process.env.FIREFIGHT_PIPER_VOICES || join(root, "build-cache", "voices") } });
  }
  unlinkSync(list);
}
/** A cached word as 24 kHz float samples, trimmed to where the voice actually is. */
function wordAudio(id) {
  const raw = execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", join(cacheDir, `${id}.wav`), "-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"], { maxBuffer: 1 << 26 });
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const thr = peak * 0.02;
  let a = 0;
  let b = x.length - 1;
  while (a < x.length && Math.abs(x[a]) < thr) a++;
  while (b > a && Math.abs(x[b]) < thr) b--;
  // Normalise every word to the same peak, like a mic with steady gain.
  const out = new Float32Array(b - a + 1);
  for (let i = 0; i < out.length; i++) out[i] = (x[a + i] / peak) * 0.45;
  return out;
}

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
const rnd = rng(4242);

// ---------------------------------------------------------------- lay out the session
const audio = new Map();
for (const w of words) if (!audio.has(w.id)) audio.set(w.id, wordAudio(w.id));
const placed = [];
const fights = [];
const bursts = [];
let t = 0;
SCRIPT.forEach((l, li) => {
  if (l.fight) {
    fights.push([t, t + l.fight]);
    t += l.fight;
    return;
  }
  if (l.burst) bursts.push([t + l.gap / 2 - 0.6, t + l.gap / 2 + 0.6]);
  t += l.gap;
  const ws = words.filter((w) => w.li === li);
  ws.forEach((w, k) => {
    const a = audio.get(w.id);
    const start = t;
    const end = t + a.length / RATE;
    placed.push({ ...w, start, end });
    if (l.burstOnFirst && k === 0) bursts.push([start - 0.3, end + 0.3]);
    // Within a line: short gaps between words, a little longer after a comma.
    t = end + (/[,]$/.test(w.raw) ? 0.2 : 0.07 + 0.04 * Math.abs(rnd()));
  });
});
const DUR = Math.ceil(t + TAIL);
const n = DUR * RATE;
const mic = new Float32Array(n);
const party = new Float32Array(n);
const game = new Float32Array(n);
for (const p of placed) {
  const a = audio.get(p.id);
  const buf = p.voice === 0 ? mic : party;
  const o = Math.round(p.start * RATE);
  for (let i = 0; i < a.length && o + i < n; i++) buf[o + i] += p.voice === 0 ? a[i] : a[i] * 0.8;
}
// Game: a quiet ambience bed, gunfire (shot-like clicks, 6 a second) through the fight and in the bursts.
let lp = 0;
const nr = rng(77);
for (let i = 0; i < n; i++) {
  lp = 0.97 * lp + 0.03 * nr();
  game[i] = lp * 0.2;
}
const hits = [];
const gunfire = (from, to, rate) => {
  for (let s = from; s < to; s += 1 / rate) {
    const at = s + (Math.abs(rnd()) * 0.2) / rate;
    if (at >= to) break;
    hits.push(Math.round(at * 1000));
    const o = Math.round(at * RATE);
    for (let k = 0; k < RATE * 0.03 && o + k < n; k++) game[o + k] += 0.55 * rnd() * Math.exp(-k / (RATE * 0.008));
  }
};
for (const [a, b] of fights) gunfire(a + 1, b - 1, 6);
for (const [a, b] of bursts) gunfire(a, b, 7);
const mr = rng(9);
for (let i = 0; i < n; i++) {
  mic[i] += 0.0006 * mr();
  party[i] += 0.0004 * mr();
}
const mix = new Float32Array(n);
for (let i = 0; i < n; i++) mix[i] = Math.max(-1, Math.min(1, 0.8 * (mic[i] + party[i] + game[i])));

// ---------------------------------------------------------------- ground truth
const ms = (s) => Math.round(s * 1000);
const truthWords = placed.map((p) => ({ track: p.voice === 0 ? "mic" : "party", text: p.raw.replace(/[.,?!]+$/, ""), startMs: ms(p.start), endMs: ms(p.end), ...(p.filler ? { filler: p.filler } : {}) }));
// Pauses: every stretch ≥ 0.5 s where nobody talks. `gameplay`: the game track is busy somewhere inside it.
const voiced = [...placed].sort((a, b) => a.start - b.start);
const pauses = [];
let last = 0;
for (const p of voiced) {
  if (p.start - last >= 0.5) pauses.push([last, p.start]);
  last = Math.max(last, p.end);
}
if (DUR - last >= 0.5) pauses.push([last, DUR]);
const busy = [...fights, ...bursts];
const truth = {
  durationMs: DUR * 1000,
  tracks: ["mix", "mic", "game", "party"],
  engine,
  words: truthWords,
  pauses: pauses.map(([a, b]) => ({ startMs: ms(a), endMs: ms(b), gameplay: busy.some(([x, y]) => x < b && y > a) })),
  fights: fights.map(([a, b]) => ({ startMs: ms(a), endMs: ms(b) })),
  bursts: bursts.map(([a, b]) => ({ startMs: ms(a), endMs: ms(b) })),
  hits,
};

// ---------------------------------------------------------------- files
function wav(path, x) {
  const fd = openSync(path, "w");
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + x.length * 2, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(x.length * 2, 40);
  writeSync(fd, h);
  const b = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), i * 2);
  writeSync(fd, b);
  closeSync(fd);
}
const tmp = join(OUT, "_callout");
const layout = ["mix", "mic", "game", "party"];
const tracks = { mix, mic, game, party };
for (const k of layout) wav(`${tmp}.${k}.wav`, tracks[k]);
const titles = { mix: "Mix", mic: "Mic", game: "Game", party: "Party" };
const run = (args) => execFileSync(FFMPEG, ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: "inherit" });
const video = `testsrc2=s=1280x720:r=60:d=${DUR},hue=H=2*PI*t/9,format=yuv420p[v]`;
console.log("ff-callout.mp4…");
run(["-filter_complex", video, ...layout.flatMap((k) => ["-i", `${tmp}.${k}.wav`]), "-map", "[v]", ...layout.flatMap((_, i) => ["-map", `${i}:a`]), "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-g", "120", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", ...layout.flatMap((k, i) => [`-metadata:s:a:${i}`, `title=${titles[k]}`, `-metadata:s:a:${i}`, `handler_name=${titles[k]}`]), "-movflags", "+faststart", join(OUT, "ff-callout.mp4")]);
console.log("ff-callout-mix.mp4…");
run(["-i", join(OUT, "ff-callout.mp4"), "-map", "0:v", "-map", "0:a:0", "-c", "copy", "-movflags", "+faststart", join(OUT, "ff-callout-mix.mp4")]);
for (const k of layout) unlinkSync(`${tmp}.${k}.wav`);
writeFileSync(join(OUT, "ff-callout.truth.json"), JSON.stringify(truth, null, 2));
writeFileSync(join(OUT, "ff-callout-mix.truth.json"), JSON.stringify({ ...truth, tracks: ["mix"] }, null, 2));
const fillers = truthWords.filter((w) => w.filler);
console.log(`Callout fixture: ${(DUR / 60).toFixed(1)} min, ${truthWords.length} words, ${fillers.length} fillers, ${truth.pauses.length} pauses (${truth.pauses.filter((p) => p.gameplay).length} during gameplay), ${hits.length} shots.`);
void readFileSync;
