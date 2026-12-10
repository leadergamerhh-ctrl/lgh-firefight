/** Which files the viewer plays for a recording: the proxy when it's ready, else the playable remux/original. */
import { backend } from "../../backend";
import type { Media, TimelineTrack } from "../../edit/model";
import type { MediaRt } from "../../state/store";
import { audible, dbToGain } from "../../tracks/trackTable";

export function videoUrl(m: Media, rt: MediaRt | undefined): string | null {
  const d = rt?.view?.done;
  if (!d || rt?.view?.offline) return null;
  if (d.proxy) return backend.cacheUrl(m.key, "proxy.mp4");
  if (d.playable === "source") return backend.sourceUrl(m.key);
  if (d.playable) return backend.cacheUrl(m.key, d.playable);
  return null;
}

/**
 * Audio the preview plays for a recording: every stream on a switched-on timeline track, each with its own gain
 * (the recording's level × the track's volume). Muted, unsoloed and streams that couldn't be decoded play at 0;
 * they stay loaded so muting is instant. A stream on no track isn't loaded at all.
 */
export function audioTracks(m: Media, rt: MediaRt | undefined, tracks: TimelineTrack[]): { index: number; url: string; gain: number }[] {
  const files = rt?.view?.done.audio ?? [];
  if (!files.length) return [];
  const loud = audible(tracks);
  const out: { index: number; url: string; gain: number }[] = [];
  for (const t of tracks) {
    if (!t.include) continue;
    for (const s of t.sources) {
      if (s.mediaKey !== m.key || !files[s.stream]) continue;
      out.push({ index: s.stream, url: backend.cacheUrl(m.key, files[s.stream]!), gain: loud.has(t.id) ? (m.gains[s.stream] ?? 1) * dbToGain(t.volumeDb) : 0 });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}
