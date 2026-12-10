/**
 * Updates (DEVLOG 36): on start (when allowed) ask the installers page whether a newer signed version exists, offer
 * it with its "What's new", and install it with one click after saving the work. Firefight's only use of the internet;
 * Settings → Updates switches it off. Nothing about projects, recordings or words is ever sent.
 */
import { create } from "zustand";
import { backend, type UpdateInfo, type UpdateProgress, type UpdateSettings } from "../backend";
import { autosaveNow, saveSettings, toast, useApp } from "./store";

export const DEFAULT_UPDATES: UpdateSettings = { auto: true, skip: null, lastCheck: null };
/** Wait this long after start before checking, so opening Firefight is never slowed down. */
export const START_DELAY_MS = 4000;

export const updateSettings = (): UpdateSettings => ({ ...DEFAULT_UPDATES, ...(useApp.getState().settings.updates ?? {}) });
export const useUpdateSettings = (): UpdateSettings => {
  const u = useApp((s) => s.settings.updates);
  return { ...DEFAULT_UPDATES, ...(u ?? {}) };
};
export function setUpdateSettings(patch: Partial<UpdateSettings>) {
  void saveSettings({ updates: { ...updateSettings(), ...patch } });
}

type Phase = "idle" | "checking" | "downloading" | "installing";

interface UpdateState {
  phase: Phase;
  /** The last answer from the installers page (null: not asked yet this session). */
  info: UpdateInfo | null;
  /** Show the update card (an available version Hayden hasn't put off). */
  offer: boolean;
  /** "What's new" opened on the card. */
  notesOpen: boolean;
  progress: UpdateProgress | null;
  /** Why the last install didn't happen, in plain English. */
  error: string | null;
}

export const useUpdate = create<UpdateState>(() => ({ phase: "idle", info: null, offer: false, notesOpen: false, progress: null, error: null }));
const uget = () => useUpdate.getState();
const uset = useUpdate.setState;

/** Ask once. `manual` (Check now): always show what was found, even a skipped version, and say "up to date". */
export async function checkForUpdates(manual = false): Promise<UpdateInfo | null> {
  if (uget().phase !== "idle") return uget().info;
  uset({ phase: "checking", error: null });
  let info: UpdateInfo;
  try {
    info = await backend.updateCheck();
  } catch (e) {
    info = { status: "failed", reason: "Couldn't check for updates. Eclipse Slash works the same without it.", detail: String(e) };
  }
  const skipped = info.status === "available" && !manual && updateSettings().skip === info.version;
  uset({ phase: "idle", info, offer: info.status === "available" && !skipped, notesOpen: false });
  if (info.status !== "unsupported") setUpdateSettings({ lastCheck: Date.now() });
  if (manual && info.status === "latest") toast(`Eclipse Slash ${info.current} is the newest version.`, "good");
  return info;
}

/** On start: only the installed/portable Windows app checks, and only when Hayden allows it. */
export function checkOnStart(delay = START_DELAY_MS): () => void {
  if (backend.kind === "browser" || !updateSettings().auto) return () => {};
  const t = window.setTimeout(() => {
    if (updateSettings().auto) void checkForUpdates(false);
  }, delay);
  return () => window.clearTimeout(t);
}

export function later() {
  uset({ offer: false, notesOpen: false });
}

export function skipThisVersion() {
  const i = uget().info;
  if (i?.status === "available") setUpdateSettings({ skip: i.version });
  uset({ offer: false, notesOpen: false });
  toast("Skipped. You can still get it from Settings → Updates.", "info");
}

export function toggleNotes() {
  uset({ notesOpen: !uget().notesOpen });
}

/** Save the work, then download, verify and install. On Windows Firefight closes and reopens on the new version. */
export async function installUpdate(): Promise<void> {
  const i = uget().info;
  if (i?.status !== "available" || !i.canInstall || uget().phase !== "idle") return;
  // Never lose work: the project file (or, for a never-saved project, the recovery copy Firefight offers on reopen).
  await autosaveNow();
  if (useApp.getState().dirty) {
    uset({ error: "Couldn't save your project first, so the update waited. Save it (Ctrl+S), then try again." });
    return;
  }
  uset({ phase: "downloading", progress: { got: 0, total: null, stage: "downloading" }, error: null, offer: true });
  try {
    await backend.updateInstall((p) => uset({ progress: p, phase: p.stage }));
  } catch (e) {
    uset({ phase: "idle", progress: null, error: e instanceof Error ? e.message : String(e) });
  }
}

export const mb = (b: number) => `${Math.round(b / 2 ** 20)} MB`;
