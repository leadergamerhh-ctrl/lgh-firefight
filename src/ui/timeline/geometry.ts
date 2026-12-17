/** Timeline geometry shared by drawing and hit-testing. Everything in CSS pixels, scaled by the UI scale. */
import { f2ms, ms2f, type Fps, type Placed, type TimelineTrack, type TrackHeight } from "../../edit/model";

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
  /** Vertical scroll of the audio tracks (V1 stays pinned at the top). */
  scrollY: number;
  /** 2.6 SFX lane height under V1 (pinned like V1); 0 or absent = no lane, and every other row sits where it always did. */
  sfx?: number;
}

export function geo(width: number, height: number, scale: number, zoom: number, scrollX: number, fps: Fps, scrollY = 0): Geo {
  return { scale, head: Math.round(150 * scale), ruler: Math.round(28 * scale), v1: Math.round(64 * scale), a: Math.round(26 * scale), overview: Math.round(14 * scale), width, height, zoom, scrollX, fps, scrollY };
}

/** Track heights in CSS px at 100 % (Medium fits 8 tracks in the default timeline). */
export const TRACK_PX: Record<TrackHeight, number> = { S: 18, M: 26, L: 44 };
export const COLLAPSED_PX = 9;
const GAP = 2;

export interface Lane {
  t: TimelineTrack;
  /** 0-based: A{i+1}. */
  i: number;
  y: number;
  h: number;
}

export interface Rows {
  v1: number;
  /** The SFX lane under V1 (null when it isn't shown). */
  sfx: { y: number; h: number } | null;
  /** Top of the audio area. */
  a1: number;
  /** Bottom of the audio area (above the overview strip). */
  areaBottom: number;
  lanes: Lane[];
  /** Height of all audio tracks plus the Add-track row. */
  contentH: number;
  maxScrollY: number;
  /** Lowest drawn pixel of the tracks (for full-height lines). */
  bottom: number;
  /** Where the "+ Add track" row sits. */
  addY: number;
}

/** SFX lane rows: 22 px for the first, 16 more per extra row; a thin strip when collapsed. */
export const sfxLanePx = (rowCount: number, collapsed: boolean, scale: number) => Math.round((collapsed ? 12 : 22 + 16 * Math.max(0, rowCount - 1)) * scale);
/** Height of one SFX lane row and the gap above the first. */
export const SFX_ROW = { first: 22, more: 16 };

export const laneH = (t: TimelineTrack, scale: number) => Math.round((t.collapsed ? COLLAPSED_PX : TRACK_PX[t.height]) * scale);

export function rows(g: Geo, tracks: readonly TimelineTrack[] = []): Rows {
  const v1 = g.ruler + 6;
  const sfx = g.sfx ? { y: v1 + g.v1 + 4, h: g.sfx } : null;
  const a1 = sfx ? sfx.y + sfx.h + 6 : v1 + g.v1 + 6;
  const areaBottom = Math.max(a1 + 10, g.height - g.overview - 4);
  const lanes: Lane[] = [];
  let acc = 0;
  tracks.forEach((t, i) => {
    const h = laneH(t, g.scale);
    lanes.push({ t, i, y: a1 + acc - g.scrollY, h });
    acc += h + GAP;
  });
  const addRow = Math.round(24 * g.scale);
  const contentH = acc + addRow;
  const maxScrollY = Math.max(0, contentH - (areaBottom - a1));
  return { v1, sfx, a1, areaBottom, lanes, contentH, maxScrollY, bottom: Math.min(areaBottom, a1 + acc - g.scrollY), addY: a1 + acc - g.scrollY };
}

/** The audio lane under y (only inside the visible audio area). */
export function laneAt(R: Rows, y: number): Lane | null {
  if (y < R.a1 || y > R.areaBottom) return null;
  return R.lanes.find((l) => y >= l.y && y < l.y + l.h) ?? null;
}

/** The gap between tracks nearest y, as an index 0…n (for the drag-to-reorder insertion line). */
export function insertIndexAt(R: Rows, y: number): number {
  for (const l of R.lanes) if (y < l.y + l.h / 2) return l.i;
  return R.lanes.length;
}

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
/** Seconds between ruler labels: the smallest nice step at least `minPx` apart (wider at bigger interface sizes). */
export function rulerStep(zoom: number, minPx = 80): number {
  const steps = [1 / 60, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => s * zoom >= minPx) ?? 3600;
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
