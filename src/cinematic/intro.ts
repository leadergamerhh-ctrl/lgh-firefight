/**
 * Cinematic Open's commands (§B1/§B4): intro versions, Build, Shuffle all, Shuffle slot, Lock, Swap and the re-fit
 * when the music, style, length or source changes. Everything lives in `project.cinematic` and every action is ONE
 * undo step through the editor's own history. Nothing here touches the main timeline.
 */
import { alternatives, assemble, swapInto, type Alternative, type AssembleInput, type Assembly, type Slot } from "./assemble";
import { gridOf, type Grid, type MusicAnalysis } from "./music";
import { candidates, tagIds } from "./roles";
import { BUILT_IN, DEFAULT_STYLE, type Style } from "./styles";
import { MAX_VERSIONS, type Candidate, type CinematicProject, type IntroVersion, type ShotIndex } from "./types";
import type { Project } from "../edit/model";

export const DEFAULT_LENGTH_MS = 90_000;
export const LENGTHS = [60_000, 90_000, 120_000] as const;

// ------------------------------------------------------------------ pure helpers

export function versionsOf(p: Project | null | undefined): readonly IntroVersion[] {
  return p?.cinematic?.versions ?? NONE;
}
const NONE: readonly IntroVersion[] = [];

export function activeOf(p: Project | null | undefined): IntroVersion | null {
  const vs = versionsOf(p);
  return vs.find((v) => v.id === p?.cinematic?.activeId) ?? vs[0] ?? null;
}

let idSeq = 0;
export function newId(): string {
  idSeq = (idSeq + 1) % 1_000_000;
  return `v${Date.now().toString(36)}${idSeq.toString(36)}`;
}

export function freshVersion(name: string, from?: IntroVersion): IntroVersion {
  return from ? { ...structuredClone(from), id: newId(), name } : { id: newId(), name, styleId: DEFAULT_STYLE.id, length: DEFAULT_LENGTH_MS, include: [], seed: 1 };
}

/** "Version 3": the first unused number. */
export function nextName(vs: readonly IntroVersion[]): string {
  for (let n = vs.length + 1; ; n++) if (!vs.some((v) => v.name === `Version ${n}`)) return `Version ${n}`;
}

export function styleById(id: string, mine: readonly Style[] = []): Style {
  return BUILT_IN.find((s) => s.id === id) ?? mine.find((s) => s.id === id) ?? DEFAULT_STYLE;
}

/** No music yet: an even 120 BPM grid (silent), so Build still works. */
export function silentAnalysis(lengthMs: number): MusicAnalysis {
  const beats: number[] = [];
  for (let t = 0; t <= lengthMs + 4000; t += 500) beats.push(t);
  return { version: 1, durationMs: lengthMs + 4000, bpm: 120, confidence: 1, beatsMs: beats, downbeatIdx: 0, barsIdx: beats.map((_, i) => i).filter((i) => i % 4 === 0), phrasesIdx: beats.map((_, i) => i).filter((i) => i % 32 === 0), dropMs: null, energyPerBeat: beats.map(() => 0.5), peaks: [] };
}

export interface Inputs {
  p: Project;
  shots: Readonly<Record<string, ShotIndex | undefined>>;
  analyses: Readonly<Record<string, MusicAnalysis | undefined>>;
  myStyles?: readonly Style[];
}

/** The target in ms for a version ("fit": the song from its start offset, or 90 s without music). */
export function targetOf(v: IntroVersion, a: MusicAnalysis | null): number {
  if (v.length !== "fit") return v.length;
  return a ? Math.max(4000, a.durationMs - (v.music?.fix.offsetMs ?? 0)) : DEFAULT_LENGTH_MS;
}

export function gridFor(v: IntroVersion, analyses: Inputs["analyses"]): { grid: Grid; offsetMs: number; analysis: MusicAnalysis | null } {
  const a = (v.music && analyses[v.music.key]) || null;
  if (a && v.music) return { grid: gridOf(a, v.music.fix), offsetMs: v.music.fix.offsetMs ?? 0, analysis: a };
  return { grid: gridOf(silentAnalysis(targetOf(v, null))), offsetMs: 0, analysis: null };
}

/** The candidates Build may use: the source filter applied (Cut pile already left out). */
export function sourceCandidates(v: IntroVersion, i: Inputs): Candidate[] {
  const all = candidates(i.p, i.shots, i.p.cinematic?.hud ?? {});
  const keys = v.source?.mediaKeys?.length ? new Set(v.source.mediaKeys) : null;
  const tags = v.source?.tags?.length ? v.source.tags : null;
  return all.filter((c) => (!keys || keys.has(c.mediaKey)) && (!tags || c.tags.some((t) => tags.includes(t))));
}

export function inputOf(v: IntroVersion, i: Inputs, seed = v.seed): AssembleInput {
  const { grid, offsetMs, analysis } = gridFor(v, i.analyses);
  const ids = tagIds(i.p);
  const locks: AssembleInput["locks"] = Object.fromEntries((v.built?.slots ?? []).filter((s) => s.locked && s.src).map((s) => [s.id, { src: s.src, speed: s.speed, candidateId: s.candidateId }]));
  return {
    candidates: sourceCandidates(v, i),
    grid,
    offsetMs,
    style: styleById(v.styleId, i.myStyles),
    targetMs: targetOf(v, analysis),
    locks,
    seed,
    fpsOf: Object.fromEntries(i.p.media.map((m) => [m.key, m.fps[0] / m.fps[1]])),
    include: v.include,
    protectedTags: [ids.cinematic, ids.emotional].filter((x): x is number => x !== null),
  };
}

export function build(v: IntroVersion, i: Inputs, seed = v.seed): IntroVersion {
  const built = assemble(inputOf(v, i, seed));
  if (!i.analyses[v.music?.key ?? ""]) built.notes.unshift(v.music ? `Reading ${v.music.name}…: cut on a steady 120 BPM for now.` : "No music chosen: cut on a steady 120 BPM. Choose music to cut on its beat.");
  return { ...v, seed, built };
}

/** A different seed from the last one (never 0; deterministic tests pass their own). */
export function nextSeed(seed: number): number {
  return ((Math.imul(seed ^ 0x5bd1e995, 2654435761) >>> 0) % 2_000_000_000) + 1;
}

export function slotAlternatives(v: IntroVersion, i: Inputs, slotId: string, n = 6): Alternative[] {
  return v.built ? alternatives(inputOf(v, i), v.built, slotId, n) : [];
}

/** Shuffle slot (S): one of the best three alternatives, chosen by a seed. */
export function shuffleSlot(v: IntroVersion, i: Inputs, slotId: string, seed: number): IntroVersion {
  const alts = slotAlternatives(v, i, slotId, 3);
  const s = v.built?.slots.find((x) => x.id === slotId);
  if (!v.built || !alts.length || s?.locked) return v;
  return { ...v, built: swapInto(v.built, slotId, alts[seed % alts.length]!) };
}

export function swapSlot(v: IntroVersion, slotId: string, alt: Alternative): IntroVersion {
  return v.built ? { ...v, built: swapInto(v.built, slotId, alt) } : v;
}

export function toggleLock(v: IntroVersion, slotId: string): IntroVersion {
  if (!v.built) return v;
  return { ...v, built: { ...v.built, slots: v.built.slots.map((s) => (s.id === slotId && s.src ? { ...s, locked: !s.locked } : s)) } };
}

export function withVersion(c: CinematicProject | undefined, v: IntroVersion): CinematicProject {
  const vs = c?.versions ?? [];
  const has = vs.some((x) => x.id === v.id);
  return { ...(c ?? {}), versions: has ? vs.map((x) => (x.id === v.id ? v : x)) : [...vs, v], activeId: v.id };
}

export function canAddVersion(p: Project | null | undefined): boolean {
  return versionsOf(p).length < MAX_VERSIONS;
}

export type { Assembly, Slot };
