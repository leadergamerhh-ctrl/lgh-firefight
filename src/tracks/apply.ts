/**
 * The Tracks dialog's answer for one recording, applied to the project in one undo step: roles, which streams
 * come in, timeline track names, and which timeline track each stream lands on.
 */
import type { Role } from "../core/types";
import type { Project, TimelineTrack } from "../edit/model";
import { placeStreams, tracksOf, withTracks } from "./trackTable";

export interface TrackChoice {
  roles: Role[];
  include: boolean[];
  /** The timeline track name for each stream (renames the track it lands on). Empty: keep. */
  names: string[];
  /** The timeline track each stream goes on: a track id, or "auto" (Firefight picks; a new track if needed). */
  targets: string[];
}

export const AUTO = "auto";

export function applyChoice(p: Project, key: string, c: TrackChoice): Project {
  const m = p.media.find((x) => x.key === key);
  if (!m) return p;
  const media = p.media.map((x) => (x.key === key ? { ...x, roles: [...c.roles], rolesHow: "set" as const, include: [...c.include] } : x));
  let tracks: TimelineTrack[] = tracksOf(p);
  // Streams with a chosen target move there (taking that track's slot for this recording).
  c.targets.forEach((target, i) => {
    if (target === AUTO || !c.include[i]) return;
    const dest = tracks.find((t) => t.id === target && t.kind === "source");
    if (!dest) return;
    if (dest.sources.some((s) => s.mediaKey === key && s.stream === i)) return;
    tracks = tracks.map((t) => {
      const rest = t.sources.filter((s) => !(s.mediaKey === key && (s.stream === i || t.id === target)));
      return t.id === target ? { ...t, sources: [...rest, { mediaKey: key, stream: i }] } : rest.length === t.sources.length ? t : { ...t, sources: rest };
    });
  });
  tracks = placeStreams(tracks, media);
  // Names: rename the track each stream is on.
  c.names.forEach((nm, i) => {
    const name = nm.trim();
    if (!name || !c.include[i]) return;
    tracks = tracks.map((t) => (t.sources.some((s) => s.mediaKey === key && s.stream === i) && t.name !== name ? { ...t, name } : t));
  });
  const q = { ...p, media };
  return tracks === tracksOf(p) ? q : withTracks(q, tracks);
}
