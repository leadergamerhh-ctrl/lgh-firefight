/**
 * Story text (§B6): what each card says. Hayden types every word; nothing is guessed. The bumper defaults to the
 * channel name ("LGH STUDIOS"), the episode title to the project's own name. A card with no text yet is shown as a
 * hint in the preview and exported as a marker, never filled with made-up words.
 */
import type { Card } from "./assemble";
import type { CardKind } from "./styles";
import type { IntroVersion } from "./types";

export type TitlePreset = "slam" | "neon" | "corona";
export type PlacePreset = "glitch" | "clean" | "ghost";
export const TITLE_PRESETS: { id: TitlePreset; name: string; blurb: string }[] = [
  { id: "slam", name: "Eclipse Slam", blurb: "Heavy caps with a gold slash wipe" },
  { id: "neon", name: "Neon", blurb: "Gradient fill with a soft outer glow" },
  { id: "corona", name: "Corona", blurb: "Revealed from behind a gold eclipse ring" },
];
export const PLACE_PRESETS: { id: PlacePreset; name: string; blurb: string }[] = [
  { id: "glitch", name: "Glitch", blurb: "Colour-split shimmer, then fades" },
  { id: "clean", name: "Clean", blurb: "Thin, wide-spaced letters" },
  { id: "ghost", name: "Ghost", blurb: "Large and faint, fades through" },
];

/** Suggestions only (Hayden picks or types his own). */
export const TIME_SUGGESTIONS = ["ONE WEEK LATER", "THE NEXT DAY", "THAT NIGHT…", "MEANWHILE…", "ONE HOUR LATER"];
export const DEFAULT_TAGLINE = "LGH STUDIOS";

/** Everything Hayden typed for one intro version. Location names are per act (the style's act index). */
export interface IntroText {
  recap?: string;
  time?: string;
  places?: Record<string, string>;
  /** Two lines; the second may be empty. */
  title?: [string, string];
  titlePreset?: TitlePreset;
  placePreset?: PlacePreset;
  end?: string;
}

export interface CardFace {
  kind: CardKind;
  /** The lines as shown (already upper-cased where the look calls for it). Empty: no text yet. */
  lines: string[];
  preset: TitlePreset | PlacePreset | "plain";
  /** What to type, when there is no text yet. */
  hint: string;
  /** Words revealed one by one (the time card). */
  reveal: boolean;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const up = (s: string) => s.toLocaleUpperCase();

export function cardFace(c: Pick<Card, "kind" | "act">, v: Pick<IntroVersion, "text">, ctx: { projectName: string; tagline?: string }): CardFace {
  const t = v.text ?? {};
  switch (c.kind) {
    case "bumper":
      return { kind: c.kind, lines: [up(clean(ctx.tagline) || DEFAULT_TAGLINE)], preset: "plain", hint: "", reveal: false };
    case "recap": {
      const r = clean(t.recap);
      return { kind: c.kind, lines: r ? ["PREVIOUSLY IN", up(r)] : [], preset: "plain", hint: "Type the previous episode's title", reveal: false };
    }
    case "time": {
      const s = clean(t.time);
      return { kind: c.kind, lines: s ? [up(s)] : [], preset: "plain", hint: "Type the time card (e.g. ONE WEEK LATER)", reveal: true };
    }
    case "location": {
      const s = clean(t.places?.[String(c.act)]);
      return { kind: c.kind, lines: s ? [up(s)] : [], preset: t.placePreset ?? "glitch", hint: "Type the place name", reveal: false };
    }
    case "title": {
      const typed = (t.title ?? ["", ""]).map(clean).filter(Boolean);
      const lines = typed.length ? typed : clean(ctx.projectName) ? [clean(ctx.projectName)] : [];
      return { kind: c.kind, lines: lines.map(up), preset: t.titlePreset ?? "slam", hint: "Type the episode title", reveal: false };
    }
    case "end":
      return { kind: c.kind, lines: clean(t.end) ? [clean(t.end)] : [], preset: "plain", hint: "Optional: a line for the end card", reveal: false };
  }
}

/** When each word of a revealed card appears (intro ms): spread over the first 60 % of the card, one per word. */
export function revealTimes(text: string, startMs: number, endMs: number): { word: string; atMs: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const span = Math.max(0, endMs - startMs) * 0.6;
  return words.map((word, i) => ({ word, atMs: Math.round(startMs + (words.length > 1 ? (span * i) / (words.length - 1) : 0)) }));
}

/** Adds a typed place to the project's remembered list (case-insensitive, most recent first, at most 30). */
export function rememberPlace(list: readonly string[] | undefined, place: string): string[] {
  const p = clean(place);
  const rest = (list ?? []).filter((x) => x.toLocaleLowerCase() !== p.toLocaleLowerCase());
  return p ? [p, ...rest].slice(0, 30) : [...rest];
}
