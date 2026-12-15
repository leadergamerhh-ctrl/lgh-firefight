/**
 * SFX Board app-wide state: the sound library (from the backend), the resolved sounds, the learned taste and the
 * preferences. Per-project decisions live in the project (`project.sfx`), not here.
 */
import { create } from "zustand";
import { backend } from "../backend";
import { useApp, saveSettings, toast } from "../state/store";
import { resolveLibrary } from "./library/autoTag";
import { emptyTaste, learn, parseTaste, type Decision, type Taste } from "./engine/taste";
import { DEFAULT_PREFS, type LibraryState, type SfxPrefs, type Sound, type SoundEdit } from "./types";

interface SfxState {
  /** null until loaded; the browser edition stays null (no sound folders there). */
  lib: LibraryState | null;
  sounds: Sound[];
  byHash: Map<string, Sound>;
  byId: Map<string, Sound>;
  taste: Taste;
  error: string | null;
}

const EMPTY: Sound[] = [];
export const useSfx = create<SfxState>(() => ({ lib: null, sounds: EMPTY, byHash: new Map(), byId: new Map(), taste: emptyTaste(), error: null }));

export const sfxAvailable = () => backend.sfx !== null;

function apply(lib: LibraryState) {
  const sounds = resolveLibrary(lib);
  useSfx.setState({ lib, sounds, byHash: new Map(sounds.map((s) => [s.hash, s])), byId: new Map(sounds.map((s) => [s.id, s])), error: null });
}

let started = false;
/** Loads the library and taste once, and follows library changes (scans, the folder watcher). */
export async function startSfx(): Promise<void> {
  const b = backend.sfx;
  if (!b || started) return;
  started = true;
  b.onLibrary(apply);
  try {
    const [lib, taste] = await Promise.all([b.library(), b.tasteGet().catch(() => null)]);
    apply(lib);
    useSfx.setState({ taste: parseTaste(taste) });
  } catch (e) {
    useSfx.setState({ error: String((e as Error)?.message ?? e) });
  }
}

async function run(f: () => Promise<LibraryState>, fail: string) {
  try {
    apply(await f());
  } catch (e) {
    toast(`${fail}: ${(e as Error)?.message ?? e}`, "warn");
  }
}

export const addFolder = (path: string, recursive = true, licence = "") => run(() => backend.sfx!.addFolder(path, recursive, licence), "Couldn't add that folder");
export const updateFolder = (id: string, patch: { recursive?: boolean; licence?: string }) => run(() => backend.sfx!.updateFolder(id, patch), "Couldn't change that folder");
export const removeFolder = (id: string) => run(() => backend.sfx!.removeFolder(id), "Couldn't remove that folder");
export const editSounds = (hashes: string[], patch: { [K in keyof SoundEdit]?: SoundEdit[K] | null }) => run(() => backend.sfx!.edit(hashes, patch), "Couldn't save that change");
export const rescan = (id?: string) => void backend.sfx?.rescan(id);
export const cancelScan = () => void backend.sfx?.cancelScan();

let tasteTimer: ReturnType<typeof setTimeout> | null = null;
/** Remember a decision (saved a moment later, in app data only). */
export function rememberDecision(d: Decision) {
  const taste = learn(useSfx.getState().taste, d);
  useSfx.setState({ taste });
  if (tasteTimer) clearTimeout(tasteTimer);
  tasteTimer = setTimeout(() => void backend.sfx?.tasteSet(useSfx.getState().taste).catch(() => {}), 400);
}

export function resetTaste() {
  useSfx.setState({ taste: emptyTaste() });
  void backend.sfx?.tasteSet(emptyTaste()).catch(() => {});
}

export const sfxPrefs = (): SfxPrefs => ({ ...DEFAULT_PREFS, ...(useApp.getState().settings.sfxBoard ?? {}) });
let prefsCache: { raw: unknown; v: SfxPrefs } | null = null;
/** Stable object for React (recomputed only when the saved settings change). */
export function useSfxPrefs(): SfxPrefs {
  const raw = useApp((s) => s.settings.sfxBoard);
  if (!prefsCache || prefsCache.raw !== raw) prefsCache = { raw, v: { ...DEFAULT_PREFS, ...(raw ?? {}) } };
  return prefsCache.v;
}
export const setSfxPrefs = (patch: Partial<SfxPrefs>) => saveSettings({ sfxBoard: { ...(useApp.getState().settings.sfxBoard ?? {}), ...patch } });
