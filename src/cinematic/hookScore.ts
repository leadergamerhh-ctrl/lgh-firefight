/**
 * Hook score (§B5): which of Hayden's commentary sentences would open the intro well. Simple and explainable: short,
 * energetic, a finished sentence, and followed by a reaction (a party voice, a laugh or a wordless burst right after).
 * Only reads Callout's words; nothing is invented.
 */
import type { Word } from "../callout/types";

export interface Sentence {
  id: string;
  mediaKey: string;
  stream: number;
  inMs: number;
  outMs: number;
  text: string;
  words: Word[];
}

export interface Hook extends Sentence {
  score: number;
  why: string[];
}

const ENDS = /[.!?…]["')\]]*$/;
const ENERGY = /^(let'?s|go|no|yes|yo|oh|wow|what|wait|bro|dude|insane|clutch|crazy|huge|nice|run|push|gg|come|bang|dead|down)$/;
const LAUGH = /^(ha(ha)+|lol|lmao|hah)$/;
const bare = (t: string) => t.toLowerCase().replace(/[^a-z']/g, "");

/** One recording's words (any voice track) → sentences on the chosen voice tracks: split at . ! ?, pauses over 0.8 s or 25 words. */
export function sentences(words: readonly Word[], voice: (w: Word) => boolean = (w) => w.track === "mic"): Sentence[] {
  const out: Sentence[] = [];
  const byStream = new Map<number, Word[]>();
  for (const w of words) if (voice(w) && w.filler !== "maybe") (byStream.get(w.trackIndex) ?? byStream.set(w.trackIndex, []).get(w.trackIndex)!).push(w);
  for (const [stream, ws] of byStream) {
    ws.sort((a, b) => a.srcStartMs - b.srcStartMs);
    let cur: Word[] = [];
    const flush = () => {
      const spoken = cur.filter((w) => w.filler !== "hard");
      if (spoken.length) {
        const a = cur[0]!;
        const b = cur[cur.length - 1]!;
        out.push({ id: `s-${a.id}`, mediaKey: a.mediaId, stream, inMs: a.srcStartMs, outMs: b.srcEndMs, text: spoken.map((w) => w.text.trim()).join(" "), words: cur });
      }
      cur = [];
    };
    for (const w of ws) {
      const last = cur[cur.length - 1];
      if (last && (w.srcStartMs - last.srcEndMs > 800 || cur.length >= 25)) flush();
      cur.push(w);
      if (ENDS.test(w.text.trim())) flush();
    }
    flush();
  }
  return out.sort((a, b) => a.inMs - b.inMs);
}

/** 0–1 with the reasons, given every word of the same recording (to see what follows). */
export function hookScore(s: Sentence, all: readonly Word[]): Hook {
  const why: string[] = [];
  let score = 0;
  const n = s.words.filter((w) => w.filler !== "hard").length;
  if (n <= 8) {
    score += 0.35;
    why.push("short");
  } else if (n <= 14) score += 0.2;
  const energetic = s.words.some((w) => w.text.includes("!") || ENERGY.test(bare(w.text)) || (w.text.length > 1 && w.text === w.text.toUpperCase() && /[A-Z]/.test(w.text)));
  if (energetic) {
    score += 0.25;
    why.push("energetic");
  }
  const last = s.words[s.words.length - 1];
  if (last && ENDS.test(last.text.trim())) {
    score += 0.15;
    why.push("a full sentence");
  }
  const reaction = all.some((w) => w.srcStartMs >= s.outMs && w.srcStartMs <= s.outMs + 1500 && (w.trackIndex !== s.stream || w.filler === "maybe" || LAUGH.test(bare(w.text))));
  if (reaction) {
    score += 0.25;
    why.push("gets a reaction");
  }
  return { ...s, score: Math.min(1, Math.round(score * 100) / 100), why };
}

/** Every sentence, best hooks first (ties by time), filtered by a search. */
export function rankHooks(byMedia: ReadonlyMap<string, readonly Word[]>, q = ""): Hook[] {
  const needle = q.trim().toLowerCase();
  const out: Hook[] = [];
  for (const words of byMedia.values()) for (const s of sentences(words)) if (!needle || s.text.toLowerCase().includes(needle)) out.push(hookScore(s, words));
  return out.sort((a, b) => b.score - a.score || a.mediaKey.localeCompare(b.mediaKey) || a.inMs - b.inMs);
}
