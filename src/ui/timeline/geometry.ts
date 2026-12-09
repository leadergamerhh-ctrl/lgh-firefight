/** Timeline geometry shared by drawing and hit-testing. Everything in CSS pixels, scaled by the UI scale. */
import { f2ms, ms2f, type Fps, type Placed } from "../../edit/model";

export interface Geo {
  scale: number;
  head: number;
  ruler: number;
  v1: number;
  a: number;
  overview: number;
  width: number;
  height: number;
  zoom: number;
  scrollX: number;
  fps: Fps;
}

export function geo(width: number, height: number, scale: number, zoom: number, scrollX: number, fps: Fps): Geo {
  return { scale, head: Math.round(104 * scale), ruler: Math.round(28 * scale), v1: Math.round(72 * scale), a: Math.round(30 * scale), overview: Math.round(14 * scale), width, height, zoom, scrollX, fps };
}

export const rows = (g: Geo) => {
  const v1 = g.ruler + 6;
  const a1 = v1 + g.v1 + 6;
  return { v1, a1, a2: a1 + g.a + 3, a3: a1 + 2 * (g.a + 3), bottom: a1 + 3 * (g.a + 3) };
};

export const xOf = (g: Geo, frame: number) => g.head + (f2ms(frame, g.fps) / 1000) * g.zoom - g.scrollX;
export const frameOf = (g: Geo, x: number) => Math.max(0, ms2f(((x - g.head + g.scrollX) / g.zoom) * 1000, g.fps));

/** First placed item whose end is past `frame` (binary search: layouts are sorted). */
export function firstVisible(L: Placed[], frame: number): number {
  let lo = 0;
  let hi = L.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (L[mid]!.end <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A nice ruler step (seconds) so labels are ≥ 80 px apart. */
export function rulerStep(zoom: number): number {
  const steps = [1 / 60, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => s * zoom >= 80) ?? 3600;
}

export function snapFrame(frame: number, points: number[], g: Geo, px = 8): number {
  let best = frame;
  let bd = Infinity;
  const fx = xOf(g, frame);
  for (const p of points) {
    const d = Math.abs(xOf(g, p) - fx);
    if (d < bd && d <= px) {
      bd = d;
      best = p;
    }
  }
  return best;
}
