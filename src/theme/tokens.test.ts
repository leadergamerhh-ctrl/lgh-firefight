/** The theme stays in one place, the CSS and TS copies agree, and every text/background pair passes WCAG AA. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { T, alpha, type Token } from "./tokens";
import { LABEL_INFO } from "../core/types";

const css = readFileSync("src/theme/tokens.css", "utf8");
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()).replace("label-dead-air", "label-deadair");

function lum(hex: string) {
  const h = hex.replace("#", "");
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
export function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("Eclipse tokens", () => {
  it("tokens.css and tokens.ts hold the same colours", () => {
    for (const k of Object.keys(T) as Token[]) {
      const m = css.match(new RegExp(`--${kebab(k)}:\\s*(#[0-9a-fA-F]{6})`));
      expect(m, `--${kebab(k)} missing from tokens.css`).not.toBeNull();
      expect(m![1]!.toLowerCase(), k).toBe(T[k].toLowerCase());
    }
  });

  it("the spec's fixed values", () => {
    expect(T.bg).toBe("#000000");
    expect(T.gold).toBe("#FFB940");
    expect(T.tlBg).toBe("#17181C");
    expect(alpha(T.gold, 0.35)).toBe("rgba(255,185,64,0.35)");
  });

  // Text (4.5:1, AA) on every surface the UI puts it on.
  const TEXT: [Token, Token][] = [];
  for (const fg of ["text", "textMuted", "gold", "dangerText", "ok", "okText"] as Token[])
    for (const bg of ["bg", "panelRaised", "surfaceHover", "surfaceActive", "tlBg", "tlTrackAlt", "tlHeader", "tlClip"] as Token[]) TEXT.push([fg, bg]);
  TEXT.push(["onGold", "gold"], ["onGold", "goldHover"], ["onGold", "goldPressed"], ["text", "tlClipOn"], ["textMuted", "tlClipOn"]);
  it.each(TEXT)("text %s on %s ≥ 4.5:1", (fg, bg) => {
    expect(contrast(T[fg], T[bg])).toBeGreaterThanOrEqual(4.5);
  });

  // Large shapes and UI marks (3:1): the playhead, focus ring, danger marks and every timeline label colour.
  const SHAPES: [string, string, string][] = [
    ["gold", T.gold, T.tlBg],
    ["gold focus ring", T.gold, T.bg],
    ["danger", T.danger, T.bg],
    ["danger on graphite", T.danger, T.tlBg],
    ["ok", T.ok, T.bg],
    ...Object.values(LABEL_INFO).map((l) => [`label ${l.name}`, l.color, T.tlBg] as [string, string, string]),
  ];
  it.each(SHAPES)("%s ≥ 3:1", (_n, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it("faint text is decorative only: it never meets AA, so no text style may use it", () => {
    expect(contrast(T.textFaint, T.bg)).toBeLessThan(4.5);
    const styles = ["app", "editor", "callout", "tracks"].map((f) => readFileSync(`src/styles/${f}.css`, "utf8")).join("\n");
    expect(styles).not.toMatch(/(?<!-)color:\s*var\(--text-faint\)/);
  });
});
