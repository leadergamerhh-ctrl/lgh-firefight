/**
 * The edit model. One sequence of items (clips and gaps) whose start times are derived, so a ripple is just an
 * array edit. Clip in/out points are source frames at the recording's own rate; sequence positions are frames at
 * the sequence rate. Every clip is linked: V1 plus every audio track of its recording move together. Which
 * timeline track each recording's audio stream lands on is the project's track table (`tracks`, src/tracks/).
 * Hayden's own tracks (music, SFX, voiceover…) hold free audio clips at fixed sequence frames (`audioClips`).
 */
import { TAG_DEFAULTS } from "../theme/palette";
import type { AnalysisSettings, Label, Role } from "../core/types";

export type Fps = [number, number];
export const fpsValue = (f: Fps) => f[0] / f[1];

export interface MediaTrack {
  index: number;
  codec: string;
  channels: number;
  title?: string | null;
  /** Samples per second (from the probe; older projects don't have it: 48 kHz assumed). */
  sampleRate?: number;
}

export interface Media {
  key: string;
  contentId: string;
  /** Absolute path as last seen. */
  path: string;
  /** Path relative to the project file (so a moved project folder still finds its recordings). */
  relPath?: string | null;
  name: string;
  durationMs: number;
  fps: Fps;
  width: number;
  height: number;
  container: string;
  videoCodec: string | null;
  tracks: MediaTrack[];
  roles: Role[];
  /** Where the roles came from: a guess (track names, the usual OBS layout), a remembered layout, or Hayden. */
  rolesHow?: "titles" | "layout" | "remembered" | "set";
  /** A lossless MP4 copy made for Premiere (MKV originals), written next to the original. */
  mp4Copy?: string | null;
  /** Track preview gains per track (0–1.5). */
  gains: number[];
  /** Which of the file's audio streams come into the project (absent: all of them). Added in project format 4. */
  include?: boolean[];
  /** Names for the timeline tracks this recording's streams start on (from a saved OBS layout). */
  trackNames?: string[];
  addedAt: number;
}

export interface Clip {
  id: string;
  mediaKey: string;
  /** The analysis segment this clip came from (null for clips Hayden made himself). */
  segId: string | null;
  label: Label;
  reaction: boolean;
  inF: number;
  outF: number;
  tags: number[];
  note: string;
  /** Hayden changed it by hand: suggestions and Auto rough cut leave it alone. */
  touched: boolean;
  locked: boolean;
  /** The last decision on this clip was made by Auto rough cut. */
  auto: boolean;
  /** Hayden said no to its suggestion. */
  rejected: boolean;
  starred: boolean;
  later: boolean;
  /** A manual edit landed on an unsafe point (in a word, near a shot). */
  unsafe?: { side: "in" | "out"; reason: "shot" | "word" } | null;
  /** Cinematic Open: the intro version this clip was sent from (Send to timeline), so it can be replaced. */
  intro?: string;
}

export type Item = { kind: "clip"; clip: Clip } | { kind: "gap"; id: string; frames: number };

export interface Marker {
  id: string;
  frame: number;
  name: string;
  note: string;
  color: string;
}

export interface CutEntry {
  clip: Clip;
  /** Sequence frame it was removed from (Restore puts it back there). */
  at: number;
  auto: boolean;
  when: number;
  /** Callout cut it: a word delete, or Clean up removing a pause or a filler (shown as a ✂ pill in the text). */
  why?: "words" | "pause" | "filler";
}

export interface TagDef {
  id: number;
  name: string;
  color: string;
  /** Its quick key, chosen by Hayden: 1–18 (tag key 1–9, then Shift+1–9), 0 for none. Absent: follows the
   *  tag's place in the list (the first 18 tags get keys 1–18, unless another tag chose that key). */
  key?: number;
}

export interface Bin {
  id: string;
  name: string;
  kind: "recordings" | "selects" | "cutpile" | "custom";
  /** Custom bins hold clip ids and subclip ids. */
  items: string[];
}

export interface Subclip {
  id: string;
  mediaKey: string;
  inF: number;
  outF: number;
  name: string;
  tags: number[];
  note: string;
}

export interface LogEntry {
  at: number;
  what: string;
}

export type TrackHeight = "S" | "M" | "L";

/** One of a recording's audio streams on a timeline track. A track holds at most one stream per recording. */
export interface TrackSource {
  mediaKey: string;
  /** 0-based audio stream index in the file (OBS track N is stream N − 1). */
  stream: number;
}

/**
 * An audio track on the timeline (V1 is always the picture, pinned on top). `source` tracks carry recordings'
 * audio streams and follow V1's clips; `free` tracks are Hayden's own (music, SFX, voiceover), holding AudioClips.
 * The array order is the order on the timeline and in Premiere (A1, A2…).
 */
export interface TimelineTrack {
  id: string;
  name: string;
  colour: string;
  kind: "source" | "free";
  sources: TrackSource[];
  /** Goes to Premiere and plays. Off only when Hayden switches it off. */
  include: boolean;
  mute: boolean;
  solo: boolean;
  volumeDb: number;
  /** Locked: its clips can't be moved, trimmed or deleted. */
  locked: boolean;
  /** Sync lock (free tracks): ripple edits on the recording move this track's clips with the action. */
  syncLock: boolean;
  height: TrackHeight;
  collapsed: boolean;
}

/** An audio file Hayden imported for his own tracks (read in place, never changed). */
export interface AudioFile {
  key: string;
  contentId: string;
  path: string;
  relPath?: string | null;
  name: string;
  durationMs: number;
  channels: number;
  codec: string;
  addedAt: number;
}

/** A clip of an audio file on a free track. Times in the file are ms; its place on the timeline is a sequence frame. */
export interface AudioClip {
  id: string;
  trackId: string;
  mediaId: string;
  srcInMs: number;
  srcOutMs: number;
  seqStartFrames: number;
  gainDb: number;
  fadeInMs: number;
  fadeOutMs: number;
  /** Music Board: the kept music (`project.music.cues`) this clip is a piece of. */
  musicCueId?: string;
}

export interface Project {
  version: number;
  id: string;
  name: string;
  createdAt: number;
  media: Media[];
  /** Analysis results per media key. */
  segments: Record<string, import("../core/types").Segment[]>;
  seq: { fps: Fps; items: Item[]; markers: Marker[] };
  cutPile: CutEntry[];
  bins: Bin[];
  tags: TagDef[];
  subclips: Subclip[];
  settings: AnalysisSettings;
  dontAskFightRipple: boolean;
  log: LogEntry[];
  /** Callout: Hayden's fixes to words (word id → text). Added in project format 3. */
  wordEdits?: Record<string, string>;
  /** The audio track table (format 4). Absent only in projects older than format 4 before migration. */
  tracks?: TimelineTrack[];
  /** Clips on Hayden's own tracks (format 4). */
  audioClips?: AudioClip[];
  /** Audio files imported for those clips (format 4). */
  audioFiles?: AudioFile[];
  /**
   * The track table is still exactly what a pre-1.2 project exported (A1 Game, A2 Mic, A3 Party): such a project
   * exports byte-identically until its table changes (DEVLOG 38). Cleared by any change to the table.
   */
  tracksLegacy?: boolean;
  /**
   * 2.8: where the SFX lane sits among the audio tracks = how many entries of the track table are above it.
   * 0 (or absent) = directly under the picture; the table's length = after every track. The same place is where
   * the SFX track(s) go in Premiere. Always read it through `sfxLaneAt()` (src/tracks/sfxSlot.ts), which clamps.
   */
  sfxLaneAt?: number;
  /** SFX Board: Hayden's sound decisions and its per-project rules (format 5). Absent: nothing decided yet. */
  sfx?: import("../sfxboard/types").SfxProject;
  /** Cinematic Open (2.1): Hayden's HUD corrections per recording, and later his intro versions. Absent: nothing yet. */
  cinematic?: import("../cinematic/types").CinematicProject;
  /** Music Board (2.9): Hayden's elim marks and the music he kept. Absent: nothing decided yet. */
  music?: import("../musicboard/types").MusicProject;
  /** Separate tracks (2.6): the Premiere export's audio choice. Absent: the defaults (a WAV per track). */
  exportAudio?: Partial<import("../export/septracks/choice").SepChoice>;
}

export const DEFAULT_TAGS: TagDef[] = [
  { id: 1, name: "★ Select", color: TAG_DEFAULTS.select },
  { id: 2, name: "Funny", color: TAG_DEFAULTS.funny },
  { id: 3, name: "Clutch", color: TAG_DEFAULTS.clutch },
  { id: 4, name: "Fail", color: TAG_DEFAULTS.fail },
  { id: 5, name: "Cinematic", color: TAG_DEFAULTS.cinematic },
  { id: 6, name: "Hook", color: TAG_DEFAULTS.hook },
  { id: 7, name: "Ending", color: TAG_DEFAULTS.ending },
  { id: 8, name: "Maybe", color: TAG_DEFAULTS.maybe },
  // SFX Board (format 5): protected from comedy sounds, like Cinematic. No quick key (1-8 stay as they were).
  { id: 9, name: "Emotional", color: TAG_DEFAULTS.emotional },
];
/** Tags are unlimited since 1.2 (keys 1–9 and Shift+1–9 reach the first 18). Kept as a soft cap for the UI. */
export const MAX_TAGS = 99;

let idc = 0;
export function uid(p = "c"): string {
  idc = (idc + 1) % 1e6;
  return `${p}${Date.now().toString(36)}${idc.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const ms2f = (ms: number, fps: Fps) => Math.round((ms / 1000) * fpsValue(fps));
export const f2ms = (f: number, fps: Fps) => (f * 1000) / fpsValue(fps);

/** Sequence length of a clip (frames at the sequence rate). */
export function clipLen(c: Clip, media: Media | undefined, seqFps: Fps): number {
  if (!media) return c.outF - c.inF;
  if (media.fps[0] === seqFps[0] && media.fps[1] === seqFps[1]) return c.outF - c.inF;
  return Math.max(1, Math.round(((c.outF - c.inF) * fpsValue(seqFps)) / fpsValue(media.fps)));
}

export const itemLen = (it: Item, mediaOf: (k: string) => Media | undefined, seqFps: Fps) => (it.kind === "gap" ? it.frames : clipLen(it.clip, mediaOf(it.clip.mediaKey), seqFps));

export interface Placed {
  item: Item;
  index: number;
  start: number;
  end: number;
}

export function layout(p: Pick<Project, "seq" | "media">): Placed[] {
  const m = new Map(p.media.map((x) => [x.key, x]));
  const out: Placed[] = [];
  let t = 0;
  p.seq.items.forEach((item, index) => {
    const len = itemLen(item, (k) => m.get(k), p.seq.fps);
    out.push({ item, index, start: t, end: t + len });
    t += len;
  });
  return out;
}

export const seqLength = (p: Pick<Project, "seq" | "media">) => {
  const l = layout(p);
  return l.length ? l[l.length - 1]!.end : 0;
};

/** HH:MM:SS:FF (non-drop). */
export function timecode(frame: number, fps: Fps): string {
  const r = Math.round(fpsValue(fps));
  const f = Math.max(0, Math.round(frame));
  const ff = f % r;
  const s = Math.floor(f / r);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}

/** 1:38:04 style durations for plain-English summaries. */
export function hms(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}
