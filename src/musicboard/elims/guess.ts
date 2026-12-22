/**
 * The fallback when no elim sound was taught: the end of a burst of shot-like sounds, inside a fight, followed by at
 * least 1.5 s without another. It is only ever a possible elim, with a low confidence; Hayden decides. Pure.
 */
import type { Segment } from "../../core/types";

export const QUIET_AFTER_MS = 1500;
const MIN_SHOTS = 3;

export interface Guess {
  ms: number;
  score: number;
}

export function guessElims(hitTimes: ArrayLike<number>, segments: readonly Pick<Segment, "label" | "startMs" | "endMs">[]): Guess[] {
  const fights = segments.filter((s) => s.label === "FIGHT");
  const out: Guess[] = [];
  const n = hitTimes.length;
  let first = 0;
  let f = 0;
  for (let i = 0; i < n; i++) {
    const t = hitTimes[i]!;
    if (i + 1 < n && hitTimes[i + 1]! - t < QUIET_AFTER_MS) continue;
    const shots = i - first + 1;
    const from = first;
    first = i + 1;
    if (shots < MIN_SHOTS) continue;
    while (f < fights.length && fights[f]!.endMs <= t) f++;
    const fight = fights[f];
    if (!fight || t < fight.startMs) continue;
    // More shots close together at the end: a little surer. Never more than 0.4.
    let close = 0;
    for (let k = i; k >= from && t - hitTimes[k]! <= 1000; k--) close++;
    out.push({ ms: t, score: Math.min(0.4, 0.2 + 0.03 * close) });
  }
  return out;
}
