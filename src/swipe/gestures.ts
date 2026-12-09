/**
 * Card drag: follows the pointer, tilts up to ±12°, and commits when it passes 30 % of the card's width (or height
 * for up/down). Released short of that, it springs back. Pure maths here; the component applies the transform.
 */
import type { Dir } from "./deck";

export const THRESHOLD = 0.3;
export const MAX_TILT = 12;

export interface DragView {
  x: number;
  y: number;
  rot: number;
  /** Which way it's leaning, and how far towards committing (0–1+). */
  dir: Dir | null;
  amount: number;
}

export function dragView(dx: number, dy: number, w: number, h: number): DragView {
  const fx = dx / Math.max(1, w);
  const fy = dy / Math.max(1, h);
  const horiz = Math.abs(fx) >= Math.abs(fy);
  const dir: Dir | null = Math.abs(dx) < 4 && Math.abs(dy) < 4 ? null : horiz ? (dx > 0 ? "right" : "left") : dy < 0 ? "up" : "down";
  const amount = (horiz ? Math.abs(fx) : Math.abs(fy)) / THRESHOLD;
  const rot = Math.max(-MAX_TILT, Math.min(MAX_TILT, fx * MAX_TILT * 2));
  return { x: dx, y: dy, rot, dir, amount };
}

/** On release: the direction to commit, or null to spring back. */
export function release(dx: number, dy: number, w: number, h: number): Dir | null {
  const v = dragView(dx, dy, w, h);
  return v.amount >= 1 ? v.dir : null;
}

/** Where a card flies to when it leaves (px), for the 220 ms exit. */
export function exitTo(dir: Dir, w: number, h: number): { x: number; y: number; rot: number } {
  switch (dir) {
    case "right":
      return { x: w * 1.4, y: 40, rot: MAX_TILT };
    case "left":
      return { x: -w * 1.4, y: 40, rot: -MAX_TILT };
    case "up":
      return { x: 0, y: -h * 1.3, rot: 0 };
    case "down":
      return { x: 0, y: h * 1.3, rot: 0 };
  }
}
