/** Builds the cue finder's inputs from what the app already measured (no new analysis, nothing leaves the PC). */
import type { Segment } from "../../core/types";
import type { Word as CalloutWord } from "../../callout/types";
import type { Safety } from "../../state/analysis";
import type { Clip, Media, Marker, Project } from "../../edit/model";
import { f2ms, fpsValue, layout } from "../../edit/model";
import type { ClipRange, Features } from "./cues";

export function features(s: Safety | undefined, segs: Segment[] | undefined, words: CalloutWord[], wordEdits: Record<string, string> = {}): Features | null {
  if (!s) return null;
  return {
    voice: s.voice,
    voiceDb: null,
    gameSt: s.gameSt,
    gameBase: s.gameBase,
    hitTimes: Array.from(s.hitTimes),
    fights: (segs ?? []).filter((x) => x.label === "FIGHT").map((x) => [x.startMs, x.endMs] as [number, number]),
    reactions: (segs ?? []).filter((x) => x.reaction).map((x) => [x.startMs, x.endMs] as [number, number]),
    words: words
      .map((w) => ({ startMs: w.srcStartMs, endMs: w.srcEndMs, text: wordEdits[w.id] ?? w.text }))
      .filter((w) => w.text.trim().length > 0)
      .sort((a, b) => a.startMs - b.startMs),
  };
}

/** The clip as recording ms, with Hayden's sequence markers that fall inside it mapped back onto the recording. */
export function clipRange(p: Pick<Project, "seq" | "media" | "segments">, c: Clip, media: Media, markers: Marker[] = p.seq.markers): ClipRange {
  const inMs = f2ms(c.inF, media.fps);
  const outMs = f2ms(c.outF, media.fps);
  const pl = layout(p).find((x) => x.item.kind === "clip" && x.item.clip.id === c.id);
  const ratio = fpsValue(media.fps) / fpsValue(p.seq.fps);
  const inside = pl ? markers.filter((m) => m.frame >= pl.start && m.frame < pl.end).map((m) => f2ms(c.inF + (m.frame - pl.start) * ratio, media.fps)) : [];
  let reactionMs: number | null = null;
  if (c.reaction) {
    const seg = p.segments[c.mediaKey]?.find((s) => s.id === c.segId);
    if (seg) reactionMs = Math.max(inMs, Math.min(outMs, seg.startMs));
  }
  return { inMs, outMs, markers: inside, reactionMs };
}
