/**
 * 2.6 Drag Anywhere: Hayden's own moves on kept sounds, as pure project changes (the store wraps each in one undo
 * step). A sound moved onto footage is pinned to that footage's frame (it rides along with trims, moves and ripple
 * deletes and becomes Orphaned if the footage is cut); one moved onto a gap is pinned to the timeline time ("free").
 * Nothing here runs without his drag, click or key press.
 */
import { uid, type Project } from "../../edit/model";
import { isFree, isGuarded, protectedTag, resolveCuePosition, sfxOf, srcFrameAt } from "../engine/board";
import { COMEDY_CATS } from "../engine/palette";
import { autoGain } from "../engine/suggest";
import type { Category, SfxCue, SfxProject, Sound } from "../types";

const withSfx = (p: Project, f: (s: SfxProject) => SfxProject): Project => ({ ...p, sfx: f(sfxOf(p)) });
const patchCue = (p: Project, id: string, f: (q: SfxCue) => SfxCue): Project => withSfx(p, (x) => ({ ...x, cues: x.cues.map((q) => (q.id === id ? f(q) : q)) }));
const findCue = (p: Project, id: string) => sfxOf(p).cues.find((q) => q.id === id && q.status === "approved") ?? null;

/** The cue with its anchor set for a sequence frame: footage under it → that recording frame; a gap → free. */
export function anchoredAt(p: Project, q: SfxCue, seqF: number): SfxCue {
  const f = Math.max(0, Math.round(seqF));
  const under = srcFrameAt(p, f);
  if (under) {
    const { anchor: _a, seqF: _s, ...rest } = q;
    void _a;
    void _s;
    return { ...rest, clipId: under.clip.id, mediaKey: under.clip.mediaKey, srcF: under.srcF };
  }
  return { ...q, anchor: "sequence", seqF: f };
}

/** Move a kept sound so its cue (its hit point) sits on `seqF`. Null when nothing would change. */
export function moveCue(p: Project, cueId: string, seqF: number): Project | null {
  const q = findCue(p, cueId);
  const at = q && resolveCuePosition(p, q);
  if (!q || (at && at.seqF === Math.round(seqF))) return null;
  return patchCue(p, cueId, (x) => ({ ...anchoredAt(p, x, seqF), moved: true }));
}

/** A second kept cue of the same sound, its hit on `seqF` (Alt+drag, or Duplicate in the block's menu). */
export function duplicateCue(p: Project, cueId: string, seqF: number, now = Date.now()): { p: Project; id: string } | null {
  const q = findCue(p, cueId);
  if (!q) return null;
  const id = uid("q");
  const copy: SfxCue = { ...anchoredAt(p, { ...q, id, createdAt: now, decidedAt: now }, seqF), placedBy: "drag", moved: true };
  return { p: withSfx(p, (x) => ({ ...x, cues: [...x.cues, copy] })), id };
}

/** "Pin to timeline time": the sound stays at its timeline time whatever happens to the footage under it. */
export function pinToTimeline(p: Project, cueId: string): Project | null {
  const q = findCue(p, cueId);
  const at = q && resolveCuePosition(p, q);
  if (!q || !at || isFree(q)) return null;
  return patchCue(p, cueId, (x) => ({ ...x, anchor: "sequence", seqF: at.seqF }));
}

/** "Pin to footage": back onto the recording frame under it. Null on a gap (nothing to pin to). */
export function pinToFootage(p: Project, cueId: string): Project | null {
  const q = findCue(p, cueId);
  const at = q && resolveCuePosition(p, q);
  if (!q || !at || !isFree(q) || !srcFrameAt(p, at.seqF)) return null;
  return patchCue(p, cueId, (x) => anchoredAt(p, x, at.seqF));
}

// ------------------------------------------------------------------ M2: drag in, drag around (§4.2)

/** The protected tag's name when a comedy sound would land on a protected clip at `seqF` (the drop asks first). */
export function guardAt(p: Project, category: Category | null, seqF: number): { clipId: string; tag: string } | null {
  if (!category || !COMEDY_CATS.includes(category)) return null;
  const under = srcFrameAt(p, Math.max(0, Math.round(seqF)));
  if (!under) return null;
  const s = sfxOf(p);
  if (!isGuarded(under.clip, s)) return null;
  const id = protectedTag(under.clip, s);
  return { clipId: under.clip.id, tag: p.tags.find((t) => t.id === id)?.name ?? "protected" };
}

export interface PlaceOpts {
  placedBy: "drag" | "library" | "swipe";
  /** Hayden said yes to a comedy sound on this protected clip: logged as that clip's override. */
  allowOn?: string | null;
  evidence?: string;
  now?: number;
}

/** A sound Hayden dropped (a card, a library row, or "Place at playhead"): a new kept sound whose hit lands on `seqF`. */
export function placeSound(p: Project, s: Sound, seqF: number, o: PlaceOpts): { p: Project; id: string } {
  const now = o.now ?? Date.now();
  const id = uid("q");
  const base: SfxCue = {
    id,
    clipId: "",
    mediaKey: "",
    srcF: 0,
    momentType: "manual",
    soundId: s.id,
    soundHash: s.hash,
    soundPath: s.path,
    soundName: s.name,
    category: s.category,
    gainDb: autoGain(s),
    soundStartMs: Math.max(0, Math.round(s.headMs)),
    leadMs: Math.max(0, Math.round(s.attackMs - s.headMs)),
    durMs: s.durMs,
    status: "approved",
    source: "manual",
    evidence: o.evidence ?? (o.placedBy === "library" ? "Hayden dragged it from the library onto the timeline" : "Hayden dropped it on the timeline"),
    licence: s.licence,
    createdAt: now,
    decidedAt: now,
    placedBy: o.placedBy,
  };
  let q = anchoredAt(p, base, seqF);
  let next = p;
  if (o.allowOn) {
    next = withSfx(next, (x) => ({ ...x, overrides: [...new Set([...x.overrides, o.allowOn!])] }));
    q = { ...q, override: true };
  }
  return { p: withSfx(next, (x) => ({ ...x, cues: [...x.cues, q] })), id };
}

/** Move a kept sound by whole sequence frames (, and . on a selected block; it may cross onto another clip). */
export function nudgeCue(p: Project, cueId: string, frames: number): Project | null {
  const q = findCue(p, cueId);
  const at = q && resolveCuePosition(p, q);
  if (!q || !at) return null;
  return moveCue(p, cueId, Math.max(0, at.seqF + frames));
}

const fpsOf = (p: Project) => p.seq.fps[0] / p.seq.fps[1];
const toF = (p: Project, ms: number) => Math.round((ms / 1000) * fpsOf(p));
/** Shortest a trimmed sound may get. */
export const MIN_SOUND_MS = 40;

/**
 * Trim the head: playback starts `startMs` into the file. By default the hit stays where it is on the picture (the
 * block's start moves); with `keepStart` (Ctrl) the block's start stays and the hit moves with the trim.
 */
export function trimHead(p: Project, cueId: string, startMs: number, keepStart = false): Project | null {
  const q = findCue(p, cueId);
  const at = q && resolveCuePosition(p, q);
  if (!q || !at) return null;
  const lead = q.leadMs ?? 0;
  const attack = q.soundStartMs + lead;
  const end = q.soundEndMs ?? q.durMs;
  const hi = keepStart ? end - MIN_SOUND_MS : Math.min(attack, end - MIN_SOUND_MS);
  const s = Math.round(Math.max(0, Math.min(hi, startMs)));
  if (s === q.soundStartMs) return null;
  const nextLead = Math.max(0, attack - s);
  if (!keepStart) return patchCue(p, cueId, (x) => ({ ...x, soundStartMs: s, leadMs: nextLead, moved: true }));
  // The block's start stays put: the hit lands later (or earlier) by the change in lead.
  const startF = at.seqF - toF(p, lead);
  const hitF = startF + toF(p, nextLead);
  return patchCue(p, cueId, (x) => ({ ...anchoredAt(p, { ...x, soundStartMs: s, leadMs: nextLead }, hitF), moved: true }));
}

/** Trim the tail: playback stops `endMs` into the file (the end of the file drops the field again). */
export function trimTail(p: Project, cueId: string, endMs: number): Project | null {
  const q = findCue(p, cueId);
  if (!q) return null;
  const e = Math.round(Math.max(q.soundStartMs + MIN_SOUND_MS, Math.min(q.durMs, endMs)));
  const cur = q.soundEndMs ?? q.durMs;
  if (e === cur) return null;
  return patchCue(p, cueId, (x) => {
    const { soundEndMs: _e, ...rest } = x;
    void _e;
    return e >= x.durMs ? { ...rest, moved: true } : { ...rest, soundEndMs: e, moved: true };
  });
}

/** Swap the sound on a kept cue, keeping its place, hit point and (unless Hayden never changed it) re-suggesting gain. */
export function replaceCueSound(p: Project, cueId: string, s: Sound, gainChanged = false): Project | null {
  const q = findCue(p, cueId);
  if (!q || q.soundHash === s.hash) return null;
  return patchCue(p, cueId, (x) => {
    const { soundEndMs: _e, ...rest } = x;
    void _e;
    return {
      ...rest,
      soundId: s.id,
      soundHash: s.hash,
      soundPath: s.path,
      soundName: s.name,
      category: s.category,
      licence: s.licence,
      durMs: s.durMs,
      soundStartMs: Math.max(0, Math.round(s.headMs)),
      leadMs: Math.max(0, Math.round(s.attackMs - s.headMs)),
      gainDb: gainChanged ? x.gainDb : autoGain(s),
    };
  });
}
