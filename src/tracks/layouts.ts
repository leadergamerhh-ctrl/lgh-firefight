/**
 * Saved OBS layouts (§3.1): "Save this layout as…" names a recording's track setup (roles, which tracks come in,
 * the timeline track names). A recording with the same tracks (count and OBS track names) gets it automatically.
 */
import { guessRoles, layoutKey, normRole, type TrackDesc } from "../analysis/roles";
import type { AppSettings, ObsLayout } from "../backend/types";
import type { Role } from "../core/types";

/** Every remembered layout's roles by key: the named ones win over pre-1.2 "Remember this layout" entries. */
export function rememberedRoles(s: Pick<AppSettings, "layouts" | "obsLayouts">): Record<string, Role[]> {
  const out: Record<string, Role[]> = {};
  for (const [k, r] of Object.entries(s.layouts ?? {})) out[k] = r.map(normRole);
  for (const [k, l] of Object.entries(s.obsLayouts ?? {})) out[k] = l.roles.map(normRole);
  return out;
}

export interface Guess {
  roles: Role[];
  how: "remembered" | "titles" | "layout";
  include?: boolean[];
  trackNames?: string[];
  layoutName?: string;
}

/** Roles (and, from a saved layout, which tracks come in and their names) for a new recording's tracks. */
export function guessLayout(tracks: TrackDesc[], s: Pick<AppSettings, "layouts" | "obsLayouts">): Guess {
  const saved = s.obsLayouts?.[layoutKey(tracks)];
  if (saved && saved.roles.length === tracks.length) return { roles: saved.roles.map(normRole), how: "remembered", include: saved.include.length === tracks.length ? [...saved.include] : undefined, trackNames: saved.names.length === tracks.length ? [...saved.names] : undefined, layoutName: saved.name };
  return guessRoles(tracks, rememberedRoles(s));
}

/** Saves (or replaces) a named layout for these tracks. */
export function saveLayout(s: Pick<AppSettings, "obsLayouts">, tracks: TrackDesc[], l: Omit<ObsLayout, "savedAt">, now = Date.now()): Record<string, ObsLayout> {
  const key = layoutKey(tracks);
  // A detection preset chosen for this layout in Settings stays with it when the layout is saved again.
  const keep = s.obsLayouts?.[key]?.detection;
  return { ...(s.obsLayouts ?? {}), [key]: { ...(keep ? { detection: keep } : {}), ...l, name: l.name.trim() || `${tracks.length}-track layout`, savedAt: now } };
}

/** Plain English for a layout key: "4 tracks: Mix, Mic, Game, Party" or "4 tracks without names". */
export function describeKey(key: string): string {
  const [n, rest = ""] = key.split(/:(.*)/s);
  const names = rest.split("|").filter(Boolean);
  return `${n} track${n === "1" ? "" : "s"}${names.length ? `: ${rest.split("|").map((x) => x || "untitled").join(", ")}` : " without names"}`;
}

/** The OBS track names in a layout key ("" for an untitled track), one per track. */
export function keyTracks(key: string): string[] {
  const [n, rest = ""] = key.split(/:(.*)/s);
  const count = Math.max(0, Number(n) || 0);
  const names = rest ? rest.split("|") : [];
  return Array.from({ length: count }, (_, i) => names[i] ?? "");
}

/**
 * Settings → Tracks → OBS layouts: changes one saved layout (name, roles, which tracks come in, timeline names).
 * Arrays are padded or cut to the layout's track count, so a damaged entry can't put a track in the wrong place.
 */
export function updateLayout(s: Pick<AppSettings, "obsLayouts">, key: string, patch: Partial<Pick<ObsLayout, "name" | "roles" | "include" | "names">>): Record<string, ObsLayout> {
  const cur = s.obsLayouts?.[key];
  if (!cur) return { ...(s.obsLayouts ?? {}) };
  const n = keyTracks(key).length;
  const fit = <T,>(xs: T[] | undefined, fill: (i: number) => T) => Array.from({ length: n }, (_, i) => (xs && i < xs.length ? xs[i]! : fill(i)));
  const next: ObsLayout = {
    ...cur,
    name: patch.name !== undefined ? patch.name.trim().slice(0, 40) || cur.name : cur.name,
    roles: fit(patch.roles ?? cur.roles, () => "other" as Role),
    include: fit(patch.include ?? cur.include, () => true),
    names: fit(patch.names ?? cur.names, (i) => keyTracks(key)[i] || `Track ${i + 1}`),
  };
  return { ...(s.obsLayouts ?? {}), [key]: next };
}

/** Forgets a layout completely (named and pre-1.2), so new recordings with these tracks are guessed afresh. */
export function removeLayout(s: Pick<AppSettings, "obsLayouts" | "layouts">, key: string): Pick<AppSettings, "obsLayouts" | "layouts"> {
  const obsLayouts = { ...(s.obsLayouts ?? {}) };
  const layouts = { ...(s.layouts ?? {}) };
  delete obsLayouts[key];
  delete layouts[key];
  return { obsLayouts, layouts };
}
