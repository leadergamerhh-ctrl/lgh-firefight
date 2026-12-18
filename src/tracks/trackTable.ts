/**
 * The audio track table (§3.1): which timeline track each recording's audio stream lands on, plus Hayden's own
 * tracks. Pure functions, Project → Project, so every change is one undo step through `edit()`.
 *
 * Rules:
 * - Every audio stream of every recording reaches a timeline track unless Hayden unticks it in the Tracks dialog.
 * - A track holds at most one stream per recording. Recordings from the same OBS setup (same track count and
 *   names) share tracks: session 1's Mic and session 2's Mic land on the same "Mic" track.
 * - The array order is the timeline order and the order in Premiere.
 */
import { FREE_TRACK_COLOURS, ROLE_COLOURS, TRACK_SWATCHES as SWATCHES } from "../theme/palette";
import { ROLE_NAME, type Role } from "../core/types";
import { layoutKey, normRole } from "../analysis/roles";
import { uid, type Media, type Project, type TimelineTrack, type TrackSource } from "../edit/model";

export const ROLE_COLOUR: Record<Role, string> = { ...ROLE_COLOURS };

/** Quick templates for Hayden's own tracks (Add track). */
export const FREE_TEMPLATES = [
  { name: "Music", colour: FREE_TRACK_COLOURS.music },
  { name: "SFX", colour: FREE_TRACK_COLOURS.sfx },
  { name: "Voiceover", colour: FREE_TRACK_COLOURS.voiceover },
  { name: "Extra", colour: FREE_TRACK_COLOURS.extra },
] as const;

/** Swatches offered for a track's colour. */
export const TRACK_SWATCHES = SWATCHES;

export const NO_TRACKS: TimelineTrack[] = [];

/** Settings → Tracks: whether new music, SFX and voiceover tracks start with sync lock on (default on). */
export const NEW_TRACK = { syncLock: true };

export function newTrack(kind: TimelineTrack["kind"], name: string, colour: string, sources: TrackSource[] = []): TimelineTrack {
  return { id: uid("t"), name, colour, kind, sources, include: true, mute: false, solo: false, volumeDb: 0, locked: false, syncLock: kind === "free" && NEW_TRACK.syncLock, height: "M", collapsed: false };
}

export const roleOf = (m: Media, stream: number): Role => normRole(m.roles[stream] ?? "other");
export const included = (m: Media, stream: number) => m.include?.[stream] !== false;

/** "Track 1 · Mix": how a stream is named in plain English. */
export const streamLabel = (m: Media, stream: number) => `Track ${stream + 1} · ${m.tracks[stream]?.title?.trim() || ROLE_NAME[roleOf(m, stream)]}`;

/** A new track's name for a stream: OBS's track title when the file has one, else its role ("Track N" for Other). */
export function nameFor(m: Media, stream: number): string {
  const saved = m.trackNames?.[stream]?.trim();
  if (saved) return saved;
  const t = m.tracks[stream]?.title?.trim();
  if (t) return t;
  const r = roleOf(m, stream);
  return r === "other" ? `Track ${stream + 1}` : ROLE_NAME[r];
}

export const tracksOf = (p: Pick<Project, "tracks">): TimelineTrack[] => p.tracks ?? NO_TRACKS;

/** The stream of recording `key` on this track (null: none). */
export function streamOn(t: TimelineTrack, key: string): number | null {
  for (const s of t.sources) if (s.mediaKey === key) return s.stream;
  return null;
}

/** The track a recording's stream is on. */
export function trackOfStream(tracks: TimelineTrack[], key: string, stream: number): TimelineTrack | undefined {
  return tracks.find((t) => t.sources.some((s) => s.mediaKey === key && s.stream === stream));
}

/** Pre-1.2 mapping (only used to rebuild what an old project exported): first stream of the role, mix as game. */
function legacyStream(m: Media, role: "game" | "mic" | "party"): number | null {
  const i = m.roles.indexOf(role);
  if (i >= 0) return i;
  if (role === "game") {
    const mix = m.roles.indexOf("mix");
    if (mix >= 0 && !m.roles.includes("game")) return mix;
  }
  return null;
}

/**
 * The table a pre-1.2 project had without knowing it: A1 Game, A2 Mic, A3 Party, one stream each per recording.
 * The Mix (when there was a Game track), second Game/Mic/Party tracks and Ignored tracks were left out: that's
 * the "3 tracks in Premiere, not 4" bug. Kept so an old project exports byte-identically until Hayden adds them.
 */
export function legacyTable(media: Media[]): TimelineTrack[] {
  const mk = (id: string, name: string, role: "game" | "mic" | "party"): TimelineTrack => ({
    ...newTrack("source", name, ROLE_COLOUR[role]),
    id,
    sources: media.flatMap((m) => {
      const s = legacyStream(m, role);
      return s === null ? [] : [{ mediaKey: m.key, stream: s }];
    }),
  });
  return [mk("t-game", "Game", "game"), mk("t-mic", "Mic", "mic"), mk("t-party", "Party", "party")];
}

/** Streams of the project's recordings that are wanted (ticked) but on no track. */
export function missingStreams(p: Pick<Project, "media" | "tracks">): { media: Media; stream: number }[] {
  const tr = tracksOf(p);
  const out: { media: Media; stream: number }[] = [];
  for (const m of p.media) for (let i = 0; i < m.tracks.length; i++) if (included(m, i) && !trackOfStream(tr, m.key, i)) out.push({ media: m, stream: i });
  return out;
}

/**
 * Puts every wanted stream of every recording on a track, and takes unwanted or vanished ones off.
 * A stream joins (1) the track holding the same stream of a recording with the same OBS layout, else (2) a source
 * track with the same name that has nothing from this recording yet, else (3) a new track. New tracks go after the
 * last source track holding a lower stream of that recording (so a 4-track file comes in as A1–A4 in file order).
 * Source tracks left with no streams are removed. Returns the same array when nothing changed.
 */
export function placeStreams(tracks: TimelineTrack[], media: Media[], only?: Set<string>): TimelineTrack[] {
  const byKey = new Map(media.map((m) => [m.key, m]));
  let changed = false;
  // Take off streams that are unticked, gone, or of removed recordings.
  let out = tracks.map((t) => {
    const keep = t.sources.filter((s) => {
      const m = byKey.get(s.mediaKey);
      return !!m && s.stream < m.tracks.length && included(m, s.stream);
    });
    if (keep.length === t.sources.length) return t;
    changed = true;
    return { ...t, sources: keep };
  });
  const before = out.length;
  out = out.filter((t) => t.kind === "free" || t.sources.length > 0 || !tracks.find((x) => x.id === t.id)?.sources.length);
  if (out.length !== before) changed = true;
  for (const m of media) {
    if (only && !only.has(m.key)) continue;
    const lk = layoutKey(m.tracks);
    for (let i = 0; i < m.tracks.length; i++) {
      if (!included(m, i) || trackOfStream(out, m.key, i)) continue;
      changed = true;
      const free = (t: TimelineTrack) => t.kind === "source" && streamOn(t, m.key) === null;
      const twin = out.find((t) => free(t) && t.sources.some((s) => s.stream === i && byKey.get(s.mediaKey) && layoutKey(byKey.get(s.mediaKey)!.tracks) === lk));
      const name = nameFor(m, i);
      const same = twin ?? out.find((t) => free(t) && t.name.toLowerCase() === name.toLowerCase());
      if (same) {
        out = out.map((t) => (t === same ? { ...t, sources: [...t.sources, { mediaKey: m.key, stream: i }] } : t));
        continue;
      }
      const taken = new Set(out.map((t) => t.name.toLowerCase()));
      let nm = name;
      for (let n = 2; taken.has(nm.toLowerCase()); n++) nm = `${name} ${n}`;
      const t = newTrack("source", nm, ROLE_COLOUR[roleOf(m, i)], [{ mediaKey: m.key, stream: i }]);
      // After the last source track holding a lower stream of this recording; else after the last source track.
      let at = -1;
      out.forEach((x, k) => {
        const s = streamOn(x, m.key);
        if (s !== null && s < i) at = k;
      });
      if (at < 0) {
        // No lower stream on the timeline: go before the first track holding a higher one, else after the last source track.
        const hi = out.findIndex((x) => {
          const s = streamOn(x, m.key);
          return s !== null && s > i;
        });
        if (hi >= 0) at = hi - 1;
        else out.forEach((x, k) => x.kind === "source" && (at = k));
      }
      out = [...out.slice(0, at + 1), t, ...out.slice(at + 1)];
    }
  }
  return changed ? out : tracks;
}

/** Applies a new table to the project; any real change ends legacy (byte-identical) export. */
export function withTracks(p: Project, tracks: TimelineTrack[]): Project {
  if (tracks === p.tracks) return p;
  // The SFX lane keeps its relative spot when the table is replaced: top stays top, bottom stays bottom, else it is clamped.
  const old = tracksOf(p).length;
  const at = typeof p.sfxLaneAt === "number" && Number.isFinite(p.sfxLaneAt) ? p.sfxLaneAt : undefined;
  const lane = at === undefined ? {} : { sfxLaneAt: old > 0 && at >= old ? tracks.length : Math.max(0, Math.min(tracks.length, Math.round(at))) };
  return { ...p, tracks, tracksLegacy: false, ...lane };
}

/** Puts the project's recordings' streams on tracks (after recordings were added, removed or (un)ticked). */
export function syncTable(p: Project, only?: string[]): Project {
  const cur = tracksOf(p);
  const next = placeStreams(cur, p.media, only && new Set(only));
  return next === cur ? (p.tracks ? p : { ...p, tracks: cur }) : withTracks(p, next);
}

/** Tracks that sound right now (solo wins; muted and switched-off tracks are silent). */
export function audible(tracks: TimelineTrack[]): Set<string> {
  const anySolo = tracks.some((t) => t.solo && t.include);
  return new Set(tracks.filter((t) => t.include && !t.mute && (!anySolo || t.solo)).map((t) => t.id));
}

export const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

/** "A1 Mix · A2 Game · …" for summaries. */
export function trackList(tracks: TimelineTrack[]): string {
  return tracks.map((t, i) => `A${i + 1} ${t.name}`).join(" · ");
}
