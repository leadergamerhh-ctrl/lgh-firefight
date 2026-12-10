/**
 * Track roles (§4): Game / Mic / Party / Mix / Music / Other. Guessed from track titles first, then from the usual OBS
 * layouts, and Hayden can change them (and "Remember this layout").
 */
import type { Role } from "../core/types";

export interface TrackDesc {
  index: number;
  title?: string | null;
  channels?: number;
}

const RULES: [RegExp, Role][] = [
  [/\b(mic|microphone|voice|commentary|me)\b/i, "mic"],
  [/\b(party|discord|chat|friends|team ?speak|comms)\b/i, "party"],
  [/\b(game|gameplay|desktop|system|fortnite|sfx)\b/i, "game"],
  [/\b(mix|mixed|master|main|full|stream|all)\b/i, "mix"],
  [/\b(music|spotify|song|songs|bgm|soundtrack)\b/i, "music"],
];

export function guessFromTitle(t?: string | null): Role | null {
  if (!t) return null;
  for (const [re, r] of RULES) if (re.test(t)) return r;
  return null;
}

/** A layout key: the number of tracks plus their titles (so "remember this layout" matches the same OBS setup). */
export function layoutKey(tracks: TrackDesc[]): string {
  return `${tracks.length}:${tracks.map((t) => (t.title ?? "").trim().toLowerCase()).join("|")}`;
}

/** Pre-1.2 projects and layouts said "ignore" for what is now "other". */
export const normRole = (r: Role): Role => (r === "ignore" ? "other" : r);

export function guessRoles(tracks: TrackDesc[], remembered?: Record<string, Role[]>): { roles: Role[]; how: "remembered" | "titles" | "layout" } {
  const mem = remembered?.[layoutKey(tracks)];
  if (mem && mem.length === tracks.length) return { roles: [...mem], how: "remembered" };
  const byTitle = tracks.map((t) => guessFromTitle(t.title));
  if (byTitle.filter(Boolean).length >= Math.min(2, tracks.length)) {
    const roles = byTitle.map((r) => r ?? "other");
    return { roles, how: "titles" };
  }
  // The common OBS layouts when tracks have no names.
  const n = tracks.length;
  const order: Role[][] = [[], ["mix"], ["mix", "mic"], ["mix", "mic", "game"], ["mix", "mic", "game", "party"], ["mix", "mic", "game", "party", "other"]];
  const roles: Role[] = n < order.length ? [...order[n]!] : ["mix", "mic", "game", "party", ...new Array<Role>(n - 4).fill("other")];
  return { roles, how: "layout" };
}

/** Which track plays which part in analysis. */
export function pickTracks(roles: Role[]): { game: number[]; mic: number[]; party: number[]; mix: number[] } {
  const out = { game: [] as number[], mic: [] as number[], party: [] as number[], mix: [] as number[] };
  roles.forEach((r, i) => {
    if (r === "game" || r === "mic" || r === "party" || r === "mix") out[r].push(i);
  });
  return out;
}

/**
 * Changes track `i` of recording `key` to `role` in the Tracks dialog. Recordings with the same layout (same track
 * count and names: one OBS setup) change together; others keep their own roles.
 */
export function changeRole(roles: Record<string, Role[]>, tracksOf: (key: string) => TrackDesc[], key: string, i: number, role: Role): Record<string, Role[]> {
  const lk = layoutKey(tracksOf(key));
  return Object.fromEntries(Object.entries(roles).map(([k, rs]) => [k, k === key || layoutKey(tracksOf(k)) === lk ? rs.map((x, j) => (j === i ? role : x)) : rs]));
}
