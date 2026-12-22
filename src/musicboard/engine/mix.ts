/**
 * What the Music track sounds like, as plain segments: which part of which song plays when, with its fades and the
 * 10 ms equal-power crossfade at every bar-jump. The preview and the rendered WAV both play exactly this list. Pure.
 */
import type { AudioClip } from "../../edit/model";

export const XFADE_MS = 10;

export interface MixSeg {
  /** The song (its cache key). */
  key: string;
  /** Where it starts in the song. */
  songMs: number;
  /** Where it starts on the timeline. */
  atMs: number;
  lenMs: number;
  gainDb: number;
  fadeInMs: number;
  fadeOutMs: number;
  /** Equal-power crossfade with the piece before / after it. */
  xIn: boolean;
  xOut: boolean;
}

type MixClip = Pick<AudioClip, "mediaId" | "srcInMs" | "srcOutMs" | "seqStartFrames" | "gainDb" | "fadeInMs" | "fadeOutMs" | "musicCueId">;

/** `clips` in any order; `fps` of the sequence. */
export function mixSegs(clips: readonly MixClip[], fps: number): MixSeg[] {
  const frame = 1000 / fps;
  const xs = [...clips].sort((a, b) => a.seqStartFrames - b.seqStartFrames).map((c) => ({ c, at: c.seqStartFrames * frame, len: Math.round((c.srcOutMs - c.srcInMs) / frame) * frame }));
  return xs.map(({ c, at, len }, i) => {
    const prev = xs[i - 1];
    const next = xs[i + 1];
    const meets = (a: (typeof xs)[number] | undefined, b: (typeof xs)[number] | undefined) => !!a && !!b && a.c.musicCueId === b.c.musicCueId && a.c.mediaId === b.c.mediaId && Math.abs(a.at + a.len - b.at) < 1;
    /** They touch on the timeline but not in the song: a bar-jump. A plain split plays straight through. */
    const jump = (a: (typeof xs)[number] | undefined, b: (typeof xs)[number] | undefined) => meets(a, b) && Math.abs(a!.c.srcInMs + a!.len - b!.c.srcInMs) > 1;
    const half = XFADE_MS / 2;
    const xIn = jump(prev, xs[i]) && c.srcInMs >= half;
    const xOut = jump(xs[i], next) && next!.c.srcInMs >= half;
    return {
      key: c.mediaId,
      songMs: c.srcInMs - (xIn ? half : 0),
      atMs: at - (xIn ? half : 0),
      lenMs: len + (xIn ? half : 0) + (xOut ? half : 0),
      gainDb: c.gainDb,
      fadeInMs: c.fadeInMs,
      fadeOutMs: c.fadeOutMs,
      xIn,
      xOut,
    };
  });
}

/** The level (linear, without the clip's own gain) `t` ms into a segment. */
export function segLevel(s: MixSeg, t: number): number {
  if (t < 0 || t > s.lenMs) return 0;
  let v = 1;
  if (s.xIn && t < XFADE_MS) v *= Math.sin((t / XFADE_MS) * (Math.PI / 2));
  else if (s.fadeInMs > 0 && t < s.fadeInMs) v *= t / s.fadeInMs;
  const left = s.lenMs - t;
  if (s.xOut && left < XFADE_MS) v *= Math.sin((left / XFADE_MS) * (Math.PI / 2));
  else if (s.fadeOutMs > 0 && left < s.fadeOutMs) v *= left / s.fadeOutMs;
  return v;
}
