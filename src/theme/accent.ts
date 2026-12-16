/**
 * The accent colour Hayden picks (Settings → Look). Corona Gold stays the default; a pick recolours the app live:
 * the DOM through the --gold variables, the canvas timeline and SVG through `LIVE`. Colours live here (src/theme/),
 * so the token lint stays green.
 */
import { T } from "./tokens";

/** Eight ready-made accents (the first is the app's own). */
export const ACCENT_PRESETS: { name: string; hex: string }[] = [
  { name: "Corona Gold", hex: "#FFB940" },
  { name: "Drop Orange", hex: "#FF6A1F" },
  { name: "Ember Red", hex: "#FF4D5E" },
  { name: "Neon Pink", hex: "#FF5FB4" },
  { name: "Ultraviolet", hex: "#A98BFF" },
  { name: "Ice Blue", hex: "#4FC3FF" },
  { name: "Toxic Green", hex: "#4CEB8A" },
  { name: "Silver", hex: "#D6D9E0" },
];

/** What the canvas timeline and inline SVG draw with (mutated by `applyAccent`). */
export const LIVE = { gold: T.gold as string, goldHover: T.goldHover as string, goldPressed: T.goldPressed as string, onGold: T.onGold as string };

const rgb = (hex: string) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const toHex = (c: number[]) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();

/** Relative luminance (WCAG 2.x). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio between two colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

const mix = (hex: string, to: number[], k: number) => toHex(rgb(hex).map((v, i) => v + (to[i]! - v) * k));

/** The accent's hover, pressed and text-on-accent colours. */
export function accentSet(hex: string) {
  const on = contrastRatio(hex, "#000000") >= contrastRatio(hex, "#FFFFFF") ? "#000000" : "#FFFFFF";
  return { gold: hex.toUpperCase(), goldHover: mix(hex, [255, 255, 255], 0.2), goldPressed: mix(hex, [0, 0, 0], 0.14), onGold: on };
}

/**
 * How readable the accent is where the app uses it: as text and marks on the black panels (needs 4.5:1 for text,
 * 3:1 for marks), and as a button with its own text on it. Returns plain-English warnings, empty when it's fine.
 */
export function accentWarnings(hex: string): string[] {
  const w: string[] = [];
  const onBlack = contrastRatio(hex, T.bg);
  const onTimeline = contrastRatio(hex, T.tlBg);
  if (onBlack < 3) w.push(`Too dark to see on the black panels (${onBlack.toFixed(1)}:1; marks need 3:1).`);
  else if (onBlack < 4.5) w.push(`Fine for marks, but text in this colour is hard to read on black (${onBlack.toFixed(1)}:1; text needs 4.5:1).`);
  if (onTimeline < 3 && onBlack >= 3) w.push(`The playhead will be hard to see on the timeline (${onTimeline.toFixed(1)}:1).`);
  const s = accentSet(hex);
  if (contrastRatio(hex, s.onGold) < 4.5) w.push("Button labels on this colour are hard to read.");
  return w;
}

/** Applies the accent (null: back to Corona Gold) to the page and to `LIVE`. */
export function applyAccent(hex: string | null, root: HTMLElement | null = typeof document !== "undefined" ? document.documentElement : null) {
  const s = hex ? accentSet(hex) : { gold: T.gold, goldHover: T.goldHover, goldPressed: T.goldPressed, onGold: T.onGold };
  Object.assign(LIVE, s);
  if (!root) return;
  const vars: [string, string][] = [
    ["--gold", s.gold],
    ["--gold-hover", s.goldHover],
    ["--gold-pressed", s.goldPressed],
    ["--on-gold", s.onGold],
    ["--gold-glow", `rgba(${rgb(s.gold).join(", ")}, 0.35)`],
  ];
  for (const [k, v] of vars) {
    if (hex) root.style.setProperty(k, v);
    else root.style.removeProperty(k);
  }
}
