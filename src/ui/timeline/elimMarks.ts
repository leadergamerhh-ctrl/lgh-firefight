/** Elim crosshairs on the ruler's bottom edge: solid for his elims, hollow and fainter for possible ones, ★ for the drop. */
import type { Project } from "../../edit/model";
import { isElim, musicOf, type PlacedElim } from "../../musicboard/elims/ops";
import { placedNow } from "../../musicboard/elims/store";
import { useMusicLib } from "../../musicboard/library/store";
import { useElims } from "../../musicboard/elims/store";
import { LIVE } from "../../theme/accent";
import { alpha, T } from "../../theme/tokens";
import { xOf, type Geo, type Rows } from "./geometry";

export const ELIM_R = 4;
const NONE: PlacedElim[] = [];

/** Possible ones only show once Music Board is in use (a music folder, a taught sound, or a first mark). */
export function shownElims(p: Project): PlacedElim[] {
  const inUse = musicOf(p).elims.length > 0 || (useMusicLib.getState().lib?.folders.length ?? 0) > 0 || (useElims.getState().book?.sounds.length ?? 0) > 0;
  return inUse ? placedNow(p) : NONE;
}

const yOf = (g: Geo) => g.ruler - 7 * g.scale;

export function elimAt(g: Geo, p: Project, x: number, y: number): PlacedElim | null {
  if (x < g.head || Math.abs(y - yOf(g)) > (ELIM_R + 2) * g.scale) return null;
  let best: PlacedElim | null = null;
  let bd = (ELIM_R + 2) * g.scale;
  for (const e of shownElims(p)) {
    const d = Math.abs(xOf(g, e.seqF) - x);
    if (d < bd || (d === bd && isElim(e.elim))) [best, bd] = [e, d];
  }
  return best;
}

export function drawElims(ctx: CanvasRenderingContext2D, g: Geo, R: Rows, elims: readonly PlacedElim[], drag: { id: string; df: number } | null) {
  const s = g.scale;
  const r = ELIM_R * s;
  const y = yOf(g);
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.head, 0, g.width - g.head, g.height);
  ctx.clip();
  let last = -1e9;
  // His elims are drawn after the possible ones, so they are never covered by them.
  for (const pass of [false, true])
    for (const e of elims) {
      const sure = isElim(e.elim);
      if (sure !== pass) continue;
      const x = Math.round(xOf(g, e.seqF + (drag?.id === e.elim.id ? drag.df : 0))) + 0.5;
      if (x < g.head - r || x > g.width + r) continue;
      // Zoomed far out: at most one possible mark per 3 px.
      if (!sure && x - last < 3 && x >= last) continue;
      last = x;
      ctx.strokeStyle = sure ? LIVE.gold : alpha(LIVE.gold, 0.55);
      ctx.fillStyle = T.tlHeader;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r - 2 * s, y);
      ctx.lineTo(x - r + 2 * s, y);
      ctx.moveTo(x + r - 2 * s, y);
      ctx.lineTo(x + r + 2 * s, y);
      ctx.moveTo(x, y - r - 2 * s);
      ctx.lineTo(x, y - r + 2 * s);
      ctx.stroke();
      if (sure) {
        ctx.fillStyle = LIVE.gold;
        ctx.beginPath();
        ctx.arc(x, y, 1.6 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      // On the clip: a thin line from the crosshair down through the picture.
      ctx.fillStyle = alpha(LIVE.gold, sure ? 0.55 : 0.2);
      ctx.fillRect(x - 0.5, y + r, 1, R.v1 + g.v1 - y - r);
      if (e.elim.hero) star(ctx, x + r + 4 * s, y - r + 1 * s, 3.4 * s);
    }
  ctx.restore();
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.fillStyle = LIVE.gold;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const q = i % 2 ? r * 0.45 : r;
    if (i) ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    else ctx.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
  }
  ctx.closePath();
  ctx.fill();
}
