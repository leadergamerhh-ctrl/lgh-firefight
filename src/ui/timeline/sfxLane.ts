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
    drawBlock(ctx, g, R, d, b, moving ? d.drag!.df : 0, hatch, 1);
  }
  ctx.globalAlpha = 1;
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
