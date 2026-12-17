/**
 * Pointer-based drag and drop inside the app (clips between the timeline and bins, reordering bins). Tauri's native
 * file drop turns off HTML5 drag and drop inside WebView2, so this does it with pointer events: a small ghost follows
 * the pointer, the drop target under it lights up, and on release the target gets an `ff-drop` event.
 * Drop targets are elements with `data-drop` ("timeline", "bin:<id>").
 */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { Clip } from "../edit/model";

/**
 * 2.6 Drag Anywhere: a sound on its way to the timeline. From a Swipe Picks card (`card`: its clip and slot), a kept
 * card or block (`fromCueId`: dropping moves that kept sound), or a library row (`library`).
 */
export interface SfxSoundPayload {
  kind: "sfx-sound";
  soundId: string;
  fromCueId?: string | null;
  card?: { clipId: string; slot: number } | null;
  library?: boolean;
}
export type Payload = { kind: "clips"; clips: Clip[]; fromTimeline: boolean } | { kind: "bin"; id: string } | SfxSoundPayload | { kind: "sfx-pin" };

/** The drag in progress and where the pointer is (the timeline draws the ghost block and the drop line from it). */
export const useDragNow = create<{ payload: Payload | null; x: number; y: number; alt: boolean; shift: boolean }>(() => ({ payload: null, x: 0, y: 0, alt: false, shift: false }));
export interface DropDetail {
  payload: Payload;
  clientX: number;
  clientY: number;
}

let lit: Element | null = null;

export function dropTargetAt(x: number, y: number): HTMLElement | null {
  return (document.elementFromPoint(x, y)?.closest("[data-drop]") as HTMLElement | null) ?? null;
}

/** Lights up the drop target under the pointer (or nothing). */
export function hover(x: number | null, y = 0, accept: (t: HTMLElement) => boolean = () => true) {
  const t = x === null ? null : dropTargetAt(x, y);
  const on = t && accept(t) ? t : null;
  if (on === lit) return;
  lit?.classList.remove("drop-on");
  on?.classList.add("drop-on");
  lit = on;
}

export function drop(payload: Payload, x: number, y: number, accept: (t: HTMLElement) => boolean = () => true): boolean {
  hover(null);
  const t = dropTargetAt(x, y);
  if (!t || !accept(t)) return false;
  t.dispatchEvent(new CustomEvent<DropDetail>("ff-drop", { detail: { payload, clientX: x, clientY: y }, bubbles: false }));
  return true;
}

/**
 * Call from onPointerDown. Becomes a drag after 6 px of movement; a plain click stays a click.
 * `accept` decides which targets may take this payload.
 */
export function startDrag(e: React.PointerEvent, payload: () => Payload | null, label: string, accept: (t: HTMLElement) => boolean = () => true) {
  if (e.button !== 0) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let ghost: HTMLDivElement | null = null;
  let p: Payload | null = null;
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      p = payload();
      if (!p) return cleanup();
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.textContent = label;
      document.body.appendChild(ghost);
      document.body.classList.add("dragging");
    }
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
    useDragNow.setState({ payload: p, x: ev.clientX, y: ev.clientY, alt: ev.altKey, shift: ev.shiftKey });
    hover(ev.clientX, ev.clientY, accept);
  };
  const up = (ev: PointerEvent) => {
    if (ghost && p) {
      useDragNow.setState({ alt: ev.altKey, shift: ev.shiftKey });
      drop(p, ev.clientX, ev.clientY, accept);
      // Swallow the click that follows a drag.
      window.addEventListener("click", stop, true);
      setTimeout(() => window.removeEventListener("click", stop, true), 0);
    }
    cleanup();
  };
  const stop = (c: Event) => c.stopPropagation();
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      p = null;
      cleanup();
    }
  };
  function cleanup() {
    hover(null);
    if (useDragNow.getState().payload) useDragNow.setState({ payload: null });
    ghost?.remove();
    ghost = null;
    document.body.classList.remove("dragging");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", key, true);
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", key, true);
}

/** A ref for a drop target: `handler` runs when something is dropped on it. */
export function useDrop<T extends HTMLElement>(handler: (d: DropDetail) => void) {
  const ref = useRef<T>(null);
  const h = useRef(handler);
  h.current = handler;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = (e: Event) => h.current((e as CustomEvent<DropDetail>).detail);
    el.addEventListener("ff-drop", f);
    return () => el.removeEventListener("ff-drop", f);
  }, []);
  return ref;
}
