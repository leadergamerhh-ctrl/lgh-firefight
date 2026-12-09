/** Test helpers: a project with one 60 fps recording and the given segments. */
import { DEFAULT_SETTINGS } from "../analysis/presets";
import type { Label, Segment } from "../core/types";
import { addMediaClips } from "./ops";
import { DEFAULT_TAGS, type Media, type Project } from "./model";

export function media(key = "m1", durationMs = 600_000): Media {
  return { key, contentId: key + "c", path: `E:\\Recordings\\${key}.mp4`, name: `${key}.mp4`, durationMs, fps: [60, 1], width: 1920, height: 1080, container: "matroska", videoCodec: "h264", tracks: [0, 1, 2, 3].map((index) => ({ index, codec: "aac", channels: 2 })), roles: ["mix", "mic", "game", "party"], gains: [1, 1, 1, 1], addedAt: 0 };
}

export function seg(startMs: number, endMs: number, label: Label, extra: Partial<Segment> = {}): Segment {
  return { id: `s${startMs}`, startMs, endMs, label, reaction: false, hits: 0, booms: 0, intensity: 0, talkMs: 0, confidence: "high", evidence: [], ...extra };
}

export function emptyProject(): Project {
  return { version: 1, id: "p1", name: "Test", createdAt: 0, media: [], segments: {}, seq: { fps: [60, 1], items: [], markers: [] }, cutPile: [], bins: [], tags: DEFAULT_TAGS, subclips: [], settings: { ...DEFAULT_SETTINGS }, dontAskFightRipple: false, log: [] };
}

export function projectWith(segs: Segment[], m = media()): Project {
  const p = emptyProject();
  return addMediaClips({ ...p, media: [m], segments: { [m.key]: segs } }, m.key);
}
