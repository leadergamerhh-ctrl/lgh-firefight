/**
 * The SFX Board queue: every funny clip with its status (for the Bin's ♪ tab, the Inspector badge and swipe
 * review's counter), the density line. Counts are worked out once per project
 * version: the app's store changes far more often than the project does.
 */
import { layout, type Clip, type Project } from "../edit/model";
import { resolveCuePosition, approvedPlaced, clipState, cuesOf, funnyClips, sfxOf, type ClipState } from "./engine/board";
import { needsDecision } from "./engine/ideas";
import { FUNNY_CATEGORIES } from "./types";

export interface QueueRow {
  clip: Clip;
  state: ClipState;
  approved: number;
  /** Sequence frame where the clip starts. */
  start: number;
}

const counted = new WeakMap<Project, number>();
/** Funny clips that still need a decision. */
export function waitingCount(p: Project): number {
  let n = counted.get(p);
  if (n === undefined) counted.set(p, (n = needsDecision(p).length));
  return n;
}

const rowsOf = new WeakMap<Project, QueueRow[]>();
/** Every funny clip on the timeline, in timeline order. */
export function queueRows(p: Project): QueueRow[] {
  let r = rowsOf.get(p);
  if (r) return r;
  const starts = new Map<string, number>();
  for (const x of layout(p)) if (x.item.kind === "clip") starts.set(x.item.clip.id, x.start);
  r = funnyClips(p)
    .map((clip) => ({ clip, state: clipState(p, clip), approved: cuesOf(p, clip).filter((q) => q.status === "approved").length, start: starts.get(clip.id) ?? 0 }))
    .sort((a, b) => a.start - b.start);
  rowsOf.set(p, r);
  return r;
}

export const STATE_TEXT: Record<ClipState, string> = { needs: "No sound yet", approved: "Sound approved", clean: "Left clean", guarded: "Protected", rejected: "Ideas turned down" };

const clockOf = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** "Comedy sounds: 7 in 12:40 · about 1 every 1:50" (null when there are none). */
export function densityText(p: Project, runtimeMs: number): string | null {
  const n = approvedPlaced(p).filter((x) => x.cue.category !== null && FUNNY_CATEGORIES.includes(x.cue.category)).length;
  if (!n) return null;
  return `Comedy sounds: ${n} in ${clockOf(runtimeMs)}${n > 1 ? ` · about 1 every ${clockOf(runtimeMs / n)}` : ""}`;
}

/** A cue diamond on the timeline: approved = gold fill, pending = gold outline, clean = a small grey dash. */
export interface CueMark {
  clipId: string;
  /** Sequence frame it sits on. */
  frame: number;
  kind: "approved" | "pending" | "clean";
  cueId: string;
  /** Hover text: name · category · gain. */
  label: string;
}

const marksOf = new WeakMap<Project, CueMark[]>();
/** Every diamond the timeline draws, worked out once per project version (sorted by frame). */
export function cueMarks(p: Project): CueMark[] {
  let r = marksOf.get(p);
  if (r) return r;
  r = [];
  if (p.sfx?.cues.length) {
    const starts = new Map<string, number>();
    for (const x of layout(p)) if (x.item.kind === "clip") starts.set(x.item.clip.id, x.start);
    for (const q of sfxOf(p).cues) {
      if (q.status === "clean") {
        const at = starts.get(q.clipId);
        if (at !== undefined) r.push({ clipId: q.clipId, frame: at, kind: "clean", cueId: q.id, label: "Left clean (no sound)" });
        continue;
      }
      if (q.status !== "approved" && q.status !== "pending") continue;
      const a = resolveCuePosition(p, q);
      // A free sound on a gap has no clip to mark: its block on the SFX lane shows it.
      if (!a?.clip) continue;
      const label = [q.soundName ?? "Sound", q.category ?? "", `${q.gainDb > 0 ? "+" : ""}${q.gainDb} dB`].filter(Boolean).join(" · ");
      r.push({ clipId: a.clip.id, frame: a.seqF, kind: q.status, cueId: q.id, label: q.status === "pending" ? `${label} (pending)` : label });
    }
    r.sort((a, b) => a.frame - b.frame);
  }
  marksOf.set(p, r);
  return r;
}
