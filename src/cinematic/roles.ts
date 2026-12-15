/**
 * What every stretch of footage is good for in an intro: a 0–1 score per role from the shot finder's measurements,
 * the existing audio analysis (fights, shot-like sounds, ★ reactions, talking) and Hayden's tags. Pure and
 * deterministic; the weights are one table, snapshot-tested, so a change to them is always deliberate.
 */
import type { Segment } from "../core/types";
import type { Project } from "../edit/model";
import { ROLES, type Candidate, type Hud, type HueFamily, type Move, type Role, type ShotIndex, type ShotWindow } from "./types";

/** Tag ids by name (the project may have renamed or reordered them). */
export interface TagIds {
  select: number | null;
  funny: number | null;
  cinematic: number | null;
  emotional: number | null;
}
export function tagIds(p: Pick<Project, "tags">): TagIds {
  const find = (n: string) => p.tags.find((t) => t.name.toLowerCase() === n)?.id ?? null;
  return { select: p.tags.find((t) => t.id === 1)?.id ?? find("select"), funny: find("funny"), cinematic: find("cinematic"), emotional: find("emotional") };
}

export function family(hue: number): HueFamily {
  if (hue < 0) return "neutral";
  if (hue >= 190 && hue < 265) return "blue";
  if (hue >= 265 && hue < 335) return "magenta";
  if (hue >= 25 && hue < 70) return "gold";
  if (hue >= 70 && hue < 190) return "green";
  return "red";
}

const MOVE_NAME: Record<Move, string> = { static: "still camera", push: "slow push", pan: "slow pan", orbit: "orbit", fast: "fast camera" };

/** How well each camera move suits a role (0–1). */
export const MOVE_FIT: Record<"establishing" | "walkin" | "detail" | "backplate", Record<Move, number>> = {
  establishing: { static: 1, pan: 1, push: 0.8, orbit: 0.6, fast: 0 },
  walkin: { push: 1, orbit: 0.7, pan: 0.5, static: 0.4, fast: 0 },
  detail: { static: 1, push: 0.6, pan: 0.2, orbit: 0.2, fast: 0 },
  backplate: { static: 1, push: 0.6, pan: 0.3, orbit: 0.2, fast: 0 },
};
/** Extra points from Hayden's tags. */
export const TAG_BOOST = { cinematic: 0.15, emotional: 0.15, funny: 0.2, select: 0.2 } as const;
const NO_HUD: Record<Hud, number> = { none: 1, partial: 0.35, full: 0 };

/** What the audio analysis says about a source range. */
export interface Heard {
  fight: number;
  hits: number;
  reaction: number;
  talk: number;
}
export function heard(segs: readonly Segment[] | undefined, a: number, b: number): Heard {
  const h: Heard = { fight: 0, hits: 0, reaction: 0, talk: 0 };
  if (!segs?.length || b <= a) return h;
  for (const s of segs) {
    const o = Math.min(b, s.endMs) - Math.max(a, s.startMs);
    if (o <= 0) continue;
    const share = o / (b - a);
    if (s.label === "FIGHT") h.fight += share;
    if (s.label === "TALK") h.talk += share;
    if (s.reaction) h.reaction += share;
    h.hits += s.hits * (o / Math.max(1, s.endMs - s.startMs));
  }
  h.fight = Math.min(1, h.fight);
  h.talk = Math.min(1, h.talk);
  h.reaction = Math.min(1, h.reaction);
  return h;
}

const c01 = (x: number) => Math.max(0, Math.min(1, x));

export function quality(w: ShotWindow): number {
  return c01(0.35 * w.sharp + 0.25 * w.steadiness + 0.2 * Math.min(1, w.colourful / 0.6) + 0.2 * w.contrast - 0.5 * (w.flash + w.fade));
}

export function roleScores(w: ShotWindow, hud: Hud, h: Heard, tags: readonly number[], ids: TagIds): Record<Role, number> {
  const nh = NO_HUD[hud];
  const has = (id: number | null) => id !== null && tags.includes(id);
  const colour = Math.min(1, w.colourful / 0.6);
  const calm = 1 - Math.min(1, w.motion * 2);
  const q = quality(w);
  const r = {} as Record<Role, number>;
  r.establishing = nh * (0.3 * w.sky + 0.25 * colour + 0.25 * MOVE_FIT.establishing[w.move] + 0.2 * (1 - w.figure));
  r.walkin = nh * (0.45 * w.figure + 0.35 * MOVE_FIT.walkin[w.move] + 0.2 * w.steadiness);
  r.portrait = nh * (0.4 * w.figure + 0.25 * calm + 0.35 * Math.max(w.silhouette, w.contrast));
  r.detail = nh * (0.45 * w.sharp + 0.35 * MOVE_FIT.detail[w.move] + 0.2 * (1 - w.sky));
  r.overhead = nh * 0.8 * (0.4 * (1 - w.sky) + 0.3 * w.steadiness + 0.3 * (w.move === "static" ? 1 : 0.3)) * (1 - 0.5 * w.figure);
  r.action = 0.45 * h.fight + 0.3 * Math.min(1, h.hits / 4) + 0.25 * Math.min(1, w.motion * 2);
  r.reaction = 0.5 * h.reaction + 0.3 * h.talk + 0.2 * (has(ids.funny) ? 1 : 0);
  r.backplate = MOVE_FIT.backplate[w.move] * (0.4 * (1 - w.brightness) + 0.3 * (1 - w.sharp) + 0.3 * (1 - w.contrast)) * (0.3 + 0.7 * nh);
  if (has(ids.cinematic)) for (const k of ["establishing", "walkin", "portrait"] as const) r[k] += TAG_BOOST.cinematic * nh;
  if (has(ids.emotional)) r.portrait += TAG_BOOST.emotional * nh;
  if (has(ids.funny)) r.reaction += TAG_BOOST.funny;
  r.hero = Math.max(r.portrait, r.walkin) * (0.6 + 0.4 * q) + (has(ids.select) ? TAG_BOOST.select * nh : 0) + (has(ids.cinematic) ? TAG_BOOST.cinematic * nh : 0);
  for (const k of ROLES) r[k] = Math.round(c01(r[k]) * 1000) / 1000;
  return r;
}

/** The evidence line: no HUD / HUD, the camera move, and the two strongest picture signals. */
export function whyLine(w: ShotWindow, hud: Hud, h: Heard): string {
  const parts = [hud === "none" ? "No HUD" : hud === "partial" ? "Some HUD" : "HUD on screen", MOVE_NAME[w.move]];
  const signals: [number, string][] = [
    [w.figure, "figure in the centre"],
    [w.silhouette * 1.2, "silhouette"],
    [w.sky, "open sky"],
    [Math.min(1, w.colourful / 0.6) * 0.8, `${family(w.hue) === "neutral" ? "muted" : family(w.hue)} colours`],
    [w.sharp * 0.7, "sharp detail"],
    [h.fight, "a fight"],
    [h.reaction * 1.1, "★ your reaction"],
    [Math.min(1, h.hits / 4) * 0.9, "shot-like sounds"],
  ];
  signals.sort((a, b) => b[0] - a[0]);
  for (const [v, t] of signals.slice(0, 2)) if (v >= 0.35) parts.push(t);
  return parts.join(" · ");
}

export type HudOverrides = Readonly<Record<string, "none" | "full">>;

/**
 * Every candidate in the project: each recording's shot windows, minus stretches Hayden put in the Cut pile, with
 * his HUD corrections applied and the tags of the timeline clip each sits in.
 */
export function candidates(p: Project, shots: Readonly<Record<string, ShotIndex | undefined>>, overrides: HudOverrides = {}): Candidate[] {
  const ids = tagIds(p);
  const out: Candidate[] = [];
  const fpsOf = new Map(p.media.map((m) => [m.key, m.fps[0] / m.fps[1]]));
  const ms = (key: string, f: number) => (f / (fpsOf.get(key) ?? 60)) * 1000;
  const piled = p.cutPile.map((c) => ({ key: c.clip.mediaKey, a: ms(c.clip.mediaKey, c.clip.inF), b: ms(c.clip.mediaKey, c.clip.outF) }));
  const onTimeline = p.seq.items.flatMap((it) => (it.kind === "clip" ? [{ key: it.clip.mediaKey, a: ms(it.clip.mediaKey, it.clip.inF), b: ms(it.clip.mediaKey, it.clip.outF), tags: it.clip.tags, starred: it.clip.starred }] : []));
  for (const m of p.media) {
    const ix = shots[m.key];
    if (!ix) continue;
    for (const [i, w] of ix.windows.entries()) {
      const mid = (w.startMs + w.endMs) / 2;
      // In the Cut pile (and not also on the timeline): Hayden rejected it.
      const inTl = onTimeline.find((c) => c.key === m.key && c.a <= mid && c.b > mid);
      if (!inTl && piled.some((c) => c.key === m.key && c.a <= mid && c.b > mid)) continue;
      const tags = inTl ? (inTl.starred && ids.select !== null && !inTl.tags.includes(ids.select) ? [...inTl.tags, ids.select] : [...inTl.tags]) : [];
      const hud: Hud = overrides[m.key] ?? w.hud;
      const h = heard(p.segments[m.key], w.startMs, w.endMs);
      out.push({ id: `${m.key}:${i}`, mediaKey: m.key, startMs: w.startMs, endMs: w.endMs, hud, move: w.move, family: family(w.hue), roles: roleScores(w, hud, h, tags, ids), quality: quality(w), tags, why: whyLine(w, hud, h), w });
    }
  }
  return out;
}
