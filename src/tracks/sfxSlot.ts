/**
 * 2.8: the SFX lane as one more slot among the audio tracks. Pure helpers shared by the track operations, the
 * timeline, the headers and every export, so the order on screen and the order Premiere gets can't drift apart.
 */
import type { Project, TimelineTrack } from "../edit/model";
import { legacyTable, tracksOf } from "./trackTable";

/** The reserved id of the SFX slot in a combined list (never a real track id). */
export const SFX_SLOT = "@sfx-lane";

/** How many tracks sit above the SFX lane: the project's choice, clamped (missing, negative, NaN or too big are fine). */
export function sfxLaneAt(p: Pick<Project, "sfxLaneAt" | "tracks" | "media">): number {
  // A project with no track table yet exports its legacy table, so count that.
  const n = p.tracks ? p.tracks.length : legacyTable(p.media).length;
  const v = p.sfxLaneAt;
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(n, Math.round(v)));
}

/** Track ids with the SFX slot inserted where the lane sits. */
export function combinedIds(p: Project): string[] {
  const ids = tracksOf(p).map((t) => t.id);
  ids.splice(sfxLaneAt(p), 0, SFX_SLOT);
  return ids;
}

/** Moves one slot (a track id, or SFX_SLOT) to gap `to` (0…combined length, before the slot now at `to`). One pure step. */
export function moveSlot(p: Project, id: string, to: number): Project {
  const L = combinedIds(p);
  const i = L.indexOf(id);
  if (i < 0) return p;
  const dest = Math.max(0, Math.min(L.length, Math.round(to)));
  if (dest === i || dest === i + 1) return p;
  const rest = L.filter((x) => x !== id);
  const at = dest > i ? dest - 1 : dest;
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  const lane = next.indexOf(SFX_SLOT);
  const cur = tracksOf(p);
  const byId = new Map(cur.map((t) => [t.id, t]));
  const order = next.filter((x) => x !== SFX_SLOT).map((x) => byId.get(x)!);
  const same = order.every((t, k) => t === cur[k]);
  const moved = same ? cur : order;
  if (same && lane === sfxLaneAt(p) && p.sfxLaneAt === lane) return p;
  // A pure lane move is only a view/export order change: it doesn't make a legacy track table "changed".
  return same ? { ...p, tracks: p.tracks ?? cur, sfxLaneAt: lane } : { ...p, tracks: moved, tracksLegacy: false, sfxLaneAt: lane };
}

/** Moves the SFX lane to gap `to` in the combined list. */
export const moveSfxLane = (p: Project, to: number) => moveSlot(p, SFX_SLOT, to);

/**
 * The one place that decides where the SFX track(s) go among the exported tracks: after the last exported track
 * whose place in the full table is above the SFX lane. Switched-off or skipped tracks above it don't matter.
 */
export function orderWithSfx(all: readonly TimelineTrack[], on: readonly TimelineTrack[], sfx: readonly TimelineTrack[], laneAt: number): TimelineTrack[] {
  if (!sfx.length) return [...on];
  const index = new Map(all.map((t, i) => [t.id, i]));
  const above = on.filter((t) => (index.get(t.id) ?? 0) < laneAt);
  const below = on.filter((t) => (index.get(t.id) ?? 0) >= laneAt);
  return [...above, ...sfx, ...below];
}

/**
 * The A-numbers Premiere gets (a stereo split would add more, as the Export dialog says): one per exported track,
 * and for the SFX slot the first and last number of its group (null when no SFX track goes with this export).
 */
export function premiereNumbers(all: readonly TimelineTrack[], on: readonly TimelineTrack[], sfx: readonly TimelineTrack[], laneAt: number): { byTrack: Map<string, number>; sfx: [number, number] | null } {
  const order = orderWithSfx(all, on, sfx, laneAt);
  const byTrack = new Map<string, number>();
  let first = 0;
  let last = 0;
  order.forEach((t, i) => {
    if (sfx.includes(t)) {
      if (!first) first = i + 1;
      last = i + 1;
    } else byTrack.set(t.id, i + 1);
  });
  return { byTrack, sfx: first ? [first, last] : null };
}

/**
 * The first time a project gets a kept sound and has no lane position yet, the Settings default decides:
 * "under" (the default) leaves it unset (directly under V1); "after" puts the lane after all the tracks.
 */
export function withLaneStart(prev: Project, next: Project, start: "under" | "after" | undefined): Project {
  if (start !== "after" || typeof next.sfxLaneAt === "number") return next;
  const kept = (q: Project) => (q.sfx?.cues ?? []).some((c) => c.status === "approved");
  if (!kept(next) || kept(prev)) return next;
  return { ...next, sfxLaneAt: next.tracks ? next.tracks.length : legacyTable(next.media).length };
}
