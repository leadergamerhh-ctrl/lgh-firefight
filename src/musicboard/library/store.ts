/**
 * Music Board app-wide state: the music library (from the backend), the resolved songs and their hit maps (loaded
 * when something needs them). Per-project decisions live in the project (`project.music`), not here.
 */
import { create } from "zustand";
import { backend } from "../../backend";
import { reportProblem } from "../../state/store";
import type { MusicAnalysis } from "../../cinematic/music";
import { hitMap, type HitMap } from "../engine/hits";
import type { Licence, MusicLibrary, Song, SongEdit } from "../types";
import { resolveLibrary } from "./autoTag";

interface LibState {
  /** null until loaded; the browser edition stays null (no music folders there). */
  lib: MusicLibrary | null;
  songs: Song[];
  byHash: Map<string, Song>;
  /** Analyses without their waveform, by content hash. */
  grids: Map<string, MusicAnalysis>;
  error: string | null;
}

const NONE: Song[] = [];
export const useMusicLib = create<LibState>(() => ({ lib: null, songs: NONE, byHash: new Map(), grids: new Map(), error: null }));

export const musicAvailable = () => backend.music !== null;

function apply(lib: MusicLibrary) {
  const songs = resolveLibrary(lib);
  useMusicLib.setState({ lib, songs, byHash: new Map(songs.map((s) => [s.hash, s])), error: null });
}

let started = false;
/** Loads the library once and follows its changes (scans, the folder watcher). */
export async function startMusicLib(): Promise<void> {
  const b = backend.music;
  if (!b || started) return;
  started = true;
  b.onLibrary(apply);
  try {
    apply(await b.library());
  } catch (e) {
    started = false;
    useMusicLib.setState({ error: String((e as Error)?.message ?? e) });
  }
}

async function run(f: () => Promise<MusicLibrary>, fail: string) {
  try {
    apply(await f());
  } catch (e) {
    reportProblem(fail, e);
  }
}

export const addMusicFolder = (path: string, recursive = true, licence: Licence = "") => run(() => backend.music!.addFolder(path, recursive, licence), "Couldn't add that folder");
export const updateMusicFolder = (id: string, patch: { recursive?: boolean; licence?: Licence }) => run(() => backend.music!.updateFolder(id, patch), "Couldn't change that folder");
export const removeMusicFolder = (id: string) => run(() => backend.music!.removeFolder(id), "Couldn't remove that folder");
export const editSongs = (hashes: string[], patch: { [K in keyof SongEdit]?: SongEdit[K] | null }) => run(() => backend.music!.edit(hashes, patch), "Couldn't save that change");
export const rescanMusic = (id?: string) => void backend.music?.rescan(id);
export const cancelMusicScan = () => void backend.music?.cancelScan();

/** Asks for a folder and adds it. */
export async function pickMusicFolder(): Promise<void> {
  const p = await backend.pickFolder();
  if (p) await addMusicFolder(p);
}

let loading: Promise<void> | null = null;
/** Makes sure these songs' beat grids are loaded (asks the backend only for missing ones). */
export async function ensureGrids(hashes: readonly string[]): Promise<void> {
  if (loading) await loading;
  const have = useMusicLib.getState().grids;
  const need = hashes.filter((h) => !have.has(h));
  if (!need.length || !backend.music) return;
  loading = backend.music
    .grids(need)
    .then((r) => useMusicLib.setState((s) => ({ grids: new Map([...s.grids, ...Object.entries(r)]) })))
    .catch((e) => void reportProblem("Couldn't read the songs' beats", e))
    .finally(() => {
      loading = null;
    });
  await loading;
}

const maps = new WeakMap<MusicAnalysis, { fix: string; m: HitMap }>();
/** The song's hit map with Hayden's fixes (kept until either changes); null until its grid is loaded. */
export function hitMapOf(s: Song): HitMap | null {
  const a = useMusicLib.getState().grids.get(s.hash);
  if (!a) return null;
  const fix = JSON.stringify(s.fix);
  const had = maps.get(a);
  if (had?.fix === fix) return had.m;
  const m = hitMap(a, s.fix);
  maps.set(a, { fix, m });
  return m;
}
