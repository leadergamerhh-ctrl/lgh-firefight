/** Shared export helpers: which clips go out, per-role tracks, timecodes and paths. */
import { fpsValue, layout, timecode, type Clip, type Fps, type Media, type Project } from "../edit/model";

export interface Event {
  clip: Clip;
  media: Media;
  /** Sequence frames. */
  start: number;
  end: number;
}

export function events(p: Project): Event[] {
  const m = new Map(p.media.map((x) => [x.key, x]));
  const out: Event[] = [];
  for (const x of layout(p)) {
    if (x.item.kind !== "clip") continue;
    const media = m.get(x.item.clip.mediaKey);
    if (media) out.push({ clip: x.item.clip, media, start: x.start, end: x.end });
  }
  return out;
}

/** Audio source track (0-based stream order) for a role, if the recording has one. */
export function roleTrack(m: Media, role: "game" | "mic" | "party"): number | null {
  const i = m.roles.indexOf(role);
  if (i >= 0) return i;
  // Mix-only recordings put the mix on A1 so the audio isn't lost.
  if (role === "game") {
    const mix = m.roles.indexOf("mix");
    if (mix >= 0 && !m.roles.includes("game")) return mix;
  }
  return null;
}

export const isNtsc = (f: Fps) => f[1] === 1001;
export const timebase = (f: Fps) => Math.round(fpsValue(f));

/** file://localhost/E%3A/VIDEO%20DIRECTOR/... — each path segment percent-encoded, the drive colon as %3A. */
export function pathUrl(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter((s, i) => s.length || i === 0);
  const enc = parts.map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()));
  const joined = enc.join("/");
  return `file://localhost${joined.startsWith("/") ? "" : "/"}${joined}`;
}

/** Path Premiere should use: the MP4 copy for an MKV when one was made, otherwise the original. */
export const premierePath = (m: Media) => m.mp4Copy ?? m.path;

export const needsRemux = (m: Media) => /\.mkv$/i.test(m.path) && !m.mp4Copy;

export { timecode };

export function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Source timecode for a frame of a recording (source starts at 00:00:00:00). */
export const srcTc = (frame: number, m: Media) => timecode(frame, m.fps);
