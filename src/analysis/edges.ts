/**
 * Safe edges (§5): a cut edge never clips action or words. An edge within 0.5 s of a shot-like sound, inside game
 * action, or inside talking (padded 0.4 s before / 0.6 s after) moves to the nearest safe point. Pure.
 */
import { FRAME_MS } from "../core/types";

export const HIT_CLEAR_MS = 500;
const MARGIN_MS = 20;
const STEP_MS = 10;

export interface EdgeCtx {
  durationMs: number;
  hitTimes: ArrayLike<number>;
  voice: Uint8Array;
  active: Uint8Array;
}

export function nearestHit(h: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = h.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (h[m]! < t) lo = m + 1;
    else hi = m;
  }
  let d = Infinity;
  if (lo < h.length) d = Math.min(d, Math.abs(h[lo]! - t));
  if (lo > 0) d = Math.min(d, Math.abs(h[lo - 1]! - t));
  return d;
}

export function edgeProblem(t: number, c: EdgeCtx): "shot" | "word" | null {
  if (t <= 0 || t >= c.durationMs) return null;
  if (nearestHit(c.hitTimes, t) < HIT_CLEAR_MS + MARGIN_MS) return "shot";
  const f = Math.floor(t / FRAME_MS);
  const g = Math.floor((t - 1) / FRAME_MS);
  for (const i of [f, g]) {
    if (i < 0 || i >= c.voice.length) continue;
    if (c.active[i]) return "shot";
    if (c.voice[i]) return "word";
  }
  return null;
}

export interface SafeEdge {
  t: number;
  movedMs: number;
  reason: "shot" | "word" | null;
}

/** The nearest safe point to `t`, preferring direction `out`; may move up to `inLimit` the other way. */
export function safeEdge(t: number, out: -1 | 1, c: EdgeCtx, inLimit: number, maxMs = 30_000): SafeEdge {
  const why = edgeProblem(t, c);
  if (!why) return { t, movedMs: 0, reason: null };
  for (let d = STEP_MS; d <= maxMs; d += STEP_MS) {
    const o = t + out * d;
    if (o <= 0) return { t: 0, movedMs: t, reason: why };
    if (o >= c.durationMs) return { t: c.durationMs, movedMs: c.durationMs - t, reason: why };
    if (!edgeProblem(o, c)) return { t: o, movedMs: d, reason: why };
    if (d <= inLimit) {
      const i = t - out * d;
      if (i > 0 && i < c.durationMs && !edgeProblem(i, c)) return { t: i, movedMs: d, reason: why };
    }
  }
  return { t, movedMs: 0, reason: why };
}
