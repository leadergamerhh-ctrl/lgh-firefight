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

/** The song itself, 48 kHz stereo 16-bit, samples [from, to). A kick on each beat, a hat between, a pad under it. */
export function pcmOf(s: SongSpec, from: number, to: number): Int16Array {
  const end = Math.min(to, s.secs * 48_000);
  const out = new Int16Array(Math.max(0, end - from) * 2);
  const beat = 60 / s.bpm;
  const drop = s.dropBar === null ? 0 : barAt(s, s.dropBar) / 1000;
  const quiet = new Set((s.stopBars ?? []).map((b) => b * 4 + 3));
  for (let k = 0; k < out.length / 2; k++) {
    const t = (from + k) / 48_000;
    const pos = (t - s.first / 1000) / beat;
    const i = Math.floor(pos);
    if (pos < 0 || quiet.has(i)) continue;
    const u = (pos - i) * beat;
    const level = (s.dropBar === null || t >= drop ? 1 : 0.45) * (0.35 + 0.5 * s.energy);
    const v = level * (0.7 * Math.sin(2 * Math.PI * (i % 4 === 0 ? 55 : 70) * u) * Math.exp(-u * 16) + 0.12 * Math.sin(2 * Math.PI * (180 + 400 * s.brightness) * t) + 0.1 * Math.sin(2 * Math.PI * 4000 * u) * Math.exp(-Math.abs(u - beat / 2) * 60));
    out[k * 2] = out[k * 2 + 1] = Math.max(-1, Math.min(1, v)) * 32_000;
  }
  return out;
}
