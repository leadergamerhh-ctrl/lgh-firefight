/**
 * Gamepad (XInput layout): D-pad or left stick swipes, A plays/pauses, B undoes, LB/RB jump ±2 s, Y trims to the
 * action, Start closes. Buttons fire on press only (edge-triggered), so holding one never repeats.
 */
export type PadAction = "right" | "left" | "up" | "down" | "play" | "undo" | "back2" | "fwd2" | "trim" | "close";

const BUTTONS: [number, PadAction][] = [
  [15, "right"],
  [14, "left"],
  [12, "up"],
  [13, "down"],
  [0, "play"],
  [1, "undo"],
  [4, "back2"],
  [5, "fwd2"],
  [3, "trim"],
  [9, "close"],
];
const DEAD = 0.6;

/** Turns successive gamepad states into press events. */
export class PadReader {
  private prev = new Set<PadAction>();
  read(pads: readonly (Pick<Gamepad, "buttons" | "axes"> | null)[]): PadAction[] {
    const now = new Set<PadAction>();
    for (const p of pads) {
      if (!p) continue;
      for (const [i, a] of BUTTONS) if (p.buttons[i]?.pressed) now.add(a);
      const x = p.axes[0] ?? 0;
      const y = p.axes[1] ?? 0;
      if (Math.abs(x) > DEAD && Math.abs(x) > Math.abs(y)) now.add(x > 0 ? "right" : "left");
      else if (Math.abs(y) > DEAD) now.add(y < 0 ? "up" : "down");
    }
    const out = [...now].filter((a) => !this.prev.has(a));
    this.prev = now;
    return out;
  }
}

/** Polls connected pads on animation frames while active. */
export function pollGamepads(on: (a: PadAction) => void): () => void {
  const r = new PadReader();
  let raf = 0;
  const tick = () => {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    for (const a of r.read(pads)) on(a);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
