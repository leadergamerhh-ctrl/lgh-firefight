/**
 * 2.6 Drag Anywhere: the SFX lane is a view of the cue store, not an audio track. Every approved sound that sits
 * on the sequence becomes a block from where it starts (its hit lands on the cue) to where it stops, stacked into
 * rows so no two blocks on a row overlap. Pure; worked out once per project version.
 */
import { fpsValue, type Project } from "../../edit/model";
import { approvedPlaced, type CueSpot } from "../engine/board";
import type { SfxCue } from "../types";

export interface LaneBlock {
  cue: SfxCue;
  at: CueSpot;
  /** Sequence frames: where the sound starts and stops; `hitF` is the cue itself (its attack lands there). */
  startF: number;
  endF: number;
  hitF: number;
  row: number;
}

/** Most rows the lane grows to; anything that overlaps more than this shares the last row. */
export const MAX_ROWS = 3;

/**
 * Where a decided sound starts and stops on the sequence when its cue sits on `seqF` (the same arithmetic the
 * exporters use: the hit lands on the cue, the sound plays from its trimmed head to its trimmed tail).
 */
export function cueSpan(p: Pick<Project, "seq">, cue: Pick<SfxCue, "leadMs" | "durMs" | "soundStartMs" | "soundEndMs">, seqF: number): { startF: number; endF: number } {
  const fps = fpsValue(p.seq.fps);
  const fr = (ms: number) => Math.round((ms / 1000) * fps);
  const startF = Math.max(0, seqF - fr(cue.leadMs ?? 0));
  const len = Math.max(1, fr((cue.soundEndMs ?? cue.durMs) - cue.soundStartMs));
  return { startF, endF: startF + len };
}

/** Greedy rows: each block takes the first row whose last block has ended (input sorted by start). */
export function stackRows<T extends { startF: number; endF: number }>(blocks: T[], max = MAX_ROWS): number[] {
  const ends: number[] = [];
  return blocks.map((b) => {
    let r = ends.findIndex((e) => e <= b.startF);
    if (r < 0) r = ends.length < max ? ends.length : max - 1;
    ends[r] = Math.max(ends[r] ?? 0, b.endF);
    return r;
  });
}

const cache = new WeakMap<Project, LaneBlock[]>();
/** Every block on the SFX lane, sorted by start. */
export function laneBlocks(p: Project): LaneBlock[] {
  let out = cache.get(p);
  if (out) return out;
  const raw = approvedPlaced(p)
    .map(({ cue, at }) => ({ cue, at, hitF: at.seqF, ...cueSpan(p, cue, at.seqF) }))
    .sort((a, b) => a.startF - b.startF || (a.cue.id < b.cue.id ? -1 : 1));
  const rows = stackRows(raw);
  out = raw.map((b, i) => ({ ...b, row: rows[i]! }));
  cache.set(p, out);
  return out;
}

/** How many rows the lane needs (0 = no blocks). */
export const laneRowCount = (blocks: readonly LaneBlock[]) => blocks.reduce((m, b) => Math.max(m, b.row + 1), 0);

/** Only the blocks that touch frames [f0, f1] (binary search on the start; the longest block bounds the look-back). */
export function visibleBlocks(blocks: readonly LaneBlock[], f0: number, f1: number): LaneBlock[] {
  if (!blocks.length) return [];
  let longest = 0;
  for (const b of blocks) longest = Math.max(longest, b.endF - b.startF);
  let lo = 0;
  let hi = blocks.length;
  const from = f0 - longest;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid]!.startF < from) lo = mid + 1;
    else hi = mid;
  }
  const out: LaneBlock[] = [];
  for (let i = lo; i < blocks.length && blocks[i]!.startF <= f1; i++) if (blocks[i]!.endF >= f0) out.push(blocks[i]!);
  return out;
}

/**
 * Where an approved sound plays: it starts where its block starts on the SFX lane (the hit, minus the lead the cue
 * keeps), from its trimmed head, and a trimmed tail stops it early. The same arithmetic as the lane and the exports.
 */
export function playWindow(cue: Pick<SfxCue, "leadMs" | "soundStartMs" | "soundEndMs">, hitSeqMs: number, snd: { attackMs: number; headMs: number }): { seqStartMs: number; fileFromMs: number; stopAfterMs: number | null } {
  const seqStartMs = cue.leadMs !== undefined ? hitSeqMs - cue.leadMs : hitSeqMs - Math.max(0, snd.attackMs - snd.headMs);
  return { seqStartMs, fileFromMs: cue.soundStartMs, stopAfterMs: cue.soundEndMs !== undefined ? Math.max(0, cue.soundEndMs - cue.soundStartMs) : null };
}
