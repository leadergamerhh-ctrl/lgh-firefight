/** Which files the viewer plays for a recording: the proxy when it's ready, else the playable remux/original. */
import { backend } from "../../backend";
import type { Media } from "../../edit/model";
import type { MediaRt } from "../../state/store";

export function videoUrl(m: Media, rt: MediaRt | undefined): string | null {
  const d = rt?.view?.done;
  if (!d || rt?.view?.offline) return null;
  if (d.proxy) return backend.cacheUrl(m.key, "proxy.mp4");
  if (d.playable === "source") return backend.sourceUrl(m.key);
  if (d.playable) return backend.cacheUrl(m.key, d.playable);
  return null;
}

/** Audio tracks the preview plays: Game, Mic and Party (or the Mix when that's all there is). */
export function audioTracks(m: Media, rt: MediaRt | undefined): { index: number; url: string; gain: number }[] {
  const files = rt?.view?.done.audio ?? [];
  if (!files.length) return [];
  const parts = m.roles.map((r, i) => ({ r, i })).filter((x) => x.r === "game" || x.r === "mic" || x.r === "party");
  const use = parts.length ? parts : m.roles.map((r, i) => ({ r, i })).filter((x) => x.r === "mix");
  return use.filter((x) => files[x.i]).map((x) => ({ index: x.i, url: backend.cacheUrl(m.key, files[x.i]!), gain: m.gains[x.i] ?? 1 }));
}
