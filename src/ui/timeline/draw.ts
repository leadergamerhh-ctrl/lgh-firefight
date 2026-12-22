/**
 * Draws the whole timeline on one canvas: ruler with markers and in/out, V1 clips (label colour, filmstrip,
 * chips for AUTO / locked / ★ / later, red hatching on suggested cuts, ⚠ on unsafe edges, tag dots), one audio
 * lane per timeline track (every OBS track, any number: waveform, shot ticks on Game, voice on Mic/Party), Hayden's
 * own audio clips on his tracks, the playhead and the overview strip. V1 stays pinned; the audio tracks scroll.
 * Only the visible clips are drawn, so a 1,000-clip timeline stays at 60 fps.
 */
import { FRAME_MS, LABEL_INFO } from "../../core/types";
import { alpha, T } from "../../theme/tokens";
import { LIVE } from "../../theme/accent";
import { f2ms, timecode, type AudioClip, type Clip, type Media, type Placed, type Project } from "../../edit/model";
import { audible, roleOf, streamOn } from "../../tracks/trackTable";
import { peakAt, wave } from "./waves";
import { suggestion } from "../../edit/ops";
import type { MediaRt } from "../../state/store";
import { backend } from "../../backend";
import { sheetFile } from "../thumbs";
import { FX_MS, type Fx } from "../fx";
import { cueMarks } from "../../sfxboard/queue";
import { drawElims } from "./elimMarks";
import type { PlacedElim } from "../../musicboard/elims/ops";
import { drawDropLine, drawPin, drawSfxLane, type SfxDraw } from "./sfxLane";
import { firstVisible, frameOf, rows, rulerStep, xOf, type Geo, type Lane, type Rows } from "./geometry";

export interface DrawState {
  p: Project;
  L: Placed[];
  media: Record<string, MediaRt>;
  sel: Set<string>;
  frame: number;
  inF: number | null;
  outF: number | null;
  hoverId: string | null;
  drag: { kind: "move"; id: string; x: number; to: number } | { kind: "trim"; id: string; side: "in" | "out"; delta: number } | null;
  fx: Fx[];
  now: number;
  reduceMotion: boolean;
  /** Settings → Look: pictures and label text inside clips (both on unless turned off). */
  clipThumbs?: boolean;
  clipText?: boolean;
  tool: "select" | "razor";
  mouseX: number | null;
  /** §7 filter: clips this returns false for are dimmed. */
  keep?: ((c: Clip) => boolean) | null;
  /** Selected audio clips on Hayden's own tracks. */
  aSel?: Set<string>;
  /** An audio clip being moved/trimmed: live offset in sequence frames. */
  aDrag?: { id: string; kind: "move" | "in" | "out"; df: number; toTrack: string | null } | null;
  /** 2.6 the SFX lane's blocks and state (absent when the lane isn't shown). */
  sfx?: SfxDraw | null;
  /** 2.6 the drop line and the clip under it while a sound is dragged (drawn even with the SFX lane hidden). */
  sfxDrop?: Pick<SfxDraw, "line" | "hiClip"> | null;
  /** 2.6: the spot pin (Picks for this spot), with its time label. */
  sfxPin?: { f: number; label: string } | null;
  /** 2.9: elim crosshairs (his and the possible ones), and the one being dragged. */
  elims?: readonly PlacedElim[];
  elimDrag?: { id: string; df: number } | null;
}

/** Opacity for the clip being drawn (dimmed when the filter doesn't match it). */
let A = 1;

const C = {
  bg: T.tlBg,
  lane: T.tlBg,
  laneAlt: T.tlTrackAlt,
  line: T.tlGrid,
  text: T.text,
  dim: T.textMuted,
  faint: T.textMuted,
  get orange() {
    return LIVE.gold;
  },
  get gold() {
    return LIVE.gold;
  },
  get violet() {
    return LIVE.gold;
  },
  cyan: T.labelTalk,
  red: T.danger,
};

let hatch: CanvasPattern | null = null;
function hatchPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (hatch) return hatch;
  const c = document.createElement("canvas");
  c.width = c.height = 10;
  const x = c.getContext("2d");
  if (!x) return null;
  x.strokeStyle = alpha(T.danger, 0.55);
  x.lineWidth = 2.5;
  x.beginPath();
  x.moveTo(-2, 12);
  x.lineTo(12, -2);
  x.moveTo(8, 12);
  x.lineTo(12, 8);
  x.moveTo(-2, 2);
  x.lineTo(2, -2);
  x.stroke();
  hatch = ctx.createPattern(c, "repeat");
  return hatch;
}

/**
 * Filmstrip sheets, decoded off the main thread (createImageBitmap) before they are ever drawn, so a sheet scrolling
 * into view never stalls a frame with a synchronous JPEG decode. At most 400 are kept; evicted bitmaps are freed.
 */
const sheets = new Map<string, { bmp: ImageBitmap | null }>();
let onImage: (() => void) | null = null;
export const setImageListener = (f: () => void) => (onImage = f);
function sheet(key: string, n: number): ImageBitmap | null {
  const url = backend.cacheUrl(key, sheetFile(n));
  let e = sheets.get(url);
  if (!e) {
    const entry: { bmp: ImageBitmap | null } = { bmp: null };
    e = entry;
    const im = new Image();
    im.decoding = "async";
    im.onload = () =>
      void createImageBitmap(im)
        .then((b) => {
          if (sheets.get(url) === entry) {
            entry.bmp = b;
            onImage?.();
          } else b.close();
        })
        .catch(() => {});
    im.src = url;
    sheets.set(url, entry);
    if (sheets.size > 400) {
      const [k, old] = sheets.entries().next().value!;
      old.bmp?.close();
      sheets.delete(k);
    }
  }
  return e.bmp;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function chip(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, fg: string, bg: string, s: number): number {
  ctx.font = `700 ${Math.round(9 * s)}px "JetBrains Mono", monospace`;
  const w = ctx.measureText(text).width + 8 * s;
  rr(ctx, x, y, w, 13 * s, 3);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 4 * s, y + 6.8 * s);
  return w;
}

/** Where each clip is drawn this frame (start frame, possibly mid-ripple). */
function animatedStart(st: DrawState, x: Placed): number {
  if (st.reduceMotion || x.item.kind !== "clip") return x.start;
  for (const f of st.fx) {
    if (f.kind !== "ripple") continue;
    const t = (st.now - f.at) / FX_MS.ripple;
    if (t >= 1) continue;
    const from = f.from.get(x.item.clip.id);
    if (from === undefined || from === x.start) continue;
    return from + (x.start - from) * ease(t);
  }
  return x.start;
}

export function draw(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState) {
  const s = g.scale;
  const R = rows(g, st.p.tracks ?? []);
  const W = g.width;
  ctx.clearRect(0, 0, W, g.height);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, g.height);
  loud = audible(st.p.tracks ?? []);

  // Lanes
  ctx.fillStyle = C.lane;
  ctx.fillRect(g.head, R.v1, W - g.head, g.v1);
  for (const l of R.lanes) {
    const y0 = Math.max(l.y, R.a1);
    const y1 = Math.min(l.y + l.h, R.areaBottom);
    if (y1 <= y0) continue;
    ctx.fillStyle = !l.t.include ? T.tlHeader : l.i % 2 ? T.tlTrackAlt : T.tlBg;
    ctx.fillRect(g.head, y0, W - g.head, y1 - y0);
  }

  const total = st.L.length ? st.L[st.L.length - 1]!.end : 0;
  const f0 = frameOf(g, g.head);
  const f1 = frameOf(g, W) + 1;

  // In/out range
  if (st.inF !== null || st.outF !== null) {
    const a = xOf(g, st.inF ?? 0);
    const b = xOf(g, st.outF ?? total);
    ctx.fillStyle = alpha(LIVE.gold, 0.08);
    ctx.fillRect(Math.max(g.head, a), 0, Math.max(0, b - Math.max(g.head, a)), R.bottom);
    ctx.fillStyle = LIVE.gold;
    if (st.inF !== null && a >= g.head) ctx.fillRect(Math.round(a), 0, 1, R.bottom);
    if (st.outF !== null && b >= g.head) ctx.fillRect(Math.round(b) - 1, 0, 1, R.bottom);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(g.head, 0, W - g.head, g.height);
  ctx.clip();

  const mediaBy = new Map(st.p.media.map((m) => [m.key, m]));
  const start = Math.max(0, firstVisible(st.L, f0) - 2);
  const hp = hatchPattern(ctx);
  for (let i = start; i < st.L.length; i++) {
    const x = st.L[i]!;
    if (x.start > f1 + 2000) break;
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    const m = mediaBy.get(c.mediaKey);
    const sf = animatedStart(st, x);
    let len = x.end - x.start;
    if (st.drag?.kind === "trim" && st.drag.id === c.id) {
      if (st.drag.side === "out") len = Math.max(1, len + st.drag.delta);
      else len = Math.max(1, len - st.drag.delta);
    }
    let xa = xOf(g, sf);
    let xb = xOf(g, sf + len);
    if (st.drag?.kind === "move" && st.drag.id === c.id) {
      xa += st.drag.x;
      xb += st.drag.x;
    }
    if (xb < g.head - 2 || xa > W + 2) continue;
    A = st.keep && !st.keep(c) ? 0.22 : 1;
    ctx.globalAlpha = A;
    drawClip(ctx, g, st, c, m, xa, xb, R, hp);
    ctx.globalAlpha = 1;
    A = 1;
  }

  flushTiny(ctx);
  drawFree(ctx, g, st, R);
  drawCueMarks(ctx, g, st, R.v1, f0, f1);
  if (R.sfx && st.sfx) drawSfxLane(ctx, g, R, st.sfx, f0, f1, hp);
  if (st.sfxDrop) drawDropLine(ctx, g, R, st.sfxDrop);
  if (st.sfxPin) drawPin(ctx, g, R, st.sfxPin.f, st.sfxPin.label);

  // Drop indicator while moving
  if (st.drag?.kind === "move") {
    const to = st.L[st.drag.to];
    const fx0 = to ? to.start : total;
    const dx = xOf(g, fx0);
    ctx.fillStyle = C.cyan;
    ctx.fillRect(dx - 1.5, R.v1 - 4, 3, R.bottom - R.v1 + 4);
  }

  // Micro-feedback: slice flash and gold pulses
  for (const f of st.fx) {
    const t = (st.now - f.at) / (f.kind === "slice" ? FX_MS.slice : f.kind === "pulse" ? FX_MS.pulse : FX_MS.ripple);
    if (t >= 1) continue;
    if (f.kind === "slice" && !st.reduceMotion) {
      // Razor spark: one thin gold slash through the cut point that flickers out (Eclipse Slash §4.5).
      const x = xOf(g, f.frame);
      const k = 1 - t;
      const top = R.v1 - 8;
      const bot = R.v1 + g.v1 + 8;
      const lean = (bot - top) * 0.36;
      ctx.save();
      ctx.shadowColor = alpha(LIVE.gold, 0.35);
      ctx.shadowBlur = 14 * k;
      ctx.strokeStyle = alpha(LIVE.goldHover, k);
      ctx.lineWidth = 2 * s;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - lean / 2, bot);
      ctx.lineTo(x + lean / 2, top);
      ctx.stroke();
      ctx.fillStyle = alpha(T.white, k);
      ctx.beginPath();
      ctx.arc(x, R.v1 + g.v1 / 2, 2.5 * s * (0.6 + k), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (f.kind === "ping" && !st.reduceMotion) {
      // An approved sound's diamond sends out one thin gold ring: an echo of the eclipse corona.
      const k = 1 - t;
      ctx.strokeStyle = alpha(LIVE.gold, 0.9 * k);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(xOf(g, f.frame), R.v1, (4 + 10 * ease(t)) * s, 0, Math.PI * 2);
      ctx.stroke();
    } else if (f.kind === "pulse" && !st.reduceMotion) {
      for (const id of f.ids) {
        const x = st.L.find((y) => y.item.kind === "clip" && y.item.clip.id === id);
        if (!x) continue;
        const a = xOf(g, x.start);
        const b = xOf(g, x.end);
        const grow = 10 * ease(t);
        ctx.strokeStyle = alpha(LIVE.gold, 0.9 * (1 - t));
        ctx.lineWidth = 2;
        rr(ctx, a - grow, R.v1 - grow, b - a + 2 * grow, g.v1 + 2 * grow, 6);
        ctx.stroke();
      }
    }
  }

  // Markers on the ruler + a faint line down the lanes
  for (const mk of st.p.seq.markers) {
    const x = xOf(g, mk.frame);
    if (x < g.head || x > W) continue;
    ctx.fillStyle = mk.color;
    ctx.beginPath();
    ctx.moveTo(x - 5 * s, 4);
    ctx.lineTo(x + 5 * s, 4);
    ctx.lineTo(x + 5 * s, 11 * s);
    ctx.lineTo(x, 16 * s);
    ctx.lineTo(x - 5 * s, 11 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = alpha(LIVE.gold, 0.25);
    ctx.fillRect(x, R.v1, 1, R.bottom - R.v1);
  }
  ctx.restore();

  drawRuler(ctx, g, st, total);
  if (st.elims?.length) drawElims(ctx, g, R, st.elims, st.elimDrag ?? null);
  drawHeads(ctx, g, R);
  // Vertical scroll bar for the audio tracks.
  if (R.maxScrollY > 0) {
    const area = R.areaBottom - R.a1;
    const bh = Math.max(16, (area * area) / R.contentH);
    const by = R.a1 + ((area - bh) * g.scrollY) / R.maxScrollY;
    ctx.fillStyle = alpha(T.white, 0.18);
    ctx.fillRect(W - 5, by, 4, bh);
  }

  // Razor ghost line
  if (st.tool === "razor" && st.mouseX !== null && st.mouseX > g.head) {
    ctx.strokeStyle = alpha(T.white, 0.8);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(st.mouseX + 0.5, R.v1);
    ctx.lineTo(st.mouseX + 0.5, R.bottom);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Playhead: a 1 px gold line under a tiny eclipse ring (the brightest thing on the timeline).
  const px = xOf(g, st.frame);
  if (px >= g.head - 1 && px <= W + 1) {
    const x = Math.round(px) + 0.5;
    ctx.fillStyle = alpha(LIVE.gold, 0.16);
    ctx.fillRect(Math.round(px) - 1, 0, 3, R.bottom); // soft glow beside the line
    ctx.fillStyle = LIVE.gold;
    ctx.fillRect(Math.round(px), 0, 1, R.bottom);
    const cy = 8 * s;
    const rad = 5 * s;
    ctx.save();
    ctx.shadowColor = alpha(LIVE.gold, 0.35);
    ctx.shadowBlur = 10;
    ctx.fillStyle = T.black;
    ctx.beginPath();
    ctx.arc(x, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = LIVE.gold;
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = T.white;
    ctx.beginPath();
    ctx.arc(x + rad * 0.64, cy - rad * 0.77, 1.3 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  drawOverview(ctx, g, st, total);
}

/**
 * Clips only a few pixels wide are collected here per colour and filled with one path per colour after the loop:
 * ~10 fills instead of ~6 per clip, which is what keeps 1,000+ on-screen clips cheap.
 */
const tiny = new Map<string, { r: number[]; n: number }>();
function tinyRect(color: string, x: number, y: number, w: number, h: number) {
  const k = A === 1 ? color : `${A}|${color}`;
  let b = tiny.get(k);
  if (!b) tiny.set(k, (b = { r: [], n: 0 }));
  // Buffers are reused frame to frame (no per-frame garbage for the collector to clean up while idle).
  const r = b.r;
  r[b.n++] = x;
  r[b.n++] = y;
  r[b.n++] = w;
  r[b.n++] = h;
}
function flushTiny(ctx: CanvasRenderingContext2D) {
  for (const [k, b] of tiny) {
    if (!b.n) continue;
    const bar = k.indexOf("|");
    ctx.globalAlpha = bar < 0 ? 1 : Number(k.slice(0, bar));
    ctx.fillStyle = bar < 0 ? k : k.slice(bar + 1);
    ctx.beginPath();
    const r = b.r;
    for (let i = 0; i < b.n; i += 4) ctx.rect(r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!);
    ctx.fill();
    b.n = 0;
  }
  ctx.globalAlpha = 1;
}

function drawClip(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, c: Clip, m: Media | undefined, xa: number, xb: number, R: Rows, hp: CanvasPattern | null) {
  const s = g.scale;
  const info = LABEL_INFO[c.label];
  const w = Math.max(1, xb - xa - 1);
  const x = xa + 0.5;
  const sel = st.sel.has(c.id);
  const sug = suggestion(c);
  const rt = st.media[c.mediaKey];

  // Level of detail: a clip a few pixels wide (zoomed far out on a long edit) is a solid label-coloured bar and
  // three lane bars — no rounded paths, clipping, text or waveform loops. Keeps 1,000+ visible clips inside a frame.
  if (w < 8) {
    const y = R.v1;
    const roles = m?.roles ?? [];
    tinyRect(info.color, x, y, w, g.v1);
    if (sug === "cut") tinyRect(alpha(T.danger, 0.55), x, y + g.v1 * 0.5, w, g.v1 * 0.5);
    if (sel) tinyRect(LIVE.gold, x, y - 3, w, 3);
    void roles;
    for (const l of R.lanes) {
      if (l.t.kind !== "source" || streamOn(l.t, c.mediaKey) === null) continue;
      const y0 = Math.max(l.y, R.a1);
      const y1 = Math.min(l.y + l.h, R.areaBottom);
      if (y1 > y0) tinyRect(loud.has(l.t.id) ? T.tlClipOn : T.tlClip, x, y0, w, y1 - y0);
    }
    return;
  }

  // V1 body
  const y = R.v1;
  const h = g.v1;
  rr(ctx, x, y, w, h, 4);
  ctx.fillStyle = T.tlClip;
  ctx.fill();
  ctx.save();
  rr(ctx, x, y, w, h, 4);
  ctx.clip();
  // Filmstrip
  const th = rt?.thumbs;
  const stripY = y + 18 * s;
  const stripH = h - 18 * s;
  if (th && m && w > 24 && th.times.length && st.clipThumbs !== false) {
    const tw = (stripH * th.w) / th.h;
    const inMs = f2ms(c.inF, m.fps);
    const outMs = f2ms(c.outF, m.fps);
    for (let tx = Math.max(x, g.head - tw); tx < x + w && tx < g.width; tx += tw) {
      const t = inMs + ((tx - xa) / (xb - xa)) * (outMs - inMs);
      let lo = 0;
      let hi = th.times.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (th.times[mid]! <= t) lo = mid;
        else hi = mid - 1;
      }
      const per = th.cols * th.rows;
      const im = sheet(c.mediaKey, Math.floor(lo / per));
      if (!im) continue;
      const cell = lo % per;
      ctx.globalAlpha = 0.78 * A;
      ctx.drawImage(im, (cell % th.cols) * th.w, Math.floor(cell / th.cols) * th.h, th.w, th.h, tx, stripY, tw, stripH);
      ctx.globalAlpha = A;
    }
  }
  // Label band + tint
  ctx.fillStyle = info.color + "33";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = info.color;
  ctx.fillRect(x, y, w, 3 * s);
  ctx.fillStyle = alpha(T.black, 0.72);
  ctx.fillRect(x, y + 3 * s, w, 15 * s);
  if (sug === "cut" && hp) {
    ctx.fillStyle = hp;
    ctx.fillRect(x, y, w, h);
  }
  if (c.rejected) {
    ctx.fillStyle = alpha(T.black, 0.25);
    ctx.fillRect(x, y, w, h);
  }
  // Text + chips
  if (w > 30) {
    ctx.fillStyle = C.text;
    ctx.font = `700 ${Math.round(11 * s)}px "Chakra Petch", Inter, sans-serif`;
    ctx.textBaseline = "middle";
    let cx = x + 5 * s;
    const head = st.clipText === false ? (c.reaction ? "★" : "") : `${info.glyph} ${info.name}${c.reaction ? " ★" : ""}`;
    ctx.fillText(head, cx, y + 11 * s);
    cx += ctx.measureText(head).width + 6 * s;
    if (c.auto && cx + 40 * s < x + w) cx += chip(ctx, cx, y + 4.5 * s, "AUTO", T.text, alpha(LIVE.gold, 0.35), s) + 3;
    if (c.locked && cx + 40 * s < x + w) cx += chip(ctx, cx, y + 4.5 * s, "KEPT", T.okText, alpha(T.ok, 0.25), s) + 3;
    if (c.later && cx + 40 * s < x + w) chip(ctx, cx, y + 4.5 * s, "LATER", LIVE.goldHover, alpha(LIVE.gold, 0.22), s);
    if (c.starred) {
      ctx.fillStyle = C.gold;
      ctx.font = `${Math.round(14 * s)}px Inter, sans-serif`;
      ctx.fillText("★", x + w - 16 * s, y + 11 * s);
    }
  }
  // Tag dots along the bottom
  if (c.tags.length && w > 16) {
    let tx = x + 5 * s;
    for (const t of c.tags) {
      const def = st.p.tags.find((d) => d.id === t);
      if (!def) continue;
      ctx.fillStyle = def.color;
      ctx.beginPath();
      ctx.arc(tx + 3 * s, y + h - 6 * s, 3 * s, 0, Math.PI * 2);
      ctx.fill();
      tx += 9 * s;
      if (tx > x + w - 8) break;
    }
  }
  ctx.restore();
  // Outline / selection / hover
  rr(ctx, x, y, w, h, 4);
  ctx.lineWidth = sel ? 2 : 1;
  ctx.strokeStyle = sel ? LIVE.gold : st.hoverId === c.id ? alpha(T.white, 0.45) : alpha(T.black, 0.6);
  ctx.stroke();
  // Unsafe edge
  if (c.unsafe) {
    const ex = c.unsafe.side === "in" ? x + 1 : x + w - 3;
    ctx.fillStyle = C.red;
    ctx.fillRect(ex, y, 2, h);
    ctx.fillStyle = C.gold;
    ctx.font = `${Math.round(12 * s)}px Inter, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText("⚠", c.unsafe.side === "in" ? x + 4 : x + w - 16 * s, y + h / 2 + 4 * s);
  }

  // Audio lanes (linked to V1): one per timeline track that carries a stream of this recording.
  if (!m) return;
  const sf = rt?.safety;
  const inMs = f2ms(c.inF, m.fps);
  const outMs = f2ms(c.outF, m.fps);
  const x0 = Math.max(x, g.head);
  const x1 = Math.min(x + w, g.width);
  const msPerPx = (outMs - inMs) / Math.max(1, xb - xa);
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.head, R.a1, g.width - g.head, R.areaBottom - R.a1);
  ctx.clip();
  for (const l of R.lanes) {
    if (l.t.kind !== "source" || l.y + l.h < R.a1 || l.y > R.areaBottom) continue;
    const stream = streamOn(l.t, m.key);
    if (stream === null) continue;
    drawLane(ctx, g, l, x, w, xa, x0, x1, inMs, outMs, msPerPx, sel, m, stream, sf);
  }
  ctx.restore();
}

let loud = new Set<string>();

function drawLane(ctx: CanvasRenderingContext2D, g: Geo, l: Lane, x: number, w: number, xa: number, x0: number, x1: number, inMs: number, outMs: number, msPerPx: number, sel: boolean, m: Media, stream: number, sf: MediaRt["safety"]) {
  const s = g.scale;
  const on = loud.has(l.t.id);
  const yy = l.y;
  const h = l.h;
  rr(ctx, x, yy, w, h, Math.min(3, h / 3));
  ctx.fillStyle = on ? T.tlClipOn : T.tlClip;
  ctx.fill();
  ctx.strokeStyle = sel ? LIVE.gold : alpha(T.black, 0.5);
  ctx.lineWidth = sel ? 1.5 : 1;
  ctx.stroke();
  if (l.t.collapsed || w < 3 || h < 8) return;
  const role = roleOf(m, stream);
  const wv = wave(m.key, stream);
  const mid = yy + h / 2;
  const amp = (h - 4) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, yy, w, h);
  ctx.clip();
  ctx.globalAlpha = A * (on ? 0.9 : 0.6);
  if (wv) {
    ctx.fillStyle = T.textMuted;
    const gain = (m.gains[stream] ?? 1) * Math.pow(10, l.t.volumeDb / 20);
    for (let px = x0; px < x1; px += 2) {
      const a = inMs + (px - xa) * msPerPx;
      const v = Math.min(1, peakAt(wv, a, a + 2 * msPerPx, msPerPx) * gain);
      const hh = Math.max(0.5, v * amp);
      ctx.fillRect(px, mid - hh, 1.5, hh * 2);
    }
  } else if (sf?.gameSt && sf.gameBase && (role === "game" || role === "mix")) {
    // No waveform yet: the game loudness over its quiet level.
    ctx.fillStyle = alpha(T.labelFight, 0.75);
    const base = yy + h - 3;
    for (let px = x0; px < x1; px += 2) {
      const a = Math.floor((inMs + (px - xa) * msPerPx) / FRAME_MS);
      const b = Math.max(a + 1, Math.floor((inMs + (px + 2 - xa) * msPerPx) / FRAME_MS));
      let v = -120;
      for (let k = a; k < b && k < sf.gameSt.length; k++) v = Math.max(v, sf.gameSt[k]! - sf.gameBase[k]!);
      const hh = Math.max(1, Math.min(h - 6, ((v + 6) / 30) * (h - 6)));
      ctx.fillRect(px, base - hh, 1.5, hh);
    }
  }
  ctx.globalAlpha = A;
  if (sf && role === "game") {
    // ≈ shot-like sounds as gold ticks
    ctx.fillStyle = C.gold;
    const ht = sf.hitTimes;
    let lo = 0;
    let hi = ht.length;
    while (lo < hi) {
      const mid2 = (lo + hi) >> 1;
      if (ht[mid2]! < inMs) lo = mid2 + 1;
      else hi = mid2;
    }
    for (let k = lo; k < ht.length && ht[k]! < outMs; k++) {
      const px = xa + (ht[k]! - inMs) / msPerPx;
      if (px >= x0 && px <= x1) ctx.fillRect(px, yy + 2, 1, Math.min(5 * s, h / 3));
    }
  }
  if (sf?.voicePad && (role === "mic" || role === "party") && h >= 14) {
    ctx.fillStyle = alpha(T.labelTalk, 0.35);
    for (let px = x0; px < x1; px += 2) {
      const k = Math.floor((inMs + (px - xa) * msPerPx) / FRAME_MS);
      if (sf.voicePad[k]) ctx.fillRect(px, yy + h - 3, 2, 2);
    }
  }
  ctx.restore();
}

/** Hayden's own audio clips (music, SFX, voiceover…) on his tracks. */
function drawFree(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, R: Rows) {
  const clips = st.p.audioClips;
  if (!clips?.length) return;
  const files = new Map((st.p.audioFiles ?? []).map((f) => [f.key, f]));
  const sfps = st.p.seq.fps;
  const fr = (ms: number) => (ms / 1000) * (sfps[0] / sfps[1]);
  const laneOf = new Map(R.lanes.map((l) => [l.t.id, l]));
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.head, R.a1, g.width - g.head, R.areaBottom - R.a1);
  ctx.clip();
  for (const c of clips) {
    let l = laneOf.get(c.trackId);
    let start = c.seqStartFrames;
    let len = fr(c.srcOutMs - c.srcInMs);
    let srcIn = c.srcInMs;
    const d = st.aDrag?.id === c.id || (st.aDrag && st.aSel?.has(c.id) && st.aDrag.kind === "move") ? st.aDrag : null;
    if (d?.kind === "move") {
      start += d.df;
      if (d.toTrack && st.aDrag?.id === c.id) l = laneOf.get(d.toTrack) ?? l;
    } else if (d?.kind === "out") len = Math.max(1, len + d.df);
    else if (d?.kind === "in") {
      start += d.df;
      len = Math.max(1, len - d.df);
      srcIn += (d.df / (sfps[0] / sfps[1])) * 1000;
    }
    if (!l || l.y + l.h < R.a1 || l.y > R.areaBottom) continue;
    const xa = xOf(g, start);
    const xb = xOf(g, start + len);
    if (xb < g.head || xa > g.width) continue;
    drawAudioClip(ctx, g, st, c, files.get(c.mediaId), l, xa, xb, srcIn, len);
  }
  ctx.restore();
}

function drawAudioClip(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, c: AudioClip, f: { key: string; name: string } | undefined, l: Lane, xa: number, xb: number, srcIn: number, lenF: number) {
  const s = g.scale;
  const w = Math.max(1, xb - xa - 1);
  const x = xa + 0.5;
  const on = loud.has(l.t.id);
  const sel = !!st.aSel?.has(c.id);
  const h = l.h;
  ctx.globalAlpha = on ? 1 : 0.5;
  rr(ctx, x, l.y, w, h, Math.min(4, h / 3));
  ctx.fillStyle = l.t.colour + "33";
  ctx.fill();
  ctx.strokeStyle = sel ? LIVE.gold : l.t.colour;
  ctx.lineWidth = sel ? 2 : 1;
  ctx.stroke();
  if (w > 4 && h >= 10 && f && !l.t.collapsed) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, l.y, w, h);
    ctx.clip();
    const wv = wave(f.key, 0);
    const msLen = (lenF / (st.p.seq.fps[0] / st.p.seq.fps[1])) * 1000;
    const msPerPx = msLen / Math.max(1, xb - xa);
    const gain = Math.pow(10, (c.gainDb + l.t.volumeDb) / 20);
    const x0 = Math.max(x, g.head);
    const x1 = Math.min(x + w, g.width);
    const mid = l.y + h / 2;
    const amp = (h - 4) / 2;
    if (wv) {
      ctx.fillStyle = l.t.colour;
      for (let px = x0; px < x1; px += 2) {
        const t = (px - xa) * msPerPx;
        let fade = 1;
        if (c.fadeInMs > 0 && t < c.fadeInMs) fade = t / c.fadeInMs;
        if (c.fadeOutMs > 0 && msLen - t < c.fadeOutMs) fade = Math.min(fade, (msLen - t) / c.fadeOutMs);
        const v = Math.min(1, peakAt(wv, srcIn + t, srcIn + t + 2 * msPerPx, msPerPx) * gain * Math.max(0, fade));
        const hh = Math.max(0.5, v * amp);
        ctx.fillRect(px, mid - hh, 1.5, hh * 2);
      }
    }
    // Fade ramps
    ctx.strokeStyle = alpha(T.white, 0.8);
    ctx.lineWidth = 1;
    if (c.fadeInMs > 0) {
      ctx.beginPath();
      ctx.moveTo(x, l.y + h);
      ctx.lineTo(x + Math.min(w, c.fadeInMs / msPerPx), l.y + 1);
      ctx.stroke();
    }
    if (c.fadeOutMs > 0) {
      ctx.beginPath();
      ctx.moveTo(x + w - Math.min(w, c.fadeOutMs / msPerPx), l.y + 1);
      ctx.lineTo(x + w, l.y + h);
      ctx.stroke();
    }
    if (w > 40 && h >= 16) {
      ctx.font = `600 ${Math.round(9 * s)}px Inter, sans-serif`;
      ctx.fillStyle = C.text;
      ctx.textBaseline = "top";
      const label = `${f.name}${Math.abs(c.gainDb) >= 0.1 ? `  ${c.gainDb > 0 ? "+" : ""}${c.gainDb.toFixed(1)} dB` : ""}`;
      ctx.fillText(label, x0 + 4, l.y + 2, Math.max(10, x1 - x0 - 8));
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawRuler(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, total: number) {
  const s = g.scale;
  ctx.fillStyle = T.tlHeader;
  ctx.fillRect(g.head, 0, g.width - g.head, g.ruler);
  ctx.fillStyle = C.line;
  ctx.fillRect(g.head, g.ruler - 1, g.width - g.head, 1);
  // A full timecode label is about 8 mono characters wide: keep labels clear of each other at any interface size.
  const step = rulerStep(g.zoom, Math.max(80, Math.ceil(8 * 0.62 * 11 * s) + 24));
  const t0 = Math.max(0, (g.scrollX / g.zoom) | 0);
  const first = Math.floor(t0 / step) * step;
  ctx.font = `500 ${Math.round(11 * s)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = "middle";
  for (let t = first; ; t += step) {
    const x = g.head + t * g.zoom - g.scrollX;
    if (x > g.width) break;
    if (x < g.head) continue;
    ctx.fillStyle = T.textFaint;
    ctx.fillRect(x, g.ruler - 9, 1, 8);
    for (let k = 1; k < 4; k++) ctx.fillRect(x + (k * step * g.zoom) / 4, g.ruler - 4, 1, 3);
    ctx.fillStyle = C.dim;
    const f = Math.round(t * (g.fps[0] / g.fps[1]));
    const tc = timecode(f, g.fps);
    ctx.fillText(step < 1 ? tc.slice(3) : tc.slice(0, 8), x + 4, 11 * s);
  }
  // End of sequence
  const ex = xOf(g, total);
  if (ex > g.head && ex < g.width) {
    ctx.fillStyle = alpha(T.white, 0.15);
    ctx.fillRect(ex, 0, 1, g.ruler);
  }
  void st;
}

function drawHeads(ctx: CanvasRenderingContext2D, g: Geo, R: Rows) {
  const s = g.scale;
  ctx.fillStyle = T.tlHeader;
  ctx.fillRect(0, 0, g.head, g.height);
  ctx.fillStyle = C.line;
  ctx.fillRect(g.head - 1, 0, 1, g.height);
  const head = (y: number, h: number, id: string, name: string, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(8, y + 4, 3, h - 8);
    ctx.fillStyle = C.text;
    ctx.font = `700 ${Math.round(12 * s)}px "Chakra Petch", Inter, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(id, 18, y + h / 2 - (name ? 6 * s : 0));
    if (name) {
      ctx.fillStyle = C.dim;
      ctx.font = `600 ${Math.round(9 * s)}px "JetBrains Mono", monospace`;
      ctx.fillText(name, 18, y + h / 2 + 7 * s);
    }
  };
  head(R.v1, g.v1, "V1", "PICTURE", C.violet);
  // The SFX lane's header (name, grip, fold button) is DOM, like the audio tracks': see SfxLaneHeader.
  // Audio track headers are DOM (name, M/S/lock/sync, volume, drag): see TrackHeaders.
}

function drawOverview(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, total: number) {
  const y = g.height - g.overview;
  const x0 = g.head;
  const w = g.width - g.head - 4;
  ctx.fillStyle = T.bg;
  ctx.fillRect(x0, y, w, g.overview);
  if (!total) return;
  const k = w / total;
  for (const x of st.L) {
    if (x.item.kind !== "clip") continue;
    tinyRect(LABEL_INFO[x.item.clip.label].color, x0 + x.start * k, y + 3, Math.max(1, (x.end - x.start) * k - 0.5), g.overview - 6);
  }
  flushTiny(ctx);
  // Visible window
  const fps = g.fps[0] / g.fps[1];
  const vs = ((g.scrollX / g.zoom) * fps) * k;
  const vw = (((g.width - g.head) / g.zoom) * fps) * k;
  ctx.strokeStyle = alpha(T.white, 0.8);
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 + vs + 0.5, y + 0.5, Math.max(4, Math.min(w, vw)), g.overview - 1);
  ctx.fillStyle = C.orange;
  ctx.fillRect(x0 + st.frame * k, y, 1.5, g.overview);
}

/** Overview strip hit-test → frame to centre on. */
export function overviewFrame(g: Geo, x: number, total: number): number {
  const w = g.width - g.head - 4;
  return Math.max(0, Math.min(total, ((x - g.head) / w) * total));
}

/** Half the size of an SFX Board diamond (7 px across at 100 %). */
export const CUE_R = 3.5;

/** SFX Board cues on V1's top edge: approved = gold diamond, pending = gold outline, clean = small grey dash. */
function drawCueMarks(ctx: CanvasRenderingContext2D, g: Geo, st: DrawState, y: number, f0: number, f1: number) {
  const marks = cueMarks(st.p);
  if (!marks.length) return;
  const r = CUE_R * g.scale;
  for (const m of marks) {
    if (m.frame < f0 - 2 || m.frame > f1 + 2) continue;
    const x = Math.round(xOf(g, m.frame)) + 0.5;
    if (m.kind === "clean") {
      ctx.fillStyle = T.textMuted;
      ctx.fillRect(x + 3 * g.scale, y - 1, 6 * g.scale, 2);
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    if (m.kind === "approved") {
      ctx.fillStyle = LIVE.gold;
      ctx.fill();
      ctx.strokeStyle = T.black;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = T.black;
      ctx.fill();
      ctx.strokeStyle = LIVE.gold;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  }
}
