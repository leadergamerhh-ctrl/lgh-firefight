/**
 * What Hayden tends to approve and reject (§A3 "learns his taste"). Kept app-wide in app data
 * (sfx-board-taste.json), never in a project and never sent anywhere. Pure: every change returns a new object.
 */
import type { Category, MomentType, RejectReason } from "../types";

export interface Tally {
  a: number;
  r: number;
}
export interface Taste {
  version: 1;
  /** By sound content hash; `s` = "Don't like this sound" rejections. */
  sounds: Record<string, Tally & { s: number }>;
  families: Record<string, Tally>;
  /** By `${momentType}:${category}`; `v` = "Wrong vibe" rejections. */
  fits: Record<string, Tally & { v: number }>;
  /** "Too much" rejections and "Leave it clean" picks: he wants fewer sounds. */
  less: number;
  /** "Bad timing" rejections per moment type. */
  timing: Record<string, number>;
}

export const emptyTaste = (): Taste => ({ version: 1, sounds: {}, families: {}, fits: {}, less: 0, timing: {} });

export function parseTaste(raw: unknown): Taste {
  const t = emptyTaste();
  if (!raw || typeof raw !== "object") return t;
  const o = raw as Partial<Taste>;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  for (const [k, v] of Object.entries(obj(o.sounds))) t.sounds[k] = { a: n(obj(v).a), r: n(obj(v).r), s: n(obj(v).s) };
  for (const [k, v] of Object.entries(obj(o.families))) t.families[k] = { a: n(obj(v).a), r: n(obj(v).r) };
  for (const [k, v] of Object.entries(obj(o.fits))) t.fits[k] = { a: n(obj(v).a), r: n(obj(v).r), v: n(obj(v).v) };
  for (const [k, v] of Object.entries(obj(o.timing))) t.timing[k] = n(v);
  t.less = n(o.less);
  return t;
}

export interface Decision {
  hash: string | null;
  family: string | null;
  category: Category | null;
  momentType: MomentType;
  status: "approved" | "rejected" | "clean";
  reason?: RejectReason;
}

export function learn(t: Taste, d: Decision): Taste {
  const next: Taste = { ...t, sounds: { ...t.sounds }, families: { ...t.families }, fits: { ...t.fits }, timing: { ...t.timing } };
  if (d.status === "clean") {
    next.less = t.less + 1;
    return next;
  }
  const ok = d.status === "approved";
  if (d.hash) {
    const s = next.sounds[d.hash] ?? { a: 0, r: 0, s: 0 };
    next.sounds[d.hash] = { a: s.a + (ok ? 1 : 0), r: s.r + (ok ? 0 : 1), s: s.s + (d.reason === "sound" ? 1 : 0) };
  }
  if (d.family) {
    const f = next.families[d.family] ?? { a: 0, r: 0 };
    next.families[d.family] = { a: f.a + (ok ? 1 : 0), r: f.r + (ok || d.reason === "timing" ? 0 : 1) };
  }
  if (d.category) {
    const k = `${d.momentType}:${d.category}`;
    const f = next.fits[k] ?? { a: 0, r: 0, v: 0 };
    next.fits[k] = { a: f.a + (ok ? 1 : 0), r: f.r + (ok ? 0 : 1), v: f.v + (d.reason === "vibe" ? 1 : 0) };
  }
  if (d.reason === "much") next.less = t.less + 1;
  if (d.reason === "timing") next.timing[d.momentType] = (t.timing[d.momentType] ?? 0) + 1;
  return next;
}

/** Score change from taste for one sound on one kind of moment, with the reason (for the "why" line). */
export function tasteScore(t: Taste, hash: string, family: string, category: Category, momentType: MomentType): { delta: number; note: string | null } {
  let delta = 0;
  let note: string | null = null;
  const s = t.sounds[hash];
  if (s) {
    if (s.s > 0) return { delta: -1000, note: "you said you don't like this sound" };
    delta += 6 * s.a - 4 * s.r;
    if (s.a >= 2) note = `you've approved this sound ${s.a} times`;
  }
  const f = t.families[family];
  if (f) delta += 2 * f.a - 2 * f.r;
  const fit = t.fits[`${momentType}:${category}`];
  if (fit) {
    delta += 3 * fit.a - 2 * fit.r - 6 * fit.v;
    if (!note && fit.a >= 2) note = `you often pick ${category} sounds for moments like this`;
  }
  return { delta, note };
}
