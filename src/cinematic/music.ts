/**
 * Cinematic Open music (§B3): the analysed beat grid plus Hayden's fixes (tap tempo, ½× / 2×, dragged downbeat,
 * dragged drop, start offset), turned into the bars, phrases and drop the assembler cuts on. Pure.
 */

/** As measured by `src-tauri/src/cinematic/music.rs`. */
export interface MusicAnalysis {
  version: number;
  durationMs: number;
  bpm: number;
  confidence: number;
  beatsMs: number[];
  downbeatIdx: number;
  barsIdx: number[];
  phrasesIdx: number[];
  dropMs: number | null;
  energyPerBeat: number[];
  peaks: number[];
  /** Music Board (analysis version 2): the moments that can land on an elim, sudden cut-outs, and how it sounds. */
  hitsMs?: Hit[];
  stopsMs?: number[];
  brightness?: number;
  energyRange?: number;
  energy?: number;
}

export type HitKind = "downbeat" | "accent" | "drop" | "stop";
export interface Hit {
  ms: number;
  /** 0–1 against the song's own strongest. */
  strength: number;
  kind: HitKind;
}

/** Hayden's corrections. All optional; an empty object means "use what was measured". */
export interface MusicFix {
  /** A tempo he tapped (or the measured one after ½× / 2×). Rebuilds an even grid. */
  bpm?: number;
  /** Where the first downbeat is (ms in the song). */
  downbeatMs?: number;
  /** Where the drop is; null = there's no drop. */
  dropMs?: number | null;
  /** Where in the song the intro starts (ms). */
  offsetMs?: number;
  ending?: "cut" | "fade";
}

export interface Grid {
  bpm: number;
  beatMs: number;
  beatsMs: number[];
  /** Beat indices that start a bar (every 4 beats from the downbeat) and an 8-bar phrase. */
  barsIdx: number[];
  phrasesIdx: number[];
  dropMs: number | null;
  /** Measured or tapped. */
  source: "measured" | "fixed";
  durationMs: number;
}

export const BEATS_PER_BAR = 4;
export const BARS_PER_PHRASE = 8;
export const MIN_BPM = 60;
export const MAX_BPM = 180;
export const UNSURE = 0.4;

const nearest = (xs: readonly number[], t: number) => {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - t) < Math.abs(xs[best]! - t)) best = i;
  return best;
};

/** Bring a tempo into 60–180 BPM by octaves. */
export function foldBpm(bpm: number): number {
  if (!(bpm > 0) || !Number.isFinite(bpm)) return 0;
  let b = bpm;
  while (b < MIN_BPM) b *= 2;
  while (b > MAX_BPM) b /= 2;
  return b;
}

/** The grid the intro cuts on: the measured beats, or an even grid at Hayden's tempo through his downbeat. */
export function gridOf(a: MusicAnalysis, fix: MusicFix = {}): Grid {
  const dur = a.durationMs;
  let beats: number[];
  let downIdx: number;
  let bpm: number;
  const fixed = fix.bpm !== undefined && fix.bpm > 0;
  if (fixed || a.beatsMs.length < 2) {
    bpm = fixed ? fix.bpm! : a.bpm > 0 ? a.bpm : 120;
    const period = 60000 / bpm;
    const anchor = fix.downbeatMs ?? a.beatsMs[a.downbeatIdx] ?? 0;
    const first = anchor - Math.floor(anchor / period) * period;
    beats = [];
    for (let t = first; t < dur; t += period) beats.push(Math.round(t * 10) / 10);
    downIdx = beats.length ? nearest(beats, anchor) : 0;
  } else {
    bpm = a.bpm;
    beats = a.beatsMs.slice();
    downIdx = fix.downbeatMs !== undefined ? nearest(beats, fix.downbeatMs) : Math.min(a.downbeatIdx, beats.length - 1);
  }
  const bars: number[] = [];
  // Bars run every 4 beats both ways from the downbeat (a pickup before it still has bar lines).
  for (let i = downIdx % BEATS_PER_BAR; i < beats.length; i += BEATS_PER_BAR) bars.push(i);
  const phrases = bars.filter((b) => Math.abs(b - downIdx) % (BEATS_PER_BAR * BARS_PER_PHRASE) === 0);
  let dropMs: number | null;
  if (fix.dropMs !== undefined) dropMs = fix.dropMs === null ? null : snapToBar({ beatsMs: beats, barsIdx: bars }, fix.dropMs);
  else dropMs = a.dropMs === null ? null : snapToBar({ beatsMs: beats, barsIdx: bars }, a.dropMs);
  return { bpm: Math.round(bpm * 100) / 100, beatMs: 60000 / bpm, beatsMs: beats, barsIdx: bars, phrasesIdx: phrases, dropMs, source: fixed || fix.downbeatMs !== undefined || fix.dropMs !== undefined ? "fixed" : "measured", durationMs: dur };
}

export function snapToBar(g: Pick<Grid, "beatsMs" | "barsIdx">, t: number): number {
  if (!g.barsIdx.length) return Math.round(t);
  const lines = g.barsIdx.map((i) => g.beatsMs[i]!);
  return lines[nearest(lines, t)]!;
}
export function snapToBeat(g: Pick<Grid, "beatsMs">, t: number): number {
  return g.beatsMs.length ? g.beatsMs[nearest(g.beatsMs, t)]! : Math.round(t);
}

/**
 * Tap tempo: the tempo of the last taps (T pressed in time, at least 4, up to 8 used). Null when there are too few
 * taps or they're too uneven to trust. The median interval ignores one fumbled tap.
 */
export function tapTempo(tapsMs: readonly number[]): number | null {
  const t = tapsMs.slice(-8);
  if (t.length < 4) return null;
  const iv = t.slice(1).map((x, i) => x - t[i]!);
  const sorted = [...iv].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)]!;
  if (!(med > 0)) return null;
  const close = iv.filter((x) => Math.abs(x - med) / med < 0.2).length;
  // One fumbled tap spoils the two intervals around it; anything more uneven isn't a tempo.
  if (close < Math.max(3, iv.length - 2)) return null;
  const bpm = foldBpm(60000 / med);
  return Math.round(bpm * 10) / 10;
}

/** ½× / 2×: halve or double the tempo (kept inside 60–180 where possible; the grid is rebuilt evenly). */
export function scaleTempo(g: Grid, k: 0.5 | 2): number {
  const b = g.bpm * k;
  return Math.round((b < MIN_BPM / 1.0001 || b > MAX_BPM * 1.0001 ? g.bpm : b) * 100) / 100;
}

/** "Start so the drop lands at the Burst act": the song offset that puts the drop `burstAtMs` into the intro. */
export function offsetForDrop(g: Grid, burstAtMs: number): number | null {
  if (g.dropMs === null) return null;
  return Math.max(0, Math.round(g.dropMs - burstAtMs));
}

/** The plain note shown over the music panel, if any. */
export function musicNote(a: MusicAnalysis, fix: MusicFix, targetMs: number): { tone: "warn" | "info"; text: string } | null {
  if (!a.beatsMs.length && fix.bpm === undefined) return { tone: "warn", text: "No beat found in this music. Tap the tempo (T eight times in time), or the intro cuts on a steady 120 BPM." };
  if (a.confidence < UNSURE && fix.bpm === undefined && fix.downbeatMs === undefined) return { tone: "warn", text: "Beat detection unsure, tap the tempo." };
  const left = a.durationMs - (fix.offsetMs ?? 0);
  if (left < targetMs) return { tone: "info", text: `The music runs ${Math.round(left / 1000)} s from this start, so the intro will fit the music instead of ${Math.round(targetMs / 1000)} s.` };
  return null;
}

/** Beats inside [fromMs, toMs) in intro time (song time minus the offset). */
export function beatsIn(g: Grid, offsetMs: number, fromMs: number, toMs: number): number[] {
  return g.beatsMs.map((b) => b - offsetMs).filter((b) => b >= fromMs && b < toMs);
}
