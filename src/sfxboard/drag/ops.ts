/**
 * 2.6 Drag Anywhere: Hayden's own moves on kept sounds, as pure project changes (the store wraps each in one undo
 * step). A sound moved onto footage is pinned to that footage's frame (it rides along with trims, moves and ripple
 * deletes and becomes Orphaned if the footage is cut); one moved onto a gap is pinned to the timeline time ("free").
 * Nothing here runs without his drag, click or key press.
 */
import { uid, type Project } from "../../edit/model";
import { isFree, resolveCuePosition, sfxOf, srcFrameAt } from "../engine/board";
import type { SfxCue, SfxProject } from "../types";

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
