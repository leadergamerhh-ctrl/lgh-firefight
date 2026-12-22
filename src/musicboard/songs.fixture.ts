/**
 * Synthetic songs with a known beat grid, drop, accents and cut-outs: what the mock backend (tests, demo) plays and
 * what the engine tests check against. `analysisOf` is the ground truth the real analyser is measured against in
 * Rust; `pcmOf` makes the sound itself. No real music anywhere.
 */
import type { Hit, MusicAnalysis } from "../cinematic/music";
import type { SongFacts } from "./types";

export interface SongSpec {
  name: string;
  dir: string;
  bpm: number;
  /** First downbeat (ms). */
  first: number;
  secs: number;
  /** The bar the drop is on (0-based), or null. */
  dropBar: number | null;
  energy: number;
  brightness: number;
  /** Beats with an extra-strong accent (0-based). */
  accents?: number[];
  /** Bars whose last beat cuts to silence. */
  stopBars?: number[];
  /** How sure the beat is (default 0.95). */
  confidence?: number;
  channels?: number;
}

export const SONG_SPECS: SongSpec[] = [
  { name: "hype_trap_150", dir: "Hype", bpm: 150, first: 200, secs: 128, dropBar: 32, energy: 0.86, brightness: 0.52 },
  { name: "phonk_drift_140", dir: "Hype", bpm: 140, first: 120, secs: 110, dropBar: 24, energy: 0.88, brightness: 0.55 },
  { name: "epic_build_drop_128", dir: "Epic", bpm: 128, first: 0, secs: 120, dropBar: 32, energy: 0.78, brightness: 0.4 },
  { name: "Night Runner - Edge of Glory 132", dir: "Epic", bpm: 132, first: 340, secs: 140, dropBar: 40, energy: 0.72, brightness: 0.38 },
  { name: "dubstep_banger_174", dir: "Hype", bpm: 174, first: 80, secs: 100, dropBar: 32, energy: 0.93, brightness: 0.6 },
  { name: "chill_lofi_82", dir: "Chill", bpm: 82, first: 500, secs: 130, dropBar: null, energy: 0.3, brightness: 0.18 },
  { name: "chillhop_sunset_90", dir: "Chill", bpm: 90, first: 300, secs: 120, dropBar: null, energy: 0.35, brightness: 0.2 },
  { name: "smooth_jazz_cafe_96", dir: "Chill", bpm: 96, first: 0, secs: 95, dropBar: null, energy: 0.33, brightness: 0.24 },
  { name: "sad_piano_70", dir: "Emotional", bpm: 70, first: 900, secs: 120, dropBar: null, energy: 0.22, brightness: 0.2 },
  { name: "tender_goodbye_76", dir: "Emotional", bpm: 76, first: 400, secs: 110, dropBar: null, energy: 0.24, brightness: 0.18 },
  { name: "quirky_pizzicato_110", dir: "Funny", bpm: 110, first: 150, secs: 80, dropBar: null, energy: 0.45, brightness: 0.42, stopBars: [15, 31] },
  { name: "goofy_kazoo_march_120", dir: "Funny", bpm: 120, first: 0, secs: 70, dropBar: null, energy: 0.5, brightness: 0.5, stopBars: [7, 23] },
  { name: "circus_polka_130", dir: "Funny", bpm: 130, first: 60, secs: 75, dropBar: null, energy: 0.55, brightness: 0.48, stopBars: [15] },
  { name: "sneaky_heist_95", dir: "Tense", bpm: 95, first: 210, secs: 100, dropBar: null, energy: 0.38, brightness: 0.28 },
  { name: "dark_tension_80", dir: "Tense", bpm: 80, first: 0, secs: 120, dropBar: null, energy: 0.34, brightness: 0.16 },
  { name: "victory_fanfare_126", dir: "Victory", bpm: 126, first: 0, secs: 90, dropBar: 16, energy: 0.7, brightness: 0.5 },
  { name: "champions_celebration_124", dir: "Victory", bpm: 124, first: 250, secs: 100, dropBar: 24, energy: 0.74, brightness: 0.46 },
  { name: "cinematic_atmosphere_72", dir: "Cinematic", bpm: 72, first: 0, secs: 150, dropBar: null, energy: 0.2, brightness: 0.14 },
  { name: "trailer_rise_100", dir: "Cinematic", bpm: 100, first: 0, secs: 120, dropBar: 24, energy: 0.62, brightness: 0.36 },
  { name: "vocals_night_drive_118", dir: "Misc", bpm: 118, first: 0, secs: 110, dropBar: 24, energy: 0.6, brightness: 0.4 },
  { name: "untitled 7", dir: "Misc", bpm: 104, first: 700, secs: 60, dropBar: null, energy: 0.5, brightness: 0.3, confidence: 0.2 },
];

const r1 = (x: number) => Math.round(x * 10) / 10;
export const mockHash = (i: number) => `5a${String(i).padStart(4, "0")}${"0".repeat(26)}`;
export const mockKey = (i: number) => `6b${String(i).padStart(4, "0")}${"0".repeat(14)}`;

export const beatAt = (s: SongSpec, i: number) => s.first + (i * 60_000) / s.bpm;
export const barAt = (s: SongSpec, b: number) => beatAt(s, b * 4);

/** What a perfect analyser would measure. */
export function analysisOf(s: SongSpec): MusicAnalysis {
  const durationMs = s.secs * 1000;
  const n = Math.floor(((durationMs - s.first) / 60_000) * s.bpm);
  const beatsMs = Array.from({ length: n }, (_, i) => r1(beatAt(s, i)));
  const barsIdx = beatsMs.flatMap((_, i) => (i % 4 === 0 ? [i] : []));
  const drop = s.dropBar === null ? null : s.dropBar * 4;
  const quietBeats = new Set((s.stopBars ?? []).map((b) => b * 4 + 3));
  const loud = (i: number) => (drop === null || i >= drop ? 1 : 0.45);
  const hitsMs: Hit[] = [];
  beatsMs.forEach((ms, i) => {
    if (quietBeats.has(i)) return;
    if (i === drop) hitsMs.push({ ms, strength: 1, kind: "drop" });
    else hitsMs.push({ ms, strength: r1(Math.min(1, (i % 4 === 0 ? 0.8 : i % 2 === 0 ? 0.6 : 0.4) * loud(i) + (s.accents?.includes(i) ? 0.3 : 0))), kind: i % 4 === 0 ? "downbeat" : "accent" });
  });
  const stopsMs = [...quietBeats].filter((i) => i < n).map((i) => beatsMs[i]!);
  for (const ms of stopsMs) hitsMs.push({ ms, strength: 0.8, kind: "stop" });
  hitsMs.sort((a, b) => a.ms - b.ms);
  const energyPerBeat = beatsMs.map((_, i) => (quietBeats.has(i) ? 0 : loud(i)));
  const peaks = Array.from({ length: Math.round(s.secs * 20) }, (_, k) => {
    const pos = ((k * 50 - s.first) / 60_000) * s.bpm;
    const i = Math.floor(pos);
    return i < 0 || quietBeats.has(i) ? 0.02 : r1(loud(i) * (0.35 + 0.65 * Math.exp(-(pos - i) * 4)) * 10) / 10;
  });
  const conf = s.confidence ?? 0.95;
  return { version: 2, durationMs, bpm: s.bpm, confidence: conf, beatsMs, downbeatIdx: 0, barsIdx, phrasesIdx: barsIdx.filter((_, b) => b % 8 === 0), dropMs: drop === null ? null : (beatsMs[drop] ?? null), energyPerBeat, peaks, hitsMs, stopsMs, brightness: s.brightness, energyRange: drop === null ? 0.2 : 0.65, energy: s.energy };
}

export function factsOf(s: SongSpec, i: number, folderId: string, root: string): SongFacts {
  const a = analysisOf(s);
  const line = Array.from({ length: 24 }, (_, k) => a.energyPerBeat[Math.floor((k / 24) * a.energyPerBeat.length)] ?? 0);
  return { id: mockHash(i).slice(0, 16), hash: mockHash(i), key: mockKey(i), path: `${root}\\${s.dir}\\${s.name}.wav`, folderId, name: s.name, file: `${s.name}.wav`, subdirs: [s.dir], durMs: a.durationMs, channels: s.channels ?? 2, codec: "pcm_s16le", measured: 2, bpm: a.bpm, confidence: a.confidence, dropMs: a.dropMs, energy: s.energy, energyRange: a.energyRange!, brightness: s.brightness, hits: a.hitsMs!.length, stops: a.stopsMs!.length, line, offline: false };
}

/** Repeatable noise: the same sample index always gives the same value (−1…1), so any section can be made alone. */
function noise(i: number): number {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1;
}
const TAU = 2 * Math.PI;
const CHORDS = [
  [220, 261.6, 329.6],
  [174.6, 220, 261.6],
  [196, 246.9, 293.7],
  [164.8, 196, 246.9],
];

/**
 * The song itself, 48 kHz stereo 16-bit, samples [from, to): kick on 1 and 3 (the 1 is stronger), snare on 2 and 4,
 * hats on the eighths, a chord per bar, a bass that comes in at the drop after a rising noise sweep. The slow, sad and
 * ambient ones have soft piano-like notes instead of drums. A cut-out bar's last beat is silent.
 */
export function pcmOf(s: SongSpec, from: number, to: number): Int16Array {
  const end = Math.min(to, s.secs * 48_000);
  const out = new Int16Array(Math.max(0, end - from) * 2);
  const beat = 60 / s.bpm;
  const drop = s.dropBar === null ? null : barAt(s, s.dropBar) / 1000;
  const sweep = drop === null ? 0 : Math.min(4 * beat * 4, drop / 2);
  const quiet = new Set((s.stopBars ?? []).map((b) => b * 4 + 3));
  const drums = s.energy > 0.25;
  const loud = 0.35 + 0.6 * s.energy;
  for (let k = 0; k < out.length / 2; k++) {
    const n = from + k;
    const t = n / 48_000;
    const pos = (t - s.first / 1000) / beat;
    const i = Math.floor(pos);
    if (pos < 0 || quiet.has(i)) continue;
    const u = (pos - i) * beat;
    const inBar = i % 4;
    const full = drop === null || t >= drop;
    const level = loud * (full ? 1 : 0.5) * (s.accents?.includes(i) ? 1.4 : 1);
    const chord = CHORDS[Math.floor(i / 4) % CHORDS.length]!;
    let v = 0;
    for (const hz of chord) v += 0.05 * Math.sin(TAU * hz * t);
    if (drums) {
      if (inBar % 2 === 0) v += (inBar === 0 ? 0.75 : 0.5) * Math.sin(TAU * (48 * u + 4 * (1 - Math.exp(-u * 30)))) * Math.exp(-u * 11);
      else v += 0.4 * noise(n) * Math.exp(-u * 18) + 0.25 * Math.sin(TAU * 190 * u) * Math.exp(-u * 20);
      const e = u < beat / 2 ? u : u - beat / 2;
      v += (0.05 + 0.22 * s.brightness) * (noise(n) - noise(n - 1)) * 0.5 * Math.exp(-e * 60) * (u < beat / 2 ? 1 : 0.6);
    } else {
      const g = inBar === 0 ? 0.5 : inBar === 2 ? 0.34 : 0.26;
      const hz = chord[inBar % 3]!;
      v += g * Math.min(1, u * 300) * (Math.sin(TAU * hz * u) + 0.4 * Math.sin(TAU * 2 * hz * u)) * Math.exp(-u * 3);
      if (inBar === 0) v += 0.35 * Math.min(1, u * 300) * Math.sin((TAU * chord[0]! * u) / 2) * Math.exp(-u * 2);
    }
    if (drop !== null) {
      if (full) v += 0.28 * Math.sin((TAU * chord[0]! * t) / 4) + 0.08 * Math.sin((TAU * chord[0]! * t) / 2);
      else if (t > drop - sweep) v += 0.25 * ((t - drop + sweep) / sweep) ** 2 * noise(n);
    }
    out[k * 2] = out[k * 2 + 1] = Math.max(-1, Math.min(1, v * level)) * 32_000;
  }
  return out;
}
