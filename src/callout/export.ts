/**
 * Callout exports, retimed to the edit: SRT subtitles (≤ 42 characters a line, ≤ 2 lines, ≤ 6 s a cue, optional
 * YOU:/PARTY: prefixes) and a plain-text transcript. Only words still on the timeline, with Hayden's fixes; possible
 * fillers ([uh?]) are never written.
 */
import { SPEAKER } from "./types";
import type { SeqWord } from "./core";

export const LINE = 42;
export const MAX_CUE_MS = 6000;
/** A pause this long starts a new cue. */
export const CUE_GAP_MS = 1000;

export interface Cue {
  startMs: number;
  endMs: number;
  speaker: string;
  lines: string[];
}

/** Splits text into at most two lines of at most `width` characters, as balanced as the words allow. */
export function twoLines(words: string[], width = LINE): string[] | null {
  const one = words.join(" ");
  if (one.length <= width) return [one];
  let best: string[] | null = null;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    if (a.length > width || b.length > width) continue;
    const d = Math.abs(a.length - b.length);
    if (d < bestDiff) {
      bestDiff = d;
      best = [a, b];
    }
  }
  return best;
}

export function cues(sw: SeqWord[], edits: Record<string, string>, prefix: boolean): Cue[] {
  const out: Cue[] = [];
  let cur: { speaker: string; words: string[]; startMs: number; endMs: number } | null = null;
  const flush = () => {
    if (!cur) return;
    const lines = twoLines(prefix ? [`${cur.speaker}:`, ...cur.words] : cur.words) ?? [cur.words.join(" ")];
    out.push({ startMs: cur.startMs, endMs: cur.endMs, speaker: cur.speaker, lines });
    cur = null;
  };
  for (const s of sw) {
    if (s.w.filler === "maybe") continue;
    const text = (edits[s.w.id] ?? s.w.text).trim();
    if (!text) continue;
    const speaker = SPEAKER[s.w.track];
    if (cur) {
      const c: { speaker: string; words: string[]; startMs: number; endMs: number } = cur;
      const words = [...c.words, text];
      const fits = twoLines(prefix ? [`${speaker}:`, ...words] : words) !== null;
      if (c.speaker !== speaker || s.seqStartMs - c.endMs >= CUE_GAP_MS || s.seqEndMs - c.startMs > MAX_CUE_MS || !fits) flush();
    }
    if (!cur) cur = { speaker, words: [], startMs: s.seqStartMs, endMs: s.seqEndMs };
    const c2: { speaker: string; words: string[]; startMs: number; endMs: number } = cur;
    c2.words.push(text);
    c2.endMs = Math.max(c2.endMs, s.seqEndMs);
  }
  flush();
  // Never overlap the next cue; keep each on screen at least 0.7 s where there is room.
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1];
    const want = Math.max(out[i]!.endMs, out[i]!.startMs + 700);
    out[i]!.endMs = next ? Math.min(want, next.startMs) : want;
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, "0");
export function srtTime(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000), m = Math.floor(t / 60_000) % 60, s = Math.floor(t / 1000) % 60;
  return `${two(h)}:${two(m)}:${two(s)},${String(t % 1000).padStart(3, "0")}`;
}

export function srt(sw: SeqWord[], edits: Record<string, string>, prefix: boolean): string {
  return cues(sw, edits, prefix)
    .map((c, i) => `${i + 1}\r\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\r\n${c.lines.join("\r\n")}\r\n`)
    .join("\r\n");
}

/** Plain text: one paragraph per speaker turn, each with its timeline time. */
export function txt(sw: SeqWord[], edits: Record<string, string>, title: string): string {
  const paras: string[] = [`${title}`, `Transcript retimed to the edit (Eclipse Slash · Callout). Times are timeline times.`, ""];
  let speaker = "";
  let line: string[] = [];
  let at = 0, lastEnd = -Infinity;
  const flush = () => {
    if (line.length) paras.push(`[${srtTime(at).slice(0, 8)}] ${speaker}: ${line.join(" ")}`, "");
    line = [];
  };
  for (const s of sw) {
    if (s.w.filler === "maybe") continue;
    const sp = SPEAKER[s.w.track];
    if (sp !== speaker || s.seqStartMs - lastEnd >= 3000) {
      flush();
      speaker = sp;
      at = s.seqStartMs;
    }
    line.push(edits[s.w.id] ?? s.w.text);
    lastEnd = s.seqEndMs;
  }
  flush();
  return paras.join("\r\n");
}
