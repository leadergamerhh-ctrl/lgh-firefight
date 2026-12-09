/** Undo history: immutable project snapshots, 500 steps. A batch is one step because every op returns one project. */
import type { Project } from "./model";

export const MAX_UNDO = 500;

export interface History {
  past: { p: Project; label: string }[];
  present: Project;
  future: { p: Project; label: string }[];
  /** Label of the step that produced `present`. */
  label: string;
}

export const start = (p: Project): History => ({ past: [], present: p, future: [], label: "" });

export function commit(h: History, p: Project, label: string): History {
  if (p === h.present) return h;
  const past = [...h.past, { p: h.present, label: h.label }];
  if (past.length > MAX_UNDO) past.splice(0, past.length - MAX_UNDO);
  return { past, present: p, future: [], label };
}

/** Replaces the present without an undo step (selection, view state, analysis arriving). */
export const replace = (h: History, p: Project): History => ({ ...h, present: p });

export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  if (!prev) return h;
  return { past: h.past.slice(0, -1), present: prev.p, future: [{ p: h.present, label: h.label }, ...h.future], label: prev.label };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, { p: h.present, label: h.label }], present: next.p, future: h.future.slice(1), label: next.label };
}
