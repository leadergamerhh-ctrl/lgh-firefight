/**
 * Narration and captions (§B5), pure. The words come only from Callout's speech-to-text (a voiceover Hayden recorded,
 * or lines of his own commentary); caption text is exactly those words unless Hayden fixed a caption (his fix is
 * stored here, in the Cinematic Open version; Callout's data and the audio are never changed). Captions are phrases
 * of at most 4 words or 1.6 s, starting and ending on the words' own times.
 */
import type { Word } from "../callout/types";

export type CaptionPreset = "briefing" | "whisper";
export const CAPTION_PRESETS: { id: CaptionPreset; name: string; blurb: string }[] = [
  { id: "briefing", name: "Briefing", blurb: "Bold italic white, lower third, words appear as spoken" },
  { id: "whisper", name: "Whisper", blurb: "Small and faint, for quiet asides" },
];

/** A voiceover file Hayden chose (read in place; its cache key is a hash of the file). */
export interface VoiceoverRef {
  key: string;
  path: string;
  name: string;
  durationMs: number;
  /** Where it starts in the intro. */
  atMs: number;
}

/** A line of his commentary placed in the intro: the source range and where it plays. */
export interface NarrLine {
  id: string;
  mediaKey: string;
  /** The voice stream the words are on (its audio goes on the Narration track). */
  stream: number;
  inMs: number;
  outMs: number;
  text: string;
  atMs: number;
}

export interface Narration {
  voiceover?: VoiceoverRef;
  lines?: NarrLine[];
  captions?: { on: boolean; preset: CaptionPreset; /** 0–1 from the top */ y?: number; /** 0.6–1.6 */ size?: number };
  /** Hayden's caption fixes, by caption id. */
  fixes?: Record<string, string>;
  /** Captions he typed himself (when there are no words to time them from). */
  manual?: { id: string; startMs: number; endMs: number; text: string }[];
}

/** A word on the intro's clock. */
export interface IntroWord {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
}

export interface Caption {
  id: string;
  startMs: number;
  endMs: number;
  /** What's shown: Hayden's fix, else the words. */
  text: string;
  /** The words as heard (empty for a typed caption). */
  words: IntroWord[];
  edited: boolean;
}

export const MAX_WORDS = 4;
export const MAX_MS = 1600;
/** A pause this long starts a new caption. */
export const GAP_MS = 600;

const ends = (t: string) => /[.!?…]["')\]]*$/.test(t);

/** Words → caption phrases: ≤ 4 words, ≤ 1.6 s from the first word's start to the last's end, broken at sentence ends and pauses. */
export function groupPhrases(words: readonly IntroWord[]): IntroWord[][] {
  const out: IntroWord[][] = [];
  let cur: IntroWord[] = [];
  for (const w of [...words].sort((a, b) => a.startMs - b.startMs)) {
    const first = cur[0];
    const last = cur[cur.length - 1];
    if (first && last && (cur.length >= MAX_WORDS || w.endMs - first.startMs > MAX_MS || w.startMs - last.endMs > GAP_MS || ends(last.text))) {
      out.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) out.push(cur);
  return out;
}

const joinWords = (ws: readonly IntroWord[]) => ws.map((w) => w.text.trim()).filter(Boolean).join(" ");

/** The words the intro's narration says, on the intro's clock, inside [0, lengthMs). Hard fillers (um, uh) are left out. */
export function narrationWords(n: Narration | undefined, voiceover: readonly Word[] | null, commentary: (mediaKey: string) => readonly Word[], lengthMs: number): IntroWord[] {
  if (!n) return [];
  const out: IntroWord[] = [];
  const keep = (w: Word) => w.filler !== "hard" && w.filler !== "maybe" && w.text.trim() !== "";
  if (n.voiceover && voiceover) {
    for (const w of voiceover) if (keep(w)) out.push({ id: w.id, text: w.text.trim(), startMs: n.voiceover.atMs + w.srcStartMs, endMs: n.voiceover.atMs + w.srcEndMs });
  }
  for (const l of n.lines ?? []) {
    for (const w of commentary(l.mediaKey)) {
      const mid = (w.srcStartMs + w.srcEndMs) / 2;
      if (w.trackIndex !== l.stream || mid < l.inMs || mid >= l.outMs || !keep(w)) continue;
      out.push({ id: w.id, text: w.text.trim(), startMs: l.atMs + (w.srcStartMs - l.inMs), endMs: l.atMs + (Math.min(w.srcEndMs, l.outMs) - l.inMs) });
    }
  }
  return out.filter((w) => w.startMs >= 0 && w.startMs < lengthMs).sort((a, b) => a.startMs - b.startMs);
}

/** The intro's captions: phrases of the narration's words (Hayden's fixes applied) plus his typed ones, by time. */
export function captionsOf(n: Narration | undefined, words: readonly IntroWord[]): Caption[] {
  const fixes = n?.fixes ?? {};
  const caps: Caption[] = groupPhrases(words).map((ws) => {
    const id = `c-${ws[0]!.id}`;
    const fix = fixes[id];
    return { id, startMs: ws[0]!.startMs, endMs: ws[ws.length - 1]!.endMs, text: fix ?? joinWords(ws), words: ws, edited: fix !== undefined };
  });
  for (const m of n?.manual ?? []) caps.push({ id: m.id, startMs: m.startMs, endMs: m.endMs, text: fixes[m.id] ?? m.text, words: [], edited: true });
  return caps.filter((c) => c.text.trim() !== "").sort((a, b) => a.startMs - b.startMs);
}

/** The caption on screen at `ms` (the latest one that has started and not ended). */
export const captionAt = (caps: readonly Caption[], ms: number) => {
  let hit: Caption | null = null;
  for (const c of caps) if (c.startMs <= ms && c.endMs > ms) hit = c;
  return hit;
};

/** How much of a Briefing caption is visible at `ms`: the words heard so far (all of a fixed or typed caption). */
export function shownText(c: Caption, ms: number): string {
  if (c.edited || !c.words.length) return c.text;
  return joinWords(c.words.filter((w) => w.startMs <= ms));
}

const srtTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(t % 1000).padStart(3, "0")}`;
};

/** SubRip captions (a sidecar for Premiere's Captions panel or any player). */
export function toSrt(caps: readonly Caption[]): string {
  return caps.map((c, i) => `${i + 1}\r\n${srtTime(c.startMs)} --> ${srtTime(Math.max(c.endMs, c.startMs + 1))}\r\n${c.text.replace(/\r?\n/g, " ")}\r\n`).join("\r\n");
}

/** The voice-over/lines on the Narration track: [where it plays, source in/out]. */
export function narrationClips(n: Narration | undefined, lengthMs: number): { kind: "voiceover" | "line"; atMs: number; inMs: number; outMs: number; line?: NarrLine }[] {
  const out: { kind: "voiceover" | "line"; atMs: number; inMs: number; outMs: number; line?: NarrLine }[] = [];
  const vo = n?.voiceover;
  if (vo && vo.atMs < lengthMs) out.push({ kind: "voiceover", atMs: vo.atMs, inMs: 0, outMs: Math.min(vo.durationMs, lengthMs - vo.atMs) });
  for (const l of n?.lines ?? []) if (l.atMs < lengthMs) out.push({ kind: "line", atMs: l.atMs, inMs: l.inMs, outMs: Math.min(l.outMs, l.inMs + (lengthMs - l.atMs)), line: l });
  return out.sort((a, b) => a.atMs - b.atMs);
}

/** Lines picked in order play one after another from `fromMs`, 0.3 s apart. */
export function placeLines(lines: readonly Omit<NarrLine, "atMs">[], fromMs = 0, gapMs = 300): NarrLine[] {
  let at = fromMs;
  return lines.map((l) => {
    const placed = { ...l, atMs: Math.round(at) };
    at += l.outMs - l.inMs + gapMs;
    return placed;
  });
}
