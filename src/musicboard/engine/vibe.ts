/**
 * What kind of moment a range is, most likely first, with the facts it came from. Hayden's own choice wins, then his
 * tags, then what was measured and said. Pure and deterministic.
 */
import type { SaidKind, VibePalette, VibeWords } from "../prefs";
import { VIBE_NAME, VIBES, type SongMood, type Vibe } from "../types";
import type { RangeContext, RangeWord } from "./context";

export interface RankedVibe {
  vibe: Vibe;
  /** 0–1. */
  conf: number;
  why: string[];
}

/** Tag names (lower case) that say what the moment is. */
export const TAG_VIBE: Record<string, Vibe> = {
  clutch: "clutch",
  fail: "fail",
  fails: "fail",
  emotional: "emotional",
  cinematic: "cinematic",
  funny: "funny",
  win: "victory",
  victory: "victory",
  hype: "fight",
  fight: "fight",
  sneaky: "tense",
  tense: "tense",
  chill: "chill",
};
/** When a clip has several of these tags, the most telling one leads. */
const TAG_ORDER: Vibe[] = ["emotional", "cinematic", "clutch", "fail", "victory", "funny", "tense", "fight", "chill"];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z' ]/g, "").trim();
const quote = (s: string) => `“${s}”`;

/** Listed phrases (up to three words) he says, in order, with their times. */
export function said(words: readonly RangeWord[], lists: VibeWords): { kind: SaidKind; phrase: string; atMs: number }[] {
  const by = new Map<string, SaidKind[]>();
  for (const [k, ws] of Object.entries(lists) as [SaidKind, string[]][]) for (const w of ws) by.set(norm(w), [...(by.get(norm(w)) ?? []), k]);
  const out: { kind: SaidKind; phrase: string; atMs: number }[] = [];
  for (let i = 0; i < words.length; ) {
    let used = 1;
    for (let n = Math.min(3, words.length - i); n >= 1; n--) {
      const phrase = words.slice(i, i + n).map((w) => norm(w.text)).join(" ");
      const kinds = by.get(phrase);
      if (!kinds) continue;
      for (const kind of kinds) out.push({ kind, phrase, atMs: words[i]!.atMs });
      used = n;
      break;
    }
    i += used;
  }
  return out;
}

/** "3 elims" / "4 possible elims" / "2 elims, 1 possible": only his own marks are called elims. */
export function elimCount(c: Pick<RangeContext, "confirmed" | "possible">): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  if (c.confirmed && c.possible) return `${n(c.confirmed, "elim")}, ${c.possible} possible`;
  return c.confirmed ? n(c.confirmed, "elim") : n(c.possible, "possible elim");
}

export function vibesOf(c: RangeContext, words: VibeWords, chosen: Vibe | null = null): RankedVibe[] {
  const score = new Map<Vibe, { conf: number; why: string[] }>();
  const add = (v: Vibe, conf: number, why: string) => {
    const x = score.get(v) ?? { conf: 0, why: [] };
    // Facts add up without ever reaching certainty.
    x.conf = 1 - (1 - x.conf) * (1 - conf);
    if (!x.why.includes(why)) x.why.push(why);
    score.set(v, x);
  };
  if (chosen) add(chosen, 0.995, "you chose it");
  const tags = TAG_ORDER.filter((v) => c.tagNames.some((t) => TAG_VIBE[t] === v));
  tags.forEach((v, i) => add(v, i ? 0.6 : 0.95, `you tagged it ${c.tagNames.find((t) => TAG_VIBE[t] === v)!}`));
  if (c.guarded && !tags.some((v) => v === "emotional" || v === "cinematic")) add("cinematic", 0.95, `${c.guardName ?? "protected"} clip`);
  const heard = said(c.words, words);
  const elims = c.confirmed + c.possible;
  if (c.analysed) {
    if (c.fight >= 0.3 && (elims >= 2 || c.intensity >= 4)) add("fight", 0.75, elims >= 2 ? elimCount(c) : `fight at intensity ${c.intensity} of 5`);
    else if (c.fight >= 0.3) add("fight", 0.5, "mostly a fight");
    if (c.fight >= 0.3 && c.intensity >= 4 && elims >= 2 && c.tagNames.includes("ending")) add("clutch", 0.5, "a big fight at your ending");
    const win = c.lastElimMs === null ? null : heard.find((h) => h.kind === "victory" && h.atMs >= c.lastElimMs! - 250 && h.atMs <= c.lastElimMs! + 8000);
    if (win) add("victory", 0.8, `you say ${quote(win.phrase)} right after the last ${c.confirmed ? "elim" : "possible elim"}`);
    const bad = heard.filter((h) => h.kind === "fail");
    if (c.outburst && !win) {
      if (bad.length) add("fail", 0.78, `the fight stops, then you say ${quote(bad[bad.length - 1]!.phrase)}`);
      else add("funny", 0.45, "the fight stops and you burst out talking");
    }
    const laugh = heard.find((h) => h.kind === "funny");
    if (laugh && c.fight < 0.3) add("funny", 0.4, `you say ${quote(laugh.phrase)}`);
    if (c.fight < 0.3 && c.hits <= Math.max(3, c.durMs / 10_000)) {
      const shh = heard.find((h) => h.kind === "tense");
      const near = c.booms > 0 || c.hits > 0;
      if (shh) add("tense", 0.55, `you say ${quote(shh.phrase)}`);
      if (c.talk < 0.2) add(near ? "tense" : "chill", 0.45, near ? "quiet, with a few shots around you" : "quiet, hardly any talking");
      else add("chill", 0.5, "talking, no fight");
    }
  }
  if (!score.size) add("chill", 0.2, c.analysed ? "nothing special measured" : "not analysed yet");
  return VIBES.filter((v) => score.has(v))
    .map((v) => ({ vibe: v, conf: Math.round(score.get(v)!.conf * 1000) / 1000, why: score.get(v)!.why }))
    .sort((a, b) => b.conf - a.conf || VIBES.indexOf(a.vibe) - VIBES.indexOf(b.vibe));
}

/** Moods a song may not have here, whatever else fits. */
export function barred(vibe: Vibe, c: Pick<RangeContext, "guarded" | "confirmed" | "possible">): SongMood[] {
  const out: SongMood[] = [];
  if (vibe === "emotional" || c.guarded) out.push("hype", "aggressive", "funny");
  if (vibe === "fight" && c.confirmed + c.possible >= 3) out.push("chill");
  if (vibe === "fail") out.push("victory");
  if (vibe === "clutch") out.push("funny");
  return [...new Set(out)];
}

/** The moods to look for, best first, without the ones this moment may not have. */
export const moodsFor = (vibe: Vibe, palette: VibePalette, c: Pick<RangeContext, "guarded" | "confirmed" | "possible">): SongMood[] => {
  const no = barred(vibe, c);
  return palette[vibe].filter((m) => !no.includes(m));
};
export const vibeName = (v: Vibe) => VIBE_NAME[v];
