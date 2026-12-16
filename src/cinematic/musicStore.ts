/**
 * Cinematic Open's music (§B3) in the app: the song chosen for the intro lives in the project
 * (`project.cinematic.setup.music`, with Hayden's grid fixes), its analysis in memory (measured by the desktop app,
 * cached on disk by file hash). Every change is one undo step.
 */
import { create } from "zustand";
import { backend } from "../backend";
import { project } from "../state/store";
import type { Project } from "../edit/model";
import { updateActive } from "./commands";
import { activeOf } from "./intro";
import type { MusicAnalysis, MusicFix } from "./music";
import type { MusicRef } from "./types";

interface MusicState {
  /** Analyses by cache key. */
  analyses: Record<string, MusicAnalysis>;
  /** A key being read now, and the last error (plain English) for the song in the project. */
  busy: string | null;
  error: string | null;
}
export const useMusic = create<MusicState>(() => ({ analyses: {}, busy: null, error: null }));

export const musicOf = (p: Project | null | undefined): MusicRef | null => activeOf(p)?.music ?? null;

/** Changes the active version's music (one undo step); a built intro re-fits to the new grid. */
function setMusic(f: (m: MusicRef | undefined) => MusicRef | undefined, label: string) {
  updateActive((v) => ({ ...v, music: f(v.music) }), label, true);
}

const msg = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : "Can't read this file.");

/** Reads (or re-reads) a song. Resolves to null after showing the error. */
async function read(path: string) {
  const b = backend.cinematic;
  if (!b) {
    useMusic.setState({ error: "Music needs the desktop app." });
    return null;
  }
  useMusic.setState({ busy: path, error: null });
  try {
    const m = await b.music(path);
    useMusic.setState((s) => ({ analyses: { ...s.analyses, [m.key]: m.analysis }, busy: null }));
    return m;
  } catch (e) {
    useMusic.setState({ busy: null, error: msg(e) });
    return null;
  }
}

/** Uses this song for the intro (a file Hayden picked, or one from his music folder). */
export async function chooseMusic(path: string) {
  const m = await read(path);
  if (!m) return false;
  const ref: MusicRef = { key: m.key, path: m.path, name: m.name, durationMs: m.durationMs, fix: {} };
  setMusic(() => ref, `Chose music: ${m.name}`);
  return true;
}

export async function pickAndChooseMusic() {
  const path = await backend.cinematic?.pickMusic();
  if (path) await chooseMusic(path);
}

/** The song in the project has no analysis in memory yet (project just opened): read it (cached on disk). */
export async function ensureMusic(p: Project | null) {
  const m = musicOf(p);
  if (!m || useMusic.getState().analyses[m.key] || useMusic.getState().busy) return;
  const r = await read(m.path);
  if (r && r.key !== m.key) useMusic.setState({ error: `${m.name} has changed since it was chosen. The beat grid was measured again.` });
}

export function setMusicFix(patch: Partial<MusicFix>, label: string) {
  const m = musicOf(project());
  if (!m) return;
  const fix: MusicFix = { ...m.fix, ...patch };
  for (const k of Object.keys(fix) as (keyof MusicFix)[]) if (fix[k] === undefined) delete fix[k];
  setMusic(() => ({ ...m, fix }), label);
}

export function resetMusicFix() {
  const m = musicOf(project());
  if (m) setMusic(() => ({ ...m, fix: m.fix.ending ? { ending: m.fix.ending } : {} }), "Went back to the measured beat grid");
}

export function clearMusic() {
  if (musicOf(project())) setMusic(() => undefined, "Removed the intro music");
}
