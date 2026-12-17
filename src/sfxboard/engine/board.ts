/**
 * SFX Board on the project: which clips want sounds, where decided cues sit on the sequence now, and what is
 * orphaned. Cues are anchored to the recording's own frames, so trims, moves, splits and ripple deletes keep them
 * on the same moment without any bookkeeping. Pure.
 */
import { f2ms, fpsValue, layout, type Clip, type Media, type Project } from "../../edit/model";
import type { SfxCue, SfxProject, Sound } from "../types";
import { familyOf } from "../library/autoTag";
import type { Use } from "./suggest";

/** Default per-project SFX Board data, with tags found by name (Funny; Cinematic and Emotional are protected). */
export function defaultSfx(tags: Project["tags"]): SfxProject {
  const id = (n: string) => tags.find((t) => t.name.trim().toLowerCase() === n)?.id;
  const prot = [id("cinematic"), id("emotional")].filter((x): x is number => x !== undefined);
  return { cues: [], protectedTags: prot, funnyTag: id("funny") ?? 2, overrides: [], exportTrack: false, exportIdeas: false };
}

export const sfxOf = (p: Project): SfxProject => p.sfx ?? defaultSfx(p.tags);

export const isFunny = (c: Clip, s: SfxProject) => c.tags.includes(s.funnyTag);
export const protectedTag = (c: Clip, s: SfxProject): number | null => c.tags.find((t) => s.protectedTags.includes(t)) ?? null;
/** Protected and not overridden for this clip. */
export const isGuarded = (c: Clip, s: SfxProject) => protectedTag(c, s) !== null && !s.overrides.includes(c.id);

/** Source frame (recording rate) → sequence frame, for the kept clip that covers it. */
export interface Anchor {
  clip: Clip;
  media: Media;
  seqF: number;
  seqMs: number;
}

/** Where a recording frame sits on the sequence now (first kept clip that covers it), or null: orphaned. */
export function anchor(p: Project, mediaKey: string, srcF: number): Anchor | null {
  const media = p.media.find((m) => m.key === mediaKey);
  if (!media) return null;
  const ratio = fpsValue(p.seq.fps) / fpsValue(media.fps);
  for (const pl of layout(p)) {
    if (pl.item.kind !== "clip") continue;
    const c = pl.item.clip;
    if (c.mediaKey !== mediaKey || srcF < c.inF || srcF >= c.outF) continue;
    const seqF = Math.min(pl.end - 1, pl.start + Math.round((srcF - c.inF) * ratio));
    return { clip: c, media, seqF, seqMs: f2ms(seqF, p.seq.fps) };
  }
  return null;
}

/** A sound pinned to a timeline time (2.6 Drag Anywhere) rather than to a recording frame. */
export const isFree = (q: Pick<SfxCue, "anchor">) => q.anchor === "sequence";

/** Where a sound sits on the sequence now: its frame, and the footage under it (none on a gap). */
export interface CueSpot {
  seqF: number;
  seqMs: number;
  clip: Clip | null;
  media: Media | null;
}

const layouts = new WeakMap<Project["seq"], ReturnType<typeof layout>>();
const layoutOf = (p: Project) => {
  let L = layouts.get(p.seq);
  if (!L) layouts.set(p.seq, (L = layout(p)));
  return L;
};

/** The kept clip under a sequence frame (null on a gap or past the end). */
export function footageAt(p: Project, seqF: number): Anchor | null {
  for (const pl of layoutOf(p)) {
    if (pl.start > seqF) break;
    if (pl.end <= seqF || pl.item.kind !== "clip") continue;
    const c = pl.item.clip;
    const media = p.media.find((m) => m.key === c.mediaKey);
    return media ? { clip: c, media, seqF, seqMs: f2ms(seqF, p.seq.fps) } : null;
  }
  return null;
}

/** The recording frame under a sequence frame (for anchoring a dropped sound to its footage). */
export function srcFrameAt(p: Project, seqF: number): { clip: Clip; media: Media; srcF: number } | null {
  for (const pl of layoutOf(p)) {
    if (pl.start > seqF) break;
    if (pl.end <= seqF || pl.item.kind !== "clip") continue;
    const c = pl.item.clip;
    const media = p.media.find((m) => m.key === c.mediaKey);
    if (!media) return null;
    const ratio = fpsValue(media.fps) / fpsValue(p.seq.fps);
    return { clip: c, media, srcF: Math.max(c.inF, Math.min(c.outF - 1, c.inF + Math.round((seqF - pl.start) * ratio))) };
  }
  return null;
}

/**
 * Where a decided sound plays now (the one mapping the SFX lane, playback and every exporter share). On footage: the
 * first kept clip that covers its recording frame, or null when that footage was cut (Orphaned). Free: its timeline
 * frame, which stays put through edits, as sequence markers do in this app.
 */
export function resolveCuePosition(p: Project, q: SfxCue): CueSpot | null {
  if (!isFree(q)) return anchor(p, q.mediaKey, q.srcF);
  const seqF = Math.max(0, q.seqF ?? 0);
  const under = footageAt(p, seqF);
  return { seqF, seqMs: f2ms(seqF, p.seq.fps), clip: under?.clip ?? null, media: under?.media ?? null };
}

/** Cues that belong to this clip now (their frame is inside it), plus its "clean" decision. */
export function cuesOf(p: Project, c: Clip): SfxCue[] {
  return sfxOf(p).cues.filter((q) => (isFree(q) ? q.status === "approved" && resolveCuePosition(p, q)?.clip?.id === c.id : (q.mediaKey === c.mediaKey && q.srcF >= c.inF && q.srcF < c.outF) || (q.status === "clean" && q.clipId === c.id)));
}

export type ClipState = "needs" | "approved" | "clean" | "guarded" | "rejected";

/** What the panel and Shift+G need to know about a funny clip. */
export function clipState(p: Project, c: Clip): ClipState {
  const s = sfxOf(p);
  if (isGuarded(c, s)) return "guarded";
  const mine = cuesOf(p, c);
  if (mine.some((q) => q.status === "approved")) return "approved";
  if (mine.some((q) => q.status === "clean")) return "clean";
  if (mine.some((q) => q.status === "pending")) return "needs";
  if (mine.some((q) => q.status === "rejected")) return "rejected";
  return "needs";
}

/** Funny clips on the sequence, in timeline order. */
export function funnyClips(p: Project): Clip[] {
  const s = sfxOf(p);
  const out: Clip[] = [];
  for (const it of p.seq.items) if (it.kind === "clip" && isFunny(it.clip, s)) out.push(it.clip);
  return out;
}

/**
 * Approved cues that still sit somewhere on the sequence, with their sequence time; orphans are left out (never
 * exported). A free sound on a gap has no clip under it (`at.clip` null).
 */
export interface Placed {
  cue: SfxCue;
  at: CueSpot;
}
const placedOf = new WeakMap<Project, Placed[]>();
export function approvedPlaced(p: Project): Placed[] {
  let out = placedOf.get(p);
  if (out) return out;
  out = [];
  for (const cue of sfxOf(p).cues) {
    if (cue.status !== "approved") continue;
    const at = resolveCuePosition(p, cue);
    if (at) out.push({ cue, at });
  }
  out.sort((a, b) => a.at.seqF - b.at.seqF || (a.cue.id < b.cue.id ? -1 : 1));
  placedOf.set(p, out);
  return out;
}

export const orphaned = (p: Project): SfxCue[] => sfxOf(p).cues.filter((q) => q.status === "approved" && !isFree(q) && !anchor(p, q.mediaKey, q.srcF));

/** Approved sounds in use (for repeat, family and density rules). `except` leaves one cue out (when replacing it). */
export function usesOf(p: Project, except?: string): Use[] {
  return approvedPlaced(p)
    .filter((x) => x.cue.id !== except && x.cue.soundHash)
    .map((x) => ({ hash: x.cue.soundHash!, family: familyOf(x.cue.soundName ?? ""), seqMs: x.at.seqMs, category: x.cue.category }));
}

/** Recording ms ↔ source frame for a media. */
export const srcMs = (m: Media, f: number) => f2ms(f, m.fps);
export const srcF = (m: Media, ms: number) => Math.round((ms / 1000) * fpsValue(m.fps));

/** A sound the library no longer has (moved away, folder removed): kept on the cue, shown as missing. */
export const missing = (cue: SfxCue, byHash: Map<string, Sound>) => !!cue.soundHash && !byHash.has(cue.soundHash);
