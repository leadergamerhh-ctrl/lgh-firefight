/**
 * A song's hit map: where its bars, phrases, strong hits, cut-outs and drop are, from the analysis plus Hayden's
 * fixes (his tapped tempo, dragged downbeat and dragged drop always win). Pure.
 */
import { gridOf, UNSURE, type Hit, type MusicAnalysis, type MusicFix } from "../../cinematic/music";

/** A measured hit counts as "on the grid" within this (the analyser uses the same number). */
export const HIT_GRID_MS = 30;

export interface HitMap {
  durMs: number;
  bpm: number;
  beatMs: number;
  beats: number[];
  bars: number[];
  phrases: number[];
  /** Everything an elim can land on, in time order (the drop included). */
  hits: Hit[];
  stops: number[];
  drop: number | null;
  /** The beat can't be trusted: Soft sync only. */
  unsure: boolean;
}

/** Index of the first value ≥ t. */
export function lowerBound(xs: readonly number[], t: number): number {
  let a = 0;
  let b = xs.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (xs[m]! < t) a = m + 1;
    else b = m;
  }
  return a;
}

/** The value nearest to t (null when there are none). */
export function nearestOf(xs: readonly number[], t: number): number | null {
  if (!xs.length) return null;
  const i = lowerBound(xs, t);
  const a = xs[i - 1];
  const b = xs[i];
  return a === undefined ? b! : b === undefined ? a : t - a <= b - t ? a : b;
}

export function hitMap(a: MusicAnalysis, fix: MusicFix = {}): HitMap {
  const g = gridOf(a, fix);
  const beats = g.beatsMs;
  const bars = g.barsIdx.map((i) => beats[i]!);
  const phrases = g.phrasesIdx.map((i) => beats[i]!);
  const regridded = fix.bpm !== undefined || fix.downbeatMs !== undefined;
  const dropMoved = fix.dropMs !== undefined;
  const out: Hit[] = [];
  for (const h of a.hitsMs ?? []) {
    if (h.kind === "drop") continue;
    if (h.kind === "stop") {
      out.push(h);
      continue;
    }
    if (!regridded) {
      out.push(h);
      continue;
    }
    // With his own grid, a measured hit only counts where his beats are, and "downbeat" means his bar lines.
    const near = nearestOf(beats, h.ms);
    if (near === null || Math.abs(near - h.ms) > HIT_GRID_MS) continue;
    const bar = nearestOf(bars, h.ms);
    out.push({ ...h, kind: bar !== null && Math.abs(bar - h.ms) <= HIT_GRID_MS ? "downbeat" : "accent" });
  }
  if (fix.bpm !== undefined) {
    // He told us where the beat is: beats without a measured attack still count, as weak hits.
    const at = out.map((h) => h.ms).sort((x, y) => x - y);
    const isBar = new Set(bars);
    for (const b of beats) {
      const n = nearestOf(at, b);
      if (n === null || Math.abs(n - b) > HIT_GRID_MS) out.push({ ms: b, strength: isBar.has(b) ? 0.4 : 0.25, kind: isBar.has(b) ? "downbeat" : "accent" });
    }
  }
  // The measured drop sits on the attack itself; his own one on the bar line he picked.
  const measured = (a.hitsMs ?? []).find((h) => h.kind === "drop")?.ms ?? null;
  const drop = dropMoved ? g.dropMs : regridded ? g.dropMs : (measured ?? g.dropMs);
  const hits = out.filter((h) => drop === null || h.kind === "stop" || Math.abs(h.ms - drop) > HIT_GRID_MS);
  if (drop !== null) hits.push({ ms: drop, strength: 1, kind: "drop" });
  hits.sort((x, y) => x.ms - y.ms);
  return {
    durMs: a.durationMs,
    bpm: g.bpm,
    beatMs: g.beatMs,
    beats,
    bars,
    phrases,
    hits,
    stops: a.stopsMs ?? [],
    drop,
    unsure: beats.length < 4 || (a.confidence < UNSURE && !regridded),
  };
}
