/**
 * Hayden's own Cinematic Open styles: "Save my style" keeps the act pattern, slot lengths, transitions, grades and
 * text presets; export/import as a `.lghstyle` JSON file. Reading is strict and plain-English about what's wrong;
 * unknown fields are ignored, nothing in the file is ever run.
 */
import type { ActKind, ActSpec, CardKind, Grade, Style, Transition } from "./styles";
import { ROLES, type Role } from "./types";
import type { IntroText, PlacePreset, TitlePreset } from "./cards";

export const STYLE_FORMAT = "lgh-cinematic-style";
export const STYLE_VERSION = 1;
export const STYLE_EXT = "lghstyle";

const KINDS: readonly ActKind[] = ["bumper", "recap", "opening", "time", "story", "briefing", "burst", "sketch", "title", "endcard"];
const TRANS: readonly Transition[] = ["cut", "dissolve", "flash", "dip"];
const GRADES: readonly Grade[] = ["auto", "blue", "magenta", "gold", "green", "neutral", "mono"];
const CARDS: readonly CardKind[] = ["bumper", "recap", "time", "location", "title", "end"];

export class StyleError extends Error {}

export function styleToFile(s: Style): string {
  const { builtIn: _b, ...rest } = s;
  void _b;
  return JSON.stringify({ format: STYLE_FORMAT, version: STYLE_VERSION, ...rest }, null, 2) + "\n";
}

const num = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw new StyleError(`${what} must be a number from ${lo} to ${hi}.`);
  return v;
};
const pick = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
  if (typeof v !== "string" || !list.includes(v as T)) throw new StyleError(`${what} must be one of: ${list.join(", ")}.`);
  return v as T;
};
const pair = (v: unknown, lo: number, hi: number, what: string): [number, number] => {
  if (!Array.isArray(v) || v.length !== 2) throw new StyleError(`${what} must be two numbers.`);
  const a = num(v[0], lo, hi, what);
  const b = num(v[1], lo, hi, what);
  if (a > b) throw new StyleError(`${what}: the first number can't be bigger than the second.`);
  return [a, b];
};
const text = (v: unknown, what: string, max = 120): string => {
  if (typeof v !== "string" || !v.trim()) throw new StyleError(`${what} is missing.`);
  return v.trim().slice(0, max);
};

function act(v: unknown, i: number): ActSpec {
  if (!v || typeof v !== "object") throw new StyleError(`Act ${i + 1} isn't readable.`);
  const o = v as Record<string, unknown>;
  const at = `Act ${i + 1}`;
  const roles = Array.isArray(o.roles) ? o.roles.map((r, k) => pick(r, ROLES, `${at} role ${k + 1}`)) : [];
  const a: ActSpec = {
    kind: pick(o.kind, KINDS, `${at} kind`),
    name: text(o.name, `${at} name`, 40),
    roles: roles as Role[],
    slotSec: pair(o.slotSec, 0.1, 30, `${at} slot length`),
    hud: pick(o.hud, ["none", "any"] as const, `${at} HUD rule`),
    transition: pick(o.transition, TRANS, `${at} transition`),
    grade: pick(o.grade, GRADES, `${at} grade`),
  };
  if (o.share !== undefined) a.share = num(o.share, 0, 1, `${at} share`);
  if (o.fixedSec !== undefined) a.fixedSec = num(o.fixedSec, 0.5, 60, `${at} length`);
  if (o.fixedBars !== undefined) a.fixedBars = pair(o.fixedBars, 1, 32, `${at} length in bars`);
  if (o.card !== undefined) a.card = pick(o.card, CARDS, `${at} card`);
  if (o.anchor !== undefined) a.anchor = pick(o.anchor, ["drop", "lastPhrase"] as const, `${at} anchor`);
  for (const k of ["moodMatch", "comedy", "optional", "narrated"] as const) if (o[k] !== undefined) a[k] = o[k] === true;
  if (a.share === undefined && a.fixedSec === undefined && a.fixedBars === undefined) a.share = 1;
  return a;
}

/** Reads a `.lghstyle` file. Throws StyleError with a plain reason when it isn't one Eclipse Slash can use. */
export function styleFromFile(textIn: string): Style {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(textIn) as Record<string, unknown>;
  } catch {
    throw new StyleError("This file isn't a Cinematic Open style (it isn't readable JSON).");
  }
  if (!o || o.format !== STYLE_FORMAT) throw new StyleError("This file isn't a Cinematic Open style.");
  if (typeof o.version !== "number" || o.version > STYLE_VERSION) throw new StyleError("This style was saved by a newer Eclipse Slash. Update Eclipse Slash to use it.");
  if (!Array.isArray(o.acts) || !o.acts.length || o.acts.length > 20) throw new StyleError("A style needs between 1 and 20 acts.");
  const acts = o.acts.map(act);
  if (!acts.some((a) => a.roles.length)) throw new StyleError("A style needs at least one act with shots.");
  return {
    id: typeof o.id === "string" && /^[a-z0-9-]{1,40}$/.test(o.id) ? o.id : `mine-${hashText(textIn)}`,
    name: text(o.name, "The style's name", 40),
    description: typeof o.description === "string" ? o.description.slice(0, 200) : "",
    builtIn: false,
    acts,
    slowMo: o.slowMo === null || o.slowMo === undefined ? null : pair(o.slowMo, 0.25, 1, "Slow motion"),
    letterbox: o.letterbox === true,
    vignette: o.vignette === undefined ? 0 : num(o.vignette, 0, 1, "Vignette"),
    ending: o.ending === "fade" ? "fade" : "cut",
    ...presets(o.textPresets),
  };
}

const TITLE_LOOKS: readonly TitlePreset[] = ["slam", "neon", "corona"];
const PLACE_LOOKS: readonly PlacePreset[] = ["glitch", "clean", "ghost"];

function presets(v: unknown): Pick<Style, "textPresets"> {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object") throw new StyleError("Text looks aren't readable.");
  const o = v as Record<string, unknown>;
  const t: NonNullable<Style["textPresets"]> = {};
  if (o.title !== undefined) t.title = pick(o.title, TITLE_LOOKS, "Title look");
  if (o.place !== undefined) t.place = pick(o.place, PLACE_LOOKS, "Place card look");
  return t.title || t.place ? { textPresets: t } : {};
}

/**
 * "Save my style" from what's on screen: the act pattern as it is now (extras that are off are left out, extras that
 * are on become part of the style), slot lengths, transitions and grades, plus the title and place-card looks.
 */
export function captureStyle(s: Style, include: readonly ActKind[], text: IntroText | undefined, name: string, taken: readonly string[]): Style {
  const acts = s.acts.filter((a) => !a.optional || include.includes(a.kind)).map((a) => {
    const { optional: _o, ...rest } = a;
    void _o;
    return rest;
  });
  const title = text?.titlePreset ?? s.textPresets?.title;
  const place = text?.placePreset ?? s.textPresets?.place;
  const { textPresets: _t, ...base } = s;
  void _t;
  const mine = { ...saveAs({ ...base, acts }, name, taken), description: s.builtIn ? `Based on ${s.name}. ${s.description}`.slice(0, 200) : s.description };
  return title || place ? { ...mine, textPresets: { ...(title ? { title } : {}), ...(place ? { place } : {}) } } : mine;
}

/** "Save my style": a copy of a style under Hayden's name (never overwrites a built-in one). */
export function saveAs(s: Style, name: string, taken: readonly string[]): Style {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "my-style";
  let id = `mine-${base}`;
  for (let k = 2; taken.includes(id); k++) id = `mine-${base}-${k}`;
  return { ...structuredClone(s), id, name: name.trim().slice(0, 40) || "My style", builtIn: false };
}

function hashText(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
