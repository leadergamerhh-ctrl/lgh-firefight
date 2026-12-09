/**
 * Per-frame evidence: who is talking, and when the game track shows action. Pure.
 *
 * Action is judged against the game track's own quiet baseline: short-term loudness over the baseline by the
 * threshold (12 / 9 / 6 dB, or calibrated), or shot-like sounds at the hits-per-second rate (1.5/s), or an
 * explosion-like rumble. Hysteresis (exit 3 dB lower) and a 0.5 s hold stop flicker. Each active stretch is then
 * tightened to its first and last frame of real evidence, so its edges sit on the action (within one 50 ms frame).
 */
import { FRAME_MS } from "../core/types";

export const SILENCE_DB = -60;
const HOLD = Math.round(500 / FRAME_MS);
const WIN = Math.round(500 / FRAME_MS);
export const MIXED_MIN_FRAMES = 10;

export interface GameLane {
  source: "game" | "mixed";
  db: Float32Array;
  st: Float32Array;
  base: Float32Array;
  hits: Uint8Array;
  boom: Uint8Array;
  bleed: Uint8Array;
  hitTimes: Float64Array;
}

export function hitWindow(g: GameLane): Uint16Array {
  const n = g.hits.length;
  const pre = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + (g.bleed[i] ? 0 : g.hits[i]!);
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = pre[Math.min(n, i + WIN + 1)]! - pre[Math.max(0, i - WIN)]!;
  return out;
}

export function excessAt(g: GameLane, i: number, voice?: Uint8Array): number {
  if (g.bleed[i] || (g.source === "mixed" && voice?.[i])) return -Infinity;
  return g.st[i]! - g.base[i]!;
}

export function gameActivity(g: GameLane, thr: number, hitsPerSec: number, voice?: Uint8Array): Uint8Array {
  const n = g.db.length;
  const enterHits = Math.max(1, Math.round(hitsPerSec));
  const stayHits = Math.max(1, Math.round(hitsPerSec / 2));
  const hw = hitWindow(g);
  const masked = new Uint8Array(n);
  if (g.source === "mixed" && voice) {
    const R = Math.round(500 / FRAME_MS);
    for (let i = 0; i < n; i++) if (voice[i]) for (let k = Math.max(0, i - R); k <= Math.min(n - 1, i + R); k++) masked[k] = 1;
  }
  const out = new Uint8Array(n);
  let on = false;
  let held = HOLD;
  for (let i = 0; i < n; i++) {
    const ex = masked[i] ? -Infinity : excessAt(g, i, voice);
    const boom = !!g.boom[i] && !g.bleed[i] && !(masked[i] && voice?.[i]);
    const hits = masked[i] ? 0 : hw[i]!;
    const enter = boom || ex >= thr || hits >= enterHits;
    const stay = boom || ex >= thr - 3 || hits >= stayHits;
    held++;
    if (!on && enter) {
      on = true;
      held = 0;
    } else if (on && !stay && held >= HOLD) {
      on = false;
      held = 0;
    }
    out[i] = on ? 1 : 0;
  }
  const strong = (i: number) => (!g.bleed[i] && ((g.hits[i]! > 0 && !masked[i]) || g.boom[i]! > 0)) || (!masked[i] && excessAt(g, i, voice) > -Infinity && g.db[i]! - g.base[i]! >= thr);
  for (let i = 0; i < n; ) {
    if (!out[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && out[j]) j++;
    let a = i;
    while (a < j && !strong(a)) a++;
    let b = j - 1;
    while (b >= a && !strong(b)) b--;
    if (a > b) for (let k = i; k < j; k++) out[k] = 0;
    else {
      for (let k = i; k < a; k++) out[k] = 0;
      for (let k = b + 1; k < j; k++) out[k] = 0;
      if (g.source === "mixed" && b - a + 1 < MIXED_MIN_FRAMES) {
        let sure = false;
        for (let k = a; k <= b && !sure; k++) sure = g.boom[k]! > 0 && !g.bleed[k];
        if (!sure) for (let k = a; k <= b; k++) out[k] = 0;
      }
    }
    i = j;
  }
  return out;
}

/** Spreads motion samples over 50 ms frames: frames between two samples take the later sample's values. */
export function motionFrames(samples: { tMs: number; diff: number; edges: number }[], frames: number, maxGapMs: number): { diff: Float32Array; edges: Float32Array } {
  const s = [...samples].sort((a, b) => a.tMs - b.tMs);
  const diff = new Float32Array(frames).fill(NaN);
  const edges = new Float32Array(frames).fill(NaN);
  for (let k = 1; k < s.length; k++) {
    const a = s[k - 1]!;
    const b = s[k]!;
    if (b.tMs - a.tMs > maxGapMs || Number.isNaN(b.diff)) continue;
    for (let i = Math.floor(a.tMs / FRAME_MS); i < Math.min(frames, Math.ceil(b.tMs / FRAME_MS)); i++) {
      diff[i] = b.diff;
      edges[i] = b.edges;
    }
  }
  // Frames before the first measured interval take its values.
  const first = s.find((x, k) => k > 0 && !Number.isNaN(x.diff));
  if (first) for (let i = 0; i < frames && Number.isNaN(diff[i]!) && i * FRAME_MS < first.tMs; i++) {
    diff[i] = first.diff;
    edges[i] = first.edges;
  }
  const last = s[s.length - 1];
  if (last && !Number.isNaN(last.diff))
    for (let i = Math.floor(last.tMs / FRAME_MS); i < Math.min(frames, Math.ceil((last.tMs + 2500) / FRAME_MS)); i++) {
      diff[i] = last.diff;
      edges[i] = last.edges;
    }
  return { diff, edges };
}
