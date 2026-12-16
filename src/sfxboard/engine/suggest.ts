/**
 * Which of Hayden's sounds fit a funny moment (§A3). Pure and deterministic: the same library, clip, decisions and
 * taste always give the same 2–3 ideas in the same order. Nothing here approves, places or plays anything.
 */
import { FUNNY_CATEGORIES, LONG_SOUND_MS, type Category, type MomentType, type SfxPrefs, type Sound } from "../types";
import { clock, type CueCandidate } from "./cues";
import { tasteScore, type Taste } from "./taste";

/** Which categories suit which kind of moment, best first. */
export const FIT: Record<MomentType, Category[]> = {
  reaction: ["reaction", "comedy", "impact"],
  pause: ["stop", "comedy", "reaction"],
  sudden: ["impact", "comedy", "reaction"],
  fail: ["fail", "comedy", "stop"],
  marker: ["comedy", "reaction", "fail", "impact", "stop"],
  fallback: ["comedy", "reaction", "fail"],
  manual: ["comedy", "reaction", "fail", "impact", "stop"],
  intro: ["impact", "transition", "suspense", "ambience"],
};

/** A sound already approved somewhere in the video (sequence time), for the repeat and density rules. */
export interface Use {
  hash: string;
  family: string;
  seqMs: number;
  category: Category | null;
}

export interface Idea {
  cue: CueCandidate;
  sound: Sound;
  score: number;
  /** Plain-English reason, built only from measured facts. */
  why: string;
  gainDb: number;
  soundStartMs: number;
}

/** Loudness the ideas are levelled to before Hayden touches the gain (sound effects sit under dialogue). */
export const TARGET_LUFS = -20;

/** Gain that brings a sound near the target, never louder than −1 dBTP, within −24…+6 dB. */
export function autoGain(s: Pick<Sound, "lufs" | "truePeakDb">): number {
  if (!Number.isFinite(s.lufs)) return 0;
  let g = TARGET_LUFS - s.lufs;
  if (Number.isFinite(s.truePeakDb)) g = Math.min(g, -1 - s.truePeakDb);
  return Math.round(Math.max(-24, Math.min(6, g)) * 2) / 2;
}

/** Sequence time where the sound file starts so its attack lands on the cue. */
export const placeStartMs = (cueMs: number, s: Pick<Sound, "attackMs" | "headMs">) => cueMs - Math.max(0, s.attackMs - s.headMs);

export interface SuggestInput {
  sounds: Sound[];
  /** Best first (from findCues). */
  cues: CueCandidate[];
  /** Sequence ms of each cue (same order as `cues`). */
  cueSeqMs: number[];
  uses: Use[];
  prefs: SfxPrefs;
  taste: Taste;
  /** Sounds Hayden already turned down for this clip. */
  rejectedHere: Set<string>;
  /** Only these categories (Replace may widen it). */
  categories?: Category[];
  /**
   * "funny" (default): SFX Board's own rules. "intro" (Cinematic Open, §B10): serious-mood sounds are allowed
   * (transitions, risers, impacts, ambience) and long sounds aren't penalised for suspense and ambience.
   */
  context?: "funny" | "intro";
}

/** True when the sound is off limits right now, with the reason. */
export function blocked(s: Sound, seqMs: number, uses: Use[], prefs: SfxPrefs, context: "funny" | "intro" = "funny"): string | null {
  if (s.offline) return "its folder is offline";
  if (s.neverSuggest) return "marked never suggest";
  if (s.mood === "serious" && context !== "intro") return "serious mood";
  const mine = uses.filter((u) => u.hash === s.hash);
  if (mine.length >= prefs.maxUses) return `already used ${mine.length} times`;
  const near = mine.find((u) => Math.abs(u.seqMs - seqMs) < prefs.repeatWindowMs);
  if (near) return `used ${clock(Math.abs(near.seqMs - seqMs))} away`;
  return null;
}

function scoreOne(s: Sound, c: CueCandidate, seqMs: number, inp: SuggestInput): { score: number; notes: string[] } | null {
  const cats = inp.categories ?? FUNNY_CATEGORIES;
  if (!cats.includes(s.category)) return null;
  if (blocked(s, seqMs, inp.uses, inp.prefs, inp.context)) return null;
  if (inp.rejectedHere.has(s.hash)) return null;
  const notes: string[] = [];
  const fit = FIT[c.type];
  const rank = fit.indexOf(s.category);
  let score = rank < 0 ? 0 : 30 - rank * 8;
  // Words he said (or the fail pattern) that point at a kind of sound.
  const hit = c.hints.find((h) => s.tags.includes(h) || s.family.split(" ").includes(h) || s.category === h);
  if (hit) {
    score += 12;
    notes.push(`matches "${hit}"`);
  }
  if (s.favourite) {
    score += 8;
    notes.push("one of your favourites");
  }
  // A pause: the sound should fit inside the silence.
  if (c.gapMs !== undefined) score += s.durMs <= c.gapMs ? 6 : -Math.min(12, (s.durMs - c.gapMs) / 200);
  // Short and punchy suits comedy; long sounds rarely do.
  const bed = inp.context === "intro" && (s.category === "suspense" || s.category === "ambience");
  if (!bed && s.durMs > LONG_SOUND_MS) score -= 20;
  else if (!bed && s.durMs > 3000) score -= 4;
  const fam = inp.uses.filter((u) => u.family === s.family && Math.abs(u.seqMs - seqMs) < inp.prefs.familyWindowMs);
  if (fam.length) score -= 25 * fam.length;
  const t = tasteScore(inp.taste, s.hash, s.family, s.category, c.type);
  score += t.delta;
  if (t.note) notes.push(t.note);
  if (score <= -500) return null;
  return { score, notes };
}

/** How the sound sits on the moment, in plain words (the second half of each "why" line). */
const MOMENT_WORDS: Record<MomentType, string> = {
  reaction: "lands as your reaction ends",
  pause: "fills the awkward pause",
  sudden: "hits the sudden moment",
  fail: "lands on the letdown",
  marker: "sits on your marker",
  fallback: "a best guess for this clip",
  manual: "where you put it",
  intro: "marks this beat",
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** 2–3 ideas: the best sound for the best moment, then alternates that differ in sound family (and, if possible, kind). */
export function suggest(inp: SuggestInput, count = 3): Idea[] {
  const all: Idea[] = [];
  inp.cues.forEach((c, i) => {
    const seqMs = inp.cueSeqMs[i] ?? 0;
    for (const s of inp.sounds) {
      const r = scoreOne(s, c, seqMs, inp);
      if (!r) continue;
      const score = r.score + c.score / 5;
      const why = [`${cap(c.evidence)} — ${MOMENT_WORDS[c.type]}`, ...r.notes].join(" · ");
      all.push({ cue: c, sound: s, score, why, gainDb: autoGain(s), soundStartMs: Math.max(0, Math.round(s.headMs)) });
    }
  });
  all.sort((a, b) => b.score - a.score || (a.sound.id < b.sound.id ? -1 : a.sound.id > b.sound.id ? 1 : 0) || a.cue.srcMs - b.cue.srcMs);
  const out: Idea[] = [];
  const families = new Set<string>();
  const cats = new Set<Category>();
  // First pass: different family and category; second: different family; third: anything new.
  for (const pass of [0, 1, 2]) {
    for (const idea of all) {
      if (out.length >= count) break;
      if (out.some((o) => o.sound.hash === idea.sound.hash)) continue;
      if (pass < 2 && families.has(idea.sound.family)) continue;
      if (pass < 1 && cats.has(idea.sound.category)) continue;
      out.push(idea);
      families.add(idea.sound.family);
      cats.add(idea.sound.category);
    }
  }
  return out;
}

/** Approved comedy sounds closer than the density window to `seqMs` (the "that's a lot of sounds" check). */
export function denseNear(seqMs: number, uses: Use[], prefs: SfxPrefs): Use[] {
  return uses.filter((u) => u.category !== null && FUNNY_CATEGORIES.includes(u.category) && Math.abs(u.seqMs - seqMs) < prefs.densityWindowMs);
}
