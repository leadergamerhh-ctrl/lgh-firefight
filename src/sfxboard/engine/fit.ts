/**
 * Swipe Picks (2.5): how well each of Hayden's sounds fits this clip's moment (0–100), and why, in words that only
 * name measured evidence. The ranked pool is computed once per clip and cue; dealing cards just walks it.
 *
 *   fit = intent (0–40) + words (0–20) + timing (0–15) + energy (0–10) + taste (−20…+15) + favourite (+5) − repeats
 *
 * Hard filters (never dealt, whatever the score): contradictions (no hype on a fail…), comedy on a protected clip
 * or next to one, the SFX Board guards (offline, never suggest, used too often or too recently), sounds he said he
 * doesn't like, and anything under the threshold.
 */
import { CATEGORY_NAME, LONG_SOUND_MS, type Category, type SfxPrefs, type Sound } from "../types";
import { clock, type CueCandidate } from "./cues";
import { autoGain, blocked, type Use } from "./suggest";
import { tasteScore, type Taste } from "./taste";
import { CINEMATIC_CATS, COMEDY_CATS, CONTRADICTS, INTENT_NAME, SERIOUS_INTENTS, type Palette } from "./palette";
import { soundHints, type ClipContext, type RankedIntent } from "./context";

export interface FitParts {
  intent: number;
  words: number;
  timing: number;
  energy: number;
  taste: number;
  favourite: number;
  repeat: number;
}

export interface Candidate {
  sound: Sound;
  cue: CueCandidate;
  score: number;
  parts: FitParts;
  /** One honest line: the top reasons, naming real evidence. */
  why: string;
  /** Hover breakdown ("Matches: fail moment · your words "oh no" · short · not used yet"). */
  breakdown: string[];
  gainDb: number;
  soundStartMs: number;
  /** How many times the sound is already in the video. */
  uses: number;
}

export interface PoolInput {
  sounds: Sound[];
  ctx: ClipContext;
  intents: RankedIntent[];
  palette: Palette;
  uses: Use[];
  /** Sequence ms of the cue. */
  seqMs: number;
  prefs: SfxPrefs;
  taste: Taste;
  /** Sound hashes turned down for this clip (never dealt again). */
  rejected: Set<string>;
  threshold: number;
}

/** Short sound kinds for the why-line. */
const KIND: Record<Category, string> = {
  comedy: "comedy accent",
  fail: "fail sting",
  reaction: "reaction",
  hype: "hype hit",
  impact: "impact",
  stop: "stop",
  transition: "transition",
  suspense: "suspense",
  ambience: "ambience bed",
  uncategorised: "sound",
};
const ACCENTS: Category[] = ["comedy", "fail", "reaction", "stop", "hype"];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lengthWord = (ms: number) => (ms < 700 ? "short" : ms < 1500 ? "" : `${(ms / 1000).toFixed(1)} s`);

/** Gain: about 6 dB under the game sound at the cue when nobody talks there; otherwise SFX Board's levelling. */
export function contextGain(s: Pick<Sound, "lufs" | "truePeakDb">, ctx: Pick<ClipContext, "gameDb" | "quietAfter" | "loud">): number {
  if (ctx.gameDb !== null && ctx.quietAfter && ctx.loud === false && Number.isFinite(s.truePeakDb)) {
    const g = ctx.gameDb - 6 - s.truePeakDb;
    return Math.round(Math.max(-24, Math.min(6, g)) * 2) / 2;
  }
  return autoGain(s);
}

/** Categories that may go on this moment at all. */
export function allowedCats(ctx: ClipContext, intents: RankedIntent[], palette: Palette): Set<Category> {
  const top = intents[0]?.intent;
  const cats = new Set<Category>(intents.flatMap((i) => palette[i.intent]));
  if (top) for (const c of CONTRADICTS[top]) cats.delete(c);
  if (ctx.guarded || ctx.nearProtected || (top && SERIOUS_INTENTS.includes(top))) for (const c of COMEDY_CATS) cats.delete(c);
  if (ctx.guarded) for (const c of [...cats]) if (!CINEMATIC_CATS.includes(c)) cats.delete(c);
  return cats;
}

/** One sound on this moment, or null when a hard filter rules it out. */
export function fitOne(s: Sound, inp: PoolInput, allowed: Set<Category>, hints: string[]): Candidate | null {
  const { ctx, intents } = inp;
  if (!allowed.has(s.category)) return null;
  if (inp.rejected.has(s.hash)) return null;
  const serious = ctx.guarded || intents.some((i) => SERIOUS_INTENTS.includes(i.intent));
  if (blocked(s, inp.seqMs, inp.uses, inp.prefs, serious ? "intro" : "funny")) return null;
  const top = intents[0]!;
  const breakdown: string[] = [];
  const why: { w: number; text: string }[] = [];

  // Intent / category fit (0–40): best for the top intent; a second intent counts in proportion to its confidence.
  let intent = 0;
  let forIntent = top;
  for (const i of intents) {
    const rank = inp.palette[i.intent].indexOf(s.category);
    if (rank < 0) continue;
    const pts = (40 - rank * 10) * Math.min(1, i.conf / Math.max(0.01, top.conf));
    if (pts > intent) {
      intent = pts;
      forIntent = i;
    }
  }
  if (intent <= 0) return null;
  intent = Math.round(intent);
  breakdown.push(`${INTENT_NAME[forIntent.intent].toLowerCase()} moment`);
  why.push({ w: 100, text: cap(forIntent.evidence[0] ?? ctx.cue.evidence) });

  // Words (0–20): his words / the cue's hints in the sound's tags or name.
  const soundWords = new Set([...s.tags, ...s.family.split(" "), s.category]);
  const matched = hints.filter((h) => soundWords.has(h));
  const words = Math.min(20, matched.length * 10);
  if (matched.length) {
    breakdown.push(`your words match "${matched[0]}"`);
    why.push({ w: 60 + words, text: `matches "${matched[0]}"` });
  }

  // Timing (0–15): fits the gap, accents stay short, impacts hit fast, not longer than what's left of the clip.
  const bed = s.category === "ambience" || s.category === "suspense" || s.category === "transition";
  let timing = 15;
  if (s.durMs > ctx.gapMs && !bed) timing -= 6;
  if (ACCENTS.includes(s.category) && s.durMs > 1500) timing -= s.durMs > 3000 ? 8 : 4;
  if (s.category === "impact" && s.attackMs - s.headMs > 30) timing -= 5;
  if (s.durMs > ctx.remainingMs + 500) timing -= 6;
  timing = Math.max(0, timing);
  const len = lengthWord(s.durMs);
  if (timing >= 12) breakdown.push(len ? `${len}, fits the gap` : "fits the gap");
  why.push({ w: 40 + timing, text: [len, KIND[s.category]].filter(Boolean).join(" ") });

  // Energy (0–10): a loud reaction wants a punchy sound; a quiet or serious moment wants a subtle one.
  const punchy = s.lufs >= -16 || s.attackMs - s.headMs <= 30;
  const subtle = s.lufs <= -18;
  const quiet = serious || forIntent.intent === "pause" || ctx.loud === false;
  const energy = ctx.loud === true && !quiet ? (punchy ? 10 : 4) : quiet ? (subtle ? 10 : 3) : 6;
  if (energy === 10) breakdown.push(quiet ? "subtle for a quiet moment" : "punchy for a loud moment");

  // Taste, favourite, repeats.
  const t = tasteScore(inp.taste, s.hash, s.family, s.category, ctx.cue.type);
  if (t.delta <= -500) return null;
  const taste = Math.max(-20, Math.min(15, t.delta));
  if (t.note) {
    breakdown.push(t.note);
    why.push({ w: 50, text: t.note });
  }
  const favourite = s.favourite ? 5 : 0;
  if (favourite) {
    breakdown.push("one of your favourites");
    why.push({ w: 55, text: "one of your favourites" });
  }
  const mine = inp.uses.filter((u) => u.hash === s.hash);
  const fam = inp.uses.filter((u) => u.family === s.family && Math.abs(u.seqMs - inp.seqMs) < inp.prefs.familyWindowMs);
  const repeat = 25 * fam.length + 5 * mine.length;
  if (!mine.length) {
    breakdown.push("not used yet in this video");
    why.push({ w: 45, text: "not used yet in this video" });
  } else breakdown.push(`used ${mine.length}× already`);
  if (!ctx.transcribed) breakdown.push("no transcript yet");
  if (s.durMs > LONG_SOUND_MS && !bed) return null;

  const score = Math.round(intent + words + timing + energy + taste + favourite - repeat);
  const top3 = why.sort((a, b) => b.w - a.w).slice(0, 3).map((x) => x.text);
  return {
    sound: s,
    cue: ctx.cue,
    score,
    parts: { intent, words, timing, energy, taste, favourite, repeat },
    why: top3.join(" · "),
    breakdown,
    gainDb: contextGain(s, ctx),
    soundStartMs: Math.max(0, Math.round(s.headMs)),
    uses: mine.length,
  };
}

/** Every fitting sound for this moment, best first; nothing under the threshold. Deterministic. */
export function rankPool(inp: PoolInput): Candidate[] {
  if (!inp.intents.length) return [];
  const allowed = allowedCats(inp.ctx, inp.intents, inp.palette);
  const hints = soundHints(inp.ctx, inp.intents);
  const out: Candidate[] = [];
  for (const s of inp.sounds) {
    const c = fitOne(s, inp, allowed, hints);
    if (c && c.score >= inp.threshold) out.push(c);
  }
  return out.sort((a, b) => b.score - a.score || a.uses - b.uses || a.sound.name.localeCompare(b.sound.name) || (a.sound.id < b.sound.id ? -1 : a.sound.id > b.sound.id ? 1 : 0));
}

/** The categories a "fewer than 3 fit" message should ask him to tag. */
export function wantedCats(ctx: ClipContext, intents: RankedIntent[], palette: Palette): string[] {
  return [...allowedCats(ctx, intents, palette)].map((c) => CATEGORY_NAME[c]);
}

export { clock };
