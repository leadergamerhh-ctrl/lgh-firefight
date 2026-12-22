/**
 * What Hayden tends to keep and replace, for songs, moods and vibes. App-wide (app data `music-taste`), never in a
 * project and never sent anywhere. Pure: every change returns a new object.
 */
import type { SongMood, Vibe } from "../types";

interface Tally {
  /** Kept. */
  k: number;
  /** Replaced. */
  r: number;
}
export interface MusicTaste {
  version: 1;
  /** By content hash. */
  songs: Record<string, Tally>;
  /** By `${vibe}:${mood}`. */
  fits: Record<string, Tally>;
}
export const emptyTaste = (): MusicTaste => ({ version: 1, songs: {}, fits: {} });

export function parseTaste(raw: unknown): MusicTaste {
  const t = emptyTaste();
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const o = obj(raw);
  for (const [k, v] of Object.entries(obj(o.songs))) t.songs[k] = { k: n(obj(v).k), r: n(obj(v).r) };
  for (const [k, v] of Object.entries(obj(o.fits))) t.fits[k] = { k: n(obj(v).k), r: n(obj(v).r) };
  return t;
}

/** One swipe: keep +, replace −. (Skip teaches nothing, so it never comes here.) */
export function learn(t: MusicTaste, d: { hash: string; moods: readonly SongMood[]; vibe: Vibe; kept: boolean }): MusicTaste {
  const up = (x: Tally | undefined): Tally => ({ k: (x?.k ?? 0) + (d.kept ? 1 : 0), r: (x?.r ?? 0) + (d.kept ? 0 : 1) });
  const fits = { ...t.fits };
  for (const m of d.moods) fits[`${d.vibe}:${m}`] = up(fits[`${d.vibe}:${m}`]);
  return { version: 1, songs: { ...t.songs, [d.hash]: up(t.songs[d.hash]) }, fits };
}

/** −20…+15, with the reason when it says something. */
export function tasteScore(t: MusicTaste, hash: string, moods: readonly SongMood[], vibe: Vibe): { delta: number; note: string | null } {
  const s = t.songs[hash];
  let v = 0;
  let note: string | null = null;
  if (s) {
    v += Math.min(9, s.k * 3) - Math.min(14, s.r * 5);
    if (s.k > s.r) note = "you kept it before";
    else if (s.r > s.k) note = "you replaced it before";
  }
  let fit = 0;
  for (const m of moods) {
    const f = t.fits[`${vibe}:${m}`];
    if (f && f.k + f.r >= 3) fit += ((f.k - f.r) / (f.k + f.r)) * 6;
  }
  v += Math.max(-6, Math.min(6, fit));
  if (!note && fit >= 3) note = "you often keep songs like this here";
  return { delta: Math.round(Math.max(-20, Math.min(15, v))), note };
}
