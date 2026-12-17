// Separate tracks: which WAV files a WAV-mode export needs, what they're called, where they go, and how a recording's
// frames map into them ("Only the parts I used"). Pure: the Export dialog asks the backend to write them (job "wav"),
// and the Premiere XML points each audio clip at its WAV.
import type { WavItem } from "../../backend/types";
import { fpsValue, type Media, type Project, type TimelineTrack } from "../../edit/model";
import { streamOn } from "../../tracks/trackTable";
import { events } from "../common";

/** Seconds of handle on each side of every used range ("Only the parts I used"). */
export const HANDLE_S = 2;

/** One WAV: a recording's audio stream (or one channel of it, when stereo is split into two mono tracks). */
export interface WavRef {
  mediaKey: string;
  stream: number;
  /** null: the whole stream; 0/1: its left/right channel as a mono WAV. */
  channel: 0 | 1 | null;
  fileName: string;
  /** Full path, in the export folder's `<project>_audio` folder. */
  path: string;
  /** Channels in the WAV (1 when a channel was split out). */
  channels: number;
  /** "Only the parts I used": the recording's frame ranges joined in the WAV, in order. null: the whole stream. */
  frames: [number, number][] | null;
  /** Frames of the recording's timeline the WAV holds (its duration in the XML). */
  lengthF: number;
  /** The Eclipse Slash track the stream is on (for the name). */
  trackName: string;
}

export interface WavPlan {
  dir: string;
  refs: WavRef[];
}

export interface WavPlanOpts {
  /** Folder the XML is saved in; the WAVs go in `<project>_audio` inside it. */
  exportDir: string;
  /** Tracks going to Premiere (the dialog's switched-on tracks). */
  tracks: TimelineTrack[];
  stereo?: "stereo" | "mono";
  onlyUsed?: boolean;
}

/** A name that's safe in a Windows file name (and still readable). */
export function safeName(s: string, fallback = "Track"): string {
  const t = Array.from(s, (ch) => (ch < " " || '\\/:*?"<>|'.includes(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  return (t || fallback).slice(0, 60);
}

const sepOf = (dir: string) => (dir.includes("\\") ? "\\" : "/");
export const joinPath = (dir: string, name: string) => (dir.endsWith("/") || dir.endsWith("\\") ? `${dir}${name}` : `${dir}${sepOf(dir)}${name}`);

/** `<export folder>/<project>_audio` */
export const audioDir = (exportDir: string, projectName: string) => joinPath(exportDir, `${safeName(projectName, "Eclipse Slash")}_audio`);

/** A recording's name without its extension. */
const baseName = (m: Media) => safeName(m.name.replace(/\.[^.]+$/, ""), "Recording");

export const refKey = (mediaKey: string, stream: number, channel: 0 | 1 | null) => `${mediaKey}:${stream}:${channel ?? "-"}`;

/** Used frame ranges of each recording (clip in/out plus handles, merged), in the recording's own frames. */
export function usedRanges(p: Project): Map<string, [number, number][]> {
  const byMedia = new Map<string, [number, number][]>();
  for (const e of events(p)) {
    const h = Math.round(HANDLE_S * fpsValue(e.media.fps));
    const total = Math.max(1, Math.round((e.media.durationMs / 1000) * fpsValue(e.media.fps)));
    const r: [number, number] = [Math.max(0, e.clip.inF - h), Math.min(total, e.clip.outF + h)];
    if (r[1] > r[0]) (byMedia.get(e.media.key) ?? byMedia.set(e.media.key, []).get(e.media.key)!).push(r);
  }
  for (const [k, rs] of byMedia) {
    rs.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const r of rs) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    byMedia.set(k, merged);
  }
  return byMedia;
}

/** Where a frame of the recording sits in a WAV made of `frames` ranges (null: the whole stream, same frame). */
export function wavFrame(frames: [number, number][] | null, f: number): number {
  if (!frames) return f;
  let at = 0;
  for (const [a, b] of frames) {
    if (f >= a && f <= b) return at + (f - a);
    at += b - a;
  }
  return at;
}

/** The WAVs a WAV-mode export needs: every stream (or split channel) of every recording used in the edit that is on
 *  a track going to Premiere. Names are unique within the folder. */
export function wavPlan(p: Project, projectName: string, o: WavPlanOpts): WavPlan {
  const dir = audioDir(o.exportDir, projectName);
  const ev = events(p);
  const ranges = o.onlyUsed ? usedRanges(p) : null;
  const used = new Set(ev.map((e) => e.media.key));
  const refs: WavRef[] = [];
  const names = new Set<string>();
  const unique = (n: string) => {
    let name = `${n}.wav`;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${n} (${i}).wav`;
    names.add(name.toLowerCase());
    return name;
  };
  const seen = new Set<string>();
  for (const t of o.tracks) {
    if (t.kind !== "source") continue;
    for (const m of p.media) {
      if (!used.has(m.key)) continue;
      const stream = streamOn(t, m.key);
      if (stream === null) continue;
      const ch = Math.max(1, m.tracks[stream]?.channels ?? 2);
      const split = o.stereo === "mono" && ch >= 2;
      for (const channel of split ? ([0, 1] as const) : ([null] as const)) {
        const key = refKey(m.key, stream, channel);
        if (seen.has(key)) continue;
        seen.add(key);
        const frames = ranges ? (ranges.get(m.key) ?? null) : null;
        const total = Math.max(1, Math.round((m.durationMs / 1000) * fpsValue(m.fps)));
        const side = channel === 0 ? " L" : channel === 1 ? " R" : "";
        const fileName = unique(`${baseName(m)}_A${stream + 1}_${safeName(t.name)}${side ? `_${side.trim()}` : ""}`);
        refs.push({
          mediaKey: m.key,
          stream,
          channel,
          fileName,
          path: joinPath(dir, fileName),
          channels: channel === null ? ch : 1,
          frames,
          lengthF: frames ? frames.reduce((n, [a, b]) => n + (b - a), 0) : total,
          trackName: t.name,
        });
      }
    }
  }
  return { dir, refs };
}

/** What the backend's WAV job is asked for. */
export function wavItems(p: Project, plan: WavPlan): WavItem[] {
  const media = new Map(p.media.map((m) => [m.key, m]));
  return plan.refs.map((r) => {
    const m = media.get(r.mediaKey)!;
    return { key: r.mediaKey, stream: r.stream, fileName: r.fileName, channel: r.channel, frames: r.frames, fpsNum: m.fps[0], fpsDen: m.fps[1] };
  });
}

/** Bytes the plan's WAVs take: 24-bit samples at 48 kHz (the backend's space check uses each stream's real rate). */
export function planBytes(p: Project, plan: WavPlan): number {
  const media = new Map(p.media.map((m) => [m.key, m]));
  return plan.refs.reduce((n, r) => {
    const m = media.get(r.mediaKey);
    if (!m) return n;
    const secs = r.lengthF / fpsValue(m.fps);
    return n + Math.ceil(secs * 48000) * r.channels * 3 + 4096;
  }, 0);
}
