import { useRef } from "react";
/**
 * "Make it yours" at run time: the current `Custom` settings, saved in settings.json (`custom`), and their live
 * effects: the accent colour, label names/colours, default track colours, the transcript size, the backup count.
 * Every change saves at once and previews live; each section has its own Reset to default.
 */
import { create } from "zustand";
import { LABEL_DEFAULT, LABEL_INFO, LABELS } from "../core/types";
import { ROLE_COLOURS } from "../theme/palette";
import { applyAccent } from "../theme/accent";
import { ROLE_COLOUR, NEW_TRACK } from "../tracks/trackTable";
import { backend } from "../backend";
import { autoAnalyse, autosaveDelay, projectHooks, saveSettings, useApp } from "../state/store";
import { freshProject, withDetection } from "./apply";
import { customOf } from "./migrate";
import { DEFAULT_CUSTOM, type Custom } from "./schema";

export const useCustom = create<{ c: Custom; rev: number }>(() => ({ c: DEFAULT_CUSTOM, rev: 0 }));

/** Applies everything that isn't read straight from the store. */
export function applyLive(c: Custom) {
  applyAccent(c.look.accent);
  for (const l of LABELS) {
    LABEL_INFO[l].name = c.labels[l]?.name ?? LABEL_DEFAULT[l].name;
    LABEL_INFO[l].color = c.labels[l]?.color ?? LABEL_DEFAULT[l].color;
  }
  NEW_TRACK.syncLock = c.tracks.syncLock;
  for (const r of Object.keys(ROLE_COLOURS) as (keyof typeof ROLE_COLOURS)[]) ROLE_COLOUR[r] = c.tracks.roleColours[r] ?? ROLE_COLOURS[r];
  if (typeof document !== "undefined") document.documentElement.style.setProperty("--transcript-size", `${c.look.transcriptPx}px`);
  autosaveDelay.ms = c.defaults.autosaveSec * 1000;
  autoAnalyse.on = c.defaults.autoAnalyse;
  void backend.backupsKeep?.(c.defaults.backups).catch(() => {});
}

let lastRaw: unknown = Symbol("unread");
/** Reads `custom` whenever the settings object changes (start-up, a settings import). */
function sync() {
  const raw = useApp.getState().settings.custom;
  if (raw === lastRaw) return;
  lastRaw = raw;
  const c = customOf(raw);
  applyLive(c);
  useCustom.setState((s) => ({ c, rev: s.rev + 1 }));
}
useApp.subscribe(sync);
sync();

export const custom = () => useCustom.getState().c;
projectHooks.fresh = (p, tpl) => freshProject(p, custom(), tpl);
projectHooks.detection = (id, cur) => {
  const d = custom().detection.find((x) => x.id === id);
  return d ? { name: d.name, s: withDetection(cur, d) } : null;
};

/** Changes one section (or several) and saves. */
export function setCustom(patch: Partial<Custom>) {
  const c = { ...custom(), ...patch };
  lastRaw = c;
  applyLive(c);
  useCustom.setState((s) => ({ c, rev: s.rev + 1 }));
  void saveSettings({ custom: c });
}

/** Reset to default, one section at a time. */
export function resetSection<K extends keyof Custom>(k: K) {
  setCustom({ [k]: DEFAULT_CUSTOM[k] } as Partial<Custom>);
}

/**
 * Changes when renamed or recoloured labels should be shown again in the panels that print them (they read the live
 * LABEL_INFO). It moves only while no dialog is open, so typing a new name in Settings doesn't rebuild the editor
 * behind it on every key: the panels catch up once when Settings closes.
 */
export function useLabelsKey(): number {
  const labels = useCustom((s) => s.c.labels);
  const open = useApp((s) => !!s.dialog);
  const ref = useRef({ labels, n: 0 });
  if (!open && ref.current.labels !== labels) ref.current = { labels, n: ref.current.n + 1 };
  return ref.current.n;
}
