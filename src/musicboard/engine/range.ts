/**
 * The stretch of timeline a song is for: one clip, or the clips from the first to the last selected one. Pure.
 */
import { layout, type Clip, type Placed, type Project } from "../../edit/model";
import type { MusicCue, MusicPicksRecord } from "../types";
import { musicOf } from "../elims/ops";

export interface MusicRange {
  /** First clip and length: the same range after a save and a reload. */
  id: string;
  startF: number;
  endF: number;
  clips: Clip[];
  clipIds: string[];
}

const make = (L: readonly Placed[], a: number, b: number): MusicRange | null => {
  const xs = L.slice(a, b + 1);
  const clips = xs.flatMap((x) => (x.item.kind === "clip" ? [x.item.clip] : []));
  if (!clips.length) return null;
  const startF = xs[0]!.start;
  const endF = xs[xs.length - 1]!.end;
  return { id: `${clips[0]!.id}:${endF - startF}`, startF, endF, clips, clipIds: clips.map((c) => c.id) };
};

/** The range from the first to the last of these clips (everything between them included). */
export function rangeOf(p: Project, clipIds: readonly string[]): MusicRange | null {
  const L = layout(p);
  const want = new Set(clipIds);
  let a = -1;
  let b = -1;
  L.forEach((x, i) => {
    if (x.item.kind !== "clip" || !want.has(x.item.clip.id)) return;
    if (a < 0) a = i;
    b = i;
  });
  return a < 0 ? null : make(L, a, b);
}

/** Pieces of one fight are this close together in the recording. */
const SAME_FIGHT_MS = 10_000;

/** Every fight on the timeline: neighbouring FIGHT clips of one recording count as one. */
export function fightRanges(p: Project): MusicRange[] {
  const L = layout(p);
  const fps = new Map(p.media.map((m) => [m.key, m.fps[0] / m.fps[1]]));
  const out: MusicRange[] = [];
  let a = -1;
  const flush = (b: number) => {
    if (a >= 0) {
      const r = make(L, a, b);
      if (r) out.push(r);
    }
    a = -1;
  };
  L.forEach((x, i) => {
    const c = x.item.kind === "clip" ? x.item.clip : null;
    if (!c || c.label !== "FIGHT") return flush(i - 1);
    const prev = a >= 0 ? L[i - 1]!.item : null;
    if (prev?.kind === "clip") {
      const gap = ((c.inF - prev.clip.outF) / (fps.get(c.mediaKey) ?? 60)) * 1000;
      if (prev.clip.mediaKey !== c.mediaKey || gap < 0 || gap > SAME_FIGHT_MS) flush(i - 1);
    }
    if (a < 0) a = i;
  });
  flush(L.length - 1);
  return out;
}

/** The whole fight these clips are part of, when that's more than what is selected. */
export function widerFight(p: Project, r: MusicRange): MusicRange | null {
  const f = fightRanges(p).find((x) => x.clipIds.includes(r.clipIds[0]!));
  return f && f.clipIds.length > r.clipIds.length && r.clipIds.every((id) => f.clipIds.includes(id)) ? f : null;
}

/** His saved choices for a range. A trimmed range keeps them: the same clips are the same range. */
export function recordOf(p: Project, r: Pick<MusicRange, "id" | "clipIds">): MusicPicksRecord {
  const picks = musicOf(p).picks;
  const exact = picks[r.id];
  if (exact) return exact;
  const key = r.clipIds.join();
  for (const rec of Object.values(picks)) if (rec.clipIds?.join() === key) return rec;
  return NO_RECORD;
}
const NO_RECORD: MusicPicksRecord = {};

/** The kept song for a range: the one kept for any of its clips. */
export function cueOf(p: Project, r: Pick<MusicRange, "id" | "clipIds">): MusicCue | null {
  const cues = musicOf(p).cues;
  return cues.find((q) => q.rangeId === r.id) ?? cues.find((q) => q.clipIds.some((id) => r.clipIds.includes(id))) ?? null;
}

/** How early music for this range may start and how late it may end: never into other kept music or the intro. */
export function roomFor(p: Project, r: MusicRange): { startF: number; minF: number; maxF: number } {
  const mine = new Set(musicOf(p).cues.filter((q) => q.rangeId === r.id || q.clipIds.some((id) => r.clipIds.includes(id))).map((q) => q.id));
  const fps = p.seq.fps[0] / p.seq.fps[1];
  let minF = 0;
  let maxF = Infinity;
  const block = (a: number, b: number) => {
    if (a < r.startF && b > minF) minF = Math.min(b, r.endF);
    if (a >= r.startF && a < maxF && b > r.startF) maxF = Math.max(a, r.startF);
  };
  const track = musicOf(p).trackId;
  for (const c of p.audioClips ?? []) {
    if (c.trackId !== track || (c.musicCueId && mine.has(c.musicCueId))) continue;
    block(c.seqStartFrames, c.seqStartFrames + Math.max(1, Math.round(((c.srcOutMs - c.srcInMs) / 1000) * fps)));
  }
  for (const x of layout(p)) if (x.item.kind === "clip" && x.item.clip.intro && !r.clipIds.includes(x.item.clip.id)) block(x.start, x.end);
  return { startF: Math.max(r.startF, minF), minF, maxF };
}
