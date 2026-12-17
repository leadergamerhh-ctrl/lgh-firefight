/**
 * Swipe Picks card drag: the 2.4 clip-swipe gesture maths (`src/swipe/gestures.ts`: same 30 % threshold, same
 * ±12° tilt), wrapped for a small card. Mouse, pen and touch all come in as pointer events. A press that barely
 * moves is a click (focus the card), never a swipe.
 */
import { useRef, useState } from "react";
import { dragView, release, type DragView } from "../../../swipe/gestures";
import type { Dir } from "../../../swipe/deck";

export function useCardSwipe(onSwipe: (d: Dir) => void, onTap: () => void, enabled: boolean) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const el = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragView | null>(null);
  const box = () => el.current?.getBoundingClientRect() ?? { width: 220, height: 150 };
  const handlers = {
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      if (!enabled || e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, a")) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // No capture (pointer already gone): the drag still follows moves over the card.
      }
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const b = box();
      setDrag(dragView(e.clientX - s.x, e.clientY - s.y, b.width, b.height));
    },
    onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      const b = box();
      const dir = release(dx, dy, b.width, b.height);
      setDrag(null);
      if (dir) onSwipe(dir);
      else if (Math.abs(dx) < 4 && Math.abs(dy) < 4) onTap();
    },
    onPointerCancel() {
      start.current = null;
      setDrag(null);
    },
  };
  return { ref: el, drag, handlers };
}
