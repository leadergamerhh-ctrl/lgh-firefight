/**
 * Two-finger trackpad swipes arrive as wheel events. Horizontal (and vertical) deltas are accumulated; once past a
 * threshold one swipe fires, then a 400 ms cooldown swallows the rest of that gesture's momentum.
 */
import type { Dir } from "./deck";

export const COOLDOWN_MS = 400;
export const TRIGGER = 140;
const IDLE_RESET_MS = 160;

export class WheelSwipe {
  private ax = 0;
  private ay = 0;
  private last = 0;
  private coolUntil = 0;

  /** Feed a wheel event; returns a direction when a swipe fires. `vertical` allows ↑/↓ too. */
  feed(dx: number, dy: number, now: number, vertical = false): Dir | null {
    if (now < this.coolUntil) {
      this.last = now;
      return null;
    }
    if (now - this.last > IDLE_RESET_MS) {
      this.ax = 0;
      this.ay = 0;
    }
    this.last = now;
    this.ax += dx;
    this.ay += dy;
    let dir: Dir | null = null;
    if (Math.abs(this.ax) >= TRIGGER && Math.abs(this.ax) >= Math.abs(this.ay)) dir = this.ax > 0 ? "right" : "left";
    else if (vertical && Math.abs(this.ay) >= TRIGGER * 1.4) dir = this.ay < 0 ? "up" : "down";
    if (dir) {
      this.ax = 0;
      this.ay = 0;
      this.coolUntil = now + COOLDOWN_MS;
    }
    return dir;
  }
}
