/**
 * Track operations (§3.2): pure Project → Project, so each is one undo step through `edit()` (or, for the mixer
 * switches, a quiet change). Hayden's own ("free") tracks can be added, duplicated and deleted; a recording's
 * tracks can be renamed, recoloured, moved and switched off, but not deleted (their audio would be lost).
 */
import { NEUTRAL } from "../theme/palette";
import { uid, type AudioClip, type Project, type TimelineTrack } from "../edit/model";
import { combinedIds, moveSlot, sfxLaneAt } from "./sfxSlot";
import { FREE_TEMPLATES, newTrack, tracksOf, withTracks } from "./trackTable";

/** Changes that only affect how the timeline looks or sounds here (not the export): they keep a legacy project legacy. */
const VIEW_ONLY: (keyof TimelineTrack)[] = ["mute", "solo", "height", "collapsed", "locked"];

export function setTrack(p: Project, id: string, patch: Partial<Omit<TimelineTrack, "id" | "kind" | "sources">>): Project {
  const tr = tracksOf(p);
  const t = tr.find((x) => x.id === id);
  if (!t) return p;
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (keys.every((k) => t[k] === patch[k])) return p;
  if (patch.name !== undefined && !patch.name.trim()) return p;
  const next = tr.map((x) => (x.id === id ? { ...x, ...patch, ...(patch.name !== undefined ? { name: patch.name.trim().slice(0, 40) } : {}) } : x));
  return keys.every((k) => VIEW_ONLY.includes(k)) ? { ...p, tracks: next } : withTracks(p, next);
}

/** After the table changed, keeps the SFX lane next to the same neighbours: `bump` tracks were added (+) or removed (-) above it. */
const withLane = (p: Project, next: Project, bump: number): Project => (bump && p.sfxLaneAt !== undefined ? { ...next, sfxLaneAt: Math.max(0, sfxLaneAt(p) + bump) } : next);

/** A name not used by another track: "Music", "Music 2"… */
export function uniqueName(tracks: TimelineTrack[], name: string): string {
  const taken = new Set(tracks.map((t) => t.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/** Adds one of Hayden's own tracks (from a template, or "Extra") at `at` (default: the end). Returns its id too. */
export function addTrack(p: Project, template: string = "Extra", at?: number, colour?: string): { p: Project; id: string } {
  const tr = tracksOf(p);
  const tpl = FREE_TEMPLATES.find((t) => t.name === template) ?? { name: template, colour: colour ?? NEUTRAL };
  const t = newTrack("free", uniqueName(tr, tpl.name), colour ?? tpl.colour);
  const i = at === undefined ? tr.length : Math.max(0, Math.min(tr.length, at));
  return { p: withLane(p, withTracks(p, [...tr.slice(0, i), t, ...tr.slice(i)]), i <= sfxLaneAt(p) ? 1 : 0), id: t.id };
}

/** Duplicates a free track with copies of its clips, right below it. */
export function duplicateTrack(p: Project, id: string): { p: Project; id: string | null } {
  const tr = tracksOf(p);
  const i = tr.findIndex((t) => t.id === id);
  const t = tr[i];
  if (!t || t.kind !== "free") return { p, id: null };
  const copy: TimelineTrack = { ...t, id: uid("t"), name: uniqueName(tr, `${t.name} copy`), solo: false };
  const clips: AudioClip[] = (p.audioClips ?? []).filter((c) => c.trackId === id).map((c) => ({ ...c, id: uid("ac"), trackId: copy.id }));
  const next = { ...withTracks(p, [...tr.slice(0, i + 1), copy, ...tr.slice(i + 1)]), audioClips: [...(p.audioClips ?? []), ...clips] };
  return { p: withLane(p, next, i + 1 <= sfxLaneAt(p) ? 1 : 0), id: copy.id };
}

/** Deletes a free track and its clips (undo brings both back). A recording's track can only be switched off. */
export function deleteTrack(p: Project, id: string): Project {
  const tr = tracksOf(p);
  const t = tr.find((x) => x.id === id);
  if (!t || t.kind !== "free") return p;
  const next = { ...withTracks(p, tr.filter((x) => x.id !== id)), audioClips: (p.audioClips ?? []).filter((c) => c.trackId !== id) };
  return withLane(p, next, tr.indexOf(t) < sfxLaneAt(p) ? -1 : 0);
}

/**
 * Moves a track to position `to` among the TRACKS (0…n, before the track now at `to`). The SFX lane stays next to the
 * same neighbours. To move through the SFX lane as one more slot (what the timeline does when the lane is shown),
 * use `moveSlot` / `moveSfxLane` from sfxSlot.ts.
 */
export function moveTrack(p: Project, id: string, to: number): Project {
  const tr = tracksOf(p);
  if (!tr.some((t) => t.id === id)) return p;
  const dest = Math.max(0, Math.min(tr.length, to));
  const from = tr.findIndex((t) => t.id === id);
  if (dest === from || dest === from + 1) return p;
  const L = combinedIds(p);
  // Translate "before track `dest`" into a gap in the combined list.
  return moveSlot(p, id, dest >= tr.length ? L.length : L.indexOf(tr[dest]!.id));
}

/** Switches a track on or off for the timeline sound and every export (a recording's tracks included). */
export const setInclude = (p: Project, id: string, include: boolean) => setTrack(p, id, { include });

/** Solo a track exclusively (Alt+click on S): every other solo goes off. */
export function soloOnly(p: Project, id: string): Project {
  const tr = tracksOf(p);
  const next = tr.map((t) => ({ ...t, solo: t.id === id ? !t.solo || tr.some((x) => x.solo && x.id !== id) : false }));
  return { ...p, tracks: next };
}
