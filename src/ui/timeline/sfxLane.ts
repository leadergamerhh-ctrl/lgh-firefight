/**
 * 2.6 Drag Anywhere: the SFX lane under V1. One block per kept sound, from where it starts to where it stops,
 * with its waveform, its name and a gold tick where its hit lands (the cue). Shared by drawing and hit-testing.
 */
import { alpha, T } from "../../theme/tokens";
import { LIVE } from "../../theme/accent";
import type { LaneBlock } from "../../sfxboard/drag/laneLayout";
import type { Sound } from "../../sfxboard/types";
import { SFX_ROW, xOf, type Geo, type Rows } from "./geometry";

export interface SfxDraw {
  blocks: readonly LaneBlock[];
  /** Selected block's cue id. */
  sel: string | null;
  collapsed: boolean;
  /** The cue whose sound is previewing now (its waveform turns gold). */
  playing: string | null;
  byHash: ReadonlyMap<string, Sound>;
  /** A block being dragged: its cue id and live offset in sequence frames (M2). */
  drag?: { id: string; df: number; copy: boolean } | null;
  /** A block edge being dragged: which side and by how many sequence frames. */
  trim?: { id: string; side: "head" | "tail"; df: number } | null;
  /** A sound coming in from the panel: its ghost on the first row (60% opacity). */
  ghost?: { startF: number; endF: number; label: string } | null;
  /** The drop line: where the hit lands, with its time and what it snapped to; muted with 🛡 on a protected clip. */
  line?: { f: number; text: string; guard: boolean } | null;
  /** The clip under the drop line (highlighted on V1). */
  hiClip?: { startF: number; endF: number } | null;
  /** The level being dragged on a block's top line. */
  gainTip?: { id: string; db: number } | null;
}

/** Top and height of a lane row. */
export function rowBox(R: Rows, row: number, scale: number, collapsed: boolean): { y: number; h: number } {
  const L = R.sfx!;
  if (collapsed) return { y: L.y, h: L.h };
  const y = row === 0 ? 0 : SFX_ROW.first + SFX_ROW.more * (row - 1);
  return { y: L.y + Math.round(y * scale) + 1, h: Math.round((row === 0 ? SFX_ROW.first : SFX_ROW.more) * scale) - 2 };
}

/** Where a block is drawn (at least 4 px wide so a short sound stays clickable). */
export function blockRect(g: Geo, R: Rows, b: LaneBlock, collapsed: boolean, df = 0): { x: number; y: number; w: number; h: number } {
  const { y, h } = rowBox(R, b.row, g.scale, collapsed);
  const x = xOf(g, b.startF + df);
  return { x, y, w: Math.max(4, xOf(g, b.endF + df) - x), h };
}

/** The block under a point (topmost row first; the selected one wins a tie). */
export function blockAt(g: Geo, R: Rows, d: Pick<SfxDraw, "blocks" | "collapsed" | "sel">, x: number, y: number): LaneBlock | null {
  if (!R.sfx || y < R.sfx.y || y > R.sfx.y + R.sfx.h || x < g.head) return null;
  // The lane scrolls with the audio tracks: a part scrolled under the V1 strip or past the bottom isn't clickable.
  if (y < R.a1 || y > R.areaBottom) return null;
  let hit: LaneBlock | null = null;
  for (const b of d.blocks) {
    const r = blockRect(g, R, b, d.collapsed);
    if (x < r.x - 2 || x > r.x + r.w + 2 || y < r.y || y > r.y + r.h) continue;
    if (b.cue.id === d.sel) return b;
    hit = hit ?? b;
  }
  return hit;
}

const ellipsis = (ctx: CanvasRenderingContext2D, s: string, w: number) => {
  if (ctx.measureText(s).width <= w) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (ctx.measureText(s.slice(0, m) + "…").width <= w) lo = m;
    else hi = m - 1;
  }
  return lo ? s.slice(0, lo) + "…" : "";
};

export function drawSfxLane(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, d: SfxDraw, f0: number, f1: number, hatch: CanvasPattern | null) {
  if (!R.sfx || R.sfx.y + R.sfx.h < R.a1 || R.sfx.y > R.areaBottom) return;
  // The lane scrolls with the audio tracks: keep it (and its blocks, ghost and bubble) inside the audio area.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, R.a1, g.width, R.areaBottom - R.a1);
  ctx.clip();
  drawSfxLaneInner(ctx, g, R, d, f0, f1, hatch);
  ctx.restore();
}

function drawSfxLaneInner(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, d: SfxDraw, f0: number, f1: number, hatch: CanvasPattern | null) {
  if (!R.sfx) return;
  // Lane ground and its top and bottom rules.
  ctx.fillStyle = T.tlTrackAlt;
  ctx.fillRect(g.head, R.sfx.y, g.width - g.head, R.sfx.h);
  ctx.fillStyle = T.tlGrid;
  ctx.fillRect(g.head, R.sfx.y + R.sfx.h, g.width - g.head, 1);
  for (const b of d.blocks) {
    const moving = d.drag?.id === b.cue.id;
    if (!moving && (b.endF < f0 - 2 || b.startF > f1 + 2)) continue;
    if (moving && d.drag!.copy) drawBlock(ctx, g, R, d, b, 0, hatch, 0.45);
    const t = d.trim?.id === b.cue.id ? d.trim : null;
    drawBlock(ctx, g, R, d, t ? trimmed(b, t) : b, moving ? d.drag!.df : 0, hatch, 1);
  }
  ctx.globalAlpha = 1;
  if (d.ghost) {
    const { y, h } = rowBox(R, 0, g.scale, d.collapsed);
    const x = xOf(g, d.ghost.startF);
    const w = Math.max(4, xOf(g, d.ghost.endF) - x);
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = T.tlClipOn;
    rr(ctx, x, y, w, h, 3 * g.scale);
    ctx.fill();
    ctx.strokeStyle = LIVE.gold;
    ctx.lineWidth = 1;
    rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 3 * g.scale);
    ctx.stroke();
    if (w > 24 * g.scale && !d.collapsed) {
      ctx.font = `600 ${Math.round(10 * g.scale)}px Inter, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillStyle = T.text;
      ctx.fillText(ellipsis(ctx, d.ghost.label, w - 8 * g.scale), x + 4 * g.scale, y + h / 2 + 0.5);
    }
    ctx.globalAlpha = 1;
  }
  if (d.gainTip) {
    const b = d.blocks.find((x) => x.cue.id === d.gainTip!.id);
    if (b) {
      const r = blockRect(g, R, b, d.collapsed);
      bubble(ctx, g, r.x + r.w / 2, Math.max(g.ruler + 2, r.y - 16 * g.scale), `${d.gainTip.db > 0 ? "+" : ""}${d.gainTip.db} dB`, true);
    }
  }
}

/** The drop line over every row and its time bubble under the ruler, plus the clip under it outlined on V1. */
export function drawDropLine(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, d: Pick<SfxDraw, "line" | "hiClip">) {
  if (d.hiClip) {
    const x0 = Math.max(g.head, xOf(g, d.hiClip.startF));
    const x1 = Math.min(g.width, xOf(g, d.hiClip.endF));
    if (x1 > x0) {
      ctx.strokeStyle = alpha(LIVE.gold, 0.8);
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 1, R.v1 + 1, x1 - x0 - 2, g.v1 - 2);
    }
  }
  if (!d.line) return;
  const x = Math.round(xOf(g, d.line.f)) + 0.5;
  if (x < g.head || x > g.width) return;
  ctx.fillStyle = d.line.guard ? T.textMuted : LIVE.gold;
  ctx.fillRect(x - 0.75, g.ruler, 1.5, R.bottom - g.ruler);
  bubble(ctx, g, x, g.ruler + 2, d.line.text, !d.line.guard);
}

/** The spot pin: a small gold eclipse ring on a stem, on the SFX lane (or under the ruler when the lane is hidden). */
export function drawPin(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, f: number, label: string) {
  const x = Math.round(xOf(g, f)) + 0.5;
  if (x < g.head || x > g.width) return;
  const s = g.scale;
  // Lane in view: the pin sits on it; scrolled out of view (or hidden): it sits on V1 and the stem stops there.
  const inView = !!R.sfx && R.sfx.y + R.sfx.h > R.a1 && R.sfx.y < R.areaBottom;
  const top = inView ? Math.max(R.a1, R.sfx!.y) : R.v1;
  const bottom = inView ? Math.min(R.areaBottom, R.sfx!.y + R.sfx!.h) : R.v1 + g.v1;
  ctx.fillStyle = alpha(LIVE.gold, 0.85);
  ctx.fillRect(x - 0.75, g.ruler, 1.5, bottom - g.ruler);
  const cy = top + 8 * s;
  const r = 6 * s;
  ctx.beginPath();
  ctx.arc(x, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = T.bg;
  ctx.fill();
  ctx.lineWidth = 2 * s;
  ctx.strokeStyle = LIVE.gold;
  ctx.stroke();
  // The eclipse: a dark disc slightly off-centre inside the gold ring.
  ctx.beginPath();
  ctx.arc(x + 1.5 * s, cy - 1 * s, r - 2.5 * s, 0, Math.PI * 2);
  ctx.fillStyle = alpha(LIVE.gold, 0.35);
  ctx.fill();
  bubble(ctx, g, x, g.ruler + 2, label, true);
}

function bubble(ctx: CanvasRenderingContext2D, g: Geo, x: number, y: number, text: string, gold: boolean) {
  const s = g.scale;
  ctx.font = `600 ${Math.round(10 * s)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 10 * s;
  const h = 16 * s;
  const bx = Math.max(g.head, Math.min(g.width - w, x - w / 2));
  ctx.fillStyle = gold ? LIVE.gold : T.textMuted;
  rr(ctx, bx, y, w, h, 3 * s);
  ctx.fill();
  ctx.fillStyle = T.bg;
  ctx.fillText(text, bx + 5 * s, y + h / 2 + 0.5);
}

/** The block as it looks while an edge is dragged (never shorter than a few frames). */
function trimmed(b: LaneBlock, t: NonNullable<SfxDraw["trim"]>): LaneBlock {
  if (t.side === "head") {
    const startF = Math.min(b.endF - 2, b.startF + t.df);
    return { ...b, startF };
  }
  return { ...b, endF: Math.max(b.startF + 2, b.endF + t.df) };
}

/** Which part of a block a point is on: the edges trim, the thin top line sets the level, the rest moves it. */
export function blockZone(g: Geo, R: Rows, b: LaneBlock, collapsed: boolean, x: number, y: number): "head" | "tail" | "gain" | "body" {
  if (collapsed) return "body";
  const r = blockRect(g, R, b, collapsed);
  const edge = Math.min(6 * g.scale, r.w / 4);
  if (r.w >= 14 * g.scale && x <= r.x + edge) return "head";
  if (r.w >= 14 * g.scale && x >= r.x + r.w - edge) return "tail";
  if (y <= r.y + 3 * g.scale) return "gain";
  return "body";
}

function drawBlock(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, d: SfxDraw, b: LaneBlock, df: number, hatch: CanvasPattern | null, a: number) {
  const s = g.scale;
  const r = blockRect(g, R, b, d.collapsed, df);
  const hitX = Math.round(xOf(g, b.hitF + df)) + 0.5;
  const sel = d.sel === b.cue.id;
  ctx.globalAlpha = a;
  if (d.collapsed) {
    ctx.fillStyle = sel ? LIVE.gold : alpha(LIVE.gold, 0.7);
    ctx.fillRect(r.x, r.y + r.h / 2 - 1, r.w, 2);
    ctx.fillRect(hitX - 0.5, r.y + 1, 1.5, r.h - 2);
    return;
  }
  const snd = b.cue.soundHash ? d.byHash.get(b.cue.soundHash) : undefined;
  ctx.fillStyle = T.tlClipOn;
  rr(ctx, r.x, r.y, r.w, r.h, 3 * s);
  ctx.fill();
  // Waveform from the library's peaks, over the part of the file that plays.
  const peaks = snd?.peaks;
  if (peaks?.length && r.w > 6) {
    ctx.fillStyle = d.playing === b.cue.id ? LIVE.gold : alpha(T.textMuted, 0.75);
    const from = b.cue.soundStartMs / Math.max(1, snd!.durMs);
    const to = (b.cue.soundEndMs ?? b.cue.durMs) / Math.max(1, snd!.durMs);
    const mid = r.y + r.h / 2;
    const step = Math.max(1.5, 2 * s);
    const x0 = Math.max(r.x + 1, g.head);
    const x1 = Math.min(r.x + r.w - 1, g.width);
    for (let x = x0; x < x1; x += step) {
      const t = from + ((x - r.x) / r.w) * (to - from);
      const v = peaks[Math.min(peaks.length - 1, Math.max(0, Math.floor(t * peaks.length)))] ?? 0;
      const hh = Math.max(1, v * (r.h - 6) * 0.5);
      ctx.fillRect(x, mid - hh, Math.max(1, step - 0.75), hh * 2);
    }
  }
  // Missing file: hatched, so it reads as "can't play" at a glance.
  if (snd?.offline && hatch) {
    ctx.fillStyle = hatch;
    rr(ctx, r.x, r.y, r.w, r.h, 3 * s);
    ctx.fill();
  }
  // The hit: where the sound's attack lands on the picture.
  ctx.fillStyle = LIVE.gold;
  ctx.fillRect(hitX - 0.5, r.y, 1.5, r.h);
  // Name (and the 🛡 for a comedy sound Hayden allowed on a protected clip).
  const label = (b.cue.override ? "🛡 " : "") + (b.cue.soundName ?? "Sound");
  const room = r.w - 8 * s;
  if (room > 16 * s) {
    ctx.font = `600 ${Math.round(10 * s)}px Inter, sans-serif`;
    ctx.textBaseline = "middle";
    const txt = ellipsis(ctx, label, room);
    if (txt) {
      const tw = ctx.measureText(txt).width;
      const tx = Math.max(r.x + 4 * s, Math.min(g.head + 4 * s, r.x + r.w - tw - 4 * s));
      ctx.fillStyle = alpha(T.tlClipOn, 0.85);
      ctx.fillRect(tx - 2, r.y + r.h / 2 - 6 * s, tw + 4, 12 * s);
      ctx.fillStyle = T.text;
      ctx.fillText(txt, tx, r.y + r.h / 2 + 0.5);
    }
  }
  ctx.strokeStyle = sel ? LIVE.gold : T.textMuted;
  ctx.lineWidth = sel ? 1.5 : 1;
  rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 3 * s);
  ctx.stroke();
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
