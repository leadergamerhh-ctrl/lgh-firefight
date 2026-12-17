/**
 * Swipe Picks (2.5): what a moment is ("intent") and which kinds of sound suit it. Pure data + tiny helpers; the
 * tables are Hayden's to edit in Settings → SFX Board → Swipe Picks (these are the defaults).
 */
import type { Category } from "../types";

export type Intent = "fail" | "surprise" | "confusion" | "hype" | "pause" | "pain" | "tense" | "big" | "calm";
export const INTENTS: Intent[] = ["fail", "surprise", "confusion", "hype", "pause", "pain", "tense", "big", "calm"];
export const INTENT_NAME: Record<Intent, string> = {
  fail: "Fail",
  surprise: "Surprise",
  confusion: "Confusion",
  hype: "Hype / win",
  pause: "Awkward pause",
  pain: "Pain / hit",
  tense: "Sneaky / tense",
  big: "Big moment",
  calm: "Calm / scenic",
};

/** Sound categories for each intent, best first. */
export type Palette = Record<Intent, Category[]>;
export const DEFAULT_PALETTE: Palette = {
  fail: ["fail", "stop", "comedy"],
  surprise: ["impact", "reaction", "stop"],
  confusion: ["comedy", "stop"],
  hype: ["hype", "impact", "reaction"],
  pause: ["stop", "comedy"],
  pain: ["impact", "comedy"],
  tense: ["suspense"],
  big: ["impact", "transition", "ambience"],
  calm: ["ambience", "transition"],
};

/** Comedy-type sounds: never on a protected clip (Emotional, Cinematic…) or a Big / Calm moment. */
export const COMEDY_CATS: Category[] = ["comedy", "fail", "reaction", "stop", "hype"];
/** What a protected clip may still get: whooshes, soft impacts, risers, ambience. */
export const CINEMATIC_CATS: Category[] = ["impact", "transition", "ambience", "suspense"];
/** Intents that only use the cinematic palette. */
export const SERIOUS_INTENTS: Intent[] = ["big", "calm", "tense"];

/** Hard filter: these categories never go on a moment with this (top) intent, whatever else scores. */
export const CONTRADICTS: Record<Intent, Category[]> = {
  fail: ["hype"],
  surprise: [],
  confusion: ["hype"],
  // Stop added beyond the prompt's list: a record stop kills a celebration.
  hype: ["fail", "suspense", "stop"],
  pause: ["hype"],
  pain: ["hype"],
  tense: ["hype", ...COMEDY_CATS.filter((c) => c !== "hype")],
  big: COMEDY_CATS,
  calm: COMEDY_CATS,
};

/** Words (lower case, one or two words) that point at an intent. Seeded defaults; editable in Settings. */
export type IntentWords = Record<Intent, string[]>;
export const DEFAULT_INTENT_WORDS: IntentWords = {
  fail: ["oh no", "nah", "bro", "why", "i'm dead", "im dead", "bruh", "noo", "rip", "come on", "unlucky"],
  surprise: ["wait", "whoa", "woah", "yo", "oh"],
  confusion: ["what", "huh", "how", "wait what"],
  hype: ["let's go", "lets go", "yes", "gg", "no way", "ez", "clutch", "yeah", "get rekt"],
  pause: [],
  pain: ["ow", "ouch", "argh", "help"],
  tense: ["shh", "quiet", "sneaky", "careful", "hold on"],
  big: [],
  calm: [],
};

/** Clip tag names (lower case) that say what the moment is. Hayden's tags win over detection. */
export const TAG_INTENT: Record<string, Intent> = {
  fail: "fail",
  fails: "fail",
  win: "hype",
  victory: "hype",
  hype: "hype",
  clutch: "hype",
  surprise: "surprise",
  confused: "confusion",
  confusion: "confusion",
  awkward: "pause",
  pain: "pain",
  hit: "pain",
  sneaky: "tense",
  tense: "tense",
  cinematic: "big",
  emotional: "calm",
};

/** Swipe Picks settings (settings.json → sfxBoard.picks). */
export interface PickPrefs {
  /** Follow the clip Swipe review directions (Settings → Swipe review), or use `dirs` below. */
  followSwipe: boolean;
  dirs: { right: PickAct; left: PickAct; up: PickAct; down: PickAct };
  autoPreview: boolean;
  afterKeep: "stay" | "next";
  size: "inspector" | "big";
  /** Lowest fit score a card may have (Loose 35, Normal 45, Strict 60). */
  threshold: number;
  words: IntentWords;
  palette: Palette;
  /** "Cards: Swipe (default) / List". */
  view: "swipe" | "list";
}
export type PickAct = "keep" | "replace" | "star" | "skip";
export const PICK_ACT_NAME: Record<PickAct, string> = { keep: "Keep", replace: "Replace this one", star: "Keep + favourite", skip: "Skip (no dislike)" };
export const STRICTNESS = { loose: 35, normal: 45, strict: 60 } as const;

export const DEFAULT_PICK_PREFS: PickPrefs = {
  followSwipe: true,
  dirs: { right: "keep", left: "replace", up: "star", down: "skip" },
  autoPreview: true,
  afterKeep: "stay",
  size: "inspector",
  threshold: STRICTNESS.normal,
  words: DEFAULT_INTENT_WORDS,
  palette: DEFAULT_PALETTE,
  view: "swipe",
};

const CATS = new Set<string>(["comedy", "fail", "reaction", "hype", "impact", "stop", "transition", "suspense", "ambience", "uncategorised"]);
const ACTS = new Set<string>(["keep", "replace", "star", "skip"]);

/** Reads saved Swipe Picks settings; anything missing or damaged falls back to the default (never throws). */
export function pickPrefsOf(raw: unknown): PickPrefs {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_PICK_PREFS;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const dirsIn = obj(o.dirs);
  const dirs = { ...d.dirs };
  for (const k of ["right", "left", "up", "down"] as const) if (typeof dirsIn[k] === "string" && ACTS.has(dirsIn[k] as string)) dirs[k] = dirsIn[k] as PickAct;
  const wordsIn = obj(o.words);
  const words = { ...d.words };
  const paletteIn = obj(o.palette);
  const palette = { ...d.palette };
  for (const i of INTENTS) {
    const w = wordsIn[i];
    if (Array.isArray(w)) words[i] = [...new Set(w.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 200);
    const p = paletteIn[i];
    if (Array.isArray(p)) {
      const cats = [...new Set(p.filter((x): x is Category => typeof x === "string" && CATS.has(x)))];
      // An empty palette would leave the intent with nothing: keep the previous value instead.
      if (cats.length) palette[i] = cats;
    }
  }
  const th = typeof o.threshold === "number" && Number.isFinite(o.threshold) ? Math.max(0, Math.min(100, Math.round(o.threshold))) : d.threshold;
  return {
    followSwipe: typeof o.followSwipe === "boolean" ? o.followSwipe : d.followSwipe,
    dirs,
    autoPreview: typeof o.autoPreview === "boolean" ? o.autoPreview : d.autoPreview,
    afterKeep: o.afterKeep === "next" ? "next" : "stay",
    size: o.size === "big" ? "big" : "inspector",
    threshold: th,
    words,
    palette,
    view: o.view === "list" ? "list" : "swipe",
  };
}
