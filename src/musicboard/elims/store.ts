/**
 * Elims on the open project: the sounds Hayden taught, what the finder heard, the possible elims that come out of
 * that (worked out again each time, never saved), and his decisions, each one undo step. Possible ones are never
 * called elims.
 */
import { create } from "zustand";
import { backend } from "../../backend";
import { layout, type Media, type Project } from "../../edit/model";
import { edit, hooks, project, reportProblem, toast, useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import { fx } from "../../ui/fx";
import type { Safety } from "../../state/analysis";
import { FINDER_CUT } from "../prefs";
import { musicPrefs } from "../live";
import type { Elim, ElimSounds, FoundElims } from "../types";
import { guessElims } from "./guess";
import { decide, isElim, mark, musicOf, nudge, placeElims, possibleFrom, remove, setHero, type PlacedElim } from "./ops";
import type { MusicRange } from "../engine/range";

interface ElimState {
  book: ElimSounds | null;
  /** What the finder heard, per recording (null: not looked with these sounds). */
  found: Record<string, FoundElims | null>;
}
export const useElims = create<ElimState>(() => ({ book: null, found: {} }));

/** The track with the game sound (null: not marked in Tracks yet, so the finder can't listen). */
export const gameTrackOf = (m: Pick<Media, "roles">): number | null => {
  const i = m.roles.indexOf("game");
  return i < 0 ? null : i;
};
export const NO_GAME_TRACK = "Tell Eclipse Slash which track is the game audio (Tracks)";
export const NO_SOUND = "Teach it the elim sound: mark one elim, then right-click it";

const FRAME = 50;
/** His voice or the party's covers most of the sound: the game track may only be repeating it. */
function bled(s: Safety | undefined, ms: number): boolean {
  const b = s?.gameBleed;
  if (!b) return false;
  let n = 0;
  const a = Math.floor(ms / FRAME);
  for (let i = a; i < a + 8; i++) if (b[i]) n++;
  return n >= 5;
}

let memo: { key: unknown[]; v: Elim[] } | null = null;
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const NONE: Elim[] = [];

/** Possible elims he hasn't decided yet, in every recording of the project. */
export function possibleNow(p: Project): Elim[] {
  const prefs = musicPrefs();
  const { found } = useElims.getState();
  const app = useApp.getState();
  const key = [p.media, p.segments, p.music?.elims, found, prefs.finder, prefs.guess, ...p.media.map((m) => app.media[m.key]?.safety)];
  if (memo && same(memo.key, key)) return memo.v;
  const decided = musicOf(p).elims;
  const cut = FINDER_CUT[prefs.finder];
  const out: Elim[] = [];
  for (const m of p.media) {
    const s = app.media[m.key]?.safety;
    const f = found[m.key];
    if (f) out.push(...possibleFrom(m.key, f.found.filter((x) => x.score >= cut && !bled(s, x.ms)), "finder", decided));
    else if (prefs.guess && s && p.segments[m.key]?.length)
      out.push(...possibleFrom(m.key, guessElims(s.hitTimes, p.segments[m.key]!), "guess", decided));
  }
  const v = out.length ? out : NONE;
  memo = { key, v };
  return v;
}

let placedMemo: { p: Project; poss: Elim[]; v: PlacedElim[] } | null = null;
/** Every mark on the timeline now: his elims and the possible ones, in order. */
export function placedNow(p: Project): PlacedElim[] {
  const poss = possibleNow(p);
  if (placedMemo && placedMemo.p === p && placedMemo.poss === poss) return placedMemo.v;
  const v = placeElims(p, [...musicOf(p).elims, ...poss], layout(p));
  placedMemo = { p, poss, v };
  return v;
}

export const elimsIn = (p: Project, r: Pick<MusicRange, "startF" | "endF">): PlacedElim[] => placedNow(p).filter((e) => e.seqF >= r.startF && e.seqF < r.endF);
export const elimById = (p: Project, id: string): Elim | null => musicOf(p).elims.find((e) => e.id === id) ?? possibleNow(p).find((e) => e.id === id) ?? null;

// ------------------------------------------------------------------ his decisions (one undo step each)

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });

/** Mark elim: on the footage under the playhead. */
export function markElim(): Elim | null {
  const at = usePlay.getState().frame;
  let made: Elim | null = null;
  edit((p) => {
    const r = mark(p, at);
    if (!r) return p;
    made = r.elim;
    return log(r.p, "Marked an elim");
  }, "Mark elim");
  const e = made as Elim | null;
  if (e) fx({ kind: "ping", frame: at, at: performance.now() });
  else toast(placedNow(project()).some((x) => isElim(x.elim) && Math.abs(x.seqF - at) <= 1) ? "There's already an elim mark here." : "Put the playhead on a clip to mark an elim.");
  return e;
}
export function confirmElim(id: string): boolean {
  const e = elimById(project(), id);
  return !!e && edit((p) => log(decide(p, e, "confirmed"), "Confirmed an elim"), "It's an elim");
}
/** Not an elim. A finder match also teaches the finder: sounds like it count for less from now on. */
export function rejectElim(id: string): boolean {
  const p0 = project();
  const e = elimById(p0, id);
  if (!e || !edit((p) => log(decide(p, e, "rejected"), "Not an elim"), "Not an elim")) return false;
  if (e.source === "finder") {
    const m = p0.media.find((x) => x.key === e.mediaKey);
    const t = m ? gameTrackOf(m) : null;
    if (t !== null) void backend.music?.notElim(e.mediaKey, t, e.srcMs).then((book) => useElims.setState((s) => ({ book: s.book ? { ...book, version: s.book.version } : book })), () => {});
  }
  return true;
}
export const removeElim = (id: string) => (musicOf(project()).elims.some((e) => e.id === id) ? edit((p) => log(remove(p, id), "Removed an elim mark"), "Remove elim mark") : rejectElim(id));
export const nudgeElim = (id: string, frames: number) => edit((p) => nudge(p, id, frames), "Move elim mark");
/** "Put the drop here" (one per fight), or takes the star off again. */
export function heroElim(id: string, inRange: readonly string[], on = true) {
  edit((p) => log(setHero(p, id, inRange, on), on ? "Put the drop on an elim" : "The drop goes on the last elim again"), on ? "Put the drop here" : "Drop on the last elim");
}

// ------------------------------------------------------------------ the finder

/** Recordings to listen to that have a game track. */
const listenable = (p: Project) => p.media.flatMap((m) => (gameTrackOf(m) !== null ? [{ m, track: gameTrackOf(m)! }] : []));

/** Reads what the finder already heard for this project's recordings. */
export async function loadFound(): Promise<void> {
  const b = backend.music;
  const p = useApp.getState().h?.present;
  if (!b || !p) return;
  const got = await Promise.all(listenable(p).map(async ({ m, track }) => [m.key, await b.foundElims(m.key, track).catch(() => null)] as const));
  const next = Object.fromEntries(got);
  const cur = useElims.getState().found;
  if (Object.keys(next).some((k) => JSON.stringify(next[k]) !== JSON.stringify(cur[k] ?? null)) || Object.keys(cur).some((k) => !(k in next))) useElims.setState({ found: next });
}

/** Listens to every recording's game track for the taught sounds (background jobs, one per recording). */
export async function findElims(only?: string): Promise<boolean> {
  const b = backend.music;
  if (!b) return false;
  if (!useElims.getState().book?.sounds.length) {
    toast(`${NO_SOUND}.`);
    return false;
  }
  const l = listenable(project()).filter((x) => !only || x.m.key === only);
  if (!l.length) {
    toast(`${NO_GAME_TRACK}.`, "warn");
    return false;
  }
  try {
    for (const { m, track } of l) await b.findElims(m.key, track, `Possible elims: ${m.name}`);
    return true;
  } catch (e) {
    reportProblem("Couldn't look for elims", e);
    return false;
  }
}

/** "This is what an elim sounds like": learns the sound there, then listens for it everywhere. */
export async function teachFrom(id: string): Promise<void> {
  const b = backend.music;
  const p = project();
  const e = musicOf(p).elims.find((x) => x.id === id);
  const m = e && p.media.find((x) => x.key === e.mediaKey);
  if (!b || !e || !m || !isElim(e)) return;
  const track = gameTrackOf(m);
  if (track === null) return void toast(`${NO_GAME_TRACK}.`, "warn");
  try {
    const n = (useElims.getState().book?.sounds.length ?? 0) + 1;
    const book = await b.teachElim(e.mediaKey, track, e.srcMs, `Elim sound ${n}`);
    useElims.setState({ book });
    toast("Learned that elim sound. Looking for it in your recordings.", "good");
    await findElims();
  } catch (err) {
    reportProblem("Couldn't learn that sound", err);
  }
}
export async function forgetSound(id: string): Promise<void> {
  try {
    useElims.setState({ book: await backend.music!.forgetElim(id) });
    await loadFound();
  } catch (e) {
    reportProblem("Couldn't remove that sound", e);
  }
}

let started = false;
export async function startElims(): Promise<void> {
  const b = backend.music;
  if (!b || started) return;
  started = true;
  const done = hooks.jobDone;
  hooks.jobDone = (j) => {
    done(j);
    if (j.kind === "elims") void loadFound();
  };
  const attached = hooks.attached;
  hooks.attached = (key) => {
    attached(key);
    void loadFound();
  };
  try {
    useElims.setState({ book: await b.elimSounds() });
  } catch (e) {
    started = false;
    void e;
    return;
  }
  await loadFound();
}
