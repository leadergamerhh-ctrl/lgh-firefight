/**
 * The Music track: one of Hayden's own tracks, holding the songs he kept as ordinary audio clips (one per piece).
 * Pure Project → Project. Nothing here touches V1, a recording's audio or any clip that isn't Music Board's own.
 */
import { uid, type AudioClip, type AudioFile, type Project } from "../edit/model";
import { addAudioFiles } from "../tracks/freeClips";
import { addTrack } from "../tracks/ops";
import { sfxLaneAt } from "../tracks/sfxSlot";
import { tracksOf } from "../tracks/trackTable";
import { musicOf, withMusic } from "./elims/ops";
import { songAt, type SyncResult } from "./engine/sync";
import type { MusicRange } from "./engine/range";
import type { MusicPrefs } from "./prefs";
import type { MusicCue, MusicPiece, Song } from "./types";

export const fpsOf = (p: Pick<Project, "seq">) => p.seq.fps[0] / p.seq.fps[1];
const msOf = (p: Pick<Project, "seq">, f: number) => (f * 1000 * p.seq.fps[1]) / p.seq.fps[0];
export const framesOf = (p: Pick<Project, "seq">, c: Pick<AudioClip, "srcInMs" | "srcOutMs">) => Math.max(1, Math.round(((c.srcOutMs - c.srcInMs) / 1000) * fpsOf(p)));

export const musicTrackOf = (p: Project) => tracksOf(p).find((t) => t.id === musicOf(p).trackId && t.kind === "free") ?? null;

/** The Music track, made the first time where Settings says. After that it's an ordinary track he can put anywhere. */
export function ensureTrack(p: Project, start: MusicPrefs["trackStart"]): { p: Project; id: string } {
  const have = musicTrackOf(p);
  if (have) return { p, id: have.id };
  const tr = tracksOf(p);
  const lastSource = tr.reduce((m, t, i) => (t.kind === "source" ? i : m), -1);
  const lane = sfxLaneAt(p);
  const at = start === "bottom" ? tr.length : start === "sfx" ? Math.min(lane, tr.length) : lastSource + 1;
  const r = addTrack(p, "Music", at);
  // Right under the SFX lane: the lane itself stays where it was.
  const q = start === "sfx" && p.sfxLaneAt !== undefined ? { ...r.p, sfxLaneAt: lane } : r.p;
  // Kept music always follows the footage it was lined up with, whatever new tracks do by default.
  const tracks = tracksOf(q).map((t) => (t.id === r.id ? { ...t, syncLock: true } : t));
  return { p: withMusic({ ...q, tracks }, (m) => ({ ...m, trackId: r.id })), id: r.id };
}

export const fileOf = (s: Pick<Song, "key" | "hash" | "path" | "file" | "durMs" | "channels" | "codec">, now = Date.now()): AudioFile => ({ key: s.key, contentId: s.hash, path: s.path, name: s.file, durationMs: s.durMs, channels: s.channels, codec: s.codec, addedAt: now });

/** The clips of a cue, in timeline order. */
export const clipsOfCue = (p: Project, cueId: string): AudioClip[] => (p.audioClips ?? []).filter((c) => c.musicCueId === cueId).sort((a, b) => a.seqStartFrames - b.seqStartFrames);

/** The level a kept song starts at (the clip's own gain, so he sees and changes it like any other): under his game sound. */
export const START_GAIN_DB = -6;

/** A lined-up song as clips, one per piece. */
export function clipsFor(p: Pick<Project, "seq">, trackId: string, cueId: string, s: Pick<Song, "key" | "durMs">, r: SyncResult, gainDb: number): AudioClip[] {
  return r.pieces.map((x, i) => {
    const last = i === r.pieces.length - 1;
    const inMs = msOf(p, x.songInF);
    return {
      id: uid("ac"),
      trackId,
      mediaId: s.key,
      srcInMs: inMs,
      srcOutMs: Math.min(s.durMs, msOf(p, x.songInF + x.lenF)),
      seqStartFrames: x.seqF,
      gainDb,
      fadeInMs: i ? 0 : msOf(p, r.fadeInF),
      fadeOutMs: last ? msOf(p, r.fadeOutF) : 0,
      musicCueId: cueId,
    };
  });
}

export interface KeepIn {
  range: MusicRange;
  song: Pick<Song, "hash" | "key" | "path" | "file" | "name" | "durMs" | "channels" | "codec">;
  sync: SyncResult;
  option: number;
  start: MusicPrefs["trackStart"];
  /** Elims it was synced to. */
  elims: readonly { id: string; hero?: boolean }[];
  now?: number;
  override?: boolean;
  /** Clip volume (a re-sync keeps the one he set). */
  gainDb?: number;
}

/** Takes a kept song off the timeline (his other clips and tracks stay as they are). */
export function removeCue(p: Project, id: string): Project {
  if (!musicOf(p).cues.some((q) => q.id === id)) return p;
  const q = withMusic(p, (m) => ({ ...m, cues: m.cues.filter((x) => x.id !== id) }));
  return { ...q, audioClips: (p.audioClips ?? []).filter((c) => c.musicCueId !== id) };
}

/** Puts a song on the Music track for a range (in place of the one kept there before). Only `keep` and Re-sync call this. */
export function placeCue(p0: Project, k: KeepIn, replaceIds: readonly string[] = [], id = uid("mc")): { p: Project; cue: MusicCue } {
  let p = p0;
  for (const x of replaceIds) p = removeCue(p, x);
  const t = ensureTrack(p, k.start);
  p = addAudioFiles(t.p, [fileOf(k.song, k.now)]);
  const { sync } = k;
  const landed: Record<string, number> = {};
  for (const l of sync.landings) if (l.songMs >= 0) landed[l.elimId] = l.songMs;
  const cue: MusicCue = {
    id,
    rangeId: k.range.id,
    clipIds: k.range.clipIds,
    songHash: k.song.hash,
    songKey: k.song.key,
    songName: k.song.name,
    style: sync.style,
    option: k.option,
    pieces: sync.pieces.map((x) => ({ ...x })),
    elimIds: k.elims.map((e) => e.id),
    onHit: sync.onHit,
    total: sync.total,
    landed,
    hits: sync.landings.filter((l) => l.on).map((l) => l.elimId),
    keptAt: k.now ?? Date.now(),
  };
  const hero = sync.dropOn;
  if (hero) cue.heroElimId = hero;
  if (sync.dropF !== null) cue.dropF = sync.dropF;
  if (k.override) cue.override = true;
  p = { ...p, audioClips: [...(p.audioClips ?? []), ...clipsFor(p, t.id, id, k.song, sync, k.gainDb ?? START_GAIN_DB)] };
  return { p: withMusic(p, (m) => ({ ...m, cues: [...m.cues, cue].sort((a, b) => (a.pieces[0]?.seqF ?? 0) - (b.pieces[0]?.seqF ?? 0)) })), cue };
}

/** The pieces a cue has on the timeline now, in whole frames. */
export const livePieces = (p: Project, cueId: string): MusicPiece[] => clipsOfCue(p, cueId).map((c) => ({ songInF: Math.round((c.srcInMs / 1000) * fpsOf(p)), lenF: framesOf(p, c), seqF: c.seqStartFrames }));

export type CueState = "ok" | "edited" | "moved" | "cut";
/**
 * Is a kept song still lined up? "moved": an elim now falls on another moment of the song; "cut": an edit took a
 * piece out of the music; "edited": he changed it by hand, so Music Board leaves it alone.
 */
export function cueState(p: Project, cue: MusicCue, elims: readonly { elim: { id: string }; seqF: number }[]): CueState {
  if (cue.editedByHand) return "edited";
  const now = livePieces(p, cue.id);
  const tolMs = (1000 / fpsOf(p)) * 1.5;
  for (const e of elims) {
    const was = cue.landed[e.elim.id];
    if (was === undefined) continue;
    const at = songAt(now, e.seqF);
    if (at === null || Math.abs(msOf(p, at) - was) > tolMs) return "moved";
  }
  // A split that changed nothing is still one piece; the lead-in and the tail may be shorter.
  const a = joined(now);
  const b = joined(cue.pieces);
  if (a.length !== b.length) return "cut";
  const endOf = (x: MusicPiece) => x.songInF + x.lenF;
  for (let i = 0; i < a.length; i++) {
    const head = a[i]!.songInF - b[i]!.songInF;
    const tail = endOf(b[i]!) - endOf(a[i]!);
    if (head < -1 || tail < -1 || (i > 0 && head > 1) || (i < a.length - 1 && tail > 1)) return "cut";
  }
  return "ok";
}

/** Pieces that carry straight on from each other, on the timeline and in the song, as one. */
export function joined(ps: readonly MusicPiece[]): MusicPiece[] {
  const out: MusicPiece[] = [];
  for (const x of ps) {
    const l = out[out.length - 1];
    if (l && Math.abs(l.seqF + l.lenF - x.seqF) <= 1 && Math.abs(l.songInF + l.lenF - x.songInF) <= 1) out[out.length - 1] = { ...l, lenF: x.seqF + x.lenF - l.seqF };
    else out.push({ ...x });
  }
  return out;
}

const same = (a: AudioClip, b: AudioClip) => a.trackId === b.trackId && a.srcInMs === b.srcInMs && a.srcOutMs === b.srcOutMs && a.seqStartFrames === b.seqStartFrames && a.gainDb === b.gainDb && a.fadeInMs === b.fadeInMs && a.fadeOutMs === b.fadeOutMs;

/**
 * After one of Hayden's own edits (before sync lock runs): a cue whose clips he moved, trimmed, faded or deleted is
 * marked "edited by you". Music Board's own changes replace the cue itself, so they never count.
 */
export function noteHandEdits(before: Project, after: Project): Project {
  const m = after.music;
  if (!m?.cues.length || before.audioClips === after.audioClips) return after;
  const was = new Map(before.music?.cues.map((q) => [q.id, q]));
  const by = (p: Project) => {
    const out = new Map<string, Map<string, AudioClip>>();
    for (const c of p.audioClips ?? []) if (c.musicCueId) (out.get(c.musicCueId) ?? out.set(c.musicCueId, new Map()).get(c.musicCueId)!).set(c.id, c);
    return out;
  };
  const a = by(before);
  const b = by(after);
  let changed = false;
  const cues = m.cues.map((q) => {
    if (q.editedByHand || was.get(q.id) !== q) return q;
    const x = a.get(q.id) ?? new Map<string, AudioClip>();
    const y = b.get(q.id) ?? new Map<string, AudioClip>();
    if (x.size === y.size && [...x].every(([id, c]) => y.has(id) && (y.get(id) === c || same(c, y.get(id)!)))) return q;
    changed = true;
    return { ...q, editedByHand: true };
  });
  return changed ? { ...after, music: { ...m, cues } } : after;
}

/** After any edit: a cue with no clips left is gone, and so is the Music track's id once he deletes that track. */
export function tidyMusic(p: Project): Project {
  const m = p.music;
  if (!m || (!m.cues.length && !m.trackId)) return p;
  const live = new Set((p.audioClips ?? []).flatMap((c) => (c.musicCueId ? [c.musicCueId] : [])));
  const cues = m.cues.every((q) => live.has(q.id)) ? m.cues : m.cues.filter((q) => live.has(q.id));
  const noTrack = !!m.trackId && !tracksOf(p).some((t) => t.id === m.trackId);
  if (cues === m.cues && !noTrack) return p;
  const next = { ...m, cues };
  if (noTrack) delete next.trackId;
  return { ...p, music: next };
}
