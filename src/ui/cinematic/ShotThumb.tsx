/** One filmstrip frame from a recording at a time (the analysis' sprite sheets; no playback needed). */
import { backend } from "../../backend";
import { useApp } from "../../state/store";
import { sheetFile, spriteStyle, thumbAt } from "../thumbs";

export function ShotThumb({ mediaKey, ms, className = "cine-thumb" }: { mediaKey: string; ms: number; className?: string }) {
  const th = useApp((s) => s.media[mediaKey]?.thumbs);
  if (!th?.times.length) return <div className={`${className} is-empty`} />;
  const i = thumbAt(th.times, ms);
  const per = th.cols * th.rows;
  return <div className={className} style={spriteStyle(backend.cacheUrl(mediaKey, sheetFile(Math.floor(i / per))), i % per, th.cols, th.rows)} />;
}
