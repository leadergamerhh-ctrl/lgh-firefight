// Separate tracks: Hayden's audio choice for the Premiere export (remembered per project, and in export presets),
// plus the pure helpers the Export dialog shows: the Mix tracks, mono/stereo per track, and the size/time estimate.
import { fpsValue, type Media, type Project, type TimelineTrack } from "../../edit/model";
import type { SfxLayout } from "./sfxLayout";
import type { WavPlan } from "./wavPlan";

export interface SepChoice {
  /** "wav": a WAV per track, always separate (default). "link": the XML reads the streams from the recording. */
  audio: "wav" | "link";
  /** Only the used parts (+ 2 s handles) instead of whole streams. */
  onlyUsed: boolean;
  /** The Mix track (everything mixed together) goes too. */
  mix: boolean;
  /** Kept sound effects as real clips on SFX tracks (markers stay either way). */
  sfxTrack: boolean;
  sfxLayout: SfxLayout;
}

export const SEP_DEFAULT: SepChoice = { audio: "wav", onlyUsed: false, mix: true, sfxTrack: true, sfxLayout: "overlap" };

/** The project's remembered choice (absent in older projects: the defaults). */
export function sepChoice(p: Project): SepChoice {
  const c = p.exportAudio ?? {};
  return {
    audio: c.audio === "link" ? "link" : "wav",
    onlyUsed: c.onlyUsed === true,
    mix: c.mix !== false,
    sfxTrack: c.sfxTrack !== false,
    sfxLayout: c.sfxLayout === "kind" || c.sfxLayout === "single" ? c.sfxLayout : "overlap",
  };
}

/** Recording tracks that carry a Mix stream (OBS's "everything" track). */
export function mixTracks(p: Project, tracks: TimelineTrack[]): TimelineTrack[] {
  const media = new Map(p.media.map((m) => [m.key, m]));
  return tracks.filter((t) => t.kind === "source" && t.sources.length > 0 && t.sources.every((s) => media.get(s.mediaKey)?.roles[s.stream] === "mix"));
}

/** "mono", "stereo", or "mono + stereo" for what a track carries. */
export function channelsLabel(p: Project, t: TimelineTrack): string {
  const media = new Map(p.media.map((m) => [m.key, m]));
  const ch =
    t.kind === "source"
      ? t.sources.flatMap((s) => {
          const m: Media | undefined = media.get(s.mediaKey);
          return m ? [Math.max(1, m.tracks[s.stream]?.channels ?? 2)] : [];
        })
      : (p.audioClips ?? []).filter((c) => c.trackId === t.id).map((c) => Math.max(1, (p.audioFiles ?? []).find((f) => f.key === c.mediaId)?.channels ?? 2));
  const mono = ch.some((c) => c === 1);
  const st = ch.some((c) => c >= 2);
  return mono && st ? "mono + stereo" : mono ? "mono" : "stereo";
}

export const gbText = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/** "4 tracks × 52 min ≈ 3.4 GB, about 40 s". The time is measured on this kind of job (every stream of a
 *  recording read in one pass at roughly 80× real time); "about" because the SER8's disk sets the real pace. */
export function estimateLine(p: Project, plan: WavPlan, bytes: number): string {
  if (!plan.refs.length) return "No WAVs to write";
  const media = new Map(p.media.map((m) => [m.key, m]));
  const secsOf = (key: string, lengthF: number) => lengthF / fpsValue(media.get(key)?.fps ?? [60, 1]);
  const perMedia = new Map<string, number>();
  for (const r of plan.refs) perMedia.set(r.mediaKey, Math.max(perMedia.get(r.mediaKey) ?? 0, secsOf(r.mediaKey, r.lengthF)));
  const readS = [...perMedia.values()].reduce((a, b) => a + b, 0);
  const t = Math.max(5, Math.round(readS / 80 / 5) * 5);
  const time = t < 90 ? `about ${t} s` : `about ${Math.round(t / 60)} min`;
  const n = plan.refs.length;
  const what = perMedia.size === 1 ? `${n} track${n === 1 ? "" : "s"} × ${Math.max(1, Math.round(readS / 60))} min` : `${n} WAVs from ${perMedia.size} recordings`;
  return `${what} ≈ ${gbText(bytes)}, ${time}`;
}
