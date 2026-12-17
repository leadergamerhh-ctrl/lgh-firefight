/**
 * Hayden's decisions on sound ideas, as pure project changes (the store wraps each in one undo step and a log
 * line). Nothing here runs without his click or key press.
 */
import { uid, type Clip, type Project } from "../../edit/model";
import type { RejectReason, SfxCue, SfxProject } from "../types";
import { anchor, cuesOf, isFree, isGuarded, sfxOf, srcF } from "./board";
import type { Idea } from "./suggest";
import { CINEMATIC_CATS } from "./palette";

const withSfx = (p: Project, f: (s: SfxProject) => SfxProject): Project => ({ ...p, sfx: f(sfxOf(p)) });

/** A cue for this idea on this clip (status set by the caller). */
export function cueFromIdea(p: Project, clip: Clip, idea: Idea, now: number): SfxCue {
  const media = p.media.find((m) => m.key === clip.mediaKey)!;
  return {
    id: uid("q"),
    clipId: clip.id,
    mediaKey: clip.mediaKey,
    srcF: srcF(media, idea.cue.srcMs),
    momentType: idea.cue.type,
    soundId: idea.sound.id,
    soundHash: idea.sound.hash,
    soundPath: idea.sound.path,
    soundName: idea.sound.name,
    category: idea.sound.category,
    gainDb: idea.gainDb,
    soundStartMs: idea.soundStartMs,
    leadMs: Math.max(0, Math.round(idea.sound.attackMs - idea.sound.headMs)),
    durMs: idea.sound.durMs,
    status: "pending",
    source: idea.cue.type === "manual" ? "manual" : "suggested",
    evidence: idea.cue.evidence,
    licence: idea.sound.licence,
    createdAt: now,
    decidedAt: null,
  };
}

export class GuardedError extends Error {}

/**
 * Approve an idea. Refused on a protected clip unless Hayden allowed comedy on it (Swipe Picks may still put a
 * cinematic sound there: `cinematicOk`). Clears "Leave it clean".
 */
export function approve(p: Project, clip: Clip, idea: Idea, now = Date.now(), opts: { cinematicOk?: boolean } = {}): Project {
  const s = sfxOf(p);
  if (isGuarded(clip, s) && !(opts.cinematicOk && CINEMATIC_CATS.includes(idea.sound.category))) throw new GuardedError("Protected clip");
  const cue: SfxCue = { ...cueFromIdea(p, clip, idea, now), status: "approved", decidedAt: now, override: s.overrides.includes(clip.id) || undefined };
  const drop = new Set(cuesOf(p, clip).filter((q) => q.status === "clean" || (q.status === "pending" && q.soundHash === idea.sound.hash)).map((q) => q.id));
  return withSfx(p, (x) => ({ ...x, cues: [...x.cues.filter((q) => !drop.has(q.id)), cue] }));
}

/** Reject an idea with a reason; the same sound isn't offered for this clip again. */
export function reject(p: Project, clip: Clip, idea: Idea, reason: RejectReason, now = Date.now()): Project {
  const cue: SfxCue = { ...cueFromIdea(p, clip, idea, now), status: "rejected", reason, decidedAt: now };
  return withSfx(p, (x) => ({ ...x, cues: [...x.cues.filter((q) => !(q.status === "pending" && q.clipId === clip.id && q.soundHash === idea.sound.hash)), cue] }));
}

/** "Leave it clean": this clip gets no sound. Its approved sounds come off (one undo brings them back). */
export function leaveClean(p: Project, clip: Clip, now = Date.now()): Project {
  const drop = new Set(cuesOf(p, clip).filter((q) => q.status !== "rejected").map((q) => q.id));
  const cue: SfxCue = { id: uid("q"), clipId: clip.id, mediaKey: clip.mediaKey, srcF: clip.inF, momentType: "manual", soundId: null, soundHash: null, soundPath: null, soundName: null, category: null, gainDb: 0, soundStartMs: 0, durMs: 0, status: "clean", source: "manual", evidence: "Hayden: leave it clean", licence: "", createdAt: now, decidedAt: now };
  return withSfx(p, (x) => ({ ...x, cues: [...x.cues.filter((q) => !drop.has(q.id)), cue] }));
}

/** Take a decision back (the idea becomes pending again). */
export const undecide = (p: Project, cueId: string): Project => withSfx(p, (x) => ({ ...x, cues: x.cues.filter((q) => q.id !== cueId) }));

/** Move an approved cue by whole recording frames, kept inside the clip it sits in. */
export function nudge(p: Project, cueId: string, frames: number): Project {
  const s = sfxOf(p);
  const cue = s.cues.find((q) => q.id === cueId);
  if (!cue) return p;
  if (isFree(cue)) {
    // A sound pinned to the timeline moves by sequence frames (never before 0).
    const sf = Math.max(0, (cue.seqF ?? 0) + frames);
    if (sf === cue.seqF) return p;
    return withSfx(p, (x) => ({ ...x, cues: x.cues.map((q) => (q.id === cueId ? { ...q, seqF: sf } : q)) }));
  }
  const at = anchor(p, cue.mediaKey, cue.srcF);
  if (!at) return p;
  const f = Math.max(at.clip.inF, Math.min(at.clip.outF - 1, cue.srcF + frames));
  if (f === cue.srcF) return p;
  return withSfx(p, (x) => ({ ...x, cues: x.cues.map((q) => (q.id === cueId ? { ...q, srcF: f } : q)) }));
}

export function setGain(p: Project, cueId: string, db: number): Project {
  const g = Math.round(Math.max(-30, Math.min(12, db)) * 2) / 2;
  return withSfx(p, (x) => ({ ...x, cues: x.cues.map((q) => (q.id === cueId ? { ...q, gainDb: g } : q)) }));
}

/** Allow (or stop allowing) comedy sounds on a protected clip. Stopping takes its approved sounds off. */
export function allowComedy(p: Project, clipId: string, on: boolean): Project {
  return withSfx(p, (x) => ({
    ...x,
    overrides: on ? [...new Set([...x.overrides, clipId])] : x.overrides.filter((i) => i !== clipId),
    cues: on ? x.cues : x.cues.filter((q) => !(q.clipId === clipId && q.status === "approved" && q.override)),
  }));
}

export const setSfxProject = (p: Project, patch: Partial<SfxProject>): Project => withSfx(p, (x) => ({ ...x, ...patch }));
