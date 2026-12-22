/**
 * Ducking: how much the music dips under his voice. From the voice activity the app already measured; the same
 * points drive the preview and the rendered WAV. Pure. Only the music is turned down, never a recording's track.
 */
import { f2ms, layout, type Project } from "../../edit/model";
import type { Safety } from "../../state/analysis";
import type { DuckPrefs } from "../prefs";
import { FRAME } from "./context";

/** A level at a sequence time (ms); straight lines (in dB) between points. */
export interface DuckPoint {
  ms: number;
  db: number;
}

/** Shorter gaps between words don't bring the music back up. */
export const BRIDGE_MS = 350;

/** When he (or the party) talks, in sequence ms inside [fromF, toF). */
export function talkRuns(p: Project, fromF: number, toF: number, safety: (key: string) => Safety | undefined, prefs: Pick<DuckPrefs, "mic" | "party">): [number, number][] {
  if (!prefs.mic && !prefs.party) return [];
  const out: [number, number][] = [];
  const media = new Map(p.media.map((m) => [m.key, m]));
  const lo = f2ms(fromF, p.seq.fps);
  const hi = f2ms(toF, p.seq.fps);
  for (const pl of layout(p)) {
    if (pl.end <= fromF || pl.item.kind !== "clip") continue;
    if (pl.start >= toF) break;
    const c = pl.item.clip;
    const m = media.get(c.mediaKey);
    const s = safety(c.mediaKey);
    if (!m || !s) continue;
    const by = s.voiceBy;
    const masks = by ? [prefs.mic ? by.mic : null, prefs.party ? by.party : null].filter((x): x is Uint8Array => !!x) : [s.voice];
    // Recordings with no separate voice track: the voice heard in the mix.
    if (by && !by.mic && !by.party) masks.push(s.voice);
    if (!masks.length) continue;
    const a = f2ms(c.inF, m.fps);
    const b = f2ms(c.outF, m.fps);
    const at = f2ms(pl.start, p.seq.fps);
    let from = -1;
    for (let i = Math.floor(a / FRAME); i <= Math.ceil(b / FRAME); i++) {
      const on = i * FRAME < b && masks.some((x) => x[i]);
      if (on && from < 0) from = i;
      if (!on && from >= 0) {
        const x = Math.max(lo, at + Math.max(a, from * FRAME) - a);
        const y = Math.min(hi, at + Math.min(b, i * FRAME) - a);
        if (y > x) {
          const last = out[out.length - 1];
          if (last && x - last[1] <= BRIDGE_MS) last[1] = y;
          else out.push([x, y]);
        }
        from = -1;
      }
    }
  }
  return out;
}

/** The levels from `lo` to `hi` (ms): down before he starts, up after he stops, never faster than the settings. */
export function duckPoints(runs: readonly (readonly [number, number])[], d: Pick<DuckPrefs, "on" | "db" | "attackMs" | "releaseMs">, lo: number, hi: number): DuckPoint[] {
  if (!d.on || !runs.length || hi <= lo) return [];
  const pts: DuckPoint[] = [];
  const put = (ms: number, db: number) => {
    const last = pts[pts.length - 1];
    if (last && ms <= last.ms) last.db = Math.min(last.db, db);
    else pts.push({ ms, db });
  };
  // Where the level is while it comes back up after `end`.
  const rising = (t: number, end: number) => Math.min(0, d.db * (1 - (t - end) / d.releaseMs));
  let end = -Infinity;
  for (const [a, b] of runs) {
    const from = a - d.attackMs;
    if (end === -Infinity || from >= end + d.releaseMs) {
      if (end !== -Infinity) put(end + d.releaseMs, 0);
      if (from > lo) put(from, 0);
      put(Math.max(lo, a), d.db);
    } else if (from > end) {
      put(from, rising(from, end));
      put(a, d.db);
    }
    put(b, d.db);
    end = Math.max(end, b);
  }
  if (end + d.releaseMs <= hi) put(end + d.releaseMs, 0);
  else if (end < hi) put(hi, rising(hi, end));
  return pts;
}

/** The level at a time (0 dB before the first point and after the last one that is back up). */
export function duckAt(pts: readonly DuckPoint[], ms: number): number {
  if (!pts.length) return 0;
  if (ms <= pts[0]!.ms) return pts[0]!.db;
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i]!;
    if (ms > b.ms) continue;
    const a = pts[i - 1]!;
    return a.db + ((b.db - a.db) * (ms - a.ms)) / Math.max(1e-9, b.ms - a.ms);
  }
  return pts[pts.length - 1]!.db;
}
