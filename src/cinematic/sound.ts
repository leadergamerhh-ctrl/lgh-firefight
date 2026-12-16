/**
 * Intro sound design with SFX Board (§B10), pure. After Build, the intro's key points ask SFX Board's engine for
 * ideas from Hayden's own library: a whoosh into each dissolve or flash, a riser in the bar before the music drop,
 * an impact when a place card or the episode title lands, a low bed under a calm opening, and a comedy accent only
 * on Burst slots that are Reaction/Funny and not protected (Cinematic, Emotional). Ideas are worked out live and
 * start Pending; only Hayden's decisions are stored, in the version, anchored to the intro slot (or card) so they
 * move with it on a re-fit; a re-fit that removes the slot makes the cue Orphaned (excluded from exports, listed).
 */
import { suggest, type Idea, type Use } from "../sfxboard/engine/suggest";
import { type Category, type RejectReason, type SfxPrefs, type Sound } from "../sfxboard/types";
import type { Taste } from "../sfxboard/engine/taste";
import type { Assembly, Card, Slot } from "./assemble";
import type { Style } from "./styles";

export type IntroCueKind = "whoosh" | "riser" | "impact" | "bed" | "accent";
export const INTRO_CUE_NAME: Record<IntroCueKind, string> = { whoosh: "Whoosh", riser: "Riser", impact: "Impact", bed: "Ambience bed", accent: "Comedy accent" };

/** What a cue is pinned to: an intro slot (by id) or a card (by kind and act). */
export type IntroAnchor = { slot: string } | { card: string };
export const cardKey = (c: Pick<Card, "kind" | "act">) => `${c.kind}:${c.act}`;
const anchorKey = (a: IntroAnchor) => ("slot" in a ? `s:${a.slot}` : `c:${a.card}`);

export interface IntroPoint {
  key: string;
  kind: IntroCueKind;
  anchor: IntroAnchor;
  /** From the anchor's start. */
  offsetMs: number;
  /** Intro time (resolved now). */
  atMs: number;
  /** The slot it shows under in the inspector (cards: the slot they sit over or start in). */
  slotId: string | null;
  categories: Category[];
  hints: string[];
  evidence: string;
}

export interface IntroCue {
  id: string;
  pointKey: string;
  kind: IntroCueKind;
  anchor: IntroAnchor;
  offsetMs: number;
  soundId: string | null;
  soundHash: string | null;
  soundPath: string | null;
  soundName: string | null;
  category: Category | null;
  gainDb: number;
  soundStartMs: number;
  leadMs: number;
  durMs: number;
  status: "approved" | "rejected" | "clean";
  reason?: RejectReason;
  evidence: string;
  licence: string;
  createdAt: number;
  decidedAt: number;
}

export interface IntroSound {
  cues?: IntroCue[];
}

/** Comedy categories: never on a protected (Cinematic/Emotional) slot. */
export const COMEDY: Category[] = ["comedy", "fail", "reaction", "stop"];

export interface PointInputs {
  /** The music drop in intro time, and one bar's length (null: no song / no drop). */
  dropMs: number | null;
  barMs: number | null;
  /** The slot's footage is tagged Funny (or it plays a Reaction). */
  funny: (s: Slot) => boolean;
  /** The slot's footage carries a protected tag (Cinematic, Emotional). */
  guarded: (s: Slot) => boolean;
}

const slotAt = (b: Assembly, ms: number) => b.slots.find((s) => s.startMs <= ms && s.endMs > ms) ?? null;

/** Where the intro's sound ideas go. Deterministic: the same intro gives the same points in the same order. */
export function introPoints(b: Assembly, style: Style, inp: PointInputs): IntroPoint[] {
  const out: IntroPoint[] = [];
  const add = (p: Omit<IntroPoint, "key">) => out.push({ ...p, key: `${p.kind}@${anchorKey(p.anchor)}` });
  const first = b.slots.find((s) => s.src);
  const calm = first && ["opening", "story"].includes(first.actKind);
  if (first && calm) add({ kind: "bed", anchor: { slot: first.id }, offsetMs: 0, atMs: first.startMs, slotId: first.id, categories: ["ambience"], hints: ["ambience", "wind", "room", "drone"], evidence: "Under the calm opening" });
  b.slots.forEach((s, i) => {
    if (i === 0 || !s.src) return;
    if (s.transitionIn === "dissolve" || s.transitionIn === "flash") add({ kind: "whoosh", anchor: { slot: s.id }, offsetMs: 0, atMs: s.startMs, slotId: s.id, categories: ["transition"], hints: ["whoosh", "swoosh", "swish", "woosh"], evidence: s.transitionIn === "flash" ? "A white flash into this shot" : "A dissolve into this shot" });
  });
  if (inp.dropMs !== null && inp.barMs && inp.dropMs - inp.barMs >= 0 && inp.dropMs < b.lengthMs) {
    const at = Math.round(inp.dropMs - inp.barMs);
    // Over a card on its own there's no slot: pin it to the shot it leads into (a negative offset).
    const s = slotAt(b, at) ?? b.slots.find((x) => x.startMs >= at && x.src) ?? null;
    if (s) add({ kind: "riser", anchor: { slot: s.id }, offsetMs: at - s.startMs, atMs: at, slotId: s.id, categories: ["suspense", "transition"], hints: ["riser", "rise", "build", "tension"], evidence: "Builds through the bar before the music drop" });
  }
  for (const c of b.cards) {
    if (c.kind !== "location" && c.kind !== "title") continue;
    const under = c.slotId ?? slotAt(b, c.startMs)?.id ?? null;
    add({ kind: "impact", anchor: { card: cardKey(c) }, offsetMs: 0, atMs: c.startMs, slotId: under, categories: ["impact"], hints: ["impact", "boom", "hit", "slam"], evidence: c.kind === "title" ? "The episode title lands" : "The place card lands" });
  }
  for (const s of b.slots) {
    const act = style.acts[s.act];
    if (s.actKind !== "burst" || !act?.comedy || !s.src || inp.guarded(s)) continue;
    if (s.role !== "reaction" && !inp.funny(s)) continue;
    const off = Math.round((s.endMs - s.startMs) * 0.6);
    add({ kind: "accent", anchor: { slot: s.id }, offsetMs: off, atMs: s.startMs + off, slotId: s.id, categories: ["comedy", "stop", "reaction"], hints: ["record", "scratch", "stop", "boing"], evidence: s.role === "reaction" ? "A reaction in the Burst" : "A funny moment in the Burst" });
  }
  return out.sort((a, b2) => a.atMs - b2.atMs || (a.key < b2.key ? -1 : 1));
}

/** Where a decided cue sits now (null: Orphaned, its slot or card is gone). */
export function cueAtMs(b: Assembly, q: Pick<IntroCue, "anchor" | "offsetMs">): number | null {
  if ("slot" in q.anchor) {
    const id = q.anchor.slot;
    const s = b.slots.find((x) => x.id === id && x.src);
    return s ? Math.max(0, Math.min(s.endMs - 1, s.startMs + q.offsetMs)) : null;
  }
  const key = q.anchor.card;
  const c = b.cards.find((x) => cardKey(x) === key);
  return c ? c.startMs + q.offsetMs : null;
}

export const introCues = (s: IntroSound | undefined) => s?.cues ?? [];
export const orphanedIntro = (b: Assembly, s: IntroSound | undefined) => introCues(s).filter((q) => q.status === "approved" && cueAtMs(b, q) === null);
/** Approved, placed cues with their intro time, by time (what exports use). */
export function placedIntro(b: Assembly, s: IntroSound | undefined): (IntroCue & { atMs: number })[] {
  return introCues(s)
    .flatMap((q) => {
      const at = q.status === "approved" ? cueAtMs(b, q) : null;
      return at === null ? [] : [{ ...q, atMs: at }];
    })
    .sort((a, b2) => a.atMs - b2.atMs);
}

export interface IntroIdeaCtx {
  sounds: Sound[];
  prefs: SfxPrefs;
  taste: Taste;
}

/** The point's state: decided (approved / clean), or pending ideas. */
export function pointState(s: IntroSound | undefined, point: IntroPoint): "approved" | "clean" | "pending" {
  const q = introCues(s).find((x) => x.pointKey === point.key && (x.status === "approved" || x.status === "clean"));
  return q?.status === "approved" ? "approved" : q?.status === "clean" ? "clean" : "pending";
}

/** Up to 3 ideas for one point from Hayden's library (SFX Board's engine, intro context). */
export function ideasForPoint(b: Assembly, s: IntroSound | undefined, point: IntroPoint, ctx: IntroIdeaCtx, count = 3): Idea[] {
  const cues = introCues(s);
  const uses: Use[] = placedIntro(b, s).map((q) => ({ hash: q.soundHash ?? "", family: "", seqMs: q.atMs, category: q.category }));
  const rejectedHere = new Set(cues.filter((q) => q.pointKey === point.key && q.status === "rejected" && q.soundHash).map((q) => q.soundHash!));
  const cue = { srcMs: point.atMs, type: "intro" as const, score: 50, evidence: point.evidence, hints: point.hints };
  // The intro's own repeat rule: a sound once per intro (its families are spread by the engine's diversity pass).
  return suggest({ sounds: ctx.sounds, cues: [cue], cueSeqMs: [point.atMs], uses, prefs: { ...ctx.prefs, maxUses: 1 }, taste: ctx.taste, rejectedHere, categories: point.categories, context: "intro" }, count);
}

export function cueFromIdea(point: IntroPoint, idea: Idea | null, status: IntroCue["status"], now: number, reason?: RejectReason): IntroCue {
  const snd = idea?.sound;
  return {
    id: `iq-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    pointKey: point.key,
    kind: point.kind,
    anchor: point.anchor,
    offsetMs: point.offsetMs,
    soundId: snd?.id ?? null,
    soundHash: snd?.hash ?? null,
    soundPath: snd?.path ?? null,
    soundName: snd?.name ?? null,
    category: snd?.category ?? null,
    gainDb: idea?.gainDb ?? 0,
    soundStartMs: idea?.soundStartMs ?? 0,
    leadMs: snd ? Math.max(0, Math.round(snd.attackMs - snd.headMs)) : 0,
    durMs: snd?.durMs ?? 0,
    status,
    ...(reason ? { reason } : {}),
    evidence: point.evidence,
    licence: snd?.licence ?? "",
    createdAt: now,
    decidedAt: now,
  };
}

/** Hayden's decision on a point: approving or leaving it clean replaces an earlier approval there; rejections add up. */
export function decide(s: IntroSound | undefined, q: IntroCue): IntroSound {
  const cues = introCues(s);
  const kept = q.status === "rejected" ? cues : cues.filter((x) => !(x.pointKey === q.pointKey && (x.status === "approved" || x.status === "clean")));
  return { ...s, cues: [...kept, q] };
}

export const undecide = (s: IntroSound | undefined, id: string): IntroSound => ({ ...s, cues: introCues(s).filter((q) => q.id !== id) });
export const updateCue = (s: IntroSound | undefined, id: string, f: (q: IntroCue) => IntroCue): IntroSound => ({ ...s, cues: introCues(s).map((q) => (q.id === id ? f(q) : q)) });

/** True when no comedy category could reach this slot (the protected-slot rule, for tests and the inspector). */
export const comedyFree = (points: IntroPoint[], slotId: string) => points.filter((p) => p.slotId === slotId).every((p) => !p.categories.some((c) => COMEDY.includes(c)));
