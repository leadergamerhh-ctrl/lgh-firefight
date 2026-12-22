/**
 * What Music Board adds to an export: the songs Hayden kept (and only those) as clips of his own files or as one
 * rendered WAV, one marker per song, and rows for the CSV and the cue sheet. With nothing kept the plan is empty and
 * every exporter writes exactly the bytes it always did. Pure; song files are referenced where they are.
 */
import { f2ms, type AudioClip, type AudioFile, type Project, type TimelineTrack } from "../edit/model";
import { tracksOf } from "../tracks/trackTable";
import type { DuckPoint } from "./engine/duck";
import { mixSegs, type MixSeg } from "./engine/mix";
import { songAt } from "./engine/sync";
import { isElim, musicOf, placeElims } from "./elims/ops";
import { clipsOfCue, cueState, fpsOf, framesOf, livePieces, musicTrackOf } from "./track";
import { STYLE_NAME, type MusicCue } from "./types";

/** "clips": each piece as a clip of the song's own file. "wav": the Music track rendered to one WAV. */
export type MusicAs = "clips" | "wav";
/** The rendered Music track. */
export interface MusicWav {
  path: string;
  name: string;
  startF: number;
  lenF: number;
}
export interface MusicExportOpts {
  /** One marker per song (default on). */
  markers?: boolean;
  /** Put this WAV on the Music track in place of the song clips. */
  wav?: MusicWav;
  /** Leave the kept songs out (a song file is offline). */
  off?: boolean;
}

export const DUCK_STEPS = "Duck: select the music → Essential Sound → Music → Ducking → Generate Keyframes";
export const DUCK_DONE = "Already ducked under your voice";

/** 1:42.6 */
export function tenths(ms: number): string {
  const t = Math.max(0, Math.round(ms / 100));
  return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, "0")}.${t % 10}`;
}

/** A kept song as it sits on the timeline now. */
export interface MusicOut {
  cue: MusicCue;
  clips: AudioClip[];
  file: AudioFile | null;
  /** Sequence frames. */
  startF: number;
  endF: number;
  /** Where the drop is now (sequence frames), when it is still in the music. */
  dropF: number | null;
  /** The confirmed elim the drop sits on, within a frame. */
  heroF: number | null;
  /** Confirmed elims that land on a hit of the song (sequence frames). */
  hitsF: number[];
  /** "Natural" (plus " (edited by you)"). */
  style: string;
}

/** Everything kept, in timeline order. */
export function musicOut(p: Project): MusicOut[] {
  const m = musicOf(p);
  if (!m.cues.length) return [];
  const files = new Map((p.audioFiles ?? []).map((f) => [f.key, f]));
  const placed = placeElims(p, m.elims.filter(isElim));
  const out: MusicOut[] = [];
  for (const cue of m.cues) {
    const clips = clipsOfCue(p, cue.id);
    if (!clips.length) continue;
    const now = livePieces(p, cue.id);
    const last = clips[clips.length - 1]!;
    // Follow the song's drop, not the frame it was on when he kept it: he may have moved things since.
    const dropSong = cue.dropF === undefined ? null : songAt(cue.pieces, cue.dropF);
    const at = dropSong === null ? undefined : now.find((x) => dropSong >= x.songInF && dropSong < x.songInF + x.lenF);
    const dropF = at && dropSong !== null ? at.seqF + (dropSong - at.songInF) : null;
    const hero = dropF === null ? undefined : placed.find((e) => e.elim.id === cue.heroElimId && Math.abs(e.seqF - dropF) <= 1);
    const hits = new Set(cue.hits ?? []);
    const still = placed.filter((e) => hits.has(e.elim.id) && cueState(p, { ...cue, editedByHand: false, pieces: now }, [e]) === "ok");
    out.push({
      cue,
      clips,
      file: files.get(clips[0]!.mediaId) ?? null,
      startF: clips[0]!.seqStartFrames,
      endF: last.seqStartFrames + framesOf(p, last),
      dropF,
      heroF: hero ? hero.seqF : null,
      hitsF: [...new Set(still.map((e) => e.seqF))],
      style: `${STYLE_NAME[cue.style]}${cue.editedByHand ? " (edited by you)" : ""}`,
    });
  }
  return out.sort((a, b) => a.startF - b.startF);
}

const ms = (p: Project, f: number) => f2ms(f, p.seq.fps);

/** "drop on elim at 1:42.6", "drop at 1:42.6", or nothing. Only a confirmed elim is called one. */
export function dropText(p: Project, x: MusicOut): string {
  if (x.heroF !== null) return `drop on elim at ${tenths(ms(p, x.heroF))}`;
  return x.dropF === null ? "" : `drop at ${tenths(ms(p, x.dropF))}`;
}

export interface MusicMark {
  startF: number;
  endF: number;
  name: string;
  comment: string;
}

/** One sequence marker per kept song on a track that goes out. */
export function musicMarks(p: Project, o: MusicExportOpts = {}, tracks?: readonly Pick<TimelineTrack, "id">[]): MusicMark[] {
  if (o.off || o.markers === false) return [];
  const on = tracks ? new Set(tracks.map((t) => t.id)) : null;
  const inWav = o.wav ? musicTrackOf(p)?.id : undefined;
  return musicOut(p)
    .filter((x) => !on || x.clips.some((c) => on.has(c.trackId)))
    .map((x) => ({
      startF: x.startF,
      endF: x.endF,
      name: `♪ ${x.cue.songName}`,
      comment: [`♪ ${x.cue.songName}`, x.style, dropText(p, x), inWav && x.clips.every((c) => c.trackId === inWav) ? "" : DUCK_STEPS].filter(Boolean).join(" · "),
    }));
}

/** The project as the XML writes it: untouched, without the kept songs, or with the rendered WAV in their place. */
export function musicForXml(p: Project, o: MusicExportOpts = {}): Project {
  if (!p.audioClips?.length || !musicOf(p).cues.length) return p;
  if (o.off) return { ...p, audioClips: p.audioClips.filter((c) => !c.musicCueId) };
  const t = musicTrackOf(p);
  if (!o.wav || !t) return p;
  const key = "music-wav";
  const lenMs = ms(p, o.wav.lenF);
  const file: AudioFile = { key, contentId: key, path: o.wav.path, name: o.wav.name, durationMs: lenMs, channels: 2, codec: "pcm_s24le", addedAt: 0 };
  const clip: AudioClip = { id: key, trackId: t.id, mediaId: key, srcInMs: 0, srcOutMs: lenMs, seqStartFrames: o.wav.startF, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 };
  return { ...p, audioFiles: [...(p.audioFiles ?? []), file], audioClips: [...p.audioClips.filter((c) => c.trackId !== t.id), clip] };
}

/** What the backend needs to render the Music track: which part of which file plays when, and the dips. */
export interface MusicWavSpec {
  /** Timeline ms of the WAV's first sample. */
  startMs: number;
  lenMs: number;
  segs: (Omit<MixSeg, "key"> & { path: string })[];
  duck: DuckPoint[];
}

/** The Music track's span in whole frames; null when it's switched off or empty. */
export function wavSpan(p: Project): { startF: number; lenF: number } | null {
  const t = musicTrackOf(p);
  const clips = t ? (p.audioClips ?? []).filter((c) => c.trackId === t.id) : [];
  if (!clips.length || !clips.some((c) => c.musicCueId)) return null;
  const startF = Math.min(...clips.map((c) => c.seqStartFrames));
  return { startF, lenF: Math.max(...clips.map((c) => c.seqStartFrames + framesOf(p, c))) - startF };
}

export function musicWavSpec(p: Project, duck: DuckPoint[]): MusicWavSpec | null {
  const span = wavSpan(p);
  const t = musicTrackOf(p);
  if (!span || !t) return null;
  const files = new Map((p.audioFiles ?? []).map((f) => [f.key, f.path]));
  const segs = mixSegs((p.audioClips ?? []).filter((c) => c.trackId === t.id && files.has(c.mediaId)), fpsOf(p)).map(({ key, ...x }) => ({ ...x, path: files.get(key)! }));
  return { startMs: ms(p, span.startF), lenMs: ms(p, span.lenF), segs, duck };
}

/** The files of the songs that would go out (for the offline check). */
export function musicFiles(p: Project): AudioFile[] {
  const inc = new Set(tracksOf(p).filter((t) => t.include).map((t) => t.id));
  const used = new Set((p.audioClips ?? []).filter((c) => c.musicCueId && inc.has(c.trackId)).map((c) => c.mediaId));
  return (p.audioFiles ?? []).filter((f) => used.has(f.key));
}

/** Confirmed elims on the timeline, for the CSV. Possible ones never leave the app. */
export const elimRows = (p: Project) => placeElims(p, musicOf(p).elims.filter(isElim));
