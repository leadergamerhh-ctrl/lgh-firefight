/**
 * The music panel's canvas (§B3 UI): waveform, beat ticks in graphite, bar lines brighter, phrase marks, the gold
 * DROP with a tiny eclipse-ring flag, the intro window from the start offset, and the playhead. Pure drawing plus
 * hit-testing, so the panel component stays small and the handles can be tested without a browser.
 */
import type { Grid } from "../../cinematic/music";
import { alpha, FONT, T } from "../../theme/tokens";
import { LIVE } from "../../theme/accent";

export interface MusicView {
  grid: Grid;
  peaks: readonly number[];
  offsetMs: number;
  /** The intro's length on the song (from the offset). */
  introMs: number;
  playheadMs: number | null;
}

export type Handle = "downbeat" | "drop" | "window" | null;

const FLAG = 14;
export const xOf = (t: number, dur: number, w: number) => (dur > 0 ? (t / dur) * w : 0);
export const tOf = (x: number, dur: number, w: number) => (w > 0 ? Math.max(0, Math.min(dur, (x / w) * dur)) : 0);

/** What a press at (x, y) grabs: the drop flag, the downbeat flag (both on the top strip), else the intro window. */
export function hitTest(v: MusicView, w: number, x: number, y: number): Handle {
  const dur = v.grid.durationMs;
  if (y <= FLAG + 4) {
    if (v.grid.dropMs !== null && Math.abs(x - xOf(v.grid.dropMs, dur, w)) <= 9) return "drop";
    const d = v.grid.barsIdx.length ? v.grid.beatsMs[firstDownbeat(v.grid)]! : null;
    if (d !== null && Math.abs(x - xOf(d, dur, w)) <= 9) return "downbeat";
  }
  const a = xOf(v.offsetMs, dur, w);
  const b = xOf(Math.min(dur, v.offsetMs + v.introMs), dur, w);
  return x >= a - 4 && x <= b + 4 ? "window" : null;
}

/** The downbeat Hayden drags: the first bar line at or after the start of the song's phrase grid. */
export function firstDownbeat(g: Grid): number {
  return g.phrasesIdx[0] ?? g.barsIdx[0] ?? 0;
}

export function drawMusic(ctx: CanvasRenderingContext2D, v: MusicView, w: number, h: number) {
  const g = v.grid;
  const dur = g.durationMs;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = T.tlBg;
  ctx.fillRect(0, 0, w, h);
  const top = FLAG + 4;
  const mid = top + (h - top) / 2;
  // Intro window (the part of the song the intro uses).
  const a = xOf(v.offsetMs, dur, w);
  const b = xOf(Math.min(dur, v.offsetMs + v.introMs), dur, w);
  ctx.fillStyle = alpha(T.white, 0.05);
  ctx.fillRect(a, top, Math.max(1, b - a), h - top);
  // Waveform.
  ctx.fillStyle = T.textFaint;
  const n = v.peaks.length;
  if (n) {
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * n);
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * n));
      let p = 0;
      for (let i = i0; i < i1 && i < n; i++) p = Math.max(p, v.peaks[i]!);
      const hh = Math.max(1, p * (h - top - 6) * 0.5);
      ctx.fillRect(x, mid - hh, 1, hh * 2);
    }
  }
  // Beat ticks (graphite), bars (brighter), phrases (brighter still, with the phrase number).
  const bars = new Set(g.barsIdx);
  const phrases = new Set(g.phrasesIdx);
  const pxPerBeat = (g.beatMs / Math.max(1, dur)) * w;
  g.beatsMs.forEach((t, i) => {
    const x = Math.round(xOf(t, dur, w)) + 0.5;
    if (phrases.has(i)) {
      ctx.fillStyle = T.textMuted;
      ctx.fillRect(x - 0.5, top, 1, h - top);
    } else if (bars.has(i)) {
      if (pxPerBeat * 4 < 3) return;
      ctx.fillStyle = T.hairlineStrong;
      ctx.fillRect(x - 0.5, top, 1, h - top);
    } else if (pxPerBeat >= 4) {
      ctx.fillStyle = T.tlGrid;
      ctx.fillRect(x - 0.5, h - 6, 1, 6);
    }
  });
  ctx.font = `10px ${FONT.mono}`;
  ctx.fillStyle = T.textMuted;
  g.phrasesIdx.forEach((i, k) => ctx.fillText(String(k + 1), xOf(g.beatsMs[i]!, dur, w) + 3, top + 10));
  // Downbeat flag (white, small) and the gold DROP flag with an eclipse ring.
  if (g.barsIdx.length) {
    const x = xOf(g.beatsMs[firstDownbeat(g)]!, dur, w);
    ctx.fillStyle = T.text;
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x + 7, 2);
    ctx.lineTo(x, 9);
    ctx.closePath();
    ctx.fill();
  }
  if (g.dropMs !== null) {
    const x = Math.round(xOf(g.dropMs, dur, w)) + 0.5;
    ctx.fillStyle = LIVE.gold;
    ctx.fillRect(x - 1, top - 2, 2, h - top + 2);
    ctx.strokeStyle = LIVE.gold;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + 7, 7, 4.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = T.tlBg;
    ctx.beginPath();
    ctx.arc(x + 8.5, 6, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = LIVE.gold;
    ctx.font = `600 10px ${FONT.display}`;
    ctx.fillText("DROP", x + 14, 11);
  }
  // Window edges and playhead.
  ctx.fillStyle = T.text;
  ctx.fillRect(Math.round(a), top, 1, h - top);
  ctx.fillRect(Math.round(b) - 1, top, 1, h - top);
  if (v.playheadMs !== null) {
    ctx.fillStyle = T.white;
    ctx.fillRect(Math.round(xOf(v.playheadMs, dur, w)), 0, 1, h);
  }
}
