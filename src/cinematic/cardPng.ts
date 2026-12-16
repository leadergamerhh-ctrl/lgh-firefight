/**
 * Story text → 1920×1080 PNG overlays for Premiere (§B6/§B9). `cardLayout` is pure (what to draw, where, in which
 * colour token); `renderCardPng` draws it on a canvas with the app's bundled fonts and returns PNG bytes. Cards over a
 * shot have a transparent background (alpha); cards on their own fill the frame (white for the time card, else
 * black). Animated looks (word reveal, glitch, slash, corona, ghost) are drawn frame by frame with `cardAt` (the same
 * timing as the live preview) and made into a MOV with alpha by the desktop app; the browser edition keeps the final
 * frame as a PNG plus a marker saying how it moves, so nothing is claimed that the file doesn't do.
 */
import type { Card } from "./assemble";
import type { CardFace } from "./cards";

export const CARD_W = 1920;
export const CARD_H = 1080;

/** A colour as a CSS token name (resolved at draw time, so the theme stays in src/theme/). */
type Tok = "--white" | "--black" | "--gold" | "--gold-glow" | "--cine-shade" | "--cine-paper" | "--cine-ink" | "--cine-neon-a" | "--cine-neon-b" | "--cine-split-a" | "--cine-split-b" | "--cine-glow";

export type DrawOp =
  | { op: "fill"; colour: Tok }
  | { op: "text"; text: string; x: number; y: number; size: number; weight: number; family: "display" | "ui"; colour: Tok | { from: Tok; to: Tok }; align: "left" | "center"; spacing: number; italic?: boolean; alpha?: number; rotate?: number; glow?: Tok; offset?: { dx: number; a: Tok; b: Tok }; /** Animation: each word's opacity (word reveal). */ words?: number[]; /** Animation: revealed from the centre outward (0..1). */ circle?: number }
  | { op: "slash"; x: number; y: number; w: number; h: number; colour: Tok; glow: Tok; /** Animation: how much of it has wiped in, left to right (0..1). */ clip?: number }
  | { op: "ring"; x: number; y: number; r: number; width: number; colour: Tok; glow: Tok }
  | { op: "star"; x: number; y: number; r: number; points: number; rotate: number; colour: Tok; edge: Tok };

/** What the card's animation does (for the marker next to the PNG). */
export function motionNote(face: CardFace): string | null {
  if (face.reveal) return "Words appear one by one over the first 60 % of the card";
  if (face.preset === "glitch") return "Colour-split shimmer";
  if (face.preset === "ghost") return "Fade in and out through the shot";
  if (face.preset === "slam") return "Gold slash wipes across left to right (0.5 s)";
  if (face.preset === "corona") return "Title revealed from the ring's centre outward (0.9 s)";
  return null;
}

/** Animated cards are drawn at this rate (a 60 fps sequence plays each frame twice). */
export const CARD_FPS = 30;
/** Every card fades in like the preview's (400 ms); the ghost title also fades out. */
const FADE_MS = 400;
const WORD_FADE_MS = 280;
const easeOut = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
const smooth = (x: number) => {
  const k = Math.min(1, Math.max(0, x));
  return k * k * (3 - 2 * k);
};

/** True when the card moves (so the desktop export draws it frame by frame instead of one PNG). */
export const cardAnimated = (face: CardFace) => motionNote(face) !== null;

/**
 * The card `tMs` into it (0 = its first frame), with the preview's timing: the whole card fades in over 400 ms, the
 * time card's words appear one by one over the first 60 % of the card, the slam's slash wipes in (520 ms), the corona
 * reveals from its centre (900 ms), the glitch flips its colour split every 0.8 s, the ghost also fades out.
 */
export function cardAt(ops: readonly DrawOp[], face: CardFace, tMs: number, durMs: number): { ops: DrawOp[]; alpha: number } {
  let alpha = smooth(tMs / FADE_MS);
  if (face.preset === "ghost") alpha = Math.min(alpha, smooth((durMs - tMs) / FADE_MS));
  const out = ops.map((o): DrawOp => {
    if (o.op === "slash") return { ...o, clip: easeOut(tMs / 520) };
    if (o.op !== "text") return o;
    if (face.reveal) {
      const words = o.text.split(/\s+/).filter(Boolean);
      const span = durMs * 0.6;
      return { ...o, words: words.map((_, i) => easeOut((tMs - (words.length > 1 ? (span * i) / (words.length - 1) : 0)) / WORD_FADE_MS)) };
    }
    if (face.preset === "corona") return { ...o, circle: easeOut(tMs / 900) };
    if (face.preset === "glitch" && o.offset) {
      const flip = Math.floor(tMs / 800) % 2 === 1;
      return { ...o, x: o.x + (flip ? o.offset.dx * 0.4 : 0), offset: flip ? { ...o.offset, dx: -o.offset.dx } : o.offset };
    }
    return o;
  });
  return { ops: out, alpha };
}

export function cardLayout(c: Pick<Card, "kind" | "slotId">, face: CardFace, W = CARD_W, H = CARD_H): DrawOp[] {
  const ops: DrawOp[] = [];
  const solo = c.slotId === null;
  if (!face.lines.length) return ops;
  const cx = W / 2;
  const u = W / 100; // 1 % of the width (the preview's cqw)
  switch (c.kind) {
    case "time":
      ops.push({ op: "fill", colour: "--cine-paper" });
      ops.push({ op: "text", text: face.lines.join(" "), x: cx, y: H / 2, size: 3.4 * u, weight: 600, family: "display", colour: "--cine-ink", align: "center", spacing: 0.22 });
      return ops;
    case "bumper":
      if (solo) ops.push({ op: "fill", colour: "--black" });
      ops.push({ op: "ring", x: cx, y: H / 2 - 3 * u, r: 5 * u, width: 0.5 * u, colour: "--gold", glow: "--gold-glow" });
      ops.push({ op: "text", text: face.lines[0]!, x: cx, y: H / 2 + 6 * u, size: 2.4 * u, weight: 700, family: "display", colour: "--white", align: "center", spacing: 0.3 });
      return ops;
    case "recap":
      if (solo) ops.push({ op: "fill", colour: "--black" });
      ops.push({ op: "text", text: face.lines[0]!, x: cx, y: H / 2 - 3 * u, size: 1.6 * u, weight: 600, family: "display", colour: "--white", align: "center", spacing: 0.18 });
      if (face.lines[1]) ops.push({ op: "text", text: face.lines[1], x: cx, y: H / 2 + 2.5 * u, size: 4 * u, weight: 700, family: "display", colour: "--white", align: "center", spacing: 0.08 });
      return ops;
    case "end":
      if (solo) ops.push({ op: "fill", colour: "--black" });
      ops.push({ op: "text", text: face.lines[0]!, x: cx, y: H / 2, size: 2 * u, weight: 600, family: "display", colour: "--white", align: "center", spacing: 0.18 });
      return ops;
    case "location": {
      if (solo) ops.push({ op: "fill", colour: "--black" });
      const text = face.lines[0]!;
      if (face.preset === "ghost") ops.push({ op: "text", text, x: cx, y: H / 2, size: 12 * u, weight: 700, family: "display", colour: "--white", align: "center", spacing: 0.04, alpha: 0.22 });
      else if (face.preset === "clean") ops.push({ op: "text", text, x: 7 * u, y: H * 0.86, size: 3.2 * u, weight: 300, family: "ui", colour: "--white", align: "left", spacing: 0.6 });
      else ops.push({ op: "text", text, x: 7 * u, y: H * 0.86, size: 5.2 * u, weight: 700, family: "display", colour: "--white", align: "left", spacing: 0.18, offset: { dx: 0.25 * u, a: "--cine-split-a", b: "--cine-split-b" } });
      return ops;
    }
    case "title": {
      if (solo) ops.push({ op: "fill", colour: "--black" });
      const big = 8 * u;
      const two = face.lines.length > 1;
      const y1 = two ? H / 2 - 1.5 * u : H / 2;
      const colour = face.preset === "neon" ? { from: "--cine-neon-a" as Tok, to: "--cine-neon-b" as Tok } : ("--white" as Tok);
      if (face.preset === "corona") ops.push({ op: "ring", x: cx, y: H / 2, r: 15 * u, width: 0.5 * u, colour: "--gold", glow: "--gold-glow" });
      ops.push({ op: "text", text: face.lines[0]!, x: cx, y: y1, size: big, weight: 700, family: "display", colour, align: "center", spacing: 0.04, italic: face.preset === "slam", glow: face.preset === "neon" ? "--cine-glow" : undefined });
      if (two) ops.push({ op: "text", text: face.lines[1]!, x: cx, y: y1 + 7.5 * u, size: big * 0.62, weight: 700, family: "display", colour, align: "center", spacing: 0.3, italic: face.preset === "slam", glow: face.preset === "neon" ? "--cine-glow" : undefined });
      if (face.preset === "slam") ops.push({ op: "slash", x: cx - 34 * u, y: y1 + 0.5 * u, w: 68 * u, h: 0.6 * u, colour: "--gold", glow: "--gold-glow" });
      return ops;
    }
  }
}

/** One caption as a transparent 1920×1080 overlay (Briefing: bold italic white with a shadow; Whisper: small, faint). */
export function captionLayout(text: string, preset: "briefing" | "whisper", y?: number, size = 1, W = CARD_W, H = CARD_H): DrawOp[] {
  const u = W / 100;
  const whisper = preset === "whisper";
  return [{ op: "text", text, x: W / 2, y: (y ?? (whisper ? 0.88 : 0.78)) * H, size: (whisper ? 1.8 : 3.2) * size * u, weight: whisper ? 400 : 800, family: "ui", colour: "--white", align: "center", spacing: whisper ? 0.04 : 0, italic: !whisper, alpha: whisper ? 0.6 : 1, glow: whisper ? undefined : "--cine-shade" }];
}

/** Hayden's comic sticker words (up to 3), as starbursts placed round the page; empty → nothing. */
export function stickerLayout(words: readonly string[], W = CARD_W, H = CARD_H): DrawOp[] {
  const u = W / 100;
  const spots = [
    { x: 0.2, y: 0.24, r: -8 },
    { x: 0.8, y: 0.7, r: 7 },
    { x: 0.74, y: 0.2, r: -4 },
  ];
  return words.slice(0, 3).flatMap((w, i) => {
    const s = spots[i]!;
    const size = Math.min(6 * u, (26 * u) / Math.max(3, w.length));
    return [
      { op: "star" as const, x: s.x * W, y: s.y * H, r: Math.max(7 * u, size * w.length * 0.42), points: 12, rotate: s.r, colour: "--gold" as Tok, edge: "--black" as Tok },
      { op: "text" as const, text: w, x: s.x * W, y: s.y * H, size, weight: 700, family: "display" as const, colour: "--black" as Tok, align: "center" as const, spacing: 0.02, italic: true, rotate: s.r },
    ];
  });
}

const FAMILY = { display: '"Chakra Petch", "Inter", sans-serif', ui: '"Inter", sans-serif' };

/** Draws the layout and returns PNG bytes (browser only). */
export async function renderCardPng(ops: DrawOp[], W = CARD_W, H = CARD_H, alpha = 1): Promise<Uint8Array> {
  const css = getComputedStyle(document.documentElement);
  const col = (t: Tok) => css.getPropertyValue(t).trim() || "white";
  await Promise.all(
    ops.flatMap((o) => (o.op === "text" ? [document.fonts.load(`${o.italic ? "italic " : ""}${o.weight} ${Math.round(o.size)}px ${FAMILY[o.family]}`, o.text).catch(() => [])] : [])),
  );
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  for (const o of ops) {
    g.save();
    g.globalAlpha = alpha;
    if (o.op === "fill") {
      g.fillStyle = col(o.colour);
      g.fillRect(0, 0, W, H);
    } else if (o.op === "ring") {
      g.shadowColor = col(o.glow);
      g.shadowBlur = o.r * 0.3;
      g.strokeStyle = col(o.colour);
      g.lineWidth = o.width;
      g.beginPath();
      g.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      g.stroke();
    } else if (o.op === "star") {
      g.translate(o.x, o.y);
      g.rotate((o.rotate * Math.PI) / 180);
      g.beginPath();
      for (let i = 0; i < o.points * 2; i++) {
        const a = (i * Math.PI) / o.points;
        const r = i % 2 ? o.r * 0.72 : o.r;
        g.lineTo(Math.cos(a) * r * 1.35, Math.sin(a) * r * 0.8);
      }
      g.closePath();
      g.fillStyle = col(o.colour);
      g.fill();
      g.lineWidth = o.r * 0.06;
      g.strokeStyle = col(o.edge);
      g.stroke();
    } else if (o.op === "slash") {
      g.shadowColor = col(o.glow);
      g.shadowBlur = o.h * 3;
      g.fillStyle = col(o.colour);
      g.translate(o.x + o.w / 2, o.y);
      g.transform(1, Math.tan((-6 * Math.PI) / 180), 0, 1, 0, 0);
      g.fillRect(-o.w / 2, -o.h / 2, o.w * (o.clip ?? 1), o.h);
    } else {
      g.font = `${o.italic ? "italic " : ""}${o.weight} ${o.size}px ${FAMILY[o.family]}`;
      (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${o.spacing * o.size}px`;
      g.textAlign = o.align;
      g.textBaseline = "middle";
      g.globalAlpha = (o.alpha ?? 1) * alpha;
      if (o.rotate) {
        g.translate(o.x, o.y);
        g.rotate((o.rotate * Math.PI) / 180);
        g.translate(-o.x, -o.y);
      }
      const w = g.measureText(o.text).width;
      const left = o.align === "center" ? o.x - w / 2 : o.x;
      if (o.circle !== undefined) {
        // The corona's reveal: a circle from the text's centre (80 % of the box's half-diagonal at the end, as in CSS).
        g.beginPath();
        g.arc(left + w / 2, o.y, Math.max(0.01, o.circle * 0.8 * Math.hypot(w, o.size * 1.6)), 0, Math.PI * 2);
        g.clip();
      }
      if (typeof o.colour === "string") g.fillStyle = col(o.colour);
      else {
        const gr = g.createLinearGradient(left, 0, left + w, 0);
        gr.addColorStop(0, col(o.colour.from));
        gr.addColorStop(1, col(o.colour.to));
        g.fillStyle = gr;
      }
      if (o.offset) {
        const main = g.fillStyle;
        g.fillStyle = col(o.offset.a);
        g.fillText(o.text, o.x + o.offset.dx, o.y);
        g.fillStyle = col(o.offset.b);
        g.fillText(o.text, o.x - o.offset.dx, o.y);
        g.fillStyle = main;
      }
      if (o.glow) {
        g.shadowColor = col(o.glow);
        g.shadowBlur = o.size * 0.15;
      }
      if (o.words) {
        // Word by word, each at its own opacity, laid out exactly where the whole line sits.
        g.textAlign = "left";
        const parts = o.text.split(/\s+/).filter(Boolean);
        const base = g.globalAlpha;
        parts.forEach((wd, i) => {
          const a = o.words![i] ?? 1;
          if (a <= 0) return;
          g.globalAlpha = base * a;
          g.fillText(wd, left + g.measureText(parts.slice(0, i).join(" ") + (i ? " " : "")).width, o.y);
        });
        g.globalAlpha = base;
      } else g.fillText(o.text, o.x, o.y);
    }
    g.restore();
  }
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, "image/png"));
  if (!blob) throw new Error("The card couldn't be drawn.");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Letterbox bar height for a 2.39:1 picture inside a W×H frame. */
export const letterboxBar = (W = CARD_W, H = CARD_H) => Math.max(0, Math.round((H - W / 2.39) / 2));

/** The style's look as one overlay: 2.39:1 letterbox bars and a vignette (black, transparent in the middle). */
export async function renderLookPng(letterbox: boolean, vignette: number, W = CARD_W, H = CARD_H): Promise<Uint8Array> {
  const css = getComputedStyle(document.documentElement);
  const black = css.getPropertyValue("--black").trim() || "black";
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  if (vignette > 0) {
    const gr = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2);
    gr.addColorStop(0, "transparent");
    gr.addColorStop(1, black);
    g.globalAlpha = Math.min(1, vignette);
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
  }
  if (letterbox) {
    const b = letterboxBar(W, H);
    g.fillStyle = black;
    g.fillRect(0, 0, W, b);
    g.fillRect(0, H - b, W, b);
  }
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, "image/png"));
  if (!blob) throw new Error("The look overlay couldn't be drawn.");
  return new Uint8Array(await blob.arrayBuffer());
}
