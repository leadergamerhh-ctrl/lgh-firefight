/**
 * Signature effects (§B7), as data: which treatment each slot gets, what each effect clip needs to be rendered, and
 * the colour-mood LUTs. Pure and deterministic. Hayden's choices override the defaults per slot; a choice for a slot
 * a rebuild removed is simply unused (never applied to another shot).
 *   Camera feel  push-in 100→106 % (static shots in calm acts), drift (a slow pan across a 110 % frame), or hold.
 *   Sketch       a Portrait shot turned into a pencil drawing on white whose lines fade away (The Experience's act).
 *   Comic burst  4–6 Burst frames in tilted panels on a halftone page, popping in on the beats (comedy acts only).
 *   Mood LUTs    one .cube per grade used, for an adjustment layer in Premiere.
 *   Behind       (Experimental, off by default) the place or episode title between the background and the character,
 *                for the part of a shot its card covers; a bundled model finds the character (desktop render).
 */
import type { Assembly, Card, Slot } from "./assemble";
import { cardFace, type CardFace } from "./cards";
import type { Grade, Style } from "./styles";
import type { IntroVersion } from "./types";
import type { Overlay } from "../export/cinematicXml";

export type Cam = "push" | "drift" | "hold";
export const CAM_NAME: Record<Cam, string> = { push: "Push in", drift: "Drift", hold: "Hold" };

/** Hayden's per-slot choices (absent = the default for that slot). */
export interface SlotFx {
  cam?: Cam;
  sketch?: boolean;
  /** Experimental: the title on this shot sits behind the character (off unless Hayden ticks it). */
  behind?: boolean;
  /** 0..1, how strong the effect is (sketch line weight, push/drift distance). */
  intensity?: number;
}

export interface IntroFx {
  slots?: Record<string, SlotFx>;
  /** The comic-panel Burst (default on where the style's Burst is a comedy act). */
  comic?: boolean;
  /** Up to 3 words Hayden typed for the comic stickers ("BOOM"). */
  stickers?: string[];
}

const CALM = new Set(["opening", "story", "title", "recap", "sketch"]);

export function camOf(v: Pick<IntroVersion, "fx">, s: Slot): Cam {
  const o = v.fx?.slots?.[s.id]?.cam;
  if (o) return o;
  // Only shots that need movement get it: a static (or near-static) shot in a calm act.
  return CALM.has(s.actKind) && s.src && (s.move === "static" || s.move === null) ? "push" : "hold";
}

export function sketchOf(v: Pick<IntroVersion, "fx">, s: Slot): boolean {
  const o = v.fx?.slots?.[s.id]?.sketch;
  return !!s.src && (o ?? s.actKind === "sketch");
}

export function intensityOf(v: Pick<IntroVersion, "fx">, s: Slot): number {
  return Math.max(0, Math.min(1, v.fx?.slots?.[s.id]?.intensity ?? 0.6));
}

export function comicOn(v: Pick<IntroVersion, "fx">, style: Style): boolean {
  return style.acts.some((a) => a.kind === "burst" && a.comedy) && (v.fx?.comic ?? true);
}

/** Push-in scale at the end of the shot (100 % → 103…109 % with intensity). */
export const pushEnd = (intensity: number) => 1 + 0.03 + 0.06 * intensity;

/** The shot's camera feel and sketch as a CSS approximation (the export renders the real thing). */
export function liveLook(v: Pick<IntroVersion, "fx"> | null, s: Slot | null, t: number): { transform?: string; filter?: string; paper: number } {
  if (!v || !s?.src) return { paper: 0 };
  const q = Math.max(0, Math.min(1, (t - s.startMs) / Math.max(1, s.endMs - s.startMs)));
  const i = intensityOf(v, s);
  const cam = camOf(v, s);
  const out: { transform?: string; filter?: string; paper: number } = { paper: 0 };
  if (cam === "push") out.transform = `scale(${(1 + (pushEnd(i) - 1) * q).toFixed(4)})`;
  else if (cam === "drift") out.transform = `scale(1.1) translateX(${((0.5 - q) * 8 * (0.4 + i)).toFixed(3)}%)`;
  if (sketchOf(v, s)) {
    const k = q < 0.6 ? 1 : 1 - (q - 0.6) / 0.4;
    out.filter = `grayscale(${k.toFixed(3)}) contrast(${(1 + k * (2 + 2 * i)).toFixed(3)}) brightness(${(1 + k * 0.6).toFixed(3)})`;
    out.paper = k * 0.35;
  }
  return out;
}

// ------------------------------------------------------------------ effect clips

export interface FrameRef {
  mediaKey: string;
  /** Source time of the frame. */
  ms: number;
  /** When its panel pops in, from the start of the effect. */
  atMs: number;
}

export type EffectSpec =
  | { kind: "sketch"; slotId: string; startMs: number; endMs: number; mediaKey: string; inMs: number; outMs: number; speed: number; intensity: number; hash: string }
  | { kind: "comic"; slotId: string; startMs: number; endMs: number; frames: FrameRef[]; stickers: string[]; hash: string }
  | { kind: "behind"; slotId: string; startMs: number; endMs: number; mediaKey: string; inMs: number; outMs: number; speed: number; card: number; face: CardFace; hash: string };

/** The place or title card with text that sits on this shot (the one "text behind the subject" can use), or null. */
export function behindCard(v: Pick<IntroVersion, "built" | "text">, slotId: string, ctx: { projectName: string; tagline?: string }): { card: Card; index: number; face: CardFace } | null {
  const cards = v.built?.cards ?? [];
  for (const [index, card] of cards.entries()) {
    if (card.slotId !== slotId || (card.kind !== "location" && card.kind !== "title")) continue;
    const face = cardFace(card, v, ctx);
    if (face.lines.length) return { card, index, face };
  }
  return null;
}

/** A short, stable content hash (FNV-1a, 8 hex) so a re-export reuses an identical clip instead of replacing it. */
export function fxHash(o: unknown): string {
  const s = JSON.stringify(o);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** The Burst's frames for the comic page: up to 6, spread across the act, each popping in on its slot's cut. */
export function comicFrames(built: Assembly): { startMs: number; endMs: number; slotId: string; frames: FrameRef[] } | null {
  const act = built.acts.find((a) => a.kind === "burst");
  if (!act) return null;
  const slots = built.slots.filter((s) => s.actKind === "burst" && s.src);
  if (slots.length < 2) return null;
  const n = Math.min(6, slots.length);
  const pick = Array.from({ length: n }, (_, i) => slots[Math.round((i * (slots.length - 1)) / Math.max(1, n - 1))]!);
  const frames = [...new Map(pick.map((s) => [s.id, s])).values()].map((s) => ({ mediaKey: s.src!.mediaKey, ms: Math.round((s.src!.inMs + s.src!.outMs) / 2), atMs: Math.max(0, Math.round(s.startMs - act.startMs)) }));
  return { startMs: act.startMs, endMs: act.endMs, slotId: slots[0]!.id, frames };
}

/** The cards whose text went into a "text behind subject" clip come off the Cards track (or they'd cover the character). */
export function dropBehindCards(overlays: Overlay[], cards: readonly { startMs: number; endMs: number }[], behind: readonly number[]): Overlay[] {
  const gone = behind.map((i) => cards[i]).filter((c): c is { startMs: number; endMs: number } => !!c);
  return overlays.filter((o) => o.track !== "Cards" || !gone.some((c) => c.startMs === o.startMs && c.endMs === o.endMs));
}

export function effectSpecs(v: IntroVersion, style: Style, ctx: { projectName: string; tagline?: string } = { projectName: "" }): EffectSpec[] {
  const built = v.built;
  if (!built) return [];
  const out: EffectSpec[] = [];
  for (const s of built.slots) {
    if (!sketchOf(v, s) || !s.src) continue;
    const body = { kind: "sketch" as const, slotId: s.id, startMs: s.startMs, endMs: s.endMs, mediaKey: s.src.mediaKey, inMs: s.src.inMs, outMs: s.src.outMs, speed: s.speed, intensity: intensityOf(v, s) };
    out.push({ ...body, hash: fxHash(body) });
  }
  for (const s of built.slots) {
    if (!v.fx?.slots?.[s.id]?.behind || !s.src) continue;
    const b = behindCard(v, s.id, ctx);
    if (!b) continue;
    // Only the part of the shot the card covers (in the recording's time, so slow motion stays in step).
    const startMs = Math.max(s.startMs, b.card.startMs);
    const endMs = Math.min(s.endMs, b.card.endMs);
    if (endMs - startMs < 200) continue;
    const inMs = Math.round(s.src.inMs + (startMs - s.startMs) * s.speed);
    const outMs = Math.min(s.src.outMs, Math.round(inMs + (endMs - startMs) * s.speed));
    const body = { kind: "behind" as const, slotId: s.id, startMs, endMs, mediaKey: s.src.mediaKey, inMs, outMs, speed: s.speed, card: b.index, face: b.face };
    out.push({ ...body, hash: fxHash(body) });
  }
  const comic = comicOn(v, style) ? comicFrames(built) : null;
  if (comic) {
    const stickers = (v.fx?.stickers ?? []).map((x) => x.trim().toLocaleUpperCase()).filter(Boolean).slice(0, 3);
    const body = { kind: "comic" as const, ...comic, stickers };
    out.push({ ...body, hash: fxHash(body) });
  }
  return out;
}

// ------------------------------------------------------------------ colour moods

export type Mood = "blue" | "magenta" | "gold" | "natural" | "mono";
export const MOOD_NAME: Record<Mood, string> = { blue: "Night Blue", magenta: "Neon Magenta", gold: "Gold Hour", natural: "Natural", mono: "Mono" };

/** The mood a slot's grade asks for ("auto" follows the shot's own colour family). */
export function moodOf(grade: Grade, family: Slot["family"]): Mood {
  const g = grade === "auto" ? family : grade;
  if (g === "blue" || g === "magenta" || g === "gold" || g === "mono") return g;
  return "natural";
}

/** The grade as maths: per-channel shadows lift and highlights gain, then saturation (like the render's FFmpeg grade). */
const MOOD_MATH: Record<Mood, { lift: [number, number, number]; gain: [number, number, number]; sat: number }> = {
  blue: { lift: [0, 0.01, 0.06], gain: [0.96, 1, 1.06], sat: 1.1 },
  magenta: { lift: [0.04, 0, 0.05], gain: [1.05, 0.97, 1.05], sat: 1.15 },
  gold: { lift: [0.02, 0.01, -0.02], gain: [1.06, 1.02, 0.92], sat: 1.1 },
  natural: { lift: [0, 0, 0], gain: [1, 1, 1], sat: 1.04 },
  mono: { lift: [0, 0, 0], gain: [1.05, 1.05, 1.05], sat: 0 },
};

export function gradeRgb(m: Mood, r: number, g: number, b: number): [number, number, number] {
  const k = MOOD_MATH[m];
  const ch = [r, g, b].map((x, i) => k.lift[i]! * (1 - x) + x * k.gain[i]!);
  const y = 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  return ch.map((x) => Math.max(0, Math.min(1, y + (x - y) * k.sat))) as [number, number, number];
}

/** A standard .cube 3D LUT (Adobe/Resolve format: red changes fastest). */
export function cubeLut(m: Mood, size = 17): string {
  const lines = [`TITLE "Eclipse Slash ${MOOD_NAME[m]}"`, `LUT_3D_SIZE ${size}`, "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"];
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const o = gradeRgb(m, r / (size - 1), g / (size - 1), b / (size - 1));
        lines.push(o.map((x) => x.toFixed(6)).join(" "));
      }
  return lines.join("\n") + "\n";
}

/** Which moods the intro uses, with the time ranges they cover (for the LUT markers). */
export function moodsUsed(built: Assembly): { mood: Mood; ranges: [number, number][] }[] {
  const by = new Map<Mood, [number, number][]>();
  for (const s of built.slots) {
    if (!s.src) continue;
    const m = moodOf(s.grade, s.family);
    const r = by.get(m) ?? [];
    const last = r[r.length - 1];
    if (last && Math.abs(last[1] - s.startMs) < 1) last[1] = s.endMs;
    else r.push([s.startMs, s.endMs]);
    by.set(m, r);
  }
  return [...by.entries()].map(([mood, ranges]) => ({ mood, ranges }));
}
