/**
 * Cinematic Open's app state. M6: the shot finder's results per recording (read from the cache, `shots.json`) and
 * Hayden's HUD corrections, which live in the project (`project.cinematic.hud`, one undo step each).
 */
import { create } from "zustand";
import { backend } from "../backend";
import { edit, hooks, project, useApp } from "../state/store";
import type { Project } from "../edit/model";
import type { Hud, ShotIndex } from "./types";
import type { HudOverrides } from "./roles";

interface CineState {
  shots: Record<string, ShotIndex>;
}
export const useCinematic = create<CineState>(() => ({ shots: {} }));

const loading = new Set<string>();

/** Reads a recording's shot index once it exists (the low-priority "Finding shots" job writes it). */
export async function loadShots(key: string) {
  if (useCinematic.getState().shots[key] || loading.has(key)) return;
  if (!useApp.getState().media[key]?.view?.done.shots) return;
  loading.add(key);
  try {
    const r = await fetch(backend.cacheUrl(key, "shots.json")).catch(() => null);
    if (!r?.ok) return;
    const ix = (await r.json().catch(() => null)) as ShotIndex | null;
    if (!ix || ix.version !== 1 || !Array.isArray(ix.windows)) return;
    useCinematic.setState((s) => ({ shots: { ...s.shots, [key]: ix } }));
  } finally {
    loading.delete(key);
  }
}

const prevAttached = hooks.attached;
hooks.attached = (key) => {
  prevAttached(key);
  void loadShots(key);
};
const prevDone = hooks.jobDone;
hooks.jobDone = (j) => {
  prevDone(j);
  if (j.kind === "shots") window.setTimeout(() => void loadShots(j.key), 50);
};

const NO_OVERRIDES: HudOverrides = {};
/** Hayden's HUD corrections for this project ("none" = cinematic footage, "full" = has a HUD). */
export function hudOverrides(p: Project | null | undefined): HudOverrides {
  return p?.cinematic?.hud ?? NO_OVERRIDES;
}

/** Is this recording HUD-free cinematic footage? Hayden's correction first, then the shot finder; null = not known yet. */
export function cinematicVerdict(key: string, p: Project | null | undefined, shots: Readonly<Record<string, ShotIndex>>): { cinematic: boolean; byHayden: boolean } | null {
  const o = hudOverrides(p)[key];
  if (o) return { cinematic: o === "none", byHayden: true };
  const ix = shots[key];
  return ix ? { cinematic: ix.cinematic, byHayden: false } : null;
}

/** Right-click in the bin: "This is cinematic footage" / "This has a HUD" / back to the detector (null). One undo step. */
export function setHudOverride(key: string, hud: Extract<Hud, "none" | "full"> | null) {
  const name = project().media.find((m) => m.key === key)?.name ?? "recording";
  const label = hud === "none" ? `Marked ${name} as cinematic footage` : hud === "full" ? `Marked ${name} as having a HUD` : `Let the shot finder decide for ${name}`;
  edit((p) => {
    const cur = { ...(p.cinematic?.hud ?? {}) };
    if (hud) cur[key] = hud;
    else delete cur[key];
    return { ...p, cinematic: { ...(p.cinematic ?? {}), hud: cur } };
  }, label);
}
