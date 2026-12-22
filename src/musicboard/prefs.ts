/**
 * Settings → Music Board (settings.json → `musicBoard`): defaults and a reader that never throws. Pure.
 */
import type { PickAct } from "../sfxboard/engine/palette";
import { SONG_MOODS, SYNC_STYLES, VIBES, type SongMood, type SyncStyle, type Vibe } from "./types";

/** Kinds of thing he says that point at a vibe. */
export type SaidKind = "victory" | "fail" | "funny" | "tense";
export const SAID_KINDS: SaidKind[] = ["victory", "fail", "funny", "tense"];
export type VibeWords = Record<SaidKind, string[]>;
export const DEFAULT_WORDS: VibeWords = {
  victory: ["let's go", "lets go", "gg", "no way", "yes", "we won", "number one", "easy", "ez", "clutch"],
  fail: ["oh no", "nah", "bro", "bruh", "why", "i'm dead", "im dead", "i died", "come on", "rip", "unlucky"],
  funny: ["haha", "hahaha", "lol", "what", "wait what", "bro what", "stop"],
  tense: ["shh", "quiet", "sneaky", "careful", "wait", "hold on", "don't shoot", "they don't see"],
};

export type VibePalette = Record<Vibe, SongMood[]>;
export const DEFAULT_PALETTE: VibePalette = {
  fight: ["hype", "aggressive", "epic"],
  clutch: ["epic", "hype", "cinematic"],
  tense: ["tense", "dark"],
  funny: ["funny", "hype"],
  fail: ["funny", "sad"],
  victory: ["victory", "hype", "epic"],
  chill: ["chill", "cinematic"],
  emotional: ["sad", "cinematic", "chill"],
  cinematic: ["cinematic", "epic"],
};

export const STRICTNESS = { loose: 35, normal: 45, strict: 60 } as const;
export type Strictness = keyof typeof STRICTNESS;
export const FINDER_CUT = { fewer: 0.8, normal: 0.68, more: 0.55 } as const;
export type FinderCut = keyof typeof FINDER_CUT;

export interface DuckPrefs {
  on: boolean;
  /** −3 to −24. */
  db: number;
  attackMs: number;
  releaseMs: number;
  mic: boolean;
  party: boolean;
}

export interface MusicPrefs {
  // Matching
  strictness: Strictness;
  words: VibeWords;
  palette: VibePalette;
  vocalsPenalty: boolean;
  learn: boolean;
  // Elims
  finder: FinderCut;
  /** Also sync to possible elims he hasn't checked. */
  alsoPossible: boolean;
  guess: boolean;
  // Sync
  style: SyncStyle;
  splicesPer8: 0 | 1 | 2 | 3;
  ending: "phrase" | "fade";
  loop: boolean;
  // Swipe
  followSwipe: boolean;
  dirs: { right: PickAct; left: PickAct; up: PickAct; down: PickAct };
  autoPreview: boolean;
  size: "inspector" | "big";
  // Track and ducking
  trackStart: "under" | "bottom" | "sfx";
  duck: DuckPrefs;
}

export const DEFAULT_DUCK: DuckPrefs = { on: true, db: -10, attackMs: 150, releaseMs: 400, mic: true, party: true };
export const DEFAULT_PREFS: MusicPrefs = {
  strictness: "normal",
  words: DEFAULT_WORDS,
  palette: DEFAULT_PALETTE,
  vocalsPenalty: true,
  learn: true,
  finder: "normal",
  alsoPossible: false,
  guess: true,
  style: "natural",
  splicesPer8: 1,
  ending: "phrase",
  loop: false,
  followSwipe: true,
  dirs: { right: "keep", left: "replace", up: "star", down: "skip" },
  autoPreview: true,
  size: "inspector",
  trackStart: "under",
  duck: DEFAULT_DUCK,
};

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const pick = <T extends string>(v: unknown, all: readonly T[], d: T): T => (typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/** Reads saved settings; anything missing or damaged falls back to its default. */
export function musicPrefsOf(raw: unknown): MusicPrefs {
  const o = obj(raw);
  const d = DEFAULT_PREFS;
  const wordsIn = obj(o.words);
  const words = { ...d.words };
  for (const k of SAID_KINDS) {
    const w = wordsIn[k];
    if (Array.isArray(w)) words[k] = [...new Set(w.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 200);
  }
  const palIn = obj(o.palette);
  const palette = { ...d.palette };
  for (const v of VIBES) {
    const p = palIn[v];
    if (!Array.isArray(p)) continue;
    const moods = [...new Set(p.filter((x): x is SongMood => typeof x === "string" && x !== "uncategorised" && (SONG_MOODS as string[]).includes(x)))];
    // An empty row would leave the vibe with nothing: keep the default instead.
    if (moods.length) palette[v] = moods;
  }
  const dirsIn = obj(o.dirs);
  const dirs = { ...d.dirs };
  for (const k of ["right", "left", "up", "down"] as const) dirs[k] = pick(dirsIn[k], ["keep", "replace", "star", "skip"], d.dirs[k]);
  const du = obj(o.duck);
  return {
    strictness: pick(o.strictness, ["loose", "normal", "strict"], d.strictness),
    words,
    palette,
    vocalsPenalty: bool(o.vocalsPenalty, d.vocalsPenalty),
    learn: bool(o.learn, d.learn),
    finder: pick(o.finder, ["fewer", "normal", "more"], d.finder),
    alsoPossible: bool(o.alsoPossible, d.alsoPossible),
    guess: bool(o.guess, d.guess),
    style: pick(o.style, SYNC_STYLES, d.style),
    splicesPer8: num(o.splicesPer8, 0, 3, d.splicesPer8) as MusicPrefs["splicesPer8"],
    ending: pick(o.ending, ["phrase", "fade"], d.ending),
    loop: bool(o.loop, d.loop),
    followSwipe: bool(o.followSwipe, d.followSwipe),
    dirs,
    autoPreview: bool(o.autoPreview, d.autoPreview),
    size: pick(o.size, ["inspector", "big"], d.size),
    trackStart: pick(o.trackStart, ["under", "bottom", "sfx"], d.trackStart),
    duck: { on: bool(du.on, d.duck.on), db: num(du.db, -24, -3, d.duck.db), attackMs: num(du.attackMs, 20, 1000, d.duck.attackMs), releaseMs: num(du.releaseMs, 50, 3000, d.duck.releaseMs), mic: bool(du.mic, d.duck.mic), party: bool(du.party, d.duck.party) },
  };
}
