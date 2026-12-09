/** §7: one filter for the bins and the timeline: labels (any of), one tag, and note text. Bins hide what doesn't
 * match; the timeline dims it. */
import { LABEL_INFO, type Label } from "../core/types";
import type { Clip } from "./model";

export interface ClipFilter {
  labels: Label[];
  tag: number | null;
  q: string;
}

export const NO_FILTER: ClipFilter = { labels: [], tag: null, q: "" };

export const filterActive = (f: ClipFilter) => f.labels.length > 0 || f.tag !== null || f.q.trim() !== "";

/** `said` (Callout): the words spoken in a clip, lower case, so the search also finds what was said. */
export function matches<C extends Pick<Clip, "label" | "tags" | "note" | "starred">>(c: C, f: ClipFilter, said?: (c: C) => string): boolean {
  if (f.labels.length && !f.labels.includes(c.label)) return false;
  if (f.tag !== null && !c.tags.includes(f.tag) && !(f.tag === 1 && c.starred)) return false;
  const q = f.q.trim().toLowerCase();
  if (q && !c.note.toLowerCase().includes(q) && !LABEL_INFO[c.label].name.toLowerCase().includes(q) && !(said && said(c).includes(q))) return false;
  return true;
}

export function toggleLabel(f: ClipFilter, l: Label): ClipFilter {
  return { ...f, labels: f.labels.includes(l) ? f.labels.filter((x) => x !== l) : [...f.labels, l] };
}
