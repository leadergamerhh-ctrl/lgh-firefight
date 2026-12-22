/**
 * Elims on the project, pure. Decisions (his marks, confirmed and rejected ones) are saved in the project in recording
 * time; possible ones are derived each time from what the finder heard and the fallback guess. Nothing here can turn a
 * possible elim into an elim except `mark` and `confirm`, which only his key, click or swipe call.
 */
import { f2ms, fpsValue, layout, ms2f, uid, type Media, type Placed, type Project } from "../../edit/model";
import { srcFrameAt } from "../../sfxboard/engine/board";
import type { Elim, MusicProject } from "../types";

export const EMPTY: MusicProject = { elims: [], cues: [], picks: {} };
export const musicOf = (p: Project): MusicProject => p.music ?? EMPTY;
export const withMusic = (p: Project, f: (m: MusicProject) => MusicProject): Project => ({ ...p, music: f(musicOf(p)) });
const withElims = (p: Project, f: (e: Elim[]) => Elim[]) => withMusic(p, (m) => ({ ...m, elims: f(m.elims).sort((a, b) => (a.mediaKey < b.mediaKey ? -1 : a.mediaKey > b.mediaKey ? 1 : a.srcMs - b.srcMs)) }));

/** The word for a mark on screen and in exports: only Hayden's own or confirmed ones are called elims. */
export const isElim = (e: Pick<Elim, "source" | "status">) => e.status === "confirmed";
export const elimWord = (e: Pick<Elim, "source" | "status">) => (isElim(e) ? "Elim" : "Possible elim");

/** A mark closer than this to another one is the same moment. */
export const SAME_MS = 700;

/** The marks to show for a recording: his decisions, plus the possible ones he hasn't decided yet. */
export function possibleFrom(mediaKey: string, found: readonly { ms: number; score: number }[], source: "finder" | "guess", decided: readonly Elim[]): Elim[] {
  const near = decided.filter((e) => e.mediaKey === mediaKey);
  return found.flatMap((x) => {
    const ms = Math.round(x.ms);
    if (near.some((e) => Math.abs(e.srcMs - ms) < SAME_MS)) return [];
    return [{ id: `${source[0]}:${mediaKey}:${ms}`, mediaKey, srcMs: ms, source, status: "possible" as const, confidence: Math.round(x.score * 100) / 100 }];
  });
}

/** Mark elim: at a timeline frame, on the footage under it. A possible or rejected mark right there becomes his. */
export function mark(p: Project, seqF: number): { p: Project; elim: Elim } | null {
  const at = srcFrameAt(p, seqF);
  if (!at) return null;
  const srcMs = Math.round(f2ms(at.srcF, at.media.fps) * 1000) / 1000;
  const e: Elim = { id: uid("e"), mediaKey: at.media.key, srcMs, source: "hayden", status: "confirmed", confidence: 1 };
  const all = musicOf(p).elims;
  const tight = 1000 / fpsValue(at.media.fps) / 2;
  const same = all.find((x) => x.mediaKey === e.mediaKey && x.status === "confirmed" && Math.abs(x.srcMs - srcMs) <= tight);
  if (same) return null;
  // Rejected marks beside his own say nothing any more; other confirmed ones stay.
  return { p: withElims(p, (l) => [...l.filter((x) => !(x.status === "rejected" && x.mediaKey === e.mediaKey && Math.abs(x.srcMs - srcMs) < SAME_MS)), e]), elim: e };
}

/** Swipe or button: yes, that's an elim / no, it isn't. `e` may be a possible one that isn't in the project yet. */
export function decide(p: Project, e: Elim, status: "confirmed" | "rejected"): Project {
  const cur = musicOf(p).elims.find((x) => x.id === e.id);
  if (cur?.status === status) return p;
  const next: Elim = { ...(cur ?? e), status };
  if (status === "rejected") delete next.hero;
  // His own mark that he takes away leaves nothing behind.
  if (status === "rejected" && next.source === "hayden") return remove(p, e.id);
  return withElims(p, (l) => [...l.filter((x) => x.id !== e.id), next]);
}

/** Takes a mark off. A finder or guess mark is remembered as "not an elim", so it doesn't come straight back. */
export function remove(p: Project, id: string): Project {
  const e = musicOf(p).elims.find((x) => x.id === id);
  if (!e) return p;
  if (e.source !== "hayden") return decide(p, e, "rejected");
  return withElims(p, (l) => l.filter((x) => x.id !== id));
}

/** Moves a mark by timeline frames (dragging it, or the arrow buttons). Stays inside the recording. */
export function nudge(p: Project, id: string, frames: number): Project {
  const e = musicOf(p).elims.find((x) => x.id === id);
  const m = e && p.media.find((x) => x.key === e.mediaKey);
  if (!e || !m || !frames) return p;
  const ms = Math.max(0, Math.min(m.durationMs, e.srcMs + (frames * 1000) / fpsValue(p.seq.fps)));
  return withElims(p, (l) => l.map((x) => (x.id === id ? { ...x, srcMs: Math.round(ms * 1000) / 1000 } : x)));
}

export interface PlacedElim {
  elim: Elim;
  clipId: string;
  seqF: number;
}

/** Recording ms → its frame in that recording. */
export const srcFrameOf = (m: Pick<Media, "fps">, ms: number) => ms2f(ms, m.fps);

/** Every place these marks show on the timeline now (cut-away moments don't), in timeline order. */
export function placeElims(p: Project, elims: readonly Elim[], L: readonly Placed[] = layout(p)): PlacedElim[] {
  if (!elims.length) return [];
  const by = new Map<string, { f: number; e: Elim }[]>();
  const media = new Map(p.media.map((m) => [m.key, m]));
  for (const e of elims) {
    if (e.status === "rejected") continue;
    const m = media.get(e.mediaKey);
    if (!m) continue;
    const l = by.get(e.mediaKey);
    const x = { f: srcFrameOf(m, e.srcMs), e };
    if (l) l.push(x);
    else by.set(e.mediaKey, [x]);
  }
  const out: PlacedElim[] = [];
  for (const pl of L) {
    if (pl.item.kind !== "clip") continue;
    const c = pl.item.clip;
    const l = by.get(c.mediaKey);
    if (!l) continue;
    const ratio = fpsValue(p.seq.fps) / fpsValue(media.get(c.mediaKey)!.fps);
    const here: PlacedElim[] = [];
    for (const { f, e } of l) if (f >= c.inF && f < c.outF) here.push({ elim: e, clipId: c.id, seqF: Math.min(pl.end - 1, pl.start + Math.round((f - c.inF) * ratio)) });
    here.sort((a, b) => a.seqF - b.seqF);
    out.push(...here);
  }
  return out;
}

/** "Put the drop here": one per range, so the other marks in the range lose their star. */
export function setHero(p: Project, id: string, rangeElimIds: readonly string[], on = true): Project {
  const e = musicOf(p).elims.find((x) => x.id === id);
  if (!e || !isElim(e)) return p;
  return withElims(p, (l) =>
    l.map((x) => {
      if (x.id !== id && !(rangeElimIds.includes(x.id) && x.hero)) return x;
      const { hero, ...rest } = x;
      void hero;
      return x.id === id && on ? { ...rest, hero: true } : rest;
    }),
  );
}
