/**
 * The edit model. One sequence of items (clips and gaps) whose start times are derived, so a ripple is just an
 * array edit. Clip in/out points are source frames at the recording's own rate; sequence positions are frames at
 * the sequence rate. Every clip is linked: V1 plus its audio tracks (Game / Mic / Party) move together.
 */
import type { AnalysisSettings, Label, Role } from "../core/types";

export type Fps = [number, number];
export const fpsValue = (f: Fps) => f[0] / f[1];

export interface MediaTrack {
  index: number;
  codec: string;
  channels: number;
  title?: string | null;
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
}

export const DEFAULT_TAGS: TagDef[] = [
  { id: 1, name: "★ Select", color: "#f5c451" },
  { id: 2, name: "Funny", color: "#22d3ee" },
  { id: 3, name: "Clutch", color: "#ff5a1f" },
  { id: 4, name: "Fail", color: "#ff3b4a" },
  { id: 5, name: "Cinematic", color: "#a28dff" },
  { id: 6, name: "Hook", color: "#4ade80" },
  { id: 7, name: "Ending", color: "#f472b6" },
  { id: 8, name: "Maybe", color: "#9a98a8" },
];
export const MAX_TAGS = 12;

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
