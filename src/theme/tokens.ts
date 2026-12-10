/**
 * Eclipse Slash design tokens: the ONLY place colours live (scripts/check-tokens.mjs fails the build on a colour
 * anywhere else in src/). tokens.css mirrors these for the DOM; the canvas timeline and inline SVG read them here.
 * A unit test keeps the two files in step and checks every text/background pair against WCAG AA.
 */
export const T = {
  bg: "#000000",
  panelRaised: "#0A0A0A",
  surfaceHover: "#161616",
  surfaceActive: "#1F1F1F",
  hairline: "#1E1E1E",
  hairlineStrong: "#2C2C2C",
  tlBg: "#17181C",
  tlTrackAlt: "#1B1C21",
  tlHeader: "#111215",
  tlGrid: "#24262C",
  tlClip: "#22242A",
  tlClipOn: "#2A2D35",
  text: "#EDEDED",
  textMuted: "#A3A3A3",
  textFaint: "#6B6B6B",
  gold: "#FFB940",
  goldHover: "#FFC866",
  goldPressed: "#E09A22",
  onGold: "#000000",
  danger: "#FF3B4A",
  dangerText: "#FF8A93",
  ok: "#3DDC97",
  okText: "#B7F7CB",
  black: "#000000",
  white: "#FFFFFF",
  labelFight: "#FF6A3D",
  labelTalk: "#38D6F0",
  labelQuiet: "#A28DFF",
  labelDowntime: "#7A7F8A",
  labelDeadAir: "#686A73",
  labelUnsure: "#6F7074",
} as const;
export type Token = keyof typeof T;

/** The same colour with alpha `a` (0–1), for canvas fills and glows. */
export function alpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return `rgba(${n(0)},${n(2)},${n(4)},${Math.round(a * 1000) / 1000})`;
}

export const GLOW = alpha(T.gold, 0.35);

/** Fonts (bundled with @fontsource; no network). */
export const FONT = {
  display: '"Chakra Petch", "Inter", system-ui, sans-serif',
  ui: '"Inter", system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
} as const;
